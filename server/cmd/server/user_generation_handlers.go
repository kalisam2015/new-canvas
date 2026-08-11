package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

func (a *app) listGenerationOrders(c *gin.Context) {
	user, ok := a.currentUser(c)
	if !ok {
		failCode(c, http.StatusUnauthorized, "AUTH_REQUIRED", "请先登录")
		return
	}
	capability := strings.TrimSpace(c.Query("capability"))
	status := strings.TrimSpace(c.Query("status"))
	model := strings.TrimSpace(c.Query("model"))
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
	if capability != "" && !validCapability(capability) {
		fail(c, http.StatusBadRequest, "生成能力无效")
		return
	}
	if status != "" && !validGenerationOrderStatus(status) {
		fail(c, http.StatusBadRequest, "订单状态无效")
		return
	}
	page := queryPositiveInt(c.Query("page"), 1, 100000)
	pageSize := queryPositiveInt(c.Query("pageSize"), 20, 100)
	where := "user_id=$1 AND ($2='' OR capability=$2) AND ($3='' OR status=$3) AND ($4='' OR model ILIKE '%' || $4 || '%') AND ($5::timestamptz IS NULL OR created_at >= $5) AND ($6::timestamptz IS NULL OR created_at <= $6)"
	args := []any{user.ID, capability, status, model, startAt, endAt}
	var total int
	if err := a.db.QueryRow(c, "SELECT COUNT(*) FROM generation_orders WHERE "+where, args...).Scan(&total); err != nil {
		fail(c, http.StatusInternalServerError, "读取使用记录失败")
		return
	}
	rows, err := a.db.Query(c, "SELECT id::text, capability, model, credits, status, request_meta, pricing_snapshot, error_message, created_at, updated_at FROM generation_orders WHERE "+where+" ORDER BY created_at DESC, id DESC LIMIT $7 OFFSET $8", append(args, pageSize, (page-1)*pageSize)...)
	if err != nil {
		fail(c, http.StatusInternalServerError, "读取使用记录失败")
		return
	}
	defer rows.Close()
	items := make([]gin.H, 0)
	for rows.Next() {
		var id, orderCapability, model, orderStatus, errorMessage string
		var credits int64
		var requestMeta, pricingSnapshot json.RawMessage
		var createdAt, updatedAt time.Time
		if err := rows.Scan(&id, &orderCapability, &model, &credits, &orderStatus, &requestMeta, &pricingSnapshot, &errorMessage, &createdAt, &updatedAt); err != nil {
			fail(c, http.StatusInternalServerError, "读取使用记录失败")
			return
		}
		items = append(items, gin.H{"id": id, "capability": orderCapability, "model": model, "credits": displayCredit(credits), "status": orderStatus, "requestMeta": requestMeta, "pricingSnapshot": pricingSnapshot, "errorMessage": errorMessage, "createdAt": createdAt, "updatedAt": updatedAt})
	}
	if err := rows.Err(); err != nil {
		fail(c, http.StatusInternalServerError, "读取使用记录失败")
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": items, "total": total, "page": page, "pageSize": pageSize})
}

func (a *app) getGenerationOrder(c *gin.Context) {
	user, ok := a.currentUser(c)
	if !ok {
		failCode(c, http.StatusUnauthorized, "AUTH_REQUIRED", "请先登录")
		return
	}
	var capability, model, status, errorMessage string
	var credits, successfulCount int64
	var requestMeta, pricingSnapshot json.RawMessage
	var createdAt, updatedAt time.Time
	err := a.db.QueryRow(c, `SELECT capability, model, credits, successful_count, status, request_meta, pricing_snapshot, error_message, created_at, updated_at
		FROM generation_orders WHERE id=$1 AND user_id=$2`, c.Param("id"), user.ID).
		Scan(&capability, &model, &credits, &successfulCount, &status, &requestMeta, &pricingSnapshot, &errorMessage, &createdAt, &updatedAt)
	if err != nil {
		fail(c, http.StatusNotFound, "生成订单不存在")
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"id": c.Param("id"), "capability": capability, "model": model, "credits": displayCredit(credits), "successfulCount": successfulCount,
		"status": status, "requestMeta": requestMeta, "pricingSnapshot": pricingSnapshot, "errorMessage": errorMessage, "createdAt": createdAt, "updatedAt": updatedAt,
	})
}

func (a *app) listGenerationEvents(c *gin.Context) {
	user, ok := a.currentUser(c)
	if !ok {
		failCode(c, http.StatusUnauthorized, "AUTH_REQUIRED", "请先登录")
		return
	}
	rows, err := a.db.Query(c, `SELECT e.id::text, e.type, e.status, e.details, e.created_at
		FROM generation_events e JOIN generation_orders o ON o.id = e.order_id
		WHERE e.order_id = $1 AND o.user_id = $2 ORDER BY e.created_at ASC, e.id ASC`, c.Param("id"), user.ID)
	if err != nil {
		fail(c, http.StatusInternalServerError, "生成事件读取失败")
		return
	}
	defer rows.Close()
	items := make([]gin.H, 0)
	for rows.Next() {
		var id, eventType, status string
		var details json.RawMessage
		var createdAt time.Time
		if err := rows.Scan(&id, &eventType, &status, &details, &createdAt); err != nil {
			fail(c, http.StatusInternalServerError, "生成事件读取失败")
			return
		}
		items = append(items, gin.H{"id": id, "type": eventType, "status": status, "details": details, "createdAt": createdAt})
	}
	if err := rows.Err(); err != nil {
		fail(c, http.StatusInternalServerError, "生成事件读取失败")
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": items})
}
