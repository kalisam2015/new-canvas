package main

import (
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
)

func (a *app) billingMode(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"mode": "platform"})
}

func (a *app) billingSummary(c *gin.Context) {
	found, ok := a.currentUser(c)
	if !ok {
		fail(c, http.StatusUnauthorized, "请先登录")
		return
	}
	var balance int64
	if err := a.db.QueryRow(c, "SELECT balance FROM credit_accounts WHERE user_id = $1", found.ID).Scan(&balance); err != nil {
		fail(c, http.StatusInternalServerError, "额度读取失败")
		return
	}
	c.JSON(http.StatusOK, gin.H{"mode": "platform", "balance": displayCredit(balance)})
}

func (a *app) listCreditLedger(c *gin.Context) {
	found, ok := a.currentUser(c)
	if !ok {
		failCode(c, http.StatusUnauthorized, "AUTH_REQUIRED", "请先登录")
		return
	}
	ledgerType := strings.TrimSpace(c.Query("type"))
	capability := strings.TrimSpace(c.Query("capability"))
	model := strings.TrimSpace(c.Query("model"))
	orderStatus := strings.TrimSpace(c.Query("status"))
	startAt, err := queryTime(c.Query("startAt"))
	if err != nil {
		fail(c, http.StatusBadRequest, "开始时间无效")
		return
	}
	endAt, err := queryTime(c.Query("endAt"))
	if err != nil {
		fail(c, http.StatusBadRequest, "结束时间无效")
		return
	}
	if startAt != nil && endAt != nil && endAt.Before(*startAt) {
		fail(c, http.StatusBadRequest, "结束时间不能早于开始时间")
		return
	}
	if ledgerType != "" && !validCreditLedgerType(ledgerType) {
		fail(c, http.StatusBadRequest, "额度变动类型无效")
		return
	}
	if capability != "" && !validCapability(capability) {
		fail(c, http.StatusBadRequest, "生成能力无效")
		return
	}
	if orderStatus != "" && !validGenerationOrderStatus(orderStatus) {
		fail(c, http.StatusBadRequest, "生成订单状态无效")
		return
	}
	page := queryPositiveInt(c.Query("page"), 1, 100000)
	pageSize := queryPositiveInt(c.Query("pageSize"), 20, 100)
	where := `l.user_id = $1 AND ($2 = '' OR l.type = $2) AND ($3 = '' OR o.capability = $3) AND ($4 = '' OR o.model ILIKE '%' || $4 || '%') AND ($5 = '' OR o.status = $5) AND ($6::timestamptz IS NULL OR l.created_at >= $6) AND ($7::timestamptz IS NULL OR l.created_at <= $7)`
	args := []any{found.ID, ledgerType, capability, model, orderStatus, startAt, endAt}
	var total int
	if err := a.db.QueryRow(c, `SELECT COUNT(*) FROM credit_ledger l LEFT JOIN generation_orders o ON o.id = l.reference_id WHERE `+where, args...).Scan(&total); err != nil {
		fail(c, http.StatusInternalServerError, "额度流水读取失败")
		return
	}
	rows, err := a.db.Query(c, `SELECT l.id::text, l.amount, l.balance_after, l.type, l.remark, l.created_at, COALESCE(l.reference_id::text, ''), l.source_type, COALESCE(o.capability, ''), COALESCE(o.model, ''), COALESCE(o.status, ''), COALESCE(o.request_meta, '{}'::jsonb), COALESCE(o.pricing_snapshot, '{}'::jsonb), COALESCE(o.error_message, ''), COALESCE(o.id IS NOT NULL AND o.pricing_rule_id IS NULL, false) FROM credit_ledger l LEFT JOIN generation_orders o ON o.id = l.reference_id WHERE `+where+` ORDER BY l.created_at DESC, l.id DESC LIMIT $8 OFFSET $9`, append(args, pageSize, (page-1)*pageSize)...)
	if err != nil {
		fail(c, http.StatusInternalServerError, "额度流水读取失败")
		return
	}
	defer rows.Close()
	items := make([]gin.H, 0)
	for rows.Next() {
		var id, kind, remark, referenceID, sourceType, orderCapability, orderModel, generationStatus, errorMessage string
		var amount, balanceAfter int64
		var requestMeta, pricingSnapshot map[string]any
		var createdAt time.Time
		var pricingRuleDeleted bool
		if rows.Scan(&id, &amount, &balanceAfter, &kind, &remark, &createdAt, &referenceID, &sourceType, &orderCapability, &orderModel, &generationStatus, &requestMeta, &pricingSnapshot, &errorMessage, &pricingRuleDeleted) != nil {
			fail(c, 500, "额度流水读取失败")
			return
		}
		items = append(items, gin.H{"id": id, "amount": displayCredit(amount), "balanceAfter": displayCredit(balanceAfter), "type": kind, "remark": remark, "createdAt": createdAt, "referenceId": referenceID, "sourceType": sourceType, "capability": orderCapability, "model": orderModel, "orderStatus": generationStatus, "requestMeta": requestMeta, "pricingSnapshot": pricingSnapshot, "errorMessage": errorMessage, "pricingRuleDeleted": pricingRuleDeleted})
	}
	if err := rows.Err(); err != nil {
		fail(c, http.StatusInternalServerError, "额度流水读取失败")
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": items, "total": total, "page": page, "pageSize": pageSize})
}

func (a *app) generationAccess(c *gin.Context) {
	found, ok := a.currentUser(c)
	if !ok {
		fail(c, http.StatusUnauthorized, "请先登录")
		return
	}
	var request struct {
		Capability    string `json:"capability"`
		Model         string `json:"model"`
		Operation     string `json:"operation"`
		Count         int64  `json:"count"`
		Size          string `json:"size"`
		Quality       string `json:"quality"`
		Duration      int64  `json:"duration"`
		Resolution    string `json:"resolution"`
		Ratio         string `json:"ratio"`
		GenerateAudio *bool  `json:"generateAudio"`
		Format        string `json:"format"`
		InputChars    int64  `json:"inputChars"`
	}
	if err := c.ShouldBindJSON(&request); err != nil {
		fail(c, http.StatusBadRequest, "请求格式不正确")
		return
	}
	request.Capability = strings.TrimSpace(request.Capability)
	request.Model = strings.TrimSpace(request.Model)
	request.Operation = strings.TrimSpace(request.Operation)
	if request.Operation == "" {
		request.Operation = "generate"
	}
	if request.Count == 0 {
		request.Count = 1
	} else if request.Count < 1 || request.Count > 15 {
		fail(c, http.StatusBadRequest, "生成数量必须是 1-15 的整数")
		return
	}
	if request.Capability == "video" && request.Duration == -1 {
		request.Duration = 15
	} else if request.Capability == "video" && request.Duration < 0 {
		fail(c, http.StatusBadRequest, "视频时长必须是正整数或 -1（自动时长）")
		return
	}
	if !validCapability(request.Capability) || request.Model == "" {
		fail(c, http.StatusBadRequest, "生成能力或模型无效")
		return
	}
	if len(a.findPlatformChannels(c, request.Model, request.Capability, "")) == 0 {
		c.JSON(http.StatusOK, gin.H{"allowed": false, "reason": "unavailable", "detail": "channel"})
		return
	}
	tx, err := a.db.BeginTx(c, pgx.TxOptions{})
	if err != nil {
		fail(c, http.StatusInternalServerError, "额度读取失败")
		return
	}
	defer func() { _ = tx.Rollback(c) }()
	meta := generationRequestMeta{Model: request.Model, Operation: request.Operation, Count: request.Count, Size: request.Size, Quality: request.Quality, Duration: request.Duration, Resolution: request.Resolution, Ratio: request.Ratio, GenerateAudio: request.GenerateAudio, Format: request.Format, InputChars: request.InputChars}
	var rule pricingRule
	if loadPricingRule(c, tx, request.Capability, request.Model, meta, &rule) != nil {
		c.JSON(http.StatusOK, gin.H{"allowed": false, "reason": "unavailable", "detail": "pricing"})
		return
	}
	credits := calculatePricing(rule, meta)
	var balance int64
	if err := tx.QueryRow(c, "SELECT balance FROM credit_accounts WHERE user_id = $1", found.ID).Scan(&balance); err != nil {
		fail(c, http.StatusInternalServerError, "额度读取失败")
		return
	}
	c.JSON(http.StatusOK, gin.H{"allowed": balance >= credits, "reason": map[bool]string{true: "", false: "insufficient"}[balance >= credits], "credits": displayCredit(credits), "balance": displayCredit(balance)})
}

func (a *app) generationReady(c *gin.Context) {
	if _, ok := a.currentUser(c); !ok {
		failCode(c, http.StatusUnauthorized, "AUTH_REQUIRED", "请先登录")
		return
	}
	capability := strings.TrimSpace(c.Query("capability"))
	model := strings.TrimSpace(c.Query("model"))
	if separator := strings.Index(model, "::"); separator >= 0 {
		model = strings.TrimSpace(model[separator+2:])
	}
	if !validCapability(capability) || model == "" {
		fail(c, http.StatusBadRequest, "执行模型或能力无效")
		return
	}
	if _, ok := a.findPlatformChannel(c, model, capability); !ok {
		failCode(c, http.StatusForbidden, "MODEL_UNAVAILABLE", "“"+model+"”未配置可用的"+capabilityLabel(capability)+"渠道，暂不能开始")
		return
	}
	c.JSON(http.StatusOK, gin.H{"allowed": true})
}

func capabilityLabel(value string) string {
	return map[string]string{"image": "生图", "video": "生视频", "video-analysis": "视频理解", "text": "文本", "audio": "音频", "transcription": "语音识别"}[value]
}
