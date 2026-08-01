package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

func (a *app) listAdminGenerationOrders(c *gin.Context) {
	if _, ok := a.requireAdmin(c); !ok {
		return
	}
	keyword := strings.TrimSpace(c.Query("keyword"))
	capability := strings.TrimSpace(c.Query("capability"))
	status := strings.TrimSpace(c.Query("status"))
	model := strings.TrimSpace(c.Query("model"))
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
	if capability != "" && !validCapability(capability) {
		fail(c, http.StatusBadRequest, "\u751f\u6210\u80fd\u529b\u65e0\u6548")
		return
	}
	if status != "" && !validGenerationOrderStatus(status) {
		fail(c, http.StatusBadRequest, "\u8ba2\u5355\u72b6\u6001\u65e0\u6548")
		return
	}
	page := queryPositiveInt(c.Query("page"), 1, 100000)
	pageSize := queryPositiveInt(c.Query("pageSize"), 20, 100)
	where := `($1 = '' OR u.username ILIKE '%' || $1 || '%' OR u.display_name ILIKE '%' || $1 || '%' OR u.email ILIKE '%' || $1 || '%') AND ($2 = '' OR o.capability = $2) AND ($3 = '' OR o.status = $3) AND ($4 = '' OR o.model ILIKE '%' || $4 || '%') AND ($5::timestamptz IS NULL OR o.created_at >= $5) AND ($6::timestamptz IS NULL OR o.created_at <= $6)`
	args := []any{keyword, capability, status, model, startAt, endAt}
	var total int
	if err := a.db.QueryRow(c, `SELECT COUNT(*) FROM generation_orders o JOIN users u ON u.id = o.user_id WHERE `+where, args...).Scan(&total); err != nil {
		fail(c, http.StatusInternalServerError, "\u8bfb\u53d6\u6d88\u8d39\u65e5\u5fd7\u5931\u8d25")
		return
	}
	rows, err := a.db.Query(c, `SELECT o.id::text, u.id::text, u.username, u.display_name, o.capability, o.model, o.credits, o.status, o.request_meta, o.pricing_snapshot, o.error_message, o.created_at, o.updated_at FROM generation_orders o JOIN users u ON u.id = o.user_id WHERE `+where+` ORDER BY o.created_at DESC, o.id DESC LIMIT $7 OFFSET $8`, append(args, pageSize, (page-1)*pageSize)...)
	if err != nil {
		fail(c, http.StatusInternalServerError, "\u8bfb\u53d6\u6d88\u8d39\u65e5\u5fd7\u5931\u8d25")
		return
	}
	defer rows.Close()
	items := make([]gin.H, 0)
	for rows.Next() {
		var id, userID, username, displayName, orderCapability, orderModel, orderStatus, errorMessage string
		var credits int64
		var requestMeta, pricingSnapshot json.RawMessage
		var createdAt, updatedAt time.Time
		if err := rows.Scan(&id, &userID, &username, &displayName, &orderCapability, &orderModel, &credits, &orderStatus, &requestMeta, &pricingSnapshot, &errorMessage, &createdAt, &updatedAt); err != nil {
			fail(c, http.StatusInternalServerError, "\u8bfb\u53d6\u6d88\u8d39\u65e5\u5fd7\u5931\u8d25")
			return
		}
		items = append(items, gin.H{"id": id, "userId": userID, "username": username, "displayName": displayName, "capability": orderCapability, "model": orderModel, "credits": displayCredit(credits), "status": orderStatus, "requestMeta": requestMeta, "pricingSnapshot": pricingSnapshot, "errorMessage": errorMessage, "createdAt": createdAt, "updatedAt": updatedAt})
	}
	if err := rows.Err(); err != nil {
		fail(c, http.StatusInternalServerError, "\u8bfb\u53d6\u6d88\u8d39\u65e5\u5fd7\u5931\u8d25")
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": items, "total": total, "page": page, "pageSize": pageSize})
}

func queryTime(value string) (*time.Time, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return nil, nil
	}
	parsed, err := time.Parse(time.RFC3339, value)
	if err != nil {
		return nil, err
	}
	return &parsed, nil
}

func validGenerationOrderStatus(value string) bool {
	switch value {
	case "reserved", "processing", "submitted", "completed", "failed", "refunded", "cancelled", "expired":
		return true
	}
	return false
}
