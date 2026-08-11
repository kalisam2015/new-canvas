package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
)

var imageFeatureNames = map[string]string{
	"image.normal":                  "普通生图",
	"image.competitor":              "竞品复刻",
	"image.detail":                  "详情图生成",
	"text.generate":                 "文本生成",
	"text.reverse_prompt":           "反推提示词",
	"audio.generate":                "音频生成",
	"video.generate":                "视频生成",
	"video.storyboard.deepgram_off": "反推视频分镜（不启用口播校准）",
	"video.storyboard.deepgram_on":  "反推视频分镜（启用口播校准）",
}

func validImageFeature(value string) bool {
	_, ok := imageFeatureNames[value]
	return ok
}

func (a *app) listImageFeaturePricing(c *gin.Context) {
	if _, ok := a.requireAdmin(c); !ok {
		return
	}
	rows, err := a.db.Query(c, "SELECT feature_code, COALESCE(NULLIF(name, ''), feature_code), unit_credits, enabled, remark, billing_mode, deepgram_enabled FROM image_feature_pricing_rules ORDER BY feature_code")
	if err != nil {
		fail(c, http.StatusInternalServerError, "读取生图功能价格失败")
		return
	}
	defer rows.Close()
	items := []gin.H{}
	for rows.Next() {
		var code, remark, billingMode string
		var deepgramEnabled *bool
		var credits int64
		var enabled bool
		var name string
		if rows.Scan(&code, &name, &credits, &enabled, &remark, &billingMode, &deepgramEnabled) != nil {
			fail(c, http.StatusInternalServerError, "读取生图功能价格失败")
			return
		}
		items = append(items, gin.H{"featureCode": code, "name": name, "unitCredits": displayCredit(credits), "enabled": enabled, "remark": remark, "billingMode": billingMode, "deepgramEnabled": deepgramEnabled})
	}
	c.JSON(http.StatusOK, gin.H{"items": items})
}

func (a *app) updateImageFeaturePricing(c *gin.Context) {
	admin, ok := a.requireAdmin(c)
	if !ok {
		return
	}
	code := strings.TrimSpace(c.Param("feature"))
	if !validImageFeature(code) {
		fail(c, http.StatusBadRequest, "生图功能无效")
		return
	}
	var request struct {
		UnitCredits     float64 `json:"unitCredits"`
		Enabled         *bool   `json:"enabled"`
		Remark          string  `json:"remark"`
		BillingMode     string  `json:"billingMode"`
		DeepgramEnabled *bool   `json:"deepgramEnabled"`
	}
	if c.ShouldBindJSON(&request) != nil {
		fail(c, http.StatusBadRequest, "请求格式不正确")
		return
	}
	credits, valid := parseCredit(request.UnitCredits)
	if !valid || credits < 1 || credits > 10_000_000 || len([]rune(strings.TrimSpace(request.Remark))) > 500 || (request.BillingMode != "" && request.BillingMode != "fixed" && request.BillingMode != "per_second" && request.BillingMode != "per_item") {
		fail(c, http.StatusBadRequest, "请填写有效的功能单价和备注")
		return
	}
	enabled := true
	if request.Enabled != nil {
		enabled = *request.Enabled
	}
	tx, err := a.db.BeginTx(c, pgx.TxOptions{})
	if err != nil {
		fail(c, http.StatusInternalServerError, "保存生图功能价格失败")
		return
	}
	defer func() { _ = tx.Rollback(c) }()
	var beforeCredits int64
	var beforeEnabled bool
	var beforeRemark, beforeBillingMode string
	var beforeDeepgram *bool
	if err = tx.QueryRow(c, "SELECT unit_credits, enabled, remark, billing_mode, deepgram_enabled FROM image_feature_pricing_rules WHERE feature_code=$1 FOR UPDATE", code).Scan(&beforeCredits, &beforeEnabled, &beforeRemark, &beforeBillingMode, &beforeDeepgram); err != nil {
		fail(c, http.StatusNotFound, "生图功能价格不存在")
		return
	}
	billingMode := request.BillingMode
	if billingMode == "" {
		billingMode = beforeBillingMode
	}
	deepgramEnabled := beforeDeepgram
	if request.DeepgramEnabled != nil {
		deepgramEnabled = request.DeepgramEnabled
	}
	if _, err = tx.Exec(c, "UPDATE image_feature_pricing_rules SET unit_credits=$1, enabled=$2, remark=$3, billing_mode=$4, deepgram_enabled=$5, updated_at=NOW() WHERE feature_code=$6", credits, enabled, strings.TrimSpace(request.Remark), billingMode, deepgramEnabled, code); err != nil {
		fail(c, http.StatusInternalServerError, "保存生图功能价格失败")
		return
	}
	if err = writeAdminAudit(c, tx, admin.ID, "image_feature_pricing.update", "image_feature_pricing", code, gin.H{"before": gin.H{"unitCredits": displayCredit(beforeCredits), "enabled": beforeEnabled, "remark": beforeRemark, "billingMode": beforeBillingMode, "deepgramEnabled": beforeDeepgram}, "after": gin.H{"unitCredits": displayCredit(credits), "enabled": enabled, "remark": strings.TrimSpace(request.Remark), "billingMode": billingMode, "deepgramEnabled": deepgramEnabled}}); err != nil {
		fail(c, http.StatusInternalServerError, "保存审计日志失败")
		return
	}
	if err = tx.Commit(c); err != nil {
		fail(c, http.StatusInternalServerError, "保存生图功能价格失败")
		return
	}
	c.Status(http.StatusNoContent)
}

func (a *app) createImageFeaturePricing(c *gin.Context) {
	admin, ok := a.requireAdmin(c)
	if !ok {
		return
	}
	var request struct {
		FeatureCode     string  `json:"featureCode"`
		Type            string  `json:"type"`
		Name            string  `json:"name"`
		UnitCredits     float64 `json:"unitCredits"`
		Enabled         *bool   `json:"enabled"`
		Remark          string  `json:"remark"`
		BillingMode     string  `json:"billingMode"`
		DeepgramEnabled *bool   `json:"deepgramEnabled"`
	}
	if c.ShouldBindJSON(&request) != nil {
		fail(c, http.StatusBadRequest, "请求格式不正确")
		return
	}
	request.Type = strings.TrimSpace(request.Type)
	request.FeatureCode = strings.TrimSpace(request.FeatureCode)
	request.Name = strings.TrimSpace(request.Name)
	credits, valid := parseCredit(request.UnitCredits)
	if (request.Type != "image" && request.Type != "video" && request.Type != "text" && request.Type != "audio") || !validImageFeature(request.FeatureCode) || !strings.HasPrefix(request.FeatureCode, request.Type+".") || request.Name == "" || len([]rune(request.Name)) > 80 || !valid || credits < 1 || len([]rune(strings.TrimSpace(request.Remark))) > 500 || (request.BillingMode != "" && request.BillingMode != "fixed" && request.BillingMode != "per_second" && request.BillingMode != "per_item") {
		fail(c, http.StatusBadRequest, "请填写有效的功能名称和单价")
		return
	}
	code := request.FeatureCode
	enabled := true
	if request.Enabled != nil {
		enabled = *request.Enabled
	}
	tx, err := a.db.BeginTx(c, pgx.TxOptions{})
	if err != nil {
		fail(c, http.StatusInternalServerError, "新增功能价格失败")
		return
	}
	defer func() { _ = tx.Rollback(c) }()
	billingMode := request.BillingMode
	if billingMode == "" {
		billingMode = "per_item"
	}
	if _, err = tx.Exec(c, "INSERT INTO image_feature_pricing_rules (feature_code, name, unit_credits, enabled, remark, billing_mode, deepgram_enabled) VALUES ($1,$2,$3,$4,$5,$6,$7)", code, request.Name, credits, enabled, strings.TrimSpace(request.Remark), billingMode, request.DeepgramEnabled); err != nil {
		fail(c, http.StatusConflict, "该功能条件的价格规则已存在，请直接编辑")
		return
	}
	if err = writeAdminAudit(c, tx, admin.ID, "image_feature_pricing.create", "image_feature_pricing", code, gin.H{"name": request.Name, "type": request.Type, "unitCredits": displayCredit(credits), "enabled": enabled, "billingMode": billingMode, "deepgramEnabled": request.DeepgramEnabled}); err != nil {
		fail(c, http.StatusInternalServerError, "保存审计日志失败")
		return
	}
	if err = tx.Commit(c); err != nil {
		fail(c, http.StatusInternalServerError, "新增功能价格失败")
		return
	}
	c.JSON(http.StatusCreated, gin.H{"featureCode": code})
}

func (a *app) featureAccess(c *gin.Context) {
	if _, ok := a.currentUser(c); !ok {
		failCode(c, http.StatusUnauthorized, "AUTH_REQUIRED", "请先登录")
		return
	}
	code := strings.TrimSpace(c.Query("featureCode"))
	if !validImageFeature(code) {
		fail(c, http.StatusBadRequest, "功能无效")
		return
	}
	var enabled bool
	var billingMode string
	if err := a.db.QueryRow(c, "SELECT enabled, billing_mode FROM image_feature_pricing_rules WHERE feature_code=$1", code).Scan(&enabled, &billingMode); err != nil || !enabled {
		failCode(c, http.StatusForbidden, "FEATURE_PRICING_UNAVAILABLE", imageFeatureNames[code]+"尚未配置并启用价格，暂不能开始")
		return
	}
	if code == "video.storyboard.deepgram_on" {
		if _, ok := a.findDeepgramChannel(c); !ok {
			failCode(c, http.StatusForbidden, "DEEPGRAM_UNAVAILABLE", "已选择口播校准，但未配置可用的语音识别渠道")
			return
		}
	}
	c.JSON(http.StatusOK, gin.H{"allowed": true, "billingMode": billingMode})
}

func (a *app) startImageFeatureOrder(c *gin.Context) {
	found, ok := a.currentUser(c)
	if !ok {
		failCode(c, http.StatusUnauthorized, "AUTH_REQUIRED", "请先登录")
		return
	}
	var request struct {
		FeatureCode    string `json:"featureCode"`
		RequestedCount int64  `json:"requestedCount"`
		IdempotencyKey string `json:"idempotencyKey"`
	}
	if c.ShouldBindJSON(&request) != nil {
		fail(c, http.StatusBadRequest, "请求格式不正确")
		return
	}
	request.FeatureCode = strings.TrimSpace(request.FeatureCode)
	request.IdempotencyKey = strings.TrimSpace(request.IdempotencyKey)
	maxCount := int64(15)
	if strings.HasPrefix(request.FeatureCode, "video.") {
		maxCount = 3600
	}
	if !validImageFeature(request.FeatureCode) || request.RequestedCount < 1 || request.RequestedCount > maxCount || request.IdempotencyKey == "" || len(request.IdempotencyKey) > 128 {
		fail(c, http.StatusBadRequest, "生图功能或请求数量无效")
		return
	}
	tx, err := a.db.BeginTx(c, pgx.TxOptions{})
	if err != nil {
		fail(c, http.StatusInternalServerError, "额度预扣失败")
		return
	}
	defer func() { _ = tx.Rollback(c) }()
	if _, err = tx.Exec(c, "SELECT pg_advisory_xact_lock(hashtext($1))", found.ID+":"+request.IdempotencyKey); err != nil {
		fail(c, http.StatusInternalServerError, "创建功能订单失败")
		return
	}
	var existing string
	if err = tx.QueryRow(c, "SELECT id::text FROM generation_orders WHERE user_id=$1 AND idempotency_key=$2", found.ID, request.IdempotencyKey).Scan(&existing); err == nil {
		failCode(c, http.StatusConflict, "DUPLICATE_REQUEST", "该功能请求正在处理中或已完成")
		return
	} else if !errors.Is(err, pgx.ErrNoRows) {
		fail(c, http.StatusInternalServerError, "创建功能订单失败")
		return
	}
	var unitCredits int64
	var billingMode string
	if err = tx.QueryRow(c, "SELECT unit_credits, billing_mode FROM image_feature_pricing_rules WHERE feature_code=$1 AND enabled=TRUE FOR UPDATE", request.FeatureCode).Scan(&unitCredits, &billingMode); err != nil {
		failCode(c, http.StatusForbidden, "FEATURE_PRICING_UNAVAILABLE", "该生图功能尚未配置价格")
		return
	}
	total := unitCredits * request.RequestedCount
	orderID, err := randomUUID()
	if err != nil {
		fail(c, http.StatusInternalServerError, "额度预扣失败")
		return
	}
	balance, err := applyCreditChange(c, tx, creditChange{UserID: found.ID, Amount: -total, Type: "generation_reserve", ReferenceID: orderID, SourceType: "generation_order", Remark: imageFeatureNames[request.FeatureCode] + "预扣"})
	if errors.Is(err, errInsufficientCredit) {
		failCode(c, http.StatusPaymentRequired, "INSUFFICIENT_CREDIT", "账户额度不足，请先充值")
		return
	}
	if err != nil {
		fail(c, http.StatusInternalServerError, "额度预扣失败")
		return
	}
	requestMeta, _ := json.Marshal(gin.H{"featureCode": request.FeatureCode, "requestedCount": request.RequestedCount})
	pricingSnapshot, _ := json.Marshal(gin.H{"featureCode": request.FeatureCode, "unitCredits": displayCredit(unitCredits), "billingMode": billingMode, "requestedCount": request.RequestedCount, "totalCredits": displayCredit(total), "balanceAfter": displayCredit(balance)})
	capability := "image"
	if request.FeatureCode == "video.generate" {
		capability = "video"
	} else if strings.HasPrefix(request.FeatureCode, "audio.") {
		capability = "audio"
	} else if strings.HasPrefix(request.FeatureCode, "text.") {
		capability = "text"
	}
	if _, err = tx.Exec(c, "INSERT INTO generation_orders (id, user_id, capability, model, channel_id, credits, status, idempotency_key, request_meta, pricing_snapshot, feature_code, requested_count) VALUES ($1,$2,$3,$4,'feature',$5,'processing',$6,$7,$8,$9,$10)", orderID, found.ID, capability, request.FeatureCode, total, request.IdempotencyKey, requestMeta, pricingSnapshot, request.FeatureCode, request.RequestedCount); err != nil {
		fail(c, http.StatusInternalServerError, "创建功能订单失败")
		return
	}
	if err = writeGenerationEvent(c, tx, orderID, "reserved", "processing", "feature", gin.H{"featureCode": request.FeatureCode, "credits": displayCredit(total)}); err != nil {
		fail(c, http.StatusInternalServerError, "创建功能订单失败")
		return
	}
	if err = tx.Commit(c); err != nil {
		fail(c, http.StatusInternalServerError, "额度预扣失败")
		return
	}
	c.JSON(http.StatusCreated, gin.H{"id": orderID, "credits": displayCredit(total)})
}

func (a *app) completeImageFeatureOrder(c *gin.Context) {
	found, ok := a.currentUser(c)
	if !ok {
		failCode(c, http.StatusUnauthorized, "AUTH_REQUIRED", "请先登录")
		return
	}
	// 功能订单只能由服务端根据上游结果结算。这个接口保留给旧客户端读取结果，
	// 不再信任浏览器提交的成功数量，避免刷新或断网造成错误退款。
	var request struct {
		SuccessfulCount int64 `json:"successfulCount"`
	}
	_ = c.ShouldBindJSON(&request)
	var successfulCount, credits int64
	var status, featureCode string
	if err := a.db.QueryRow(c, "SELECT successful_count, credits, status, feature_code FROM generation_orders WHERE id=$1 AND user_id=$2 AND feature_code IS NOT NULL", c.Param("id"), found.ID).Scan(&successfulCount, &credits, &status, &featureCode); err != nil {
		fail(c, http.StatusNotFound, "功能订单不存在")
		return
	}
	if featureCode == "image.detail" && request.SuccessfulCount == 0 && (status == "processing" || status == "submitted") {
		if err := a.settleImageFeatureOrder(c, c.Param("id"), 0); err != nil {
			fail(c, http.StatusInternalServerError, "详情图组合订单退款失败")
			return
		}
		_ = a.db.QueryRow(c, "SELECT successful_count, credits, status FROM generation_orders WHERE id=$1", c.Param("id")).Scan(&successfulCount, &credits, &status)
	}
	c.JSON(http.StatusOK, gin.H{"successfulCount": successfulCount, "credits": displayCredit(credits), "status": status})
}

// settleImageFeatureOrder only trusts the upstream response observed by the server.
// A terminal order is intentionally immutable so retries and late browser requests are safe.
func (a *app) settleImageFeatureOrder(ctx context.Context, orderID string, successfulCount int64) error {
	if successfulCount < 0 {
		return errors.New("invalid successful count")
	}
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var featureCode, status string
	var requestedCount int64
	var reserved int64
	var snapshotRaw []byte
	if err = tx.QueryRow(ctx, "SELECT feature_code, requested_count, credits, status, pricing_snapshot FROM generation_orders WHERE id=$1 FOR UPDATE", orderID).Scan(&featureCode, &requestedCount, &reserved, &status, &snapshotRaw); err != nil || !validImageFeature(featureCode) {
		return errors.New("feature order not found")
	}
	if status == "completed" || status == "refunded" {
		return nil
	}
	if status != "processing" && status != "submitted" {
		return errors.New("feature order is not active")
	}
	if successfulCount > requestedCount {
		return errors.New("successful count exceeds requested count")
	}
	snapshot := map[string]any{}
	_ = json.Unmarshal(snapshotRaw, &snapshot)
	unitValue, valueOK := numericValue(snapshot["unitCredits"])
	unit, valid := parseCredit(unitValue)
	valid = valid && valueOK
	if !valid || unit < 1 {
		return errors.New("feature order pricing snapshot is invalid")
	}
	successfulUnits := successfulCount
	if mode, _ := snapshot["billingMode"].(string); mode == "fixed" && successfulUnits > 0 {
		successfulUnits = 1
	}
	finalCredits := unit * successfulUnits
	refund := reserved - finalCredits
	if refund > 0 {
		var userID string
		if err = tx.QueryRow(ctx, "SELECT user_id FROM generation_orders WHERE id=$1", orderID).Scan(&userID); err != nil {
			return err
		}
		if _, err = applyCreditChange(ctx, tx, creditChange{UserID: userID, Amount: refund, Type: "generation_refund", ReferenceID: orderID, SourceType: "generation_order", Remark: imageFeatureNames[featureCode] + "未成功结果退款"}); err != nil {
			return err
		}
	}
	snapshot["successfulCount"] = successfulUnits
	snapshot["finalCredits"] = displayCredit(finalCredits)
	nextSnapshot, _ := json.Marshal(snapshot)
	nextStatus := "completed"
	if successfulCount == 0 {
		nextStatus = "refunded"
	}
	if _, err = tx.Exec(ctx, "UPDATE generation_orders SET credits=$1, successful_count=$2, pricing_snapshot=$3, status=$4, updated_at=NOW() WHERE id=$5", finalCredits, successfulUnits, nextSnapshot, nextStatus, orderID); err != nil {
		return err
	}
	if err = writeGenerationEvent(ctx, tx, orderID, "settled", nextStatus, "feature", gin.H{"successfulCount": successfulCount, "credits": displayCredit(finalCredits)}); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (a *app) activeImageFeatureOrder(c *gin.Context, userID, orderID, capability string) bool {
	var featureCode, status string
	if a.db.QueryRow(c, "SELECT feature_code, status FROM generation_orders WHERE id=$1 AND user_id=$2", orderID, userID).Scan(&featureCode, &status) != nil || !validImageFeature(featureCode) {
		return false
	}
	if featureCode == "video.generate" {
		return status == "processing" && capability == "video"
	}
	if featureCode == "text.reverse_prompt" || featureCode == "text.generate" {
		return status == "processing" && capability == "text"
	}
	if featureCode == "audio.generate" {
		return status == "processing" && capability == "audio"
	}
	if strings.HasPrefix(featureCode, "video.storyboard.") {
		return status == "processing" && (capability == "video-analysis" || capability == "transcription")
	}
	if capability == "image" {
		return status == "processing" || status == "submitted"
	}
	return status == "processing" && featureCode == "image.detail" && capability == "text"
}

func (a *app) recordImageFeatureExecution(c *gin.Context, orderID, capability, model, channelID string) {
	tx, err := a.db.BeginTx(c, pgx.TxOptions{})
	if err != nil {
		return
	}
	defer func() { _ = tx.Rollback(c) }()
	if _, err = tx.Exec(c, "UPDATE generation_orders SET model=$1, channel_id=$2, updated_at=NOW() WHERE id=$3 AND status IN ('processing','submitted')", model, channelID, orderID); err != nil {
		return
	}
	if writeGenerationEvent(c, tx, orderID, "execution", "submitted", channelID, gin.H{"capability": capability, "model": model}) == nil {
		_ = tx.Commit(c)
	}
}

// A synchronous image request is marked submitted before bytes leave this server.
// If the connection then breaks, upstream charging is uncertain, so it must not be auto-refunded.
func (a *app) submitImageFeatureRequest(ctx context.Context, orderID, model, channelID string) bool {
	tx, err := a.db.BeginTx(context.WithoutCancel(ctx), pgx.TxOptions{})
	if err != nil {
		return false
	}
	defer func() { _ = tx.Rollback(context.WithoutCancel(ctx)) }()
	result, err := tx.Exec(context.WithoutCancel(ctx), "UPDATE generation_orders SET status='submitted', model=$1, channel_id=$2, updated_at=NOW() WHERE id=$3 AND status IN ('processing','submitted')", model, channelID, orderID)
	if err != nil || result.RowsAffected() != 1 || writeGenerationEvent(context.WithoutCancel(ctx), tx, orderID, "submitted", "submitted", channelID, gin.H{"upstreamSubmission": "started"}) != nil {
		return false
	}
	return tx.Commit(context.WithoutCancel(ctx)) == nil
}

func (a *app) markImageFeatureOrderUncertain(ctx context.Context, orderID, detail string) {
	_, _ = a.db.Exec(context.WithoutCancel(ctx), "UPDATE generation_orders SET error_message=$1, updated_at=NOW() WHERE id=$2 AND status='submitted'", creditRemark(detail), orderID)
}

// recordImageFeatureImageResult counts each independently submitted image. Only the
// final response settles the aggregate order, so a parallel batch cannot be closed by
// the first image that happens to return.
func (a *app) recordImageFeatureImageResult(ctx context.Context, orderID string, success bool) error {
	tx, err := a.db.BeginTx(context.WithoutCancel(ctx), pgx.TxOptions{})
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(context.WithoutCancel(ctx)) }()
	var requested, finished, succeeded int64
	if err = tx.QueryRow(context.WithoutCancel(ctx), "SELECT requested_count, completed_count, successful_count FROM generation_orders WHERE id=$1 AND status='submitted' FOR UPDATE", orderID).Scan(&requested, &finished, &succeeded); err != nil {
		return err
	}
	if finished >= requested {
		return nil
	}
	finished++
	if success {
		succeeded++
	}
	if _, err = tx.Exec(context.WithoutCancel(ctx), "UPDATE generation_orders SET completed_count=$1, successful_count=$2, updated_at=NOW() WHERE id=$3", finished, succeeded, orderID); err != nil {
		return err
	}
	if err = writeGenerationEvent(context.WithoutCancel(ctx), tx, orderID, "result_recorded", "submitted", "", gin.H{"success": success, "completedCount": finished, "successfulCount": succeeded}); err != nil {
		return err
	}
	if err = tx.Commit(context.WithoutCancel(ctx)); err != nil {
		return err
	}
	if finished == requested {
		return a.settleImageFeatureOrder(context.WithoutCancel(ctx), orderID, succeeded)
	}
	return nil
}

func (a *app) refundCompletedDetailPlanningOrders(ctx context.Context) error {
	rows, err := a.db.Query(ctx, "SELECT id::text FROM generation_orders WHERE feature_code='image.detail' AND status='completed' AND successful_count=0 AND completed_count=0")
	if err != nil {
		return err
	}
	orderIDs := make([]string, 0)
	for rows.Next() {
		var orderID string
		if rows.Scan(&orderID) == nil {
			orderIDs = append(orderIDs, orderID)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, orderID := range orderIDs {
		tx, err := a.db.BeginTx(ctx, pgx.TxOptions{})
		if err != nil {
			return err
		}
		var userID, status, featureCode string
		var credits, successfulCount, completedCount int64
		err = tx.QueryRow(ctx, "SELECT user_id, credits, status, feature_code, successful_count, completed_count FROM generation_orders WHERE id=$1 FOR UPDATE", orderID).Scan(&userID, &credits, &status, &featureCode, &successfulCount, &completedCount)
		if err != nil || status != "completed" || featureCode != "image.detail" || successfulCount != 0 || completedCount != 0 {
			_ = tx.Rollback(ctx)
			continue
		}
		if credits > 0 {
			if _, err = applyCreditChange(ctx, tx, creditChange{UserID: userID, Amount: credits, Type: creditLedgerGenerationRefund, ReferenceID: orderID, SourceType: "generation_order", Remark: "详情图仅完成文本策划，最终图片未生成，额度已退还"}); err != nil {
				_ = tx.Rollback(ctx)
				return err
			}
		}
		if _, err = tx.Exec(ctx, "UPDATE generation_orders SET credits=0, status='refunded', error_message=$1, updated_at=NOW() WHERE id=$2", "详情图组合订单提前完成，最终图片未生成", orderID); err != nil {
			_ = tx.Rollback(ctx)
			return err
		}
		if err = writeGenerationEvent(ctx, tx, orderID, "refunded", "refunded", "feature", gin.H{"reason": "detail planning completed without image result"}); err != nil {
			_ = tx.Rollback(ctx)
			return err
		}
		if err = tx.Commit(ctx); err != nil {
			return err
		}
	}
	return nil
}
