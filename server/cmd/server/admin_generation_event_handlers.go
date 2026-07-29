package main

import (
    "encoding/json"
    "net/http"
    "time"

    "github.com/gin-gonic/gin"
)

func (a *app) listAdminGenerationEvents(c *gin.Context) {
    if _, ok := a.requireAdmin(c); !ok {
        return
    }
    rows, err := a.db.Query(c, "SELECT id::text, type, status, channel_id, details, created_at FROM generation_events WHERE order_id = $1 ORDER BY created_at ASC, id ASC", c.Param("id"))
    if err != nil {
        fail(c, http.StatusInternalServerError, "生成事件读取失败")
        return
    }
    defer rows.Close()
    items := make([]gin.H, 0)
    for rows.Next() {
        var id, eventType, status, channelID string
        var details json.RawMessage
        var createdAt time.Time
        if err := rows.Scan(&id, &eventType, &status, &channelID, &details, &createdAt); err != nil {
            fail(c, http.StatusInternalServerError, "生成事件读取失败")
            return
        }
        items = append(items, gin.H{"id": id, "type": eventType, "status": status, "channelId": channelID, "details": details, "createdAt": createdAt})
    }
    if err := rows.Err(); err != nil {
        fail(c, http.StatusInternalServerError, "生成事件读取失败")
        return
    }
    c.JSON(http.StatusOK, gin.H{"items": items})
}
