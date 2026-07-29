package main

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	randv2 "math/rand/v2"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
)

func (a *app) platformModels(c *gin.Context) {
	modelCapabilities := map[string]map[string]bool{}
	modelProtocols := map[string]string{}
	addModels := func(protocol string, models []string, capabilitiesByModel map[string][]string) {
		for _, model := range models {
			model = normalizeModelName(model)
			if modelProtocols[model] == "" {
				modelProtocols[model] = protocol
			}
			if modelCapabilities[model] == nil {
				modelCapabilities[model] = map[string]bool{}
			}
			for _, capability := range capabilitiesByModel[model] {
				modelCapabilities[model][capability] = true
			}
		}
	}
	for _, channel := range a.config.channels {
		addModels(channel.Protocol, channel.Models, channel.ModelCapabilities)
	}
	rows, err := a.db.Query(c, "SELECT protocol, models, model_capabilities FROM platform_channels WHERE enabled = TRUE")
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var protocol string
			var models []string
			var raw []byte
			if rows.Scan(&protocol, &models, &raw) == nil {
				capabilities := map[string][]string{}
				_ = json.Unmarshal(raw, &capabilities)
				addModels(protocol, models, capabilities)
			}
		}
	}
	items := make([]string, 0, len(modelCapabilities))
	for model := range modelCapabilities {
		items = append(items, model)
	}
	sort.Strings(items)
	models := make([]gin.H, 0, len(items))
	for _, model := range items {
		values := make([]string, 0, 4)
		for _, capability := range []string{"text", "image", "video", "audio"} {
			if modelCapabilities[model][capability] {
				values = append(values, capability)
			}
		}
		models = append(models, gin.H{"name": model, "protocol": modelProtocols[model], "capabilities": values})
	}
	c.JSON(http.StatusOK, gin.H{"items": items, "models": models})
}

func uniqueStrings(values []string) []string {
	seen := map[string]bool{}
	result := make([]string, 0, len(values))
	for _, value := range values {
		value = normalizeModelName(value)
		if value != "" && !seen[value] {
			seen[value] = true
			result = append(result, value)
		}
	}
	return result
}

func normalizeChannelCapabilities(values, allowed []string) ([]string, bool) {
	selected := map[string]bool{}
	for _, value := range values {
		selected[strings.ToLower(strings.TrimSpace(value))] = true
	}
	result := make([]string, 0, len(allowed))
	for _, value := range allowed {
		if selected[value] {
			result = append(result, value)
			delete(selected, value)
		}
	}
	return result, len(result) > 0 && len(selected) == 0
}

func normalizeModelCapabilities(models []string, values map[string][]string, allowed []string) (map[string][]string, bool) {
	result := make(map[string][]string, len(models))
	for _, model := range models {
		capabilities := values[model]
		normalized, valid := normalizeChannelCapabilities(capabilities, allowed)
		if !valid {
			return nil, false
		}
		result[model] = normalized
	}
	return result, true
}

func deriveChannelCapabilities(values map[string][]string, allowed []string) []string {
	selected := map[string]bool{}
	for _, capabilities := range values {
		for _, capability := range capabilities {
			selected[capability] = true
		}
	}
	result := make([]string, 0, len(allowed))
	for _, capability := range allowed {
		if selected[capability] {
			result = append(result, capability)
		}
	}
	return result
}

func (a *app) listAdminChannels(c *gin.Context) {
	if _, ok := a.requireAdmin(c); !ok {
		return
	}
	rows, err := a.db.Query(c, "SELECT id, name, channel_type, protocol, base_url, models, capabilities, model_capabilities, priority, weight, enabled, created_at, updated_at FROM platform_channels ORDER BY priority DESC, created_at DESC")
	if err != nil {
		fail(c, http.StatusInternalServerError, "渠道读取失败")
		return
	}
	defer rows.Close()
	items := make([]gin.H, 0)
	for rows.Next() {
		var id, name, channelType, protocol, baseURL string
		var models, capabilities []string
		var raw []byte
		var priority, weight int
		var enabled bool
		var createdAt, updatedAt time.Time
		if rows.Scan(&id, &name, &channelType, &protocol, &baseURL, &models, &capabilities, &raw, &priority, &weight, &enabled, &createdAt, &updatedAt) != nil {
			continue
		}
		modelCapabilities := map[string][]string{}
		_ = json.Unmarshal(raw, &modelCapabilities)
		items = append(items, gin.H{"id": id, "name": name, "channelType": channelType, "protocol": protocol, "baseUrl": baseURL, "models": models, "capabilities": capabilities, "modelCapabilities": modelCapabilities, "priority": priority, "weight": weight, "enabled": enabled, "createdAt": createdAt, "updatedAt": updatedAt})
	}
	c.JSON(http.StatusOK, gin.H{"items": items})
}

func (a *app) listAdminChannelTypes(c *gin.Context) {
	if _, ok := a.requireAdmin(c); !ok {
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": channelTypeDefinitions})
}

func (a *app) createAdminChannel(c *gin.Context) {
	admin, ok := a.requireAdmin(c)
	if !ok {
		return
	}
	var request struct {
		Name              string              `json:"name"`
		ChannelType       string              `json:"channelType"`
		BaseURL           string              `json:"baseUrl"`
		APIKey            string              `json:"apiKey"`
		Models            []string            `json:"models"`
		ModelCapabilities map[string][]string `json:"modelCapabilities"`
		Priority          int                 `json:"priority"`
		Weight            int                 `json:"weight"`
		Enabled           *bool               `json:"enabled"`
	}
	if c.ShouldBindJSON(&request) != nil {
		fail(c, http.StatusBadRequest, "请求格式不正确")
		return
	}
	request.Models = uniqueStrings(request.Models)
	typeDefinition, typeExists := findChannelType(request.ChannelType)
	if !typeExists {
		fail(c, http.StatusBadRequest, "渠道类型无效")
		return
	}
	if typeDefinition.Protocol == "openai" && !openAIBaseURLHasV1(request.BaseURL) {
		fail(c, http.StatusBadRequest, "OpenAI / New API 兼容渠道的 Base URL 必须以 /v1 结尾")
		return
	}
	if request.ModelCapabilities == nil {
		fail(c, http.StatusBadRequest, "请为每个模型设置实际能力")
		return
	}
	modelCapabilities, modelCapabilitiesValid := normalizeModelCapabilities(request.Models, request.ModelCapabilities, typeDefinition.Capabilities)
	if !modelCapabilitiesValid {
		fail(c, http.StatusBadRequest, "请为每个模型至少选择一项可用能力")
		return
	}
	request.ModelCapabilities = modelCapabilities
	capabilities := deriveChannelCapabilities(modelCapabilities, typeDefinition.Capabilities)
	if strings.TrimSpace(request.Name) == "" || !validChannelBaseURL(request.BaseURL) || strings.TrimSpace(request.APIKey) == "" || len(request.Models) == 0 || request.Priority < 0 || request.Priority > 1000 || request.Weight < 1 || request.Weight > 1000 {
		fail(c, http.StatusBadRequest, "请填写完整渠道信息")
		return
	}
	enabled := true
	if request.Enabled != nil {
		enabled = *request.Enabled
	}
	id, err := randomUUID()
	if err != nil {
		fail(c, 500, "渠道创建失败")
		return
	}
	encrypted, err := a.encryptChannelKey(strings.TrimSpace(request.APIKey))
	if err != nil {
		fail(c, 500, "渠道密钥加密失败")
		return
	}
	tx, err := a.db.BeginTx(c, pgx.TxOptions{})
	if err != nil {
		fail(c, 500, "渠道创建失败")
		return
	}
	defer func() { _ = tx.Rollback(c) }()
	var protocolConflict bool
	if err := tx.QueryRow(c, "SELECT EXISTS (SELECT 1 FROM platform_channels WHERE protocol<>$1 AND models && $2::text[])", typeDefinition.Protocol, request.Models).Scan(&protocolConflict); err != nil {
		fail(c, 500, "渠道协议检查失败")
		return
	}
	if protocolConflict {
		fail(c, http.StatusConflict, "同名模型的多个渠道必须使用相同协议")
		return
	}
	_, err = tx.Exec(c, "INSERT INTO platform_channels (id, name, channel_type, protocol, base_url, api_key_encrypted, models, capabilities, model_capabilities, priority, weight, enabled) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)", id, strings.TrimSpace(request.Name), request.ChannelType, typeDefinition.Protocol, strings.TrimRight(strings.TrimSpace(request.BaseURL), "/"), encrypted, request.Models, capabilities, request.ModelCapabilities, request.Priority, request.Weight, enabled)
	if err != nil {
		fail(c, http.StatusInternalServerError, "渠道创建失败")
		return
	}
	if err := writeAdminAudit(c, tx, admin.ID, "channel.create", "platform_channel", id, map[string]any{"name": strings.TrimSpace(request.Name), "channelType": request.ChannelType, "protocol": typeDefinition.Protocol, "baseUrl": strings.TrimRight(strings.TrimSpace(request.BaseURL), "/"), "models": request.Models, "capabilities": capabilities, "priority": request.Priority, "weight": request.Weight, "enabled": enabled}); err != nil {
		fail(c, 500, "渠道日志创建失败")
		return
	}
	if err := tx.Commit(c); err != nil {
		fail(c, 500, "渠道创建失败")
		return
	}
	c.JSON(http.StatusCreated, gin.H{"id": id})
}

func (a *app) updateAdminChannel(c *gin.Context) {
	admin, ok := a.requireAdmin(c)
	if !ok {
		return
	}
	var request struct {
		Name              *string              `json:"name"`
		ChannelType       *string              `json:"channelType"`
		BaseURL           *string              `json:"baseUrl"`
		APIKey            *string              `json:"apiKey"`
		Models            *[]string            `json:"models"`
		ModelCapabilities *map[string][]string `json:"modelCapabilities"`
		Priority          *int                 `json:"priority"`
		Weight            *int                 `json:"weight"`
		Enabled           *bool                `json:"enabled"`
	}
	if c.ShouldBindJSON(&request) != nil {
		fail(c, 400, "请求格式不正确")
		return
	}
	if request.Name != nil {
		value := strings.TrimSpace(*request.Name)
		if value == "" {
			fail(c, 400, "渠道名称不能为空")
			return
		}
		request.Name = &value
	}
	if request.BaseURL != nil {
		value := strings.TrimRight(strings.TrimSpace(*request.BaseURL), "/")
		if !validChannelBaseURL(value) {
			fail(c, 400, "Base URL 无效")
			return
		}
		request.BaseURL = &value
	}
	if request.Models != nil {
		values := uniqueStrings(*request.Models)
		if len(values) == 0 {
			fail(c, 400, "请至少配置一个模型")
			return
		}
		request.Models = &values
		if request.ModelCapabilities == nil {
			fail(c, 400, "请为每个模型设置实际能力")
			return
		}
	}
	if request.Priority != nil && (*request.Priority < 0 || *request.Priority > 1000) {
		fail(c, 400, "优先级需在 0-1000 之间")
		return
	}
	if request.Weight != nil && (*request.Weight < 1 || *request.Weight > 1000) {
		fail(c, 400, "权重需在 1-1000 之间")
		return
	}
	var currentName, currentType, currentProtocol, currentBaseURL string
	var currentModels, currentCapabilities []string
	var currentModelCapabilitiesRaw []byte
	var currentPriority, currentWeight int
	var currentEnabled bool
	if err := a.db.QueryRow(c, "SELECT name, channel_type, protocol, base_url, models, capabilities, model_capabilities, priority, weight, enabled FROM platform_channels WHERE id = $1", c.Param("id")).Scan(&currentName, &currentType, &currentProtocol, &currentBaseURL, &currentModels, &currentCapabilities, &currentModelCapabilitiesRaw, &currentPriority, &currentWeight, &currentEnabled); err != nil {
		fail(c, 404, "渠道不存在")
		return
	}
	currentModelCapabilities := map[string][]string{}
	_ = json.Unmarshal(currentModelCapabilitiesRaw, &currentModelCapabilities)
	before := gin.H{"name": currentName, "channelType": currentType, "protocol": currentProtocol, "baseUrl": currentBaseURL, "models": currentModels, "capabilities": currentCapabilities, "modelCapabilities": currentModelCapabilities, "priority": currentPriority, "weight": currentWeight, "enabled": currentEnabled}
	effectiveType := currentType
	if request.ChannelType != nil {
		effectiveType = *request.ChannelType
	}
	definition, ok := findChannelType(effectiveType)
	if !ok {
		fail(c, 400, "渠道类型无效")
		return
	}
	effectiveBaseURL := currentBaseURL
	if request.BaseURL != nil {
		effectiveBaseURL = *request.BaseURL
	}
	if definition.Protocol == "openai" && !openAIBaseURLHasV1(effectiveBaseURL) {
		fail(c, http.StatusBadRequest, "OpenAI / New API 兼容渠道的 Base URL 必须以 /v1 结尾")
		return
	}
	var protocol *string
	if request.ChannelType != nil {
		protocol = &definition.Protocol
	}
	effectiveModels := currentModels
	if request.Models != nil {
		effectiveModels = *request.Models
	}
	effectiveModelCapabilities := currentModelCapabilities
	if request.ModelCapabilities != nil {
		effectiveModelCapabilities = *request.ModelCapabilities
	}
	var capabilities []string
	if normalized, valid := normalizeModelCapabilities(effectiveModels, effectiveModelCapabilities, definition.Capabilities); valid {
		request.ModelCapabilities = &normalized
		capabilities = deriveChannelCapabilities(normalized, definition.Capabilities)
	} else {
		fail(c, 400, "请为每个模型至少选择一项可用能力")
		return
	}
	encrypted := ""
	if request.APIKey != nil && strings.TrimSpace(*request.APIKey) != "" {
		var err error
		encrypted, err = a.encryptChannelKey(strings.TrimSpace(*request.APIKey))
		if err != nil {
			fail(c, 500, "渠道密钥加密失败")
			return
		}
	}
	tx, err := a.db.BeginTx(c, pgx.TxOptions{})
	if err != nil {
		fail(c, 500, "渠道更新失败")
		return
	}
	defer func() { _ = tx.Rollback(c) }()
	if request.Models != nil || request.ChannelType != nil {
		models := request.Models
		if models == nil {
			var currentModels []string
			if err := tx.QueryRow(c, "SELECT models FROM platform_channels WHERE id=$1", c.Param("id")).Scan(&currentModels); err != nil {
				fail(c, 404, "渠道不存在")
				return
			}
			models = &currentModels
		}
		var protocolConflict bool
		if err := tx.QueryRow(c, "SELECT EXISTS (SELECT 1 FROM platform_channels WHERE id<>$1 AND protocol<>$2 AND models && $3::text[])", c.Param("id"), definition.Protocol, *models).Scan(&protocolConflict); err != nil {
			fail(c, 500, "渠道协议检查失败")
			return
		}
		if protocolConflict {
			fail(c, http.StatusConflict, "同名模型的多个渠道必须使用相同协议")
			return
		}
	}
	connectionChanged := request.ChannelType != nil && *request.ChannelType != currentType || request.BaseURL != nil && *request.BaseURL != currentBaseURL || encrypted != ""
	if connectionChanged {
		var hasActiveOrders bool
		if err := tx.QueryRow(c, "SELECT EXISTS (SELECT 1 FROM generation_orders WHERE channel_id=$1 AND status IN ('reserved','processing','submitted'))", c.Param("id")).Scan(&hasActiveOrders); err != nil {
			fail(c, 500, "渠道状态检查失败")
			return
		}
		if hasActiveOrders {
			fail(c, http.StatusConflict, "该渠道仍有进行中的生成任务，暂不能修改连接配置")
			return
		}
	}
	result, err := tx.Exec(c, "UPDATE platform_channels SET name=COALESCE($1,name), channel_type=COALESCE($2,channel_type), protocol=COALESCE($3,protocol), base_url=COALESCE($4,base_url), api_key_encrypted=CASE WHEN $5='' THEN api_key_encrypted ELSE $5 END, models=COALESCE($6,models), capabilities=$7, model_capabilities=COALESCE($8,model_capabilities), priority=COALESCE($9,priority), weight=COALESCE($10,weight), enabled=COALESCE($11,enabled), updated_at=NOW() WHERE id=$12", request.Name, request.ChannelType, protocol, request.BaseURL, encrypted, request.Models, capabilities, request.ModelCapabilities, request.Priority, request.Weight, request.Enabled, c.Param("id"))
	if err != nil || result.RowsAffected() == 0 {
		fail(c, 404, "渠道不存在")
		return
	}
	var afterName, afterType, afterProtocol, afterBaseURL string
	var afterModels, afterCapabilities []string
	var afterModelCapabilitiesRaw []byte
	var afterPriority, afterWeight int
	var afterEnabled bool
	if err := tx.QueryRow(c, "SELECT name, channel_type, protocol, base_url, models, capabilities, model_capabilities, priority, weight, enabled FROM platform_channels WHERE id = $1", c.Param("id")).Scan(&afterName, &afterType, &afterProtocol, &afterBaseURL, &afterModels, &afterCapabilities, &afterModelCapabilitiesRaw, &afterPriority, &afterWeight, &afterEnabled); err != nil {
		fail(c, 500, "渠道读取失败")
		return
	}
	afterModelCapabilities := map[string][]string{}
	_ = json.Unmarshal(afterModelCapabilitiesRaw, &afterModelCapabilities)
	after := gin.H{"name": afterName, "channelType": afterType, "protocol": afterProtocol, "baseUrl": afterBaseURL, "models": afterModels, "capabilities": afterCapabilities, "modelCapabilities": afterModelCapabilities, "priority": afterPriority, "weight": afterWeight, "enabled": afterEnabled}
	if err := writeAdminAudit(c, tx, admin.ID, "channel.update", "platform_channel", c.Param("id"), map[string]any{"before": before, "after": after, "apiKeyChanged": encrypted != ""}); err != nil {
		fail(c, 500, "渠道日志创建失败")
		return
	}
	if err := tx.Commit(c); err != nil {
		fail(c, 500, "渠道更新失败")
		return
	}
	c.Status(http.StatusNoContent)
}

func (a *app) deleteAdminChannel(c *gin.Context) {
	admin, ok := a.requireAdmin(c)
	if !ok {
		return
	}
	tx, err := a.db.BeginTx(c, pgx.TxOptions{})
	if err != nil {
		fail(c, 500, "渠道删除失败")
		return
	}
	defer func() { _ = tx.Rollback(c) }()
	var hasActiveOrders bool
	if err := tx.QueryRow(c, "SELECT EXISTS (SELECT 1 FROM generation_orders WHERE channel_id=$1 AND status IN ('reserved','processing','submitted'))", c.Param("id")).Scan(&hasActiveOrders); err != nil {
		fail(c, 500, "渠道状态检查失败")
		return
	}
	if hasActiveOrders {
		fail(c, http.StatusConflict, "该渠道仍有进行中的生成任务，暂不能删除")
		return
	}
	var hasHistory bool
	if err := tx.QueryRow(c, "SELECT EXISTS (SELECT 1 FROM generation_orders WHERE channel_id=$1)", c.Param("id")).Scan(&hasHistory); err != nil {
		fail(c, 500, "渠道历史检查失败")
		return
	}
	if hasHistory {
		fail(c, http.StatusConflict, "该渠道已有历史生成订单，请停用而不要删除")
		return
	}
	var name, channelType, protocol, baseURL string
	var models, capabilities []string
	var priority, weight int
	var enabled bool
	if err := tx.QueryRow(c, "SELECT name, channel_type, protocol, base_url, models, capabilities, priority, weight, enabled FROM platform_channels WHERE id=$1", c.Param("id")).Scan(&name, &channelType, &protocol, &baseURL, &models, &capabilities, &priority, &weight, &enabled); err != nil {
		fail(c, 404, "渠道不存在")
		return
	}
	result, err := tx.Exec(c, "DELETE FROM platform_channels WHERE id=$1", c.Param("id"))
	if err != nil || result.RowsAffected() == 0 {
		fail(c, 404, "渠道不存在")
		return
	}
	before := map[string]any{"name": name, "channelType": channelType, "protocol": protocol, "baseUrl": baseURL, "models": models, "capabilities": capabilities, "priority": priority, "weight": weight, "enabled": enabled}
	if err := writeAdminAudit(c, tx, admin.ID, "channel.delete", "platform_channel", c.Param("id"), map[string]any{"before": before}); err != nil {
		fail(c, 500, "渠道日志创建失败")
		return
	}
	if err := tx.Commit(c); err != nil {
		fail(c, 500, "渠道删除失败")
		return
	}
	c.Status(http.StatusNoContent)
}

func (a *app) testAdminChannel(c *gin.Context) {
	if _, ok := a.requireAdmin(c); !ok {
		return
	}
	var channelType, protocol, baseURL, encrypted string
	if err := a.db.QueryRow(c, "SELECT channel_type, protocol, base_url, api_key_encrypted FROM platform_channels WHERE id = $1", c.Param("id")).Scan(&channelType, &protocol, &baseURL, &encrypted); err != nil {
		fail(c, http.StatusNotFound, "渠道不存在")
		return
	}
	definition, exists := findChannelType(channelType)
	if !exists || !definition.SupportsModelTest {
		fail(c, http.StatusBadRequest, "该渠道类型不支持无消耗模型测试")
		return
	}
	apiKey, err := a.decryptChannelKey(encrypted)
	if err != nil {
		fail(c, 500, "渠道密钥解密失败")
		return
	}
	req, err := http.NewRequestWithContext(c, http.MethodGet, strings.TrimRight(baseURL, "/")+"/models", nil)
	if err != nil {
		fail(c, 500, "渠道测试请求创建失败")
		return
	}
	if protocol == "gemini" {
		req.Header.Set("x-goog-api-key", apiKey)
	} else {
		req.Header.Set("Authorization", "Bearer "+apiKey)
	}
	started := time.Now()
	response, err := (&http.Client{Timeout: 15 * time.Second}).Do(req)
	if err != nil {
		failCode(c, http.StatusBadGateway, "CHANNEL_TEST_FAILED", "渠道连接失败")
		return
	}
	defer response.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(response.Body, 2<<20))
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		failCode(c, http.StatusBadGateway, "CHANNEL_TEST_FAILED", fmt.Sprintf("上游返回 %d：%s", response.StatusCode, strings.TrimSpace(string(body))))
		return
	}
	models := channelModelIDs(body, protocol)
	c.JSON(http.StatusOK, gin.H{"latencyMs": time.Since(started).Milliseconds(), "models": models})
}

func channelModelIDs(body []byte, protocol string) []string {
	var payload struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
		Models []struct {
			Name string `json:"name"`
		} `json:"models"`
	}
	if json.Unmarshal(body, &payload) != nil {
		return []string{}
	}
	items := make([]string, 0)
	if protocol == "gemini" {
		for _, item := range payload.Models {
			items = append(items, normalizeModelName(item.Name))
		}
	} else {
		for _, item := range payload.Data {
			items = append(items, normalizeModelName(item.ID))
		}
	}
	return uniqueStrings(items)
}

func validChannelBaseURL(value string) bool {
	parsed, err := url.Parse(strings.TrimSpace(value))
	return err == nil && (parsed.Scheme == "http" || parsed.Scheme == "https") && parsed.Host != "" && parsed.RawQuery == "" && parsed.Fragment == ""
}

func openAIBaseURLHasV1(value string) bool {
	parsed, err := url.Parse(strings.TrimRight(strings.TrimSpace(value), "/"))
	return err == nil && strings.HasSuffix(parsed.Path, "/v1")
}

func (a *app) encryptChannelKey(value string) (string, error) {
	block, err := aes.NewCipher(a.config.channelKey)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err = rand.Read(nonce); err != nil {
		return "", err
	}
	return base64.RawStdEncoding.EncodeToString(append(nonce, gcm.Seal(nil, nonce, []byte(value), nil)...)), nil
}

func (a *app) findPlatformChannel(ctx context.Context, model, capability string) (platformChannel, bool) {
	channels := a.findPlatformChannels(ctx, model, capability)
	if len(channels) == 0 {
		return platformChannel{}, false
	}
	return channels[0], true
}

func (a *app) findPlatformChannels(ctx context.Context, model, capability string) []platformChannel {
	candidates := make([]platformChannel, 0)
	seen := map[string]bool{}
	rows, err := a.db.Query(ctx, "SELECT id::text, name, channel_type, protocol, base_url, api_key_encrypted, models, capabilities, model_capabilities, priority, weight FROM platform_channels WHERE enabled=TRUE AND $1 = ANY(models)", model)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var channel platformChannel
			var encrypted string
			var raw []byte
			if rows.Scan(&channel.ID, &channel.Name, &channel.Type, &channel.Protocol, &channel.BaseURL, &encrypted, &channel.Models, &channel.Capabilities, &raw, &channel.Priority, &channel.Weight) != nil {
				continue
			}
			_ = json.Unmarshal(raw, &channel.ModelCapabilities)
			if !containsString(channel.ModelCapabilities[model], capability) {
				continue
			}
			key, decryptErr := a.decryptChannelKey(encrypted)
			if decryptErr != nil {
				continue
			}
			channel.APIKey = key
			seen[channel.ID] = true
			candidates = append(candidates, channel)
		}
	}
	for _, channel := range a.config.channels {
		if !seen[channel.ID] && containsString(channel.Models, model) && containsString(channel.ModelCapabilities[model], capability) {
			candidates = append(candidates, channel)
		}
	}
	return weightedChannelOrder(candidates)
}

func (a *app) findPlatformChannelByID(ctx context.Context, id string) (platformChannel, bool) {
	var channel platformChannel
	var encrypted string
	var raw []byte
	err := a.db.QueryRow(ctx, "SELECT id::text, name, channel_type, protocol, base_url, api_key_encrypted, models, capabilities, model_capabilities, priority, weight FROM platform_channels WHERE id::text=$1", id).Scan(&channel.ID, &channel.Name, &channel.Type, &channel.Protocol, &channel.BaseURL, &encrypted, &channel.Models, &channel.Capabilities, &raw, &channel.Priority, &channel.Weight)
	if err == nil {
		_ = json.Unmarshal(raw, &channel.ModelCapabilities)
		key, decryptErr := a.decryptChannelKey(encrypted)
		if decryptErr != nil {
			return platformChannel{}, false
		}
		channel.APIKey = key
		return channel, true
	}
	for _, channel := range a.config.channels {
		if channel.ID == id {
			return channel, true
		}
	}
	return platformChannel{}, false
}

func weightedChannelOrder(channels []platformChannel) []platformChannel {
	sort.SliceStable(channels, func(i, j int) bool { return channels[i].Priority > channels[j].Priority })
	result := make([]platformChannel, 0, len(channels))
	for start := 0; start < len(channels); {
		end := start + 1
		for end < len(channels) && channels[end].Priority == channels[start].Priority {
			end++
		}
		group := append([]platformChannel(nil), channels[start:end]...)
		for len(group) > 0 {
			total := 0
			for _, channel := range group {
				total += max(channel.Weight, 1)
			}
			pick := randv2.IntN(total)
			selected := 0
			for index, channel := range group {
				pick -= max(channel.Weight, 1)
				if pick < 0 {
					selected = index
					break
				}
			}
			result = append(result, group[selected])
			group = append(group[:selected], group[selected+1:]...)
		}
		start = end
	}
	return result
}

func containsString(values []string, target string) bool {
	for _, value := range values {
		if value == target {
			return true
		}
	}
	return false
}

func (a *app) decryptChannelKey(value string) (string, error) {
	raw, err := base64.RawStdEncoding.DecodeString(value)
	if err != nil {
		return "", err
	}
	block, err := aes.NewCipher(a.config.channelKey)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	if len(raw) < gcm.NonceSize() {
		return "", errors.New("invalid channel key")
	}
	plain, err := gcm.Open(nil, raw[:gcm.NonceSize()], raw[gcm.NonceSize():], nil)
	return string(plain), err
}
