package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"math"
	"mime"
	"mime/multipart"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

const (
	deepgramChannelID = "00000000-0000-0000-0000-000000000003"
	deepgramMaxUpload = 100 << 20
)

var deepgramHTTPClient = &http.Client{Timeout: 9 * time.Minute}

var transcriptionSourceHTTPClient = &http.Client{
	Timeout: 2 * time.Minute,
	CheckRedirect: func(request *http.Request, via []*http.Request) error {
		if len(via) >= 5 {
			return errors.New("too many media redirects")
		}
		return validatePublicMediaURL(request.Context(), request.URL)
	},
	Transport: &http.Transport{DialContext: dialPublicMediaAddress},
}

type deepgramWord struct {
	Text       string  `json:"text"`
	StartMs    int64   `json:"startMs"`
	EndMs      int64   `json:"endMs"`
	Confidence float64 `json:"confidence,omitempty"`
}

func (a *app) transcribeMedia(c *gin.Context) {
	found, ok := a.currentUser(c)
	if !ok {
		failCode(c, http.StatusUnauthorized, "AUTH_REQUIRED", "请先登录")
		return
	}
	channel, ok := a.findDeepgramChannel(c)
	if !ok || strings.TrimSpace(channel.APIKey) == "" {
		failCode(c, http.StatusServiceUnavailable, "TRANSCRIPTION_UNAVAILABLE", "平台尚未配置 Deepgram 语音转写服务")
		return
	}
	featureOrderID := strings.TrimSpace(c.GetHeader("X-Image-Feature-Order-ID"))
	if featureOrderID == "" {
		failCode(c, http.StatusForbidden, "FEATURE_ORDER_REQUIRED", "该功能尚未配置功能价格或未创建功能订单")
		return
	}
	if !a.activeImageFeatureOrder(c, found.ID, featureOrderID, "transcription") {
		failCode(c, http.StatusForbidden, "FEATURE_ORDER_UNAVAILABLE", "反推视频分镜功能订单不可用")
		return
	}
	idempotencyKey := strings.TrimSpace(c.GetHeader("X-Idempotency-Key"))
	if idempotencyKey == "" || len(idempotencyKey) > 128 {
		failCode(c, http.StatusBadRequest, "INVALID_IDEMPOTENCY_KEY", "请求缺少有效的幂等标识")
		return
	}

	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, deepgramMaxUpload+(1<<20))
	if err := c.Request.ParseMultipartForm(8 << 20); err != nil {
		fail(c, http.StatusRequestEntityTooLarge, "媒体文件过大或请求格式不正确，最大支持 100MB")
		return
	}
	if c.Request.MultipartForm != nil {
		defer c.Request.MultipartForm.RemoveAll()
	}
	file, header, fileErr := c.Request.FormFile("media")
	sourceURL := strings.TrimSpace(c.PostForm("sourceUrl"))
	if fileErr != nil && sourceURL == "" {
		fail(c, http.StatusBadRequest, "缺少需要转写的视频或音频")
		return
	}
	if fileErr == nil {
		defer file.Close()
	} else if !validDeepgramSourceURL(sourceURL) {
		fail(c, http.StatusBadRequest, "媒体地址必须是有效的 HTTP 或 HTTPS 地址")
		return
	}
	model := strings.TrimSpace(channel.Models[0])
	language := "zh"
	if value, exists := channel.Settings["language"].(string); exists && strings.TrimSpace(value) != "" {
		language = strings.TrimSpace(value)
	}
	initialMeta := generationRequestMeta{Model: "deepgram-" + model, Operation: "transcription", Count: 1, Duration: 1}
	if header != nil {
		initialMeta.Format = deepgramContentType(header.Header.Get("Content-Type"), header.Filename)
	}
	orderID := featureOrderID
	if orderID == "" {
		reservedOrderID, reserveErr := a.reserveGeneration(c, found, "transcription", channel, idempotencyKey, initialMeta)
		if reserveErr != nil {
			return
		}
		orderID = reservedOrderID
	}
	refundOrder := func(reason string) {
		if featureOrderID == "" {
			a.refundGeneration(c, orderID, reason)
		}
	}
	mediaPath, contentType, cleanup, err := stageTranscriptionMedia(c.Request.Context(), file, header, sourceURL)
	if err != nil {
		refundOrder("语音转写媒体准备失败")
		failCode(c, http.StatusBadRequest, "MEDIA_DURATION_UNAVAILABLE", err.Error())
		return
	}
	defer cleanup()
	duration, err := probeMediaDuration(c.Request.Context(), mediaPath)
	if err != nil {
		refundOrder("语音转写媒体时长读取失败")
		failCode(c, http.StatusServiceUnavailable, "MEDIA_DURATION_UNAVAILABLE", err.Error())
		return
	}
	media, err := os.Open(mediaPath)
	if err != nil {
		refundOrder("媒体文件读取失败")
		fail(c, http.StatusInternalServerError, "媒体文件读取失败")
		return
	}
	defer media.Close()

	if orderID == "" || (featureOrderID == "" && !a.markGenerationProcessing(c, orderID)) {
		refundOrder("语音转写订单启动失败")
		fail(c, http.StatusInternalServerError, "语音转写订单启动失败")
		return
	}

	if featureOrderID == "" {
	if err := a.reconcileGenerationDuration(c, orderID, duration); err != nil {
		if errors.Is(err, errInsufficientCredit) {
			failCode(c, http.StatusPaymentRequired, "INSUFFICIENT_CREDIT", "实际媒体时长超出余额，未调用 Deepgram，原预扣已退回")
			return
		}
		refundOrder("语音转写媒体时长结算失败")
		fail(c, http.StatusInternalServerError, "语音转写媒体时长结算失败")
		return
	}
	}

	requestURL := strings.TrimRight(channel.BaseURL, "/") + "/listen?model=" + url.QueryEscape(model) + "&language=" + url.QueryEscape(language) + "&smart_format=true&punctuate=true&utterances=true"
	request, err := http.NewRequestWithContext(c.Request.Context(), http.MethodPost, requestURL, media)
	if err != nil {
		refundOrder("语音转写请求创建失败")
		fail(c, http.StatusInternalServerError, "语音转写请求创建失败")
		return
	}
	request.Header.Set("Authorization", "Token "+channel.APIKey)
	request.Header.Set("Content-Type", contentType)
	if featureOrderID != "" {
		a.recordImageFeatureExecution(c, featureOrderID, "transcription", "deepgram-"+model, channel.ID)
	}
	response, err := deepgramHTTPClient.Do(request)
	if err != nil {
		refundOrder("Deepgram 请求失败")
		fail(c, http.StatusBadGateway, "Deepgram 请求失败")
		return
	}
	defer response.Body.Close()
	responseBody, err := io.ReadAll(io.LimitReader(response.Body, 4<<20))
	if err != nil {
		refundOrder("Deepgram 响应读取失败")
		fail(c, http.StatusBadGateway, "Deepgram 响应读取失败")
		return
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		refundOrder("Deepgram 转写失败")
		fail(c, http.StatusBadGateway, deepgramErrorMessage(responseBody, response.StatusCode))
		return
	}
	transcription, err := normalizeDeepgramResponse(responseBody)
	if err != nil || len(transcription.Words) == 0 {
		refundOrder("Deepgram 未返回有效字词时间戳")
		fail(c, http.StatusBadGateway, "Deepgram 未返回有效字词时间戳")
		return
	}
	actualDuration := int64(math.Ceil(transcription.DurationSeconds))
	if actualDuration < 1 {
		refundOrder("Deepgram 未返回有效媒体时长")
		fail(c, http.StatusBadGateway, "Deepgram 未返回有效媒体时长，额度已退还")
		return
	}
	if featureOrderID == "" {
	if err := a.reconcileGenerationDuration(c, orderID, actualDuration); err != nil {
		if errors.Is(err, errInsufficientCredit) {
			failCode(c, http.StatusPaymentRequired, "INSUFFICIENT_CREDIT", "实际媒体时长超出预扣且余额不足，原预扣已退还")
			return
		}
		refundOrder("语音转写实际时长结算失败")
		fail(c, http.StatusInternalServerError, "语音转写实际时长结算失败")
		return
	}
	}
	if featureOrderID == "" && !a.completeGeneration(c, orderID, channel.ID) {
		refundOrder("语音转写订单完成失败")
		fail(c, http.StatusInternalServerError, "语音转写订单完成失败")
		return
	}
	c.Header("X-Generation-Order-ID", orderID)
	c.JSON(http.StatusOK, gin.H{"transcription": transcription, "orderId": orderID})
}

func (a *app) findDeepgramChannel(ctx context.Context) (platformChannel, bool) {
	rows, err := a.db.Query(ctx, "SELECT id::text, name, channel_type, protocol, base_url, api_key_encrypted, models, capabilities, model_capabilities, settings, priority, weight FROM platform_channels WHERE enabled=TRUE AND protocol='deepgram'")
	if err != nil {
		return platformChannel{}, false
	}
	defer rows.Close()
	candidates := make([]platformChannel, 0)
	for rows.Next() {
		var channel platformChannel
		var encrypted string
		var modelCapabilities, settings []byte
		if rows.Scan(&channel.ID, &channel.Name, &channel.Type, &channel.Protocol, &channel.BaseURL, &encrypted, &channel.Models, &channel.Capabilities, &modelCapabilities, &settings, &channel.Priority, &channel.Weight) != nil {
			continue
		}
		key, decryptErr := a.decryptChannelKey(encrypted)
		if decryptErr != nil || strings.TrimSpace(key) == "" || len(channel.Models) == 0 {
			continue
		}
		_ = json.Unmarshal(modelCapabilities, &channel.ModelCapabilities)
		_ = json.Unmarshal(settings, &channel.Settings)
		channel.APIKey = key
		candidates = append(candidates, channel)
	}
	ordered := weightedChannelOrder(candidates)
	if len(ordered) == 0 {
		return platformChannel{}, false
	}
	return ordered[0], true
}

type deepgramTranscription struct {
	Text            string         `json:"text"`
	Words           []deepgramWord `json:"words"`
	DurationSeconds float64        `json:"-"`
}

func normalizeDeepgramResponse(body []byte) (deepgramTranscription, error) {
	var payload struct {
		Metadata struct {
			Duration float64 `json:"duration"`
		} `json:"metadata"`
		Results struct {
			Channels []struct {
				Alternatives []struct {
					Transcript string `json:"transcript"`
					Words      []struct {
						Word           string  `json:"word"`
						PunctuatedWord string  `json:"punctuated_word"`
						Start          float64 `json:"start"`
						End            float64 `json:"end"`
						Confidence     float64 `json:"confidence"`
					} `json:"words"`
				} `json:"alternatives"`
			} `json:"channels"`
		} `json:"results"`
	}
	if err := json.Unmarshal(body, &payload); err != nil || len(payload.Results.Channels) == 0 || len(payload.Results.Channels[0].Alternatives) == 0 {
		return deepgramTranscription{}, errors.New("invalid Deepgram response")
	}
	alternative := payload.Results.Channels[0].Alternatives[0]
	result := deepgramTranscription{Text: strings.TrimSpace(alternative.Transcript), Words: make([]deepgramWord, 0, len(alternative.Words)), DurationSeconds: payload.Metadata.Duration}
	for _, word := range alternative.Words {
		text := strings.TrimSpace(word.PunctuatedWord)
		if text == "" {
			text = strings.TrimSpace(word.Word)
		}
		startMs, endMs := int64(math.Round(word.Start*1000)), int64(math.Round(word.End*1000))
		if text != "" && endMs > startMs {
			result.Words = append(result.Words, deepgramWord{Text: text, StartMs: startMs, EndMs: endMs, Confidence: word.Confidence})
			if word.End > result.DurationSeconds {
				result.DurationSeconds = word.End
			}
		}
	}
	return result, nil
}

func validDeepgramSourceURL(value string) bool {
	if len(value) > 4096 {
		return false
	}
	parsed, err := url.ParseRequestURI(value)
	return err == nil && parsed.Host != "" && (parsed.Scheme == "http" || parsed.Scheme == "https")
}

func stageTranscriptionMedia(ctx context.Context, file io.Reader, header *multipart.FileHeader, sourceURL string) (string, string, func(), error) {
	filename, contentType := "media", "application/octet-stream"
	if header != nil {
		filename = header.Filename
		contentType = deepgramContentType(header.Header.Get("Content-Type"), filename)
	}
	ext := filepath.Ext(filename)
	if len(ext) > 12 {
		ext = ""
	}
	temporary, err := os.CreateTemp("", "new-canvas-transcription-*"+ext)
	if err != nil {
		return "", "", func() {}, errors.New("媒体临时文件创建失败")
	}
	path := temporary.Name()
	cleanup := func() { _ = os.Remove(path) }
	defer temporary.Close()
	if file != nil {
		if err := copyLimitedMedia(temporary, file); err != nil {
			cleanup()
			return "", "", func() {}, err
		}
		return path, contentType, cleanup, nil
	}
	parsed, err := url.Parse(sourceURL)
	if err != nil || validatePublicMediaURL(ctx, parsed) != nil {
		cleanup()
		return "", "", func() {}, errors.New("远程媒体地址无效或指向非公网地址")
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, parsed.String(), nil)
	if err != nil {
		cleanup()
		return "", "", func() {}, errors.New("远程媒体请求创建失败")
	}
	response, err := transcriptionSourceHTTPClient.Do(request)
	if err != nil {
		cleanup()
		return "", "", func() {}, errors.New("远程媒体下载失败")
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		cleanup()
		return "", "", func() {}, errors.New("远程媒体下载失败")
	}
	contentType = deepgramContentType(response.Header.Get("Content-Type"), parsed.Path)
	if err := copyLimitedMedia(temporary, response.Body); err != nil {
		cleanup()
		return "", "", func() {}, err
	}
	return path, contentType, cleanup, nil
}

func copyLimitedMedia(destination io.Writer, source io.Reader) error {
	written, err := io.Copy(destination, io.LimitReader(source, deepgramMaxUpload+1))
	if err != nil {
		return errors.New("媒体文件读取失败")
	}
	if written > deepgramMaxUpload {
		return errors.New("媒体文件超过 100MB")
	}
	return nil
}

func probeMediaDuration(ctx context.Context, path string) (int64, error) {
	probeContext, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	probePath := strings.TrimSpace(os.Getenv("FFPROBE_PATH"))
	if probePath == "" {
		probePath = "ffprobe"
	}
	output, err := exec.CommandContext(probeContext, probePath, "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", path).Output()
	if err != nil {
		return 0, errors.New("服务器无法读取媒体真实时长，请确认已安装 FFmpeg")
	}
	duration, err := strconv.ParseFloat(strings.TrimSpace(string(output)), 64)
	if err != nil || duration <= 0 || duration > 24*60*60 {
		return 0, errors.New("无法读取有效的媒体真实时长")
	}
	return int64(math.Ceil(duration)), nil
}

func validatePublicMediaURL(ctx context.Context, parsed *url.URL) error {
	if parsed == nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Hostname() == "" {
		return errors.New("invalid media URL")
	}
	addresses, err := net.DefaultResolver.LookupIPAddr(ctx, parsed.Hostname())
	if err != nil || len(addresses) == 0 {
		return errors.New("media host lookup failed")
	}
	for _, address := range addresses {
		if !isPublicMediaIP(address.IP) {
			return errors.New("media URL points to a non-public address")
		}
	}
	return nil
}

func dialPublicMediaAddress(ctx context.Context, network, address string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil {
		return nil, err
	}
	addresses, err := net.DefaultResolver.LookupIPAddr(ctx, host)
	if err != nil {
		return nil, err
	}
	dialer := net.Dialer{Timeout: 15 * time.Second}
	for _, candidate := range addresses {
		if isPublicMediaIP(candidate.IP) {
			return dialer.DialContext(ctx, network, net.JoinHostPort(candidate.IP.String(), port))
		}
	}
	return nil, errors.New("media host has no public address")
}

func isPublicMediaIP(ip net.IP) bool {
	return ip != nil && !ip.IsPrivate() && !ip.IsLoopback() && !ip.IsLinkLocalUnicast() && !ip.IsLinkLocalMulticast() && !ip.IsUnspecified() && !ip.IsMulticast()
}

func deepgramContentType(value, filename string) string {
	if mediaType, _, err := mime.ParseMediaType(value); err == nil && mediaType != "" {
		return mediaType
	}
	if value := mime.TypeByExtension(filepath.Ext(filename)); value != "" {
		return value
	}
	return "application/octet-stream"
}

func deepgramErrorMessage(body []byte, status int) string {
	var payload struct {
		Message string `json:"message"`
		Error   string `json:"err_msg"`
	}
	_ = json.Unmarshal(body, &payload)
	message := strings.TrimSpace(payload.Error)
	if message == "" {
		message = strings.TrimSpace(payload.Message)
	}
	if message == "" {
		message = "上游服务返回错误"
	}
	return "Deepgram 转写失败（" + strconv.Itoa(status) + "）：" + message
}
