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
	rows, err := a.db.Query(c, "SELECT protocol, models, model_capabilities FROM platform_channels WHERE enabled = TRUE AND protocol <> 'deepgram' ORDER BY priority DESC, weight DESC, created_at ASC")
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
		values := make([]string, 0, 5)
		for _, capability := range []string{"text", "video-analysis", "image", "video", "audio", "transcription"} {
			if modelCapabilities[model][capability] {
				values = append(values, capability)
			}
		}
		if modelCapabilities[model]["transcription"] {
			values = []string{"transcription"}
		}
		models = append(models, gin.H{"name": model, "protocol": modelProtocols[model], "capabilities": values})
	}
	c.JSON(http.StatusOK, gin.H{"items": items, "models": models, "services": a.deepgramServices(c)})
}

func (a *app) deepgramServices(ctx context.Context) []gin.H {
	rows, err := a.db.Query(ctx, "SELECT models, api_key_encrypted FROM platform_channels WHERE protocol='deepgram' AND enabled=TRUE ORDER BY priority DESC, created_at ASC")
	if err != nil {
		if strings.TrimSpace(a.config.deepgramKey) == "" {
			return nil
		}
		return []gin.H{{"name": "deepgram-" + strings.TrimSpace(a.config.deepgramModel), "capability": "transcription", "operation": "transcription", "configured": true}}
	}
	defer rows.Close()
	configured := map[string]bool{}
	for rows.Next() {
		var models []string
		var encrypted string
		if rows.Scan(&models, &encrypted) != nil {
			continue
		}
		key, decryptErr := a.decryptChannelKey(encrypted)
		if decryptErr != nil || strings.TrimSpace(key) == "" {
			continue
		}
		for _, model := range models {
			name := "deepgram-" + normalizeModelName(model)
			if name == "deepgram-" {
				continue
			}
			configured[name] = true
		}
	}
	names := make([]string, 0, len(configured))
	for name := range configured {
		names = append(names, name)
	}
	sort.Strings(names)
	services := make([]gin.H, 0, len(names))
	for _, name := range names {
		services = append(services, gin.H{"name": name, "capability": "transcription", "operation": "transcription", "configured": configured[name]})
	}
	if len(services) == 0 && strings.TrimSpace(a.config.deepgramKey) != "" {
		services = append(services, gin.H{"name": "deepgram-" + strings.TrimSpace(a.config.deepgramModel), "capability": "transcription", "operation": "transcription", "configured": true})
	}
	return services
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

func normalizeDeepgramSettings(values map[string]any) (map[string]any, bool) {
	language, _ := values["language"].(string)
	language = strings.ToLower(strings.TrimSpace(language))
	if language == "" {
		language = "zh"
	}
	if language != "zh" && language != "en" && language != "multi" {
		return nil, false
	}
	return map[string]any{"language": language}, true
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
	rows, err := a.db.Query(c, "SELECT id, name, channel_type, protocol, base_url, api_key_encrypted, models, capabilities, model_capabilities, settings, priority, weight, enabled, created_at, updated_at FROM platform_channels ORDER BY priority DESC, created_at DESC")
	if err != nil {
		fail(c, http.StatusInternalServerError, "渠道读取失败")
		return
	}
	defer rows.Close()
	items := make([]gin.H, 0)
	for rows.Next() {
		var id, name, channelType, protocol, baseURL string
		var encryptedKey string
		var models, capabilities []string
		var raw []byte
		var settings []byte
		var priority, weight int
		var enabled bool
		var createdAt, updatedAt time.Time
		if rows.Scan(&id, &name, &channelType, &protocol, &baseURL, &encryptedKey, &models, &capabilities, &raw, &settings, &priority, &weight, &enabled, &createdAt, &updatedAt) != nil {
			continue
		}
		keyStatus := "可用"
		if _, decryptErr := a.decryptChannelKey(encryptedKey); decryptErr != nil {
			keyStatus = "不可用"
		}
		modelCapabilities := map[string][]string{}
		_ = json.Unmarshal(raw, &modelCapabilities)
		channelSettings := map[string]any{}
		_ = json.Unmarshal(settings, &channelSettings)
		items = append(items, gin.H{"id": id, "name": name, "channelType": channelType, "protocol": protocol, "baseUrl": baseURL, "models": models, "capabilities": capabilities, "modelCapabilities": modelCapabilities, "settings": channelSettings, "priority": priority, "weight": weight, "enabled": enabled, "keyStatus": keyStatus, "createdAt": createdAt, "updatedAt": updatedAt})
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
		Settings          map[string]any      `json:"settings"`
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
	if request.ModelCapabilities == nil && typeDefinition.Protocol != "deepgram" {
		fail(c, http.StatusBadRequest, "请为每个模型设置实际能力")
		return
	}
	if typeDefinition.Protocol == "deepgram" {
		request.Models = uniqueStrings(request.Models)
		if len(request.Models) == 0 {
			request.Models = []string{"nova-3"}
		}
		if len(request.Models) != 1 {
			fail(c, http.StatusBadRequest, "Deepgram 每个渠道只能配置一个转写模型")
			return
		}
		request.ModelCapabilities = map[string][]string{}
		for _, model := range request.Models {
			request.ModelCapabilities[model] = []string{"transcription"}
		}
	}
	modelCapabilities, modelCapabilitiesValid := normalizeModelCapabilities(request.Models, request.ModelCapabilities, typeDefinition.Capabilities)
	if !modelCapabilitiesValid {
		fail(c, http.StatusBadRequest, "请为每个模型至少选择一项可用能力")
		return
	}
	request.ModelCapabilities = modelCapabilities
	capabilities := deriveChannelCapabilities(modelCapabilities, typeDefinition.Capabilities)
	if strings.TrimSpace(request.Name) == "" || !validChannelBaseURL(request.BaseURL) || (typeDefinition.Protocol != "deepgram" && strings.TrimSpace(request.APIKey) == "") || len(request.Models) == 0 || request.Priority < 0 || request.Priority > 1000 || request.Weight < 1 || request.Weight > 1000 {
		fail(c, http.StatusBadRequest, "请填写完整渠道信息")
		return
	}
	enabled := true
	if request.Enabled != nil {
		enabled = *request.Enabled
	}
	if typeDefinition.Protocol == "deepgram" && strings.TrimSpace(request.APIKey) == "" {
		enabled = false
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
	settings := request.Settings
	if settings == nil {
		settings = map[string]any{}
	}
	if typeDefinition.Protocol == "deepgram" {
		var valid bool
		settings, valid = normalizeDeepgramSettings(settings)
		if !valid {
			fail(c, http.StatusBadRequest, "Deepgram 转写语言无效")
			return
		}
		if enabled {
			var modelConflict bool
			if err := tx.QueryRow(c, "SELECT EXISTS (SELECT 1 FROM platform_channels WHERE id<>$1 AND enabled=TRUE AND protocol='deepgram' AND NOT (cardinality(models)=1 AND models[1]=$2))", id, request.Models[0]).Scan(&modelConflict); err != nil {
				fail(c, http.StatusInternalServerError, "Deepgram 模型检查失败")
				return
			}
			if modelConflict {
				fail(c, http.StatusConflict, "启用的 Deepgram 渠道必须使用同一个转写模型")
				return
			}
		}
	}
	_, err = tx.Exec(c, "INSERT INTO platform_channels (id, name, channel_type, protocol, base_url, api_key_encrypted, models, capabilities, model_capabilities, settings, priority, weight, enabled) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)", id, strings.TrimSpace(request.Name), request.ChannelType, typeDefinition.Protocol, strings.TrimRight(strings.TrimSpace(request.BaseURL), "/"), encrypted, request.Models, capabilities, request.ModelCapabilities, settings, request.Priority, request.Weight, enabled)
	if err != nil {
		fail(c, http.StatusInternalServerError, "渠道创建失败")
		return
	}
	if err := writeAdminAudit(c, tx, admin.ID, "channel.create", "platform_channel", id, map[string]any{"name": strings.TrimSpace(request.Name), "channelType": request.ChannelType, "protocol": typeDefinition.Protocol, "baseUrl": strings.TrimRight(strings.TrimSpace(request.BaseURL), "/"), "models": request.Models, "capabilities": capabilities, "settings": settings, "priority": request.Priority, "weight": request.Weight, "enabled": enabled}); err != nil {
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
		Settings          *map[string]any      `json:"settings"`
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
	}
	if request.Priority != nil && (*request.Priority < 0 || *request.Priority > 1000) {
		fail(c, 400, "优先级需在 0-1000 之间")
		return
	}
	if request.Weight != nil && (*request.Weight < 1 || *request.Weight > 1000) {
		fail(c, 400, "权重需在 1-1000 之间")
		return
	}
	var currentName, currentType, currentProtocol, currentBaseURL, currentEncryptedKey string
	var currentModels, currentCapabilities []string
	var currentModelCapabilitiesRaw, currentSettingsRaw []byte
	var currentPriority, currentWeight int
	var currentEnabled bool
	if err := a.db.QueryRow(c, "SELECT name, channel_type, protocol, base_url, api_key_encrypted, models, capabilities, model_capabilities, settings, priority, weight, enabled FROM platform_channels WHERE id = $1", c.Param("id")).Scan(&currentName, &currentType, &currentProtocol, &currentBaseURL, &currentEncryptedKey, &currentModels, &currentCapabilities, &currentModelCapabilitiesRaw, &currentSettingsRaw, &currentPriority, &currentWeight, &currentEnabled); err != nil {
		fail(c, 404, "渠道不存在")
		return
	}
	currentModelCapabilities := map[string][]string{}
	_ = json.Unmarshal(currentModelCapabilitiesRaw, &currentModelCapabilities)
	currentSettings := map[string]any{}
	_ = json.Unmarshal(currentSettingsRaw, &currentSettings)
	before := gin.H{"name": currentName, "channelType": currentType, "protocol": currentProtocol, "baseUrl": currentBaseURL, "models": currentModels, "capabilities": currentCapabilities, "modelCapabilities": currentModelCapabilities, "settings": currentSettings, "priority": currentPriority, "weight": currentWeight, "enabled": currentEnabled}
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
	if definition.Protocol == "deepgram" && len(effectiveModels) != 1 {
		fail(c, http.StatusBadRequest, "Deepgram 每个渠道只能配置一个转写模型")
		return
	}
	effectiveModelCapabilities := currentModelCapabilities
	if request.ModelCapabilities != nil {
		effectiveModelCapabilities = *request.ModelCapabilities
	}
	var capabilities []string
	if definition.Protocol == "deepgram" {
		effectiveModelCapabilities = map[string][]string{}
		for _, model := range effectiveModels {
			effectiveModelCapabilities[model] = []string{"transcription"}
		}
	}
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
	}
	connectionChanged := request.ChannelType != nil && *request.ChannelType != currentType || request.BaseURL != nil && *request.BaseURL != currentBaseURL || request.Settings != nil || encrypted != ""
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
	settings := currentSettings
	if request.Settings != nil {
		settings = *request.Settings
	}
	if definition.Protocol == "deepgram" {
		var valid bool
		settings, valid = normalizeDeepgramSettings(settings)
		if !valid {
			fail(c, http.StatusBadRequest, "Deepgram 转写语言无效")
			return
		}
		if request.Enabled != nil && *request.Enabled && encrypted == "" {
			key, decryptErr := a.decryptChannelKey(currentEncryptedKey)
			if decryptErr != nil || strings.TrimSpace(key) == "" {
				fail(c, http.StatusBadRequest, "请先填写 Deepgram API Key 再启用渠道")
				return
			}
		}
		effectiveEnabled := currentEnabled
		if request.Enabled != nil {
			effectiveEnabled = *request.Enabled
		}
		if effectiveEnabled {
			var modelConflict bool
			if err := tx.QueryRow(c, "SELECT EXISTS (SELECT 1 FROM platform_channels WHERE id<>$1 AND enabled=TRUE AND protocol='deepgram' AND NOT (cardinality(models)=1 AND models[1]=$2))", c.Param("id"), effectiveModels[0]).Scan(&modelConflict); err != nil {
				fail(c, http.StatusInternalServerError, "Deepgram 模型检查失败")
				return
			}
			if modelConflict {
				fail(c, http.StatusConflict, "启用的 Deepgram 渠道必须使用同一个转写模型")
				return
			}
		}
	}
	result, err := tx.Exec(c, "UPDATE platform_channels SET name=COALESCE($1,name), channel_type=COALESCE($2,channel_type), protocol=COALESCE($3,protocol), base_url=COALESCE($4,base_url), api_key_encrypted=CASE WHEN $5='' THEN api_key_encrypted ELSE $5 END, models=COALESCE($6,models), capabilities=$7, model_capabilities=COALESCE($8,model_capabilities), settings=$9, priority=COALESCE($10,priority), weight=COALESCE($11,weight), enabled=COALESCE($12,enabled), updated_at=NOW() WHERE id=$13", request.Name, request.ChannelType, protocol, request.BaseURL, encrypted, request.Models, capabilities, request.ModelCapabilities, settings, request.Priority, request.Weight, request.Enabled, c.Param("id"))
	if err != nil || result.RowsAffected() == 0 {
		fail(c, 404, "渠道不存在")
		return
	}
	var afterName, afterType, afterProtocol, afterBaseURL string
	var afterModels, afterCapabilities []string
	var afterModelCapabilitiesRaw, afterSettingsRaw []byte
	var afterPriority, afterWeight int
	var afterEnabled bool
	if err := tx.QueryRow(c, "SELECT name, channel_type, protocol, base_url, models, capabilities, model_capabilities, settings, priority, weight, enabled FROM platform_channels WHERE id = $1", c.Param("id")).Scan(&afterName, &afterType, &afterProtocol, &afterBaseURL, &afterModels, &afterCapabilities, &afterModelCapabilitiesRaw, &afterSettingsRaw, &afterPriority, &afterWeight, &afterEnabled); err != nil {
		fail(c, 500, "渠道读取失败")
		return
	}
	afterModelCapabilities := map[string][]string{}
	_ = json.Unmarshal(afterModelCapabilitiesRaw, &afterModelCapabilities)
	afterSettings := map[string]any{}
	_ = json.Unmarshal(afterSettingsRaw, &afterSettings)
	after := gin.H{"name": afterName, "channelType": afterType, "protocol": afterProtocol, "baseUrl": afterBaseURL, "models": afterModels, "capabilities": afterCapabilities, "modelCapabilities": afterModelCapabilities, "settings": afterSettings, "priority": afterPriority, "weight": afterWeight, "enabled": afterEnabled}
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
	channels := a.findPlatformChannels(ctx, model, capability, "")
	if len(channels) == 0 {
		return platformChannel{}, false
	}
	return channels[0], true
}

func (a *app) findPlatformChannels(ctx context.Context, model, capability, protocol string) []platformChannel {
	candidates := make([]platformChannel, 0)
	seen := map[string]bool{}
	rows, err := a.db.Query(ctx, "SELECT id::text, name, channel_type, protocol, base_url, api_key_encrypted, models, capabilities, model_capabilities, settings, priority, weight FROM platform_channels WHERE enabled=TRUE AND protocol<>'deepgram' AND $1 = ANY(models)", model)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var channel platformChannel
			var encrypted string
			var raw, settings []byte
			if rows.Scan(&channel.ID, &channel.Name, &channel.Type, &channel.Protocol, &channel.BaseURL, &encrypted, &channel.Models, &channel.Capabilities, &raw, &settings, &channel.Priority, &channel.Weight) != nil {
				continue
			}
			if protocol != "" && channel.Protocol != protocol {
				continue
			}
			_ = json.Unmarshal(raw, &channel.ModelCapabilities)
			_ = json.Unmarshal(settings, &channel.Settings)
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
		if !seen[channel.ID] && (protocol == "" || channel.Protocol == protocol) && containsString(channel.Models, model) && containsString(channel.ModelCapabilities[model], capability) {
			candidates = append(candidates, channel)
		}
	}
	return weightedChannelOrder(candidates)
}

func (a *app) findPlatformChannelByID(ctx context.Context, id string) (platformChannel, bool) {
	var channel platformChannel
	var encrypted string
	var raw, settings []byte
	err := a.db.QueryRow(ctx, "SELECT id::text, name, channel_type, protocol, base_url, api_key_encrypted, models, capabilities, model_capabilities, settings, priority, weight FROM platform_channels WHERE id::text=$1", id).Scan(&channel.ID, &channel.Name, &channel.Type, &channel.Protocol, &channel.BaseURL, &encrypted, &channel.Models, &channel.Capabilities, &raw, &settings, &channel.Priority, &channel.Weight)
	if err == nil {
		_ = json.Unmarshal(raw, &channel.ModelCapabilities)
		_ = json.Unmarshal(settings, &channel.Settings)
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

func (a *app) ensureDefaultDeepgramChannel(ctx context.Context) error {
	model := normalizeModelName(a.config.deepgramModel)
	if model == "" {
		model = "nova-3"
	}
	settings, valid := normalizeDeepgramSettings(map[string]any{"language": a.config.deepgramLanguage})
	if !valid {
		settings = map[string]any{"language": "zh"}
	}
	rows, err := a.db.Query(ctx, "SELECT id::text, base_url, api_key_encrypted, models, settings FROM platform_channels WHERE channel_type='deepgram'")
	if err != nil {
		return err
	}
	defer rows.Close()
	seen := false
	for rows.Next() {
		seen = true
		var id, baseURL, encrypted string
		var models []string
		var rawSettings []byte
		if rows.Scan(&id, &baseURL, &encrypted, &models, &rawSettings) != nil {
			continue
		}
		updatedBaseURL := strings.TrimSpace(baseURL)
		if updatedBaseURL == "" {
			updatedBaseURL = "https://api.deepgram.com/v1"
		} else if !strings.Contains(updatedBaseURL, "/v1") {
			updatedBaseURL = strings.TrimRight(updatedBaseURL, "/") + "/v1"
		}
		updatedModels := append([]string(nil), models...)
		if len(updatedModels) != 1 || strings.TrimSpace(updatedModels[0]) == "" {
			updatedModels = []string{model}
		}
		mergedSettings := map[string]any{}
		_ = json.Unmarshal(rawSettings, &mergedSettings)
		for key, value := range settings {
			if mergedSettings[key] == nil || mergedSettings[key] == "" {
				mergedSettings[key] = value
			}
		}
		encodedSettings, _ := json.Marshal(mergedSettings)
		keyValue, decryptErr := a.decryptChannelKey(encrypted)
		if decryptErr != nil {
			keyValue = ""
		}
		if strings.TrimSpace(keyValue) == "" && strings.TrimSpace(a.config.deepgramKey) != "" {
			keyValue = strings.TrimSpace(a.config.deepgramKey)
		}
		updatedEncrypted := encrypted
		if keyValue != "" {
			updatedEncrypted, err = a.encryptChannelKey(keyValue)
			if err != nil {
				return err
			}
		}
		if _, err = a.db.Exec(ctx, `UPDATE platform_channels
			SET name='Deepgram 语音转写', protocol='deepgram', base_url=$2, api_key_encrypted=$3, models=$4, capabilities=ARRAY['transcription']::text[], model_capabilities=$5, settings=$6, enabled=COALESCE(enabled, FALSE)
			WHERE id::text=$1`, id, updatedBaseURL, updatedEncrypted, updatedModels, map[string][]string{updatedModels[0]: {"transcription"}}, encodedSettings); err != nil {
			return err
		}
	}
	if seen {
		return rows.Err()
	}
	key := strings.TrimSpace(a.config.deepgramKey)
	encrypted, err := a.encryptChannelKey(key)
	if err != nil {
		return err
	}
	_, err = a.db.Exec(ctx, `INSERT INTO platform_channels
		(id, name, channel_type, protocol, base_url, api_key_encrypted, models, capabilities, model_capabilities, settings, priority, weight, enabled)
		VALUES ($1,'Deepgram 语音转写','deepgram','deepgram','https://api.deepgram.com/v1',$2,$3,ARRAY['transcription']::text[],$4,$5,0,1,$6)
		ON CONFLICT (id) DO NOTHING`, deepgramChannelID, encrypted, []string{model}, map[string][]string{model: {"transcription"}}, settings, key != "")
	return err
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
