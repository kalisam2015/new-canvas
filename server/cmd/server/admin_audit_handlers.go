package main

import (
    "encoding/json"
    "net/http"
    "strings"
    "time"

    "github.com/gin-gonic/gin"
)

func (a *app) listAdminAuditLogs(c *gin.Context) {
    if _, ok := a.requireAdmin(c); !ok {
        return
    }
    keyword := strings.TrimSpace(c.Query("keyword"))
    action := strings.TrimSpace(c.Query("action"))
    targetType := strings.TrimSpace(c.Query("targetType"))
    page := queryPositiveInt(c.Query("page"), 1, 100000)
    pageSize := queryPositiveInt(c.Query("pageSize"), 20, 100)
    where := `($1 = '' OR u.username ILIKE '%' || $1 || '%' OR u.display_name ILIKE '%' || $1 || '%' OR l.action ILIKE '%' || $1 || '%' OR l.target_id ILIKE '%' || $1 || '%') AND ($2 = '' OR l.action = $2) AND ($3 = '' OR l.target_type = $3)`
    args := []any{keyword, action, targetType}
    var total int
    if err := a.db.QueryRow(c, `SELECT COUNT(*) FROM admin_audit_logs l JOIN users u ON u.id = l.admin_id WHERE `+where, args...).Scan(&total); err != nil {
        fail(c, http.StatusInternalServerError, "审计日志读取失败")
        return
    }
    rows, err := a.db.Query(c, `SELECT l.id::text, l.action, l.target_type, l.target_id, l.details, l.created_at, u.id::text, u.username, u.display_name FROM admin_audit_logs l JOIN users u ON u.id = l.admin_id WHERE `+where+` ORDER BY l.created_at DESC, l.id DESC LIMIT $4 OFFSET $5`, append(args, pageSize, (page-1)*pageSize)...)
    if err != nil {
        fail(c, http.StatusInternalServerError, "审计日志读取失败")
        return
    }
    defer rows.Close()
    items := make([]gin.H, 0)
    for rows.Next() {
        var id, itemAction, itemTargetType, targetID, adminID, username, displayName string
        var details json.RawMessage
        var createdAt time.Time
        if err := rows.Scan(&id, &itemAction, &itemTargetType, &targetID, &details, &createdAt, &adminID, &username, &displayName); err != nil {
            fail(c, http.StatusInternalServerError, "审计日志读取失败")
            return
        }
        items = append(items, gin.H{"id": id, "action": itemAction, "targetType": itemTargetType, "targetId": targetID, "details": details, "createdAt": createdAt, "adminId": adminID, "username": username, "displayName": displayName})
    }
    if err := rows.Err(); err != nil {
        fail(c, http.StatusInternalServerError, "审计日志读取失败")
        return
    }
    c.JSON(http.StatusOK, gin.H{"items": items, "total": total, "page": page, "pageSize": pageSize})
}
