package main

import (
	"context"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
)

const (
	emailVerificationSettingKey = "email_verification_required"
	onlinePaymentSettingKey     = "online_payment_enabled"
)

func (a *app) publicAuthSettings(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"emailVerificationRequired": a.emailVerificationRequired(c)})
}

func (a *app) getAdminSystemSettings(c *gin.Context) {
	if _, ok := a.requireAdmin(c); !ok {
		return
	}
	c.JSON(http.StatusOK, a.systemSettingsPayload(c))
}

func (a *app) updateAdminSystemSettings(c *gin.Context) {
	admin, ok := a.requireAdmin(c)
	if !ok {
		return
	}
	var request struct {
		EmailVerificationRequired *bool `json:"emailVerificationRequired"`
		OnlinePaymentEnabled      *bool `json:"onlinePaymentEnabled"`
	}
	if c.ShouldBindJSON(&request) != nil || (request.EmailVerificationRequired == nil && request.OnlinePaymentEnabled == nil) {
		fail(c, http.StatusBadRequest, "请求格式不正确")
		return
	}
	if request.EmailVerificationRequired != nil && *request.EmailVerificationRequired && !a.smtpConfigured() {
		fail(c, http.StatusBadRequest, "邮箱服务未配置，不能开启注册邮箱验证")
		return
	}
	if request.OnlinePaymentEnabled != nil && *request.OnlinePaymentEnabled && !a.paymentConfigured() {
		fail(c, http.StatusBadRequest, "支付服务未配置，不能开启在线支付")
		return
	}
	tx, err := a.db.BeginTx(c, pgx.TxOptions{})
	if err != nil {
		fail(c, http.StatusInternalServerError, "系统设置保存失败")
		return
	}
	defer func() { _ = tx.Rollback(c) }()
	changes := map[string]any{}
	if request.EmailVerificationRequired != nil {
		before := a.emailVerificationRequired(c)
		after := *request.EmailVerificationRequired
		if before != after {
			if _, err := tx.Exec(c, "INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", emailVerificationSettingKey, boolSettingValue(after)); err != nil {
				fail(c, http.StatusInternalServerError, "系统设置保存失败")
				return
			}
			changes[emailVerificationSettingKey] = map[string]any{"before": before, "after": after}
		}
	}
	if request.OnlinePaymentEnabled != nil {
		before := a.onlinePaymentEnabled(c)
		after := *request.OnlinePaymentEnabled
		if before != after {
			if _, err := tx.Exec(c, "INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", onlinePaymentSettingKey, boolSettingValue(after)); err != nil {
				fail(c, http.StatusInternalServerError, "系统设置保存失败")
				return
			}
			changes[onlinePaymentSettingKey] = map[string]any{"before": before, "after": after}
		}
	}
	if len(changes) > 0 {
		if err := writeAdminAudit(c, tx, admin.ID, "settings.update", "app_setting", "system", changes); err != nil {
			fail(c, http.StatusInternalServerError, "系统设置日志保存失败")
			return
		}
	}
	if err := tx.Commit(c); err != nil {
		fail(c, http.StatusInternalServerError, "系统设置保存失败")
		return
	}
	c.JSON(http.StatusOK, a.systemSettingsPayload(c))
}

func (a *app) systemSettingsPayload(ctx context.Context) gin.H {
	return gin.H{
		"emailVerificationRequired": a.emailVerificationRequired(ctx),
		"smtpConfigured":            a.smtpConfigured(),
		"onlinePaymentEnabled":      a.onlinePaymentEnabled(ctx),
		"paymentConfigured":         a.paymentConfigured(),
	}
}

func (a *app) emailVerificationRequired(ctx context.Context) bool {
	return boolAppSetting(ctx, a, emailVerificationSettingKey)
}

func (a *app) onlinePaymentEnabled(ctx context.Context) bool {
	return boolAppSetting(ctx, a, onlinePaymentSettingKey)
}

func boolAppSetting(ctx context.Context, a *app, key string) bool {
	var value string
	return a.db.QueryRow(ctx, "SELECT value FROM app_settings WHERE key=$1", key).Scan(&value) == nil && value == "true"
}

func (a *app) smtpConfigured() bool {
	return a.config.smtpHost != "" && a.config.smtpPort > 0 && a.config.smtpUsername != "" && a.config.smtpPassword != "" && a.config.smtpFromEmail != ""
}

func boolSettingValue(value bool) string {
	if value {
		return "true"
	}
	return "false"
}
