package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"mime/multipart"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
)

var generationHTTPClient = &http.Client{Timeout: 9 * time.Minute}

func (a *app) proxyGeneration(c *gin.Context) {
	found, ok := a.currentUser(c)
	if !ok {
		failCode(c, http.StatusUnauthorized, "AUTH_REQUIRED", "请先登录")
		return
	}
	capability := c.Param("capability")
	if capability != "image" && capability != "video" && capability != "audio" && capability != "text" {
		fail(c, http.StatusNotFound, "不支持的生成能力")
		return
	}
	path := c.Query("path")
	if !allowedGenerationPath(capability, path) {
		fail(c, http.StatusForbidden, "不允许调用该接口")
		return
	}
	if !allowedGenerationMethod(c.Request.Method, capability, path) {
		fail(c, http.StatusMethodNotAllowed, "不允许使用该请求方法")
		return
	}
	body, err := io.ReadAll(io.LimitReader(c.Request.Body, 52<<20))
	if err != nil {
		fail(c, http.StatusBadRequest, "请求读取失败")
		return
	}
	model := normalizeModelName(c.GetHeader("X-Platform-Model"))
	meta := generationRequestInfo(body, c.GetHeader("Content-Type"))
	meta.Operation = generationOperation(capability, path)
	if capability == "video" && meta.Duration < 0 {
		meta.Duration = 15
	}
	if c.Request.Method == http.MethodPost {
		bodyModel := normalizeModelName(meta.Model)
		if bodyModel != "" && model != "" && model != bodyModel {
			fail(c, http.StatusBadRequest, "请求模型无效")
			return
		}
		if bodyModel != "" {
			model = bodyModel
		}
		if model == "" {
			fail(c, http.StatusBadRequest, "请求模型无效")
			return
		}
		meta.Model = model
	}
	if pathModel := generationPathModel(path); pathModel != "" && pathModel != model {
		fail(c, http.StatusBadRequest, "请求路径模型与平台模型不一致")
		return
	}
	var orderID string
	trackedOrderID := strings.TrimSpace(c.GetHeader("X-Generation-Order-ID"))
	var channels []platformChannel
	if c.Request.Method != http.MethodPost {
		if trackedOrderID == "" {
			fail(c, http.StatusBadRequest, "请求缺少生成订单标识")
			return
		}
		channel, ok := a.generationOrderChannel(c, trackedOrderID, found.ID, capability, model, path)
		if !ok {
			return
		}
		channels = []platformChannel{channel}
	} else {
		channels = a.findPlatformChannels(c, model, capability)
		if len(channels) == 0 {
			failCode(c, http.StatusForbidden, "MODEL_UNAVAILABLE", "该模型未在平台渠道中启用")
			return
		}
	}
	if c.Request.Method == http.MethodPost {
		idempotencyKey := strings.TrimSpace(c.GetHeader("X-Idempotency-Key"))
		if idempotencyKey == "" || len(idempotencyKey) > 128 {
			failCode(c, http.StatusBadRequest, "INVALID_IDEMPOTENCY_KEY", "请求缺少有效的幂等标识")
			return
		}
		orderID, err = a.reserveGeneration(c, found, capability, channels[0], idempotencyKey, meta)
		if err != nil {
			return
		}
		if !a.markGenerationProcessing(c, orderID) {
			a.refundGeneration(c, orderID, "generation order start failed")
			fail(c, http.StatusInternalServerError, "生成订单开始失败")
			return
		}
	}
	var response *http.Response
	var usedChannel platformChannel
	for index, channel := range channels {
		response, err = forwardGenerationRequest(c, channel, path, body)
		if err != nil {
			if index+1 < len(channels) && retryableChannelError(err) && a.moveGenerationOrderChannel(c, orderID, channels[index+1]) {
				continue
			}
			if orderID != "" {
				a.refundGeneration(c, orderID, "上游请求失败")
			}
			fail(c, http.StatusBadGateway, "上游请求失败")
			return
		}
		if response.StatusCode >= 200 && response.StatusCode < 300 {
			usedChannel = channel
			break
		}
		message, _ := io.ReadAll(io.LimitReader(response.Body, 1<<20))
		response.Body.Close()
		if index+1 < len(channels) && retryableChannelStatus(response.StatusCode) && a.moveGenerationOrderChannel(c, orderID, channels[index+1]) {
			continue
		}
		if orderID != "" {
			a.refundGeneration(c, orderID, string(message))
		}
		c.Data(response.StatusCode, response.Header.Get("Content-Type"), message)
		return
	}
	if response == nil {
		if orderID != "" {
			a.refundGeneration(c, orderID, "没有可用的上游渠道")
		}
		fail(c, http.StatusBadGateway, "没有可用的上游渠道")
		return
	}
	defer response.Body.Close()
	if orderID != "" {
		c.Header("X-Generation-Order-ID", orderID)
		if capability == "video" && strings.HasPrefix(path, "/videos") && c.Request.Method == http.MethodPost {
			payload, readErr := io.ReadAll(io.LimitReader(response.Body, 4<<20))
			if readErr != nil {
				a.refundGeneration(c, orderID, "上游任务响应读取失败")
				fail(c, http.StatusBadGateway, "上游任务响应读取失败")
				return
			}
			taskID := generationResponseTaskID(payload)
			if taskID == "" {
				a.refundGeneration(c, orderID, "上游未返回任务 ID")
				fail(c, http.StatusBadGateway, "上游未返回任务 ID")
				return
			}
			if !a.submitGeneration(c, orderID, taskID, usedChannel.ID) {
				a.refundGeneration(c, orderID, "generation order submit failed")
				fail(c, http.StatusInternalServerError, "生成订单更新失败")
				return
			}
			if contentType := response.Header.Get("Content-Type"); contentType != "" {
				c.Header("Content-Type", contentType)
			}
			c.Data(response.StatusCode, response.Header.Get("Content-Type"), payload)
			return
		}
		if capability == "image" && c.Request.Method == http.MethodPost {
			payload, readErr := io.ReadAll(io.LimitReader(response.Body, 52<<20))
			if readErr != nil {
				a.refundGeneration(c, orderID, "上游图片响应读取失败")
				fail(c, http.StatusBadGateway, "上游图片响应读取失败")
				return
			}
			if upstreamError := generationResponseError(payload); upstreamError != "" {
				a.refundGeneration(c, orderID, upstreamError)
				fail(c, http.StatusBadGateway, upstreamError+"，额度已退还")
				return
			}
			if generationResponseImageCount(payload) == 0 {
				a.refundGeneration(c, orderID, "上游未返回图片结果")
				fail(c, http.StatusBadGateway, "上游未返回图片结果，额度已退还")
				return
			}
			if !a.completeGeneration(c, orderID, usedChannel.ID) {
				fail(c, http.StatusConflict, "生成订单已结束，结果未发放")
				return
			}
			if contentType := response.Header.Get("Content-Type"); contentType != "" {
				c.Header("Content-Type", contentType)
			}
			c.Data(response.StatusCode, response.Header.Get("Content-Type"), payload)
			return
		}
		if !a.completeGeneration(c, orderID, usedChannel.ID) {
			fail(c, http.StatusConflict, "生成订单已结束，结果未发放")
			return
		}
	}
	if contentType := response.Header.Get("Content-Type"); contentType != "" {
		c.Header("Content-Type", contentType)
	}
	if trackedOrderID != "" {
		if c.Request.Method == http.MethodDelete {
			a.refundGeneration(c, trackedOrderID, "用户取消生成")
			c.Status(response.StatusCode)
			return
		}
		payload, readErr := io.ReadAll(io.LimitReader(response.Body, 52<<20))
		if readErr != nil {
			fail(c, http.StatusBadGateway, "上游响应读取失败")
			return
		}
		status := generationResponseStatus(payload)
		if strings.HasSuffix(strings.Split(path, "?")[0], "/content") || status == "completed" || status == "succeeded" {
			if !a.completeSubmittedGeneration(c, trackedOrderID) {
				fail(c, http.StatusConflict, "生成订单已结束，结果未发放")
				return
			}
		}
		if status == "failed" || status == "cancelled" || status == "expired" {
			a.refundGeneration(c, trackedOrderID, "上游任务"+status)
		}
		c.Data(response.StatusCode, response.Header.Get("Content-Type"), payload)
		return
	}
	c.Status(response.StatusCode)
	_, _ = io.Copy(c.Writer, response.Body)
}

func (a *app) generationOrderChannel(c *gin.Context, orderID, userID, capability, model, path string) (platformChannel, bool) {
	var channelID, upstreamTaskID string
	if err := a.db.QueryRow(c, "SELECT channel_id, upstream_task_id FROM generation_orders WHERE id = $1 AND user_id = $2 AND capability = $3 AND model = $4 AND status = 'submitted'", orderID, userID, capability, model).Scan(&channelID, &upstreamTaskID); err != nil {
		fail(c, http.StatusForbidden, "生成订单无效")
		return platformChannel{}, false
	}
	requestedTaskID := generationPathTaskID(path)
	if upstreamTaskID == "" || requestedTaskID == "" || upstreamTaskID != requestedTaskID {
		fail(c, http.StatusForbidden, "生成任务与订单不匹配")
		return platformChannel{}, false
	}
	channel, ok := a.findPlatformChannelByID(c, channelID)
	if !ok {
		fail(c, http.StatusBadGateway, "生成订单对应的渠道不可用")
		return platformChannel{}, false
	}
	return channel, true
}

func generationResponseTaskID(payload []byte) string {
	var value any
	if json.Unmarshal(payload, &value) != nil {
		return ""
	}
	var find func(any) string
	find = func(item any) string {
		switch current := item.(type) {
		case map[string]any:
			for _, key := range []string{"task_id", "taskId", "id"} {
				if value, ok := current[key].(string); ok && strings.TrimSpace(value) != "" {
					return strings.TrimSpace(value)
				}
			}
			for _, key := range []string{"data", "task", "result"} {
				if child, ok := current[key]; ok {
					if value := find(child); value != "" {
						return value
					}
				}
			}
		case []any:
			for _, child := range current {
				if value := find(child); value != "" {
					return value
				}
			}
		}
		return ""
	}
	return find(value)
}

func generationPathTaskID(path string) string {
	parsed, err := url.ParseRequestURI(path)
	if err != nil {
		return ""
	}
	parts := strings.Split(strings.Trim(parsed.Path, "/"), "/")
	if len(parts) >= 2 && parts[0] == "videos" {
		value, err := url.PathUnescape(parts[1])
		if err != nil {
			return ""
		}
		return strings.TrimSpace(value)
	}
	return ""
}

func forwardGenerationRequest(c *gin.Context, channel platformChannel, path string, body []byte) (*http.Response, error) {
	upstream, err := url.Parse(strings.TrimRight(channel.BaseURL, "/") + path)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(c, c.Request.Method, upstream.String(), bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	if contentType := c.GetHeader("Content-Type"); contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	if accept := c.GetHeader("Accept"); accept != "" {
		req.Header.Set("Accept", accept)
	}
	if channel.Protocol == "gemini" {
		req.Header.Set("x-goog-api-key", channel.APIKey)
	} else {
		req.Header.Set("Authorization", "Bearer "+channel.APIKey)
	}
	return generationHTTPClient.Do(req)
}

func retryableChannelStatus(status int) bool {
	return status == http.StatusTooManyRequests || status == http.StatusInternalServerError || status == http.StatusBadGateway || status == http.StatusServiceUnavailable || status == http.StatusGatewayTimeout
}

func retryableChannelError(err error) bool {
	var networkError *net.OpError
	return errors.As(err, &networkError) && networkError.Op == "dial"
}

func (a *app) moveGenerationOrderChannel(ctx context.Context, orderID string, channel platformChannel) bool {
	if orderID == "" {
		return false
	}
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return false
	}
	defer func() { _ = tx.Rollback(ctx) }()
	result, err := tx.Exec(ctx, "UPDATE generation_orders SET channel_id=$1, channel_name=$2, channel_type=$3, channel_protocol=$4, channel_base_url=$5, updated_at=NOW() WHERE id=$6 AND status='processing'", channel.ID, channel.Name, channel.Type, channel.Protocol, channel.BaseURL, orderID)
	if err != nil || result.RowsAffected() != 1 || writeGenerationEvent(ctx, tx, orderID, "channel_routed", "processing", channel.ID, gin.H{"channelName": channel.Name, "reason": "retry"}) != nil {
		return false
	}
	return tx.Commit(ctx) == nil
}

func generationResponseStatus(payload []byte) string {
	var value any
	if json.Unmarshal(payload, &value) != nil {
		return ""
	}
	var find func(any) string
	find = func(item any) string {
		switch current := item.(type) {
		case map[string]any:
			if status, ok := current["status"].(string); ok {
				return strings.ToLower(status)
			}
			if data, ok := current["data"]; ok {
				return find(data)
			}
		case []any:
			for _, child := range current {
				if status := find(child); status != "" {
					return status
				}
			}
		}
		return ""
	}
	return find(value)
}

func generationResponseImageCount(payload []byte) int {
	var value any
	if json.Unmarshal(payload, &value) != nil {
		return 0
	}
	var count func(any) int
	count = func(item any) int {
		switch current := item.(type) {
		case []any:
			total := 0
			for _, child := range current {
				total += count(child)
			}
			return total
		case map[string]any:
			for _, key := range []string{"b64_json", "url", "image_url", "imageUrl"} {
				if value, ok := current[key].(string); ok && strings.TrimSpace(value) != "" {
					return 1
				}
			}
			for _, key := range []string{"data", "images", "result", "results", "output"} {
				if child, ok := current[key]; ok {
					return count(child)
				}
			}
		}
		return 0
	}
	return count(value)
}

func generationResponseError(payload []byte) string {
	var value map[string]any
	if json.Unmarshal(payload, &value) != nil {
		return ""
	}
	message := func() string {
		for _, key := range []string{"message", "msg"} {
			if text, ok := value[key].(string); ok && strings.TrimSpace(text) != "" {
				return strings.TrimSpace(text)
			}
		}
		if problem, ok := value["error"].(map[string]any); ok {
			for _, key := range []string{"message", "msg", "code"} {
				if text, ok := problem[key].(string); ok && strings.TrimSpace(text) != "" {
					return strings.TrimSpace(text)
				}
			}
		}
		if text, ok := value["error"].(string); ok && strings.TrimSpace(text) != "" {
			return strings.TrimSpace(text)
		}
		return "上游返回错误"
	}
	if success, ok := value["success"].(bool); ok && !success {
		return message()
	}
	if code, ok := value["code"]; ok {
		switch current := code.(type) {
		case float64:
			if current != 0 {
				return message()
			}
		case string:
			if strings.TrimSpace(current) != "" && strings.TrimSpace(current) != "0" {
				return message()
			}
		}
	}
	if problem, ok := value["error"]; ok && problem != nil {
		return message()
	}
	return ""
}

func allowedGenerationPath(capability, path string) bool {
	parsed, err := url.ParseRequestURI(path)
	if err != nil || parsed.Path == "" || !strings.HasPrefix(parsed.Path, "/") || strings.Contains(parsed.Path, "..") {
		return false
	}
	path = parsed.Path
	geminiGenerate := strings.HasPrefix(path, "/models/") && strings.HasSuffix(path, ":generateContent") && generationPathModel(path) != ""
	geminiStream := strings.HasPrefix(path, "/models/") && strings.HasSuffix(path, ":streamGenerateContent") && generationPathModel(path) != ""
	switch capability {
	case "image":
		return path == "/images/generations" || path == "/images/edits" || geminiGenerate
	case "text":
		return path == "/responses" || path == "/chat/completions" || geminiGenerate || geminiStream
	case "video":
		return strings.HasPrefix(path, "/videos")
	case "audio":
		return path == "/audio/speech"
	}
	return false
}

func allowedGenerationMethod(method, capability, path string) bool {
	if method == http.MethodPost {
		if capability == "video" {
			parsed, err := url.ParseRequestURI(path)
			return err == nil && parsed.Path == "/videos"
		}
		return true
	}
	return (method == http.MethodGet || method == http.MethodDelete) && capability == "video" && strings.HasPrefix(strings.TrimPrefix(path, "/"), "videos/")
}

func normalizeModelName(value string) string {
	return strings.TrimPrefix(strings.TrimSpace(value), "models/")
}

func generationOperation(capability, path string) string {
	parsed, _ := url.ParseRequestURI(path)
	if capability == "image" && parsed.Path == "/images/edits" {
		return "edit"
	}
	return "generate"
}

func generationPathModel(path string) string {
	parsed, err := url.ParseRequestURI(path)
	if err != nil {
		return ""
	}
	marker := "/models/"
	index := strings.Index(parsed.Path, marker)
	if index < 0 {
		return ""
	}
	value := parsed.Path[index+len(marker):]
	if colon := strings.Index(value, ":"); colon >= 0 {
		value = value[:colon]
	}
	decoded, err := url.PathUnescape(value)
	if err != nil {
		return ""
	}
	return normalizeModelName(decoded)
}

func generationRequestInfo(body []byte, contentType string) generationRequestMeta {
	meta := generationRequestMeta{Count: 1}
	if strings.HasPrefix(contentType, "application/json") {
		var value map[string]any
		if json.Unmarshal(body, &value) != nil {
			return meta
		}
		meta.Model, _ = value["model"].(string)
		if n, ok := numericValue(value["n"]); ok && n >= 1 && n <= 15 {
			meta.Count = int64(n)
		}
		meta.Size, _ = value["size"].(string)
		meta.Quality, _ = value["quality"].(string)
		meta.Resolution, _ = value["resolution"].(string)
		if meta.Resolution == "" {
			meta.Resolution, _ = value["resolution_name"].(string)
		}
		meta.Ratio, _ = value["ratio"].(string)
		if meta.Ratio == "" {
			meta.Ratio, _ = value["aspect_ratio"].(string)
		}
		meta.Format, _ = value["response_format"].(string)
		if meta.Format == "" {
			meta.Format, _ = value["format"].(string)
		}
		if duration, ok := numericValue(value["duration"]); ok {
			meta.Duration = int64(duration)
		}
		if meta.Duration == 0 {
			if seconds, ok := numericValue(value["seconds"]); ok {
				meta.Duration = int64(seconds)
			}
		}
		if audio, ok := boolValue(value["generate_audio"]); ok {
			meta.GenerateAudio = &audio
		}
		if meta.GenerateAudio == nil {
			if audio, ok := boolValue(value["generateAudio"]); ok {
				meta.GenerateAudio = &audio
			}
		}
		if metadata, ok := value["metadata"].(map[string]any); ok {
			if meta.Resolution == "" {
				meta.Resolution, _ = metadata["resolution"].(string)
			}
			if meta.Ratio == "" {
				meta.Ratio, _ = metadata["ratio"].(string)
			}
			if meta.GenerateAudio == nil {
				if audio, ok := boolValue(metadata["generate_audio"]); ok {
					meta.GenerateAudio = &audio
				}
			}
		}
		meta.InputChars = requestTextLength(value)
		return meta
	}
	mediaType, params, err := mime.ParseMediaType(contentType)
	if err != nil || !strings.HasPrefix(mediaType, "multipart/") {
		return meta
	}
	reader := multipart.NewReader(bytes.NewReader(body), params["boundary"])
	for {
		part, err := reader.NextPart()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return meta
		}
		value, _ := io.ReadAll(io.LimitReader(part, 4096))
		field := part.FormName()
		text := strings.TrimSpace(string(value))
		switch field {
		case "model":
			meta.Model = text
		case "n":
			if n, err := strconv.ParseInt(text, 10, 64); err == nil && n >= 1 && n <= 15 {
				meta.Count = n
			}
		case "size":
			meta.Size = text
		case "quality":
			meta.Quality = text
		case "seconds", "duration":
			if n, err := strconv.ParseInt(text, 10, 64); err == nil {
				meta.Duration = n
			}
		case "resolution_name", "resolution":
			meta.Resolution = text
		case "ratio":
			meta.Ratio = text
		case "response_format", "format":
			meta.Format = text
		case "generate_audio", "generateAudio":
			if audio, err := strconv.ParseBool(text); err == nil {
				meta.GenerateAudio = &audio
			}
		case "prompt", "input":
			meta.InputChars += int64(utf8.RuneCountInString(text))
		}
	}
	return meta
}

func numericValue(value any) (float64, bool) {
	switch item := value.(type) {
	case float64:
		return item, true
	case json.Number:
		n, err := item.Float64()
		return n, err == nil
	case string:
		n, err := strconv.ParseFloat(item, 64)
		return n, err == nil
	default:
		return 0, false
	}
}
func boolValue(value any) (bool, bool) {
	switch item := value.(type) {
	case bool:
		return item, true
	case string:
		v, err := strconv.ParseBool(item)
		return v, err == nil
	default:
		return false, false
	}
}
func requestTextLength(value any) int64 {
	total := int64(0)
	switch item := value.(type) {
	case map[string]any:
		for key, child := range item {
			if key == "prompt" || key == "input" || key == "text" || key == "content" || key == "messages" || key == "contents" {
				total += requestTextLength(child)
			}
		}
	case []any:
		for _, child := range item {
			total += requestTextLength(child)
		}
	case string:
		total += int64(utf8.RuneCountInString(item))
	}
	return total
}

func (a *app) reserveGeneration(c *gin.Context, found user, capability string, channel platformChannel, idempotencyKey string, meta generationRequestMeta) (string, error) {
	tx, err := a.db.BeginTx(c, pgx.TxOptions{})
	if err != nil {
		fail(c, http.StatusInternalServerError, "额度预扣失败")
		return "", err
	}
	defer func() { _ = tx.Rollback(c) }()
	model := normalizeModelName(meta.Model)
	if _, err := tx.Exec(c, "SELECT pg_advisory_xact_lock(hashtext($1))", found.ID+":"+idempotencyKey); err != nil {
		fail(c, http.StatusInternalServerError, "\u5e42\u7b49\u8bf7\u6c42\u521b\u5efa\u5931\u8d25")
		return "", err
	}
	var existing string
	if err := tx.QueryRow(c, "SELECT id::text FROM generation_orders WHERE user_id = $1 AND idempotency_key = $2", found.ID, idempotencyKey).Scan(&existing); err == nil {
		failCode(c, http.StatusConflict, "DUPLICATE_REQUEST", "该请求已提交，请勿重复扣费")
		return "", errors.New("duplicate generation request")
	}
	var rule pricingRule
	if err := loadPricingRule(c, tx, capability, model, meta, &rule); err != nil {
		failCode(c, http.StatusForbidden, "PRICING_UNAVAILABLE", "该模型未配置唯一可用的计费规则")
		return "", errors.New("pricing unavailable")
	}
	total := calculatePricing(rule, meta)
	if total < 1 {
		fail(c, http.StatusForbidden, "计费规则计算结果无效")
		return "", errors.New("invalid pricing")
	}
	orderID, err := randomUUID()
	if err != nil {
		fail(c, http.StatusInternalServerError, "额度预扣失败")
		return "", err
	}
	balance, err := applyCreditChange(c, tx, creditChange{UserID: found.ID, Amount: -total, Type: "generation_reserve", ReferenceID: orderID, SourceType: "generation_order", Remark: "生成任务预扣"})
	if errors.Is(err, errInsufficientCredit) {
		failCode(c, http.StatusPaymentRequired, "INSUFFICIENT_CREDIT", "账户额度不足，请先充值")
		return "", err
	}
	if err != nil {
		fail(c, http.StatusInternalServerError, "额度预扣失败")
		return "", err
	}
	requestMeta, _ := json.Marshal(meta)
	pricingSnapshot, _ := json.Marshal(gin.H{"ruleId": rule.ID, "priority": rule.Priority, "billingMode": rule.BillingMode, "baseCredits": rule.Credits, "unitCredits": rule.UnitCredits, "conditions": rule.Conditions, "matchedTier": rule.MatchedTier, "totalCredits": total, "balanceAfter": balance})
	if _, err := tx.Exec(c, "INSERT INTO generation_orders (id, user_id, capability, model, channel_id, channel_name, channel_type, channel_protocol, channel_base_url, credits, status, idempotency_key, pricing_rule_id, request_meta, pricing_snapshot) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'reserved',$11,$12,$13,$14)", orderID, found.ID, capability, model, channel.ID, channel.Name, channel.Type, channel.Protocol, channel.BaseURL, total, idempotencyKey, rule.ID, requestMeta, pricingSnapshot); err != nil {
		fail(c, http.StatusInternalServerError, "生成订单创建失败")
		return "", err
	}
	if err := writeGenerationEvent(c, tx, orderID, "reserved", "reserved", channel.ID, gin.H{"channelName": channel.Name, "pricingRuleId": rule.ID, "credits": total}); err != nil {
		fail(c, http.StatusInternalServerError, "生成订单事件创建失败")
		return "", errors.New("generation event creation failed")
	}
	if err := tx.Commit(c); err != nil {
		fail(c, http.StatusInternalServerError, "额度预扣失败")
		return "", err
	}
	return orderID, nil
}

func writeGenerationEvent(ctx context.Context, tx pgx.Tx, orderID, eventType, status, channelID string, details any) error {
	id, err := randomUUID()
	if err != nil {
		return err
	}
	payload, err := json.Marshal(details)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, "INSERT INTO generation_events (id, order_id, type, status, channel_id, details) VALUES ($1,$2,$3,$4,$5,$6)", id, orderID, eventType, status, channelID, payload)
	return err
}

func (a *app) transitionGenerationOrder(ctx context.Context, orderID, from, to, eventType, channelID string, details any) bool {
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return false
	}
	defer func() { _ = tx.Rollback(ctx) }()
	result, err := tx.Exec(ctx, "UPDATE generation_orders SET status=$1, updated_at=NOW() WHERE id=$2 AND status=$3", to, orderID, from)
	if err != nil || result.RowsAffected() != 1 || writeGenerationEvent(ctx, tx, orderID, eventType, to, channelID, details) != nil {
		return false
	}
	return tx.Commit(ctx) == nil
}

func (a *app) markGenerationProcessing(ctx context.Context, orderID string) bool {
	return a.transitionGenerationOrder(ctx, orderID, "reserved", "processing", "processing", "", nil)
}

func (a *app) submitGeneration(ctx context.Context, orderID, taskID, channelID string) bool {
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return false
	}
	defer func() { _ = tx.Rollback(ctx) }()
	result, err := tx.Exec(ctx, "UPDATE generation_orders SET status='submitted', upstream_task_id=$1, updated_at=NOW() WHERE id=$2 AND status='processing'", taskID, orderID)
	if err != nil || result.RowsAffected() != 1 || writeGenerationEvent(ctx, tx, orderID, "submitted", "submitted", channelID, gin.H{"upstreamTaskId": taskID}) != nil {
		return false
	}
	return tx.Commit(ctx) == nil
}

func (a *app) completeGeneration(ctx context.Context, orderID, channelID string) bool {
	return a.transitionGenerationOrder(ctx, orderID, "processing", "completed", "completed", channelID, nil)
}

func (a *app) completeSubmittedGeneration(ctx context.Context, orderID string) bool {
	return a.transitionGenerationOrder(ctx, orderID, "submitted", "completed", "completed", "", nil)
}
func (a *app) refundGeneration(ctx context.Context, orderID, reason string) {
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var userID, status string
	var credits int64
	if tx.QueryRow(ctx, "SELECT user_id, credits, status FROM generation_orders WHERE id = $1 FOR UPDATE", orderID).Scan(&userID, &credits, &status) != nil {
		return
	}
	if status != "reserved" && status != "processing" && status != "submitted" {
		return
	}
	if _, err := applyCreditChange(ctx, tx, creditChange{UserID: userID, Amount: credits, Type: "generation_refund", ReferenceID: orderID, SourceType: "generation_order", Remark: reason}); err != nil {
		return
	}
	if _, err := tx.Exec(ctx, "UPDATE generation_orders SET status = 'refunded', error_message = $1, updated_at = NOW() WHERE id = $2", strings.TrimSpace(reason), orderID); err != nil {
		return
	}
	if writeGenerationEvent(ctx, tx, orderID, "refunded", "refunded", "", gin.H{"reason": strings.TrimSpace(reason)}) != nil {
		return
	}
	_ = tx.Commit(ctx)
}

func (a *app) recoverExpiredGenerations(ctx context.Context) {
	for {
		rows, err := a.db.Query(ctx, "SELECT id::text FROM generation_orders WHERE (status IN ('reserved', 'processing') AND updated_at < NOW() - INTERVAL '10 minutes') OR (status = 'submitted' AND updated_at < NOW() - INTERVAL '2 hours')")
		if err == nil {
			orderIDs := make([]string, 0)
			for rows.Next() {
				var orderID string
				if rows.Scan(&orderID) == nil {
					orderIDs = append(orderIDs, orderID)
				}
			}
			rows.Close()
			for _, orderID := range orderIDs {
				a.refundGeneration(ctx, orderID, "生成订单超时，额度已退还")
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Minute):
		}
	}
}
