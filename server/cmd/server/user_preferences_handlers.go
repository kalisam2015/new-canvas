package main

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
)

const userPreferencesPayloadLimit = 1 << 20

func (a *app) loadUserPreferences(ctx context.Context, userID string) (map[string]any, error) {
	var encrypted string
	err := a.db.QueryRow(ctx, "SELECT data_encrypted FROM user_preferences WHERE user_id = $1", userID).Scan(&encrypted)
	if err != nil && err != pgx.ErrNoRows {
		return nil, err
	}
	if strings.TrimSpace(encrypted) == "" {
		return map[string]any{}, nil
	}
	plain, err := a.decryptChannelKey(encrypted)
	if err != nil {
		return nil, err
	}
	var preferences map[string]any
	if err := json.Unmarshal([]byte(plain), &preferences); err != nil {
		return nil, err
	}
	if preferences == nil {
		preferences = map[string]any{}
	}
	return preferences, nil
}

func (a *app) getUserPreferences(c *gin.Context) {
	user, ok := a.currentUser(c)
	if !ok {
		fail(c, http.StatusUnauthorized, "请先登录")
		return
	}
	preferences, err := a.loadUserPreferences(c, user.ID)
	if err != nil {
		log.Printf("load user preferences failed: user_id=%s err=%v", user.ID, err)
		preferences = map[string]any{}
	}
	c.JSON(http.StatusOK, gin.H{"preferences": preferences})
}

func (a *app) updateUserPreferences(c *gin.Context) {
	user, ok := a.currentUser(c)
	if !ok {
		fail(c, http.StatusUnauthorized, "请先登录")
		return
	}
	if c.Request.ContentLength > userPreferencesPayloadLimit {
		fail(c, http.StatusRequestEntityTooLarge, "偏好内容过大")
		return
	}
	var request struct {
		Preferences map[string]any `json:"preferences"`
	}
	if err := c.ShouldBindJSON(&request); err != nil {
		log.Printf("bind user preferences failed: user_id=%s err=%v", user.ID, err)
		fail(c, http.StatusBadRequest, "请求格式不正确")
		return
	}
	if request.Preferences == nil {
		request.Preferences = map[string]any{}
	}
	raw, err := json.Marshal(request.Preferences)
	if err != nil || len(raw) > userPreferencesPayloadLimit {
		log.Printf("marshal user preferences failed: user_id=%s size=%d err=%v", user.ID, len(raw), err)
		fail(c, http.StatusBadRequest, "偏好内容不合法")
		return
	}
	encrypted, err := a.encryptChannelKey(string(raw))
	if err != nil {
		log.Printf("encrypt user preferences failed: user_id=%s err=%v", user.ID, err)
		fail(c, http.StatusInternalServerError, "偏好保存失败")
		return
	}
	if _, err := a.db.Exec(c, `
		INSERT INTO user_preferences (user_id, data_encrypted, updated_at)
		VALUES ($1, $2, NOW())
		ON CONFLICT (user_id) DO UPDATE SET data_encrypted = EXCLUDED.data_encrypted, updated_at = NOW()
	`, user.ID, encrypted); err != nil {
		log.Printf("save user preferences failed: user_id=%s err=%v", user.ID, err)
		fail(c, http.StatusInternalServerError, "偏好保存失败")
		return
	}
	c.Status(http.StatusNoContent)
}
