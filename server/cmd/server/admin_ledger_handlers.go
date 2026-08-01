package main

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

func (a *app) listAdminCreditLedger(c *gin.Context) {
	if _, ok := a.requireAdmin(c); !ok {
		return
	}
	keyword := strings.TrimSpace(c.Query("keyword"))
	ledgerType := strings.TrimSpace(c.Query("type"))
	capability := strings.TrimSpace(c.Query("capability"))
	model := strings.TrimSpace(c.Query("model"))
	orderStatus := strings.TrimSpace(c.Query("status"))
	startAt, err := queryTime(c.Query("startAt"))
	if err != nil {
		fail(c, http.StatusBadRequest, "\u5f00\u59cb\u65f6\u95f4\u65e0\u6548")
		return
	}
	endAt, err := queryTime(c.Query("endAt"))
	if err != nil {
		fail(c, http.StatusBadRequest, "\u7ed3\u675f\u65f6\u95f4\u65e0\u6548")
		return
	}
	if startAt != nil && endAt != nil && endAt.Before(*startAt) {
		fail(c, http.StatusBadRequest, "\u7ed3\u675f\u65f6\u95f4\u4e0d\u80fd\u65e9\u4e8e\u5f00\u59cb\u65f6\u95f4")
		return
	}
	if ledgerType != "" && !validCreditLedgerType(ledgerType) {
		fail(c, http.StatusBadRequest, "\u989d\u5ea6\u53d8\u52a8\u7c7b\u578b\u65e0\u6548")
		return
	}
	if capability != "" && !validCapability(capability) {
		fail(c, http.StatusBadRequest, "\u751f\u6210\u80fd\u529b\u65e0\u6548")
		return
	}
	if orderStatus != "" && !validGenerationOrderStatus(orderStatus) {
		fail(c, http.StatusBadRequest, "生成订单状态无效")
		return
	}
	page := queryPositiveInt(c.Query("page"), 1, 100000)
	pageSize := queryPositiveInt(c.Query("pageSize"), 20, 100)
	where := `($1 = '' OR u.username ILIKE '%' || $1 || '%' OR u.display_name ILIKE '%' || $1 || '%' OR u.email ILIKE '%' || $1 || '%') AND ($2 = '' OR l.type = $2) AND ($3 = '' OR o.capability = $3) AND ($4 = '' OR o.model ILIKE '%' || $4 || '%') AND ($5 = '' OR o.status = $5) AND ($6::timestamptz IS NULL OR l.created_at >= $6) AND ($7::timestamptz IS NULL OR l.created_at <= $7)`
	args := []any{keyword, ledgerType, capability, model, orderStatus, startAt, endAt}
	var total int
	if err := a.db.QueryRow(c, `SELECT COUNT(*) FROM credit_ledger l JOIN users u ON u.id = l.user_id LEFT JOIN generation_orders o ON o.id = l.reference_id WHERE `+where, args...).Scan(&total); err != nil {
		fail(c, http.StatusInternalServerError, "\u8bfb\u53d6\u989d\u5ea6\u660e\u7ec6\u5931\u8d25")
		return
	}
	rows, err := a.db.Query(c, `SELECT l.id::text, l.amount, l.balance_after, l.type, l.remark, l.created_at, COALESCE(l.reference_id::text, ''), l.source_type, COALESCE(l.audit_log_id::text, ''), u.id::text, u.username, u.display_name, COALESCE(o.capability, ''), COALESCE(o.model, ''), COALESCE(o.status, ''), COALESCE(op.id::text, ''), COALESCE(op.username, ''), COALESCE(op.display_name, ''), COALESCE(o.request_meta, '{}'::jsonb), COALESCE(o.pricing_snapshot, '{}'::jsonb), COALESCE(o.error_message, ''), COALESCE(o.id IS NOT NULL AND o.pricing_rule_id IS NULL, false) FROM credit_ledger l JOIN users u ON u.id = l.user_id LEFT JOIN generation_orders o ON o.id = l.reference_id LEFT JOIN users op ON op.id = l.operator_id WHERE `+where+` ORDER BY l.created_at DESC, l.id DESC LIMIT $8 OFFSET $9`, append(args, pageSize, (page-1)*pageSize)...)
	if err != nil {
		fail(c, http.StatusInternalServerError, "\u8bfb\u53d6\u989d\u5ea6\u660e\u7ec6\u5931\u8d25")
		return
	}
	defer rows.Close()
	items := make([]gin.H, 0)
	for rows.Next() {
		var id, kind, remark, referenceID, sourceType, auditLogID, userID, username, displayName, orderCapability, model, generationStatus, operatorID, operatorUsername, operatorDisplayName string
		var amount, balanceAfter int64
		var requestMeta, pricingSnapshot json.RawMessage
		var errorMessage string
		var createdAt time.Time
		var pricingRuleDeleted bool
		if err := rows.Scan(&id, &amount, &balanceAfter, &kind, &remark, &createdAt, &referenceID, &sourceType, &auditLogID, &userID, &username, &displayName, &orderCapability, &model, &generationStatus, &operatorID, &operatorUsername, &operatorDisplayName, &requestMeta, &pricingSnapshot, &errorMessage, &pricingRuleDeleted); err != nil {
			fail(c, http.StatusInternalServerError, "\u8bfb\u53d6\u989d\u5ea6\u660e\u7ec6\u5931\u8d25")
			return
		}
		items = append(items, gin.H{"id": id, "amount": displayCredit(amount), "balanceAfter": displayCredit(balanceAfter), "type": kind, "remark": remark, "createdAt": createdAt, "referenceId": referenceID, "sourceType": sourceType, "auditLogId": auditLogID, "userId": userID, "username": username, "displayName": displayName, "capability": orderCapability, "model": model, "orderStatus": generationStatus, "operatorId": operatorID, "operatorUsername": operatorUsername, "operatorDisplayName": operatorDisplayName, "requestMeta": requestMeta, "pricingSnapshot": pricingSnapshot, "errorMessage": errorMessage, "pricingRuleDeleted": pricingRuleDeleted})
	}
	if err := rows.Err(); err != nil {
		fail(c, http.StatusInternalServerError, "\u8bfb\u53d6\u989d\u5ea6\u660e\u7ec6\u5931\u8d25")
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": items, "total": total, "page": page, "pageSize": pageSize})
}

func queryPositiveInt(value string, fallback, max int) int {
	parsed, err := strconv.Atoi(value)
	if err != nil || parsed < 1 {
		return fallback
	}
	if parsed > max {
		return max
	}
	return parsed
}
