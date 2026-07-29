package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
)

func (a *app) requireAdmin(c *gin.Context) (user, bool) {
	found, ok := a.currentUser(c)
	if !ok {
		fail(c, http.StatusUnauthorized, "请先登录")
		return user{}, false
	}
	if found.Role != "admin" {
		fail(c, http.StatusForbidden, "仅管理员可操作")
		return user{}, false
	}
	return found, true
}

func (a *app) listPricingRules(c *gin.Context) {
	if _, ok := a.requireAdmin(c); !ok {
		return
	}
	rows, err := a.db.Query(c, "SELECT id, capability, model, operation, priority, billing_mode, credits, unit_credits, conditions, enabled, remark, created_at, updated_at FROM pricing_rules ORDER BY capability, model, operation, priority DESC")
	if err != nil {
		fail(c, http.StatusInternalServerError, "计费规则读取失败")
		return
	}
	defer rows.Close()
	items := make([]gin.H, 0)
	for rows.Next() {
		var id, capability, model, operation, billingMode, remark string
		var priority int
		var credits, unitCredits int64
		var conditions []byte
		var enabled bool
		var createdAt, updatedAt time.Time
		if err := rows.Scan(&id, &capability, &model, &operation, &priority, &billingMode, &credits, &unitCredits, &conditions, &enabled, &remark, &createdAt, &updatedAt); err != nil {
			fail(c, http.StatusInternalServerError, "计费规则读取失败")
			return
		}
		var conditionValue map[string]any
		_ = json.Unmarshal(conditions, &conditionValue)
		items = append(items, gin.H{"id": id, "capability": capability, "model": model, "operation": operation, "priority": priority, "billingMode": billingMode, "credits": credits, "unitCredits": unitCredits, "conditions": conditionValue, "enabled": enabled, "remark": remark, "createdAt": createdAt, "updatedAt": updatedAt})
	}
	c.JSON(http.StatusOK, gin.H{"items": items})
}

func (a *app) createPricingRule(c *gin.Context) {
	admin, ok := a.requireAdmin(c)
	if !ok {
		return
	}
	var request struct {
		Capability  string         `json:"capability"`
		Model       string         `json:"model"`
		Credits     int64          `json:"credits"`
		Operation   string         `json:"operation"`
		BillingMode string         `json:"billingMode"`
		UnitCredits int64          `json:"unitCredits"`
		Priority    int            `json:"priority"`
		Conditions  map[string]any `json:"conditions"`
		Enabled     *bool          `json:"enabled"`
		Remark      string         `json:"remark"`
	}
	if err := c.ShouldBindJSON(&request); err != nil {
		fail(c, http.StatusBadRequest, "请求格式不正确")
		return
	}
	request.Capability = strings.TrimSpace(request.Capability)
	request.Model = strings.TrimSpace(request.Model)
	request.Remark = strings.TrimSpace(request.Remark)
	if request.Operation == "" {
		request.Operation = "generate"
	}
	if request.BillingMode == "" {
		request.BillingMode = "fixed"
	}
	if request.Capability == "image" {
		request.BillingMode = "per_item"
		request.Credits = 0
	}
	if request.Capability == "video" {
		if err := normalizeVideoPricingTiers(request.Conditions); err != nil {
			fail(c, http.StatusBadRequest, "视频价格组合无效，组合不可重复且每项都必须填写点数")
			return
		}
	}
	if !validCapability(request.Capability) || request.Model == "" || len(request.Model) > 128 || !validBillingMode(request.BillingMode) || request.Priority < 0 || request.Priority > 1000 || request.Credits < 0 || request.UnitCredits < 0 || request.Credits+request.UnitCredits < 1 || request.Credits > 1_000_000 || request.UnitCredits > 1_000_000 || len(request.Remark) > 500 {
		fail(c, http.StatusBadRequest, "请填写有效的能力、模型、单次消耗和备注")
		return
	}
	if request.Model != "*" {
		if _, exists := a.findPlatformChannel(c, request.Model, request.Capability); !exists {
			fail(c, http.StatusBadRequest, "该模型未在启用渠道中提供当前能力")
			return
		}
	}
	id, err := randomUUID()
	if err != nil {
		fail(c, http.StatusInternalServerError, "计费规则创建失败")
		return
	}
	enabled := true
	if request.Enabled != nil {
		enabled = *request.Enabled
	}
	tx, err := a.db.BeginTx(c, pgx.TxOptions{})
	if err != nil {
		fail(c, 500, "计费规则创建失败")
		return
	}
	defer func() { _ = tx.Rollback(c) }()
	if _, err := tx.Exec(c, "INSERT INTO pricing_rules (id, capability, model, operation, priority, billing_mode, credits, unit_credits, conditions, enabled, remark) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)", id, request.Capability, request.Model, request.Operation, request.Priority, request.BillingMode, request.Credits, request.UnitCredits, request.Conditions, enabled, request.Remark); err != nil {
		if isUniqueViolation(err) {
			fail(c, http.StatusConflict, "该能力和模型的规则已存在")
			return
		}
		fail(c, http.StatusInternalServerError, "计费规则创建失败")
		return
	}
	if err := writeAdminAudit(c, tx, admin.ID, "pricing.create", "pricing_rule", id, map[string]any{"capability": request.Capability, "model": request.Model, "operation": request.Operation, "priority": request.Priority, "billingMode": request.BillingMode, "credits": request.Credits, "unitCredits": request.UnitCredits, "conditions": request.Conditions, "enabled": enabled}); err != nil {
		fail(c, 500, "计费日志创建失败")
		return
	}
	if err := tx.Commit(c); err != nil {
		fail(c, 500, "计费规则创建失败")
		return
	}
	c.JSON(http.StatusCreated, gin.H{"id": id})
}

func (a *app) updatePricingRule(c *gin.Context) {
	admin, ok := a.requireAdmin(c)
	if !ok {
		return
	}
	var request struct {
		Credits     *int64          `json:"credits"`
		UnitCredits *int64          `json:"unitCredits"`
		Priority    *int            `json:"priority"`
		BillingMode *string         `json:"billingMode"`
		Conditions  *map[string]any `json:"conditions"`
		Enabled     *bool           `json:"enabled"`
		Remark      *string         `json:"remark"`
	}
	if err := c.ShouldBindJSON(&request); err != nil || (request.Credits == nil && request.UnitCredits == nil && request.Priority == nil && request.BillingMode == nil && request.Conditions == nil && request.Enabled == nil && request.Remark == nil) {
		fail(c, http.StatusBadRequest, "请至少修改一项规则")
		return
	}
	if request.Credits != nil && (*request.Credits < 0 || *request.Credits > 1_000_000) {
		fail(c, http.StatusBadRequest, "基础点数需在 0-1000000 点之间")
		return
	}
	if request.UnitCredits != nil && (*request.UnitCredits < 0 || *request.UnitCredits > 1_000_000) {
		fail(c, http.StatusBadRequest, "单位点数需在 0-1000000 点之间")
		return
	}
	if request.Priority != nil && (*request.Priority < 0 || *request.Priority > 1000) {
		fail(c, http.StatusBadRequest, "优先级需在 0-1000 之间")
		return
	}
	if request.BillingMode != nil && !validBillingMode(*request.BillingMode) {
		fail(c, http.StatusBadRequest, "计费方式无效")
		return
	}
	if request.Remark != nil && len(strings.TrimSpace(*request.Remark)) > 500 {
		fail(c, http.StatusBadRequest, "备注不能超过 500 个字符")
		return
	}
	tx, err := a.db.BeginTx(c, pgx.TxOptions{})
	if err != nil {
		fail(c, 500, "计费规则更新失败")
		return
	}
	defer func() { _ = tx.Rollback(c) }()
	var capability, model, operation, currentBillingMode, currentRemark string
	var currentCredits, currentUnitCredits int64
	var currentPriority int
	var currentEnabled bool
	var currentConditions json.RawMessage
	if err := tx.QueryRow(c, "SELECT capability, model, operation, billing_mode, credits, unit_credits, priority, conditions, enabled, remark FROM pricing_rules WHERE id = $1 FOR UPDATE", c.Param("id")).Scan(&capability, &model, &operation, &currentBillingMode, &currentCredits, &currentUnitCredits, &currentPriority, &currentConditions, &currentEnabled, &currentRemark); err != nil {
		fail(c, http.StatusNotFound, "计费规则不存在")
		return
	}
	before := gin.H{"capability": capability, "model": model, "operation": operation, "billingMode": currentBillingMode, "credits": currentCredits, "unitCredits": currentUnitCredits, "priority": currentPriority, "conditions": currentConditions, "enabled": currentEnabled, "remark": currentRemark}
	if capability == "video" && request.Conditions != nil {
		if err := normalizeVideoPricingTiers(*request.Conditions); err != nil {
			fail(c, http.StatusBadRequest, "视频价格组合无效，组合不可重复且每项都必须填写点数")
			return
		}
	}
	if capability == "image" {
		zero := int64(0)
		mode := "per_item"
		request.Credits = &zero
		request.BillingMode = &mode
	}
	result, err := tx.Exec(c, "UPDATE pricing_rules SET credits = COALESCE($1, credits), unit_credits = COALESCE($2, unit_credits), priority = COALESCE($3, priority), billing_mode = COALESCE($4, billing_mode), conditions = COALESCE($5, conditions), enabled = COALESCE($6, enabled), remark = COALESCE($7, remark), updated_at = NOW() WHERE id = $8", request.Credits, request.UnitCredits, request.Priority, request.BillingMode, request.Conditions, request.Enabled, request.Remark, c.Param("id"))
	if err != nil {
		fail(c, http.StatusInternalServerError, "计费规则更新失败")
		return
	}
	if result.RowsAffected() == 0 {
		fail(c, http.StatusNotFound, "计费规则不存在")
		return
	}
	var afterBillingMode, afterRemark string
	var afterCredits, afterUnitCredits int64
	var afterPriority int
	var afterEnabled bool
	var afterConditions json.RawMessage
	if err := tx.QueryRow(c, "SELECT billing_mode, credits, unit_credits, priority, conditions, enabled, remark FROM pricing_rules WHERE id = $1", c.Param("id")).Scan(&afterBillingMode, &afterCredits, &afterUnitCredits, &afterPriority, &afterConditions, &afterEnabled, &afterRemark); err != nil {
		fail(c, http.StatusInternalServerError, "计费规则读取失败")
		return
	}
	after := gin.H{"capability": capability, "model": model, "operation": operation, "billingMode": afterBillingMode, "credits": afterCredits, "unitCredits": afterUnitCredits, "priority": afterPriority, "conditions": afterConditions, "enabled": afterEnabled, "remark": afterRemark}
	if err := writeAdminAudit(c, tx, admin.ID, "pricing.update", "pricing_rule", c.Param("id"), map[string]any{"before": before, "after": after}); err != nil {
		fail(c, 500, "计费日志创建失败")
		return
	}
	if err := tx.Commit(c); err != nil {
		fail(c, 500, "计费规则更新失败")
		return
	}
	c.Status(http.StatusNoContent)
}

func (a *app) deletePricingRule(c *gin.Context) {
	admin, ok := a.requireAdmin(c)
	if !ok {
		return
	}
	tx, err := a.db.BeginTx(c, pgx.TxOptions{})
	if err != nil {
		fail(c, http.StatusInternalServerError, "计费规则删除失败")
		return
	}
	defer func() { _ = tx.Rollback(c) }()
	var capability, model, operation string
	if err := tx.QueryRow(c, "SELECT capability, model, operation FROM pricing_rules WHERE id = $1 FOR UPDATE", c.Param("id")).Scan(&capability, &model, &operation); err != nil {
		fail(c, http.StatusNotFound, "计费规则不存在")
		return
	}
	if _, err := tx.Exec(c, "DELETE FROM pricing_rules WHERE id = $1", c.Param("id")); err != nil {
		fail(c, http.StatusInternalServerError, "计费规则删除失败")
		return
	}
	if err := writeAdminAudit(c, tx, admin.ID, "pricing.delete", "pricing_rule", c.Param("id"), map[string]any{"capability": capability, "model": model, "operation": operation}); err != nil {
		fail(c, http.StatusInternalServerError, "计费规则日志创建失败")
		return
	}
	if err := tx.Commit(c); err != nil {
		fail(c, http.StatusInternalServerError, "计费规则删除失败")
		return
	}
	c.Status(http.StatusNoContent)
}

func validCapability(value string) bool {
	return value == "image" || value == "video" || value == "audio" || value == "text"
}

func validBillingMode(value string) bool {
	return value == "fixed" || value == "per_item" || value == "per_second" || value == "per_1k_chars" || value == "per_1k_tokens"
}
