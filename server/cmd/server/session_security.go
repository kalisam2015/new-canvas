package main

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"net/mail"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"golang.org/x/crypto/argon2"
)

type authClaims struct {
	UserID string `json:"uid"`
	Role   string `json:"role"`
	jwt.RegisteredClaims
}

func (a *app) createSession(c *gin.Context, found user) {
	_, _ = a.db.Exec(c, "DELETE FROM user_sessions WHERE user_id = $1 AND (expires_at <= NOW() OR revoked_at IS NOT NULL)", found.ID)
	sessionID, err := randomUUID()
	if err != nil {
		fail(c, http.StatusInternalServerError, "登录失败，请重试")
		return
	}
	expiresAt := time.Now().Add(a.config.sessionTTL)
	token, err := a.signJWT(found, sessionID, expiresAt)
	if err != nil {
		fail(c, http.StatusInternalServerError, "登录失败，请重试")
		return
	}
	_, err = a.db.Exec(c, `INSERT INTO user_sessions (id, user_id, token_hash, expires_at, user_agent, ip) VALUES ($1, $2, $3, $4, $5, $6)`, sessionID, found.ID, tokenHash(token), expiresAt, c.Request.UserAgent(), c.ClientIP())
	if err != nil {
		fail(c, http.StatusInternalServerError, "登录失败，请重试")
		return
	}
	preferences, err := a.loadUserPreferences(c, found.ID)
	if err != nil {
		preferences = map[string]any{}
	}
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(a.config.cookieName, token, int(a.config.sessionTTL.Seconds()), "/", "", a.config.cookieSecure, true)
	c.JSON(http.StatusOK, gin.H{"user": found, "preferences": preferences})
}

func (a *app) signJWT(found user, sessionID string, expiresAt time.Time) (string, error) {
	return jwt.NewWithClaims(jwt.SigningMethodHS256, authClaims{
		UserID: found.ID,
		Role:   found.Role,
		RegisteredClaims: jwt.RegisteredClaims{
			ID:        sessionID,
			Subject:   found.ID,
			IssuedAt:  jwt.NewNumericDate(time.Now()),
			ExpiresAt: jwt.NewNumericDate(expiresAt),
		},
	}).SignedString(a.config.jwtSecret)
}

func (a *app) parseJWT(token string) (*authClaims, bool) {
	parsed, err := jwt.ParseWithClaims(token, &authClaims{}, func(token *jwt.Token) (any, error) {
		if token.Method != jwt.SigningMethodHS256 {
			return nil, errors.New("unexpected jwt signing method")
		}
		return a.config.jwtSecret, nil
	}, jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}))
	if err != nil {
		return nil, false
	}
	claims, ok := parsed.Claims.(*authClaims)
	return claims, ok && parsed.Valid && claims.UserID != "" && claims.ID != ""
}

func (a *app) currentUser(c *gin.Context) (user, bool) {
	token, err := c.Cookie(a.config.cookieName)
	if err != nil {
		return user{}, false
	}
	if _, ok := a.parseJWT(token); !ok {
		return user{}, false
	}
	var found user
	err = a.db.QueryRow(c, `SELECT u.id, u.username, u.display_name, u.email, u.avatar_url, u.role FROM user_sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > NOW() AND u.status = 'active'`, tokenHash(token)).Scan(&found.ID, &found.Username, &found.DisplayName, &found.Email, &found.AvatarURL, &found.Role)
	if err == nil {
		_, _ = a.db.Exec(c, "UPDATE user_sessions SET last_active_at = NOW() WHERE token_hash = $1 AND last_active_at < NOW() - INTERVAL '5 minutes'", tokenHash(token))
	}
	return found, err == nil
}

func (a *app) clearSessionCookie(c *gin.Context) {
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(a.config.cookieName, "", -1, "/", "", a.config.cookieSecure, true)
}

func validUsername(value string) bool {
	if len(value) < 3 || len(value) > 32 {
		return false
	}
	for _, char := range value {
		if !(char == '_' || char >= '0' && char <= '9' || char >= 'a' && char <= 'z' || char >= 'A' && char <= 'Z') {
			return false
		}
	}
	return true
}

func validEmail(value string) bool {
	parsed, err := mail.ParseAddress(value)
	return err == nil && len(value) <= 254 && parsed.Address == value
}

func validPassword(value string) bool {
	return utf8.RuneCountInString(value) >= 8 && utf8.RuneCountInString(value) <= 72
}

func hashPassword(password string) (string, error) {
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	const memory, iterations, parallelism, keyLength = 64 * 1024, 3, 2, 32
	hash := argon2.IDKey([]byte(password), salt, iterations, memory, parallelism, keyLength)
	return fmt.Sprintf("$argon2id$v=19$m=%d,t=%d,p=%d$%s$%s", memory, iterations, parallelism, base64.RawStdEncoding.EncodeToString(salt), base64.RawStdEncoding.EncodeToString(hash)), nil
}

func verifyPassword(password, encoded string) bool {
	var memory uint32
	var iterations uint32
	var parallelism uint8
	parts := strings.Split(encoded, "$")
	if len(parts) != 6 || parts[1] != "argon2id" {
		return false
	}
	if _, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=%d", &memory, &iterations, &parallelism); err != nil {
		return false
	}
	decodedSalt, saltErr := base64.RawStdEncoding.DecodeString(parts[4])
	decodedHash, hashErr := base64.RawStdEncoding.DecodeString(parts[5])
	if saltErr != nil || hashErr != nil || len(decodedHash) == 0 {
		return false
	}
	other := argon2.IDKey([]byte(password), decodedSalt, iterations, memory, parallelism, uint32(len(decodedHash)))
	return subtle.ConstantTimeCompare(decodedHash, other) == 1
}

func randomToken() (string, error) {
	bytes := make([]byte, 32)
	if _, err := rand.Read(bytes); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(bytes), nil
}

func randomUUID() (string, error) {
	bytes := make([]byte, 16)
	if _, err := rand.Read(bytes); err != nil {
		return "", err
	}
	bytes[6] = bytes[6]&0x0f | 0x40
	bytes[8] = bytes[8]&0x3f | 0x80
	return fmt.Sprintf("%08x-%04x-%04x-%04x-%012x", bytes[:4], bytes[4:6], bytes[6:8], bytes[8:10], bytes[10:]), nil
}

func tokenHash(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}

func fail(c *gin.Context, status int, message string) {
	failCode(c, status, "REQUEST_FAILED", message)
}

func failCode(c *gin.Context, status int, code, message string) {
	c.AbortWithStatusJSON(status, gin.H{"code": code, "message": message})
}
