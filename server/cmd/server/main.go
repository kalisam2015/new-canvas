package main

import (
	"bufio"
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed migrations/001_auth.sql
var migration string

type config struct {
	databaseURL      string
	cookieName       string
	cookieSecure     bool
	sessionTTL       time.Duration
	channels         []platformChannel
	channelKey       []byte
	deepgramKey      string
	deepgramModel    string
	deepgramLanguage string
}

type platformChannel struct {
	ID                string              `json:"id"`
	Name              string              `json:"name"`
	Type              string              `json:"channelType"`
	Protocol          string              `json:"protocol"`
	BaseURL           string              `json:"baseUrl"`
	APIKey            string              `json:"apiKey"`
	Models            []string            `json:"models"`
	Capabilities      []string            `json:"capabilities"`
	ModelCapabilities map[string][]string `json:"modelCapabilities"`
	Settings          map[string]any      `json:"settings"`
	Priority          int                 `json:"priority"`
	Weight            int                 `json:"weight"`
}

type generationRequestMeta struct {
	Model         string `json:"model"`
	Operation     string `json:"operation"`
	Count         int64  `json:"count"`
	Size          string `json:"size,omitempty"`
	Quality       string `json:"quality,omitempty"`
	Duration      int64  `json:"duration,omitempty"`
	Resolution    string `json:"resolution,omitempty"`
	Ratio         string `json:"ratio,omitempty"`
	GenerateAudio *bool  `json:"generateAudio,omitempty"`
	Format        string `json:"format,omitempty"`
	InputChars    int64  `json:"inputChars,omitempty"`
}

type pricingRule struct {
	ID          string
	Model       string
	Operation   string
	Priority    int
	BillingMode string
	Credits     int64
	UnitCredits int64
	Conditions  map[string]any
	MatchedTier map[string]any
}

type user struct {
	ID          string `json:"id"`
	Username    string `json:"username"`
	DisplayName string `json:"displayName"`
	Email       string `json:"email"`
	AvatarURL   string `json:"avatarUrl"`
	Role        string `json:"role"`
}

type app struct {
	config      config
	db          *pgxpool.Pool
	authLimiter *authRateLimiter
}

func main() {
	if err := loadDotenv(".env"); err != nil {
		panic(err)
	}
	config, err := loadConfig()
	if err != nil {
		panic(err)
	}
	db, err := pgxpool.New(context.Background(), config.databaseURL)
	if err != nil {
		panic(err)
	}
	defer db.Close()
	if err := db.Ping(context.Background()); err != nil {
		panic(err)
	}
	if _, err := db.Exec(context.Background(), migration); err != nil {
		panic(err)
	}

	app := &app{config: config, db: db, authLimiter: newAuthRateLimiter()}
	if err := app.ensureDefaultDeepgramChannel(context.Background()); err != nil {
		panic(err)
	}
	go app.recoverExpiredGenerations(context.Background())
	if err := app.router().Run(":8080"); err != nil {
		panic(err)
	}
}

func loadDotenv(path string) error {
	file, err := os.Open(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer file.Close()
	scanner := bufio.NewScanner(file)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		key, value, found := strings.Cut(line, "=")
		if !found || strings.TrimSpace(key) == "" {
			return fmt.Errorf("invalid environment entry in %s", path)
		}
		key = strings.TrimSpace(key)
		if _, exists := os.LookupEnv(key); exists {
			continue
		}
		if err := os.Setenv(key, strings.Trim(strings.TrimSpace(value), "\"'")); err != nil {
			return err
		}
	}
	return scanner.Err()
}

func loadConfig() (config, error) {
	databaseURL := os.Getenv("DATABASE_URL")
	if databaseURL == "" {
		return config{}, errors.New("DATABASE_URL is required")
	}
	days, err := strconv.Atoi(valueOr("SESSION_TTL_DAYS", "30"))
	if err != nil || days < 1 {
		return config{}, errors.New("SESSION_TTL_DAYS must be a positive integer")
	}
	secure, err := strconv.ParseBool(valueOr("SESSION_COOKIE_SECURE", "false"))
	if err != nil {
		return config{}, errors.New("SESSION_COOKIE_SECURE must be true or false")
	}
	channels := []platformChannel{}
	modelProtocols := map[string]string{}
	if raw := os.Getenv("PLATFORM_CHANNELS"); raw != "" {
		var list []platformChannel
		if err := json.Unmarshal([]byte(raw), &list); err != nil {
			return config{}, errors.New("PLATFORM_CHANNELS must be valid JSON")
		}
		for _, channel := range list {
			channel.ID = strings.TrimSpace(channel.ID)
			channel.Protocol = strings.TrimSpace(channel.Protocol)
			channel.BaseURL = strings.TrimRight(strings.TrimSpace(channel.BaseURL), "/")
			if channel.ID == "" || (channel.Protocol != "openai" && channel.Protocol != "gemini" && channel.Protocol != "seedance" && channel.Protocol != "ark") || channel.BaseURL == "" || channel.APIKey == "" {
				return config{}, errors.New("PLATFORM_CHANNELS contains an invalid channel")
			}
			if channel.Priority < 0 || channel.Priority > 1000 || channel.Weight < 0 || channel.Weight > 1000 {
				return config{}, errors.New("PLATFORM_CHANNELS contains invalid routing settings")
			}
			if channel.Weight == 0 {
				channel.Weight = 1
			}
			allowedCapabilities := []string{"text", "image"}
			if channel.Protocol == "openai" {
				allowedCapabilities = []string{"text", "video-analysis", "image", "audio", "video"}
			}
			if channel.Protocol == "seedance" || channel.Protocol == "ark" {
				allowedCapabilities = []string{"video"}
			}
			if _, err := url.ParseRequestURI(channel.BaseURL); err != nil {
				return config{}, errors.New("PLATFORM_CHANNELS contains an invalid baseUrl")
			}
			if channel.Protocol == "openai" && !openAIBaseURLHasV1(channel.BaseURL) {
				return config{}, errors.New("PLATFORM_CHANNELS OpenAI baseUrl must end with /v1")
			}
			channel.Models = uniqueStrings(channel.Models)
			if len(channel.Models) == 0 {
				return config{}, errors.New("PLATFORM_CHANNELS contains a channel without models")
			}
			if capabilities, valid := normalizeModelCapabilities(channel.Models, channel.ModelCapabilities, allowedCapabilities); valid {
				channel.ModelCapabilities = capabilities
				channel.Capabilities = deriveChannelCapabilities(capabilities, allowedCapabilities)
			} else {
				return config{}, errors.New("PLATFORM_CHANNELS contains invalid model capabilities")
			}
			for _, model := range channel.Models {
				if protocol := modelProtocols[model]; protocol != "" && protocol != channel.Protocol {
					return config{}, fmt.Errorf("model %s is configured with different channel protocols", model)
				}
				modelProtocols[model] = channel.Protocol
			}
			channels = append(channels, channel)
		}
	}
	keySource := valueOr("CHANNEL_ENCRYPTION_KEY", databaseURL)
	keyHash := sha256.Sum256([]byte(keySource))
	return config{
		databaseURL: databaseURL,
		cookieName: valueOr("SESSION_COOKIE_NAME", "new_canvas_session"),
		cookieSecure: secure,
		sessionTTL: time.Duration(days) * 24 * time.Hour,
		channels: channels,
		channelKey: keyHash[:],
		deepgramKey:      strings.TrimSpace(os.Getenv("DEEPGRAM_API_KEY")),
		deepgramModel:    valueOr("DEEPGRAM_MODEL", "nova-3"),
		deepgramLanguage: valueOr("DEEPGRAM_LANGUAGE", "zh"),
	}, nil
}

func valueOr(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}
