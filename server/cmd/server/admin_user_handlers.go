package main

import (
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
)

func (a *app) listAdminUsers(c *gin.Context) {
	if _, ok := a.requireAdmin(c); !ok {
		return
	}
	keyword := strings.TrimSpace(c.Query("keyword"))
	status := strings.TrimSpace(c.Query("status"))
	if status != "" && status != "active" && status != "disabled" {
		fail(c, http.StatusBadRequest, "用户状态无效")
		return
	}
	rows, err := a.db.Query(c, `SELECT u.id, u.username, u.display_name, u.email, u.role, u.status, ca.balance, u.created_at, u.last_login_at FROM users u JOIN credit_accounts ca ON ca.user_id = u.id WHERE ($1 = '' OR u.username ILIKE '%' || $1 || '%' OR u.display_name ILIKE '%' || $1 || '%' OR u.email ILIKE '%' || $1 || '%') AND ($2 = '' OR u.status = $2) ORDER BY u.created_at DESC LIMIT 200`, keyword, status)
	if err != nil {
		fail(c, http.StatusInternalServerError, "用户列表读取失败")
		return
	}
	defer rows.Close()
	items := make([]gin.H, 0)
	for rows.Next() {
		var id, username, displayName, email, role, userStatus string
		var balance int64
		var createdAt time.Time
		var lastLoginAt *time.Time
		if err := rows.Scan(&id, &username, &displayName, &email, &role, &userStatus, &balance, &createdAt, &lastLoginAt); err != nil {
			fail(c, http.StatusInternalServerError, "用户列表读取失败")
			return
		}
		items = append(items, gin.H{"id": id, "username": username, "displayName": displayName, "email": email, "role": role, "status": userStatus, "balance": displayCredit(balance), "createdAt": createdAt, "lastLoginAt": lastLoginAt})
	}
	c.JSON(http.StatusOK, gin.H{"items": items})
}

func (a *app) updateAdminUser(c *gin.Context) {
	admin, ok := a.requireAdmin(c)
	if !ok {
		return
	}
	var request struct {
		DisplayName *string `json:"displayName"`
		Status      *string `json:"status"`
		Role        *string `json:"role"`
		Password    string  `json:"password"`
		Balance     *float64 `json:"balance"`
		Remark      string  `json:"remark"`
	}
	if err := c.ShouldBindJSON(&request); err != nil {
		fail(c, http.StatusBadRequest, "请求格式不正确")
		return
	}
	tx, err := a.db.BeginTx(c, pgx.TxOptions{})
	if err != nil {
		fail(c, http.StatusInternalServerError, "用户更新失败")
		return
	}
	defer func() { _ = tx.Rollback(c) }()
	auditID, err := randomUUID()
	if err != nil {
		fail(c, http.StatusInternalServerError, "管理员操作日志创建失败")
		return
	}
	var displayName, role, status string
	var balance int64
	if err := tx.QueryRow(c, `SELECT u.display_name, u.role, u.status, ca.balance FROM users u JOIN credit_accounts ca ON ca.user_id = u.id WHERE u.id = $1 FOR UPDATE`, c.Param("id")).Scan(&displayName, &role, &status, &balance); err != nil {
		fail(c, http.StatusNotFound, "用户不存在")
		return
	}
	before := map[string]any{"displayName": displayName, "role": role, "status": status, "balance": displayCredit(balance)}
	if request.DisplayName != nil {
		displayName = strings.TrimSpace(*request.DisplayName)
		if displayName == "" || utf8.RuneCountInString(displayName) > 32 {
			fail(c, http.StatusBadRequest, "昵称需为 1-32 个字符")
			return
		}
	}
	if request.Status != nil {
		status = *request.Status
		if status != "active" && status != "disabled" {
			fail(c, http.StatusBadRequest, "用户状态无效")
			return
		}
	}
	if request.Role != nil {
		role = *request.Role
		if role != "user" && role != "admin" {
			fail(c, http.StatusBadRequest, "用户角色无效")
			return
		}
	}
	if c.Param("id") == admin.ID && (status != "active" || role != "admin") {
		fail(c, http.StatusBadRequest, "不能停用自己或移除自己的管理员角色")
		return
	}
	if before["role"] == "admin" && (role != "admin" || status != "active") {
		var activeAdmins int
		if err := tx.QueryRow(c, "SELECT COUNT(*) FROM users WHERE role = 'admin' AND status = 'active'").Scan(&activeAdmins); err != nil || activeAdmins <= 1 {
			fail(c, http.StatusBadRequest, "系统必须至少保留一个启用的管理员")
			return
		}
	}
	if _, err := tx.Exec(c, "UPDATE users SET display_name = $1, role = $2, status = $3, updated_at = NOW() WHERE id = $4", displayName, role, status, c.Param("id")); err != nil {
		fail(c, http.StatusInternalServerError, "用户更新失败")
		return
	}
	if request.Password != "" {
		if !validPassword(request.Password) {
			fail(c, http.StatusBadRequest, "重置密码至少需要 8 位")
			return
		}
		hash, err := hashPassword(request.Password)
		if err != nil {
			fail(c, http.StatusInternalServerError, "密码重置失败")
			return
		}
		if _, err := tx.Exec(c, "UPDATE users SET password_hash = $1 WHERE id = $2", hash, c.Param("id")); err != nil {
			fail(c, http.StatusInternalServerError, "密码重置失败")
			return
		}
		_, _ = tx.Exec(c, "UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL", c.Param("id"))
	}
	if request.Balance != nil {
		targetBalance, valid := parseCredit(*request.Balance)
		if !valid || targetBalance < 0 || targetBalance > 10_000_000_000 {
			fail(c, http.StatusBadRequest, "额度需在 0-1000000000 点之间，最多保留一位小数")
			return
		}
		if targetBalance != balance {
			delta := targetBalance - balance
			if strings.TrimSpace(request.Remark) == "" {
				fail(c, http.StatusBadRequest, "调整额度时必须填写管理员备注")
				return
			}
			if _, err := applyCreditChange(c, tx, creditChange{UserID: c.Param("id"), Amount: delta, Type: "admin_adjust", ReferenceID: c.Param("id"), SourceType: "user", AuditLogID: auditID, OperatorID: admin.ID, Remark: request.Remark}); err != nil {
				fail(c, http.StatusInternalServerError, "额度流水创建失败")
				return
			}
		}
	}
	afterBalance := balance
	if request.Balance != nil {
		afterBalance, _ = parseCredit(*request.Balance)
	}
	if err := writeAdminAuditWithID(c, tx, auditID, admin.ID, "user.update", "user", c.Param("id"), map[string]any{"before": before, "after": map[string]any{"displayName": displayName, "role": role, "status": status, "balance": displayCredit(afterBalance)}, "passwordReset": request.Password != "", "remark": strings.TrimSpace(request.Remark)}); err != nil {
		fail(c, http.StatusInternalServerError, "管理员操作日志创建失败")
		return
	}
	if err := tx.Commit(c); err != nil {
		fail(c, http.StatusInternalServerError, "用户更新失败")
		return
	}
	c.Status(http.StatusNoContent)
}
