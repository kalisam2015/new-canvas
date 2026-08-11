package main

import (
	"context"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
)

func (a *app) register(c *gin.Context) {
	if !a.allowAuthRequest(c, "register", c.ClientIP(), 20, time.Hour) {
		return
	}
	if !a.isSetupComplete(c) {
		fail(c, http.StatusForbidden, "请先完成系统初始化")
		return
	}
	var request struct {
		Username    string `json:"username"`
		DisplayName string `json:"displayName"`
		Email       string `json:"email"`
		Password    string `json:"password"`
		EmailCode   string `json:"emailCode"`
	}
	if err := c.ShouldBindJSON(&request); err != nil {
		fail(c, http.StatusBadRequest, "请求格式不正确")
		return
	}
	request.Username = strings.TrimSpace(request.Username)
	request.DisplayName = strings.TrimSpace(request.DisplayName)
	request.Email = strings.ToLower(strings.TrimSpace(request.Email))
	if !validUsername(request.Username) || !validEmail(request.Email) || !validPassword(request.Password) {
		fail(c, http.StatusBadRequest, "请填写 3-32 位用户名、有效邮箱和至少 8 位密码")
		return
	}
	if request.DisplayName == "" {
		request.DisplayName = request.Username
	}
	if utf8.RuneCountInString(request.DisplayName) > 32 {
		fail(c, http.StatusBadRequest, "昵称不能超过 32 个字符")
		return
	}
	hash, err := hashPassword(request.Password)
	if err != nil {
		fail(c, http.StatusInternalServerError, "账户创建失败")
		return
	}
	id, err := randomUUID()
	if err != nil {
		fail(c, http.StatusInternalServerError, "账户创建失败")
		return
	}
	tx, err := a.db.BeginTx(c, pgx.TxOptions{})
	if err != nil {
		fail(c, http.StatusInternalServerError, "账户创建失败")
		return
	}
	defer func() { _ = tx.Rollback(c) }()
	var created user
	err = tx.QueryRow(c, `INSERT INTO users (id, username, display_name, email, password_hash) VALUES ($1, $2, $3, $4, $5) RETURNING id, username, display_name, email, avatar_url, role`, id, request.Username, request.DisplayName, request.Email, hash).Scan(&created.ID, &created.Username, &created.DisplayName, &created.Email, &created.AvatarURL, &created.Role)
	if err != nil {
		if isUniqueViolation(err) {
			fail(c, http.StatusConflict, "用户名或邮箱已被注册")
			return
		}
		fail(c, http.StatusInternalServerError, "账户创建失败")
		return
	}
	if _, err := tx.Exec(c, "INSERT INTO credit_accounts (user_id) VALUES ($1)", created.ID); err != nil {
		fail(c, http.StatusInternalServerError, "账户创建失败")
		return
	}
	if a.emailVerificationRequired(c) && !a.consumeEmailVerificationCodeTx(c, tx, request.Email, emailCodePurposeRegister, request.EmailCode) {
		return
	}
	if err := tx.Commit(c); err != nil {
		fail(c, http.StatusInternalServerError, "账户创建失败")
		return
	}
	a.createSession(c, created)
}

func (a *app) setupStatus(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"initialized": a.isSetupComplete(c)})
}

func (a *app) setup(c *gin.Context) {
	if !a.allowAuthRequest(c, "setup", c.ClientIP(), 20, time.Hour) {
		return
	}
	var request struct {
		Username        string `json:"username"`
		DisplayName     string `json:"displayName"`
		Email           string `json:"email"`
		Password        string `json:"password"`
		ConfirmPassword string `json:"confirmPassword"`
	}
	if err := c.ShouldBindJSON(&request); err != nil {
		fail(c, http.StatusBadRequest, "请求格式不正确")
		return
	}
	request.Username = strings.TrimSpace(request.Username)
	request.DisplayName = strings.TrimSpace(request.DisplayName)
	request.Email = strings.ToLower(strings.TrimSpace(request.Email))
	if request.DisplayName == "" {
		request.DisplayName = request.Username
	}
	if !validUsername(request.Username) || (request.Email != "" && !validEmail(request.Email)) || !validPassword(request.Password) || request.Password != request.ConfirmPassword || utf8.RuneCountInString(request.DisplayName) > 32 {
		fail(c, http.StatusBadRequest, "请填写有效的管理员信息，并确认两次密码一致")
		return
	}
	hash, err := hashPassword(request.Password)
	if err != nil {
		fail(c, http.StatusInternalServerError, "管理员创建失败")
		return
	}
	id, err := randomUUID()
	if err != nil {
		fail(c, http.StatusInternalServerError, "管理员创建失败")
		return
	}
	tx, err := a.db.BeginTx(c, pgx.TxOptions{})
	if err != nil {
		fail(c, http.StatusInternalServerError, "管理员创建失败")
		return
	}
	defer func() { _ = tx.Rollback(c) }()
	var initialized string
	if err := tx.QueryRow(c, "SELECT value FROM app_settings WHERE key = 'setup_completed' FOR UPDATE").Scan(&initialized); err != nil {
		fail(c, http.StatusInternalServerError, "初始化状态读取失败")
		return
	}
	if initialized == "true" {
		fail(c, http.StatusConflict, "系统已完成初始化")
		return
	}
	var count int
	if err := tx.QueryRow(c, "SELECT COUNT(*) FROM users").Scan(&count); err != nil || count != 0 {
		fail(c, http.StatusConflict, "系统已有账户，无法初始化")
		return
	}
	var created user
	err = tx.QueryRow(c, `INSERT INTO users (id, username, display_name, email, password_hash, role) VALUES ($1, $2, $3, $4, $5, 'admin') RETURNING id, username, display_name, email, avatar_url, role`, id, request.Username, request.DisplayName, request.Email, hash).Scan(&created.ID, &created.Username, &created.DisplayName, &created.Email, &created.AvatarURL, &created.Role)
	if err != nil {
		fail(c, http.StatusConflict, "管理员账号或邮箱已存在")
		return
	}
	if _, err := tx.Exec(c, "INSERT INTO credit_accounts (user_id) VALUES ($1)", id); err != nil {
		fail(c, http.StatusInternalServerError, "管理员创建失败")
		return
	}
	if _, err := tx.Exec(c, "UPDATE app_settings SET value = 'true' WHERE key = 'setup_completed'"); err != nil {
		fail(c, http.StatusInternalServerError, "初始化状态保存失败")
		return
	}
	if err := tx.Commit(c); err != nil {
		fail(c, http.StatusInternalServerError, "管理员创建失败")
		return
	}
	a.createSession(c, created)
}

func (a *app) isSetupComplete(ctx context.Context) bool {
	var value string
	return a.db.QueryRow(ctx, "SELECT value FROM app_settings WHERE key = 'setup_completed'").Scan(&value) == nil && value == "true"
}

func (a *app) login(c *gin.Context) {
	var request struct {
		Account  string `json:"account"`
		Password string `json:"password"`
	}
	if err := c.ShouldBindJSON(&request); err != nil {
		fail(c, http.StatusBadRequest, "请求格式不正确")
		return
	}
	account := strings.ToLower(strings.TrimSpace(request.Account))
	if !a.allowAuthRequest(c, "login-ip", c.ClientIP(), 80, 10*time.Minute) || !a.allowAuthRequest(c, "login-account", account, 20, 10*time.Minute) {
		return
	}
	var found user
	var passwordHash string
	err := a.db.QueryRow(c, `SELECT id, username, display_name, email, avatar_url, role, password_hash FROM users WHERE (LOWER(email) = $1 OR LOWER(username) = $1) AND status = 'active'`, account).Scan(&found.ID, &found.Username, &found.DisplayName, &found.Email, &found.AvatarURL, &found.Role, &passwordHash)
	if err != nil || !verifyPassword(request.Password, passwordHash) {
		fail(c, http.StatusUnauthorized, "账号或密码错误")
		return
	}
	_, _ = a.db.Exec(c, "UPDATE users SET last_login_at = NOW() WHERE id = $1", found.ID)
	a.createSession(c, found)
}

func (a *app) me(c *gin.Context) {
	found, ok := a.currentUser(c)
	if !ok {
		fail(c, http.StatusUnauthorized, "登录已失效")
		return
	}
	preferences, err := a.loadUserPreferences(c, found.ID)
	if err != nil {
		preferences = map[string]any{}
	}
	c.JSON(http.StatusOK, gin.H{"user": found, "preferences": preferences})
}

func (a *app) logout(c *gin.Context) {
	if token, err := c.Cookie(a.config.cookieName); err == nil {
		_, _ = a.db.Exec(c, "UPDATE user_sessions SET revoked_at = NOW() WHERE token_hash = $1", tokenHash(token))
	}
	a.clearSessionCookie(c)
	c.Status(http.StatusNoContent)
}

func (a *app) updateProfile(c *gin.Context) {
	found, ok := a.currentUser(c)
	if !ok {
		fail(c, http.StatusUnauthorized, "登录已失效")
		return
	}
	var request struct {
		DisplayName string `json:"displayName"`
		AvatarURL   string `json:"avatarUrl"`
	}
	if err := c.ShouldBindJSON(&request); err != nil {
		fail(c, http.StatusBadRequest, "请求格式不正确")
		return
	}
	request.DisplayName = strings.TrimSpace(request.DisplayName)
	request.AvatarURL = strings.TrimSpace(request.AvatarURL)
	if request.DisplayName == "" || utf8.RuneCountInString(request.DisplayName) > 32 {
		fail(c, http.StatusBadRequest, "昵称需为 1-32 个字符")
		return
	}
	if len(request.AvatarURL) > 1024 || (request.AvatarURL != "" && !strings.HasPrefix(request.AvatarURL, "https://") && !strings.HasPrefix(request.AvatarURL, "http://")) {
		fail(c, http.StatusBadRequest, "头像地址需为有效的 http 或 https 链接")
		return
	}
	err := a.db.QueryRow(c, `UPDATE users SET display_name = $1, avatar_url = $2, updated_at = NOW() WHERE id = $3 RETURNING id, username, display_name, email, avatar_url, role`, request.DisplayName, request.AvatarURL, found.ID).Scan(&found.ID, &found.Username, &found.DisplayName, &found.Email, &found.AvatarURL, &found.Role)
	if err != nil {
		fail(c, http.StatusInternalServerError, "个人信息保存失败")
		return
	}
	c.JSON(http.StatusOK, gin.H{"user": found})
}

func (a *app) changePassword(c *gin.Context) {
	found, ok := a.currentUser(c)
	if !ok {
		fail(c, http.StatusUnauthorized, "登录已失效")
		return
	}
	var request struct {
		CurrentPassword string `json:"currentPassword"`
		NewPassword     string `json:"newPassword"`
	}
	if err := c.ShouldBindJSON(&request); err != nil {
		fail(c, http.StatusBadRequest, "请求格式不正确")
		return
	}
	if !validPassword(request.NewPassword) {
		fail(c, http.StatusBadRequest, "新密码至少需要 8 位")
		return
	}
	var currentHash string
	if err := a.db.QueryRow(c, "SELECT password_hash FROM users WHERE id = $1", found.ID).Scan(&currentHash); err != nil || !verifyPassword(request.CurrentPassword, currentHash) {
		fail(c, http.StatusUnauthorized, "当前密码错误")
		return
	}
	hash, err := hashPassword(request.NewPassword)
	if err != nil {
		fail(c, http.StatusInternalServerError, "密码修改失败")
		return
	}
	if _, err := a.db.Exec(c, "UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2", hash, found.ID); err != nil {
		fail(c, http.StatusInternalServerError, "密码修改失败")
		return
	}
	if _, err := a.db.Exec(c, "UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL", found.ID); err != nil {
		fail(c, http.StatusInternalServerError, "密码修改失败")
		return
	}
	a.clearSessionCookie(c)
	c.Status(http.StatusNoContent)
}
