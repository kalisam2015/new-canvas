package main

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"fmt"
	"math/big"
	"mime"
	"net"
	"net/http"
	"net/mail"
	"net/smtp"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
)

const (
	emailCodePurposeRegister = "register"
	emailCodeTTL             = 10 * time.Minute
	emailCodeCooldown        = time.Minute
)

func (a *app) sendEmailVerificationCode(c *gin.Context) {
	var request struct {
		Email   string `json:"email"`
		Purpose string `json:"purpose"`
	}
	if c.ShouldBindJSON(&request) != nil {
		fail(c, http.StatusBadRequest, "请求格式不正确")
		return
	}
	email := strings.ToLower(strings.TrimSpace(request.Email))
	purpose := strings.TrimSpace(request.Purpose)
	if purpose == "" {
		purpose = emailCodePurposeRegister
	}
	if purpose != emailCodePurposeRegister || !validEmail(email) {
		fail(c, http.StatusBadRequest, "邮箱地址不正确")
		return
	}
	if !a.smtpConfigured() {
		fail(c, http.StatusBadRequest, "邮箱服务未配置")
		return
	}
	if !a.allowAuthRequest(c, "email-code-ip", c.ClientIP(), 20, time.Hour) || !a.allowAuthRequest(c, "email-code-email", email, 5, time.Hour) {
		return
	}
	var exists bool
	if err := a.db.QueryRow(c, "SELECT EXISTS (SELECT 1 FROM users WHERE LOWER(email)=LOWER($1))", email).Scan(&exists); err != nil {
		fail(c, http.StatusInternalServerError, "邮箱检查失败")
		return
	}
	if exists {
		fail(c, http.StatusConflict, "该邮箱已被注册")
		return
	}
	var recent bool
	if err := a.db.QueryRow(c, "SELECT EXISTS (SELECT 1 FROM email_verification_codes WHERE email=$1 AND purpose=$2 AND created_at > NOW() - $3::interval)", email, purpose, fmt.Sprintf("%d seconds", int(emailCodeCooldown.Seconds()))).Scan(&recent); err != nil {
		fail(c, http.StatusInternalServerError, "验证码检查失败")
		return
	}
	if recent {
		fail(c, http.StatusTooManyRequests, "验证码发送太频繁，请稍后再试")
		return
	}
	code, err := randomEmailCode()
	if err != nil {
		fail(c, http.StatusInternalServerError, "验证码生成失败")
		return
	}
	id, err := randomUUID()
	if err != nil {
		fail(c, http.StatusInternalServerError, "验证码生成失败")
		return
	}
	tx, err := a.db.BeginTx(c, pgx.TxOptions{})
	if err != nil {
		fail(c, http.StatusInternalServerError, "验证码保存失败")
		return
	}
	defer func() { _ = tx.Rollback(c) }()
	if _, err := tx.Exec(c, "UPDATE email_verification_codes SET used_at=NOW() WHERE email=$1 AND purpose=$2 AND used_at IS NULL", email, purpose); err != nil {
		fail(c, http.StatusInternalServerError, "验证码保存失败")
		return
	}
	if _, err := tx.Exec(c, "INSERT INTO email_verification_codes (id, email, purpose, code_hash, ip, expires_at) VALUES ($1,$2,$3,$4,$5,NOW()+$6::interval)", id, email, purpose, a.emailCodeHash(email, purpose, code), c.ClientIP(), fmt.Sprintf("%d seconds", int(emailCodeTTL.Seconds()))); err != nil {
		fail(c, http.StatusInternalServerError, "验证码保存失败")
		return
	}
	if err := a.sendEmailCode(email, code); err != nil {
		fail(c, http.StatusBadGateway, "验证码邮件发送失败")
		return
	}
	if err := tx.Commit(c); err != nil {
		fail(c, http.StatusInternalServerError, "验证码保存失败")
		return
	}
	c.JSON(http.StatusOK, gin.H{"expiresIn": int(emailCodeTTL.Seconds()), "cooldown": int(emailCodeCooldown.Seconds())})
}

func (a *app) consumeEmailVerificationCodeTx(c *gin.Context, tx pgx.Tx, email, purpose, code string) bool {
	email = strings.ToLower(strings.TrimSpace(email))
	code = strings.TrimSpace(code)
	if code == "" {
		fail(c, http.StatusBadRequest, "请输入邮箱验证码")
		return false
	}
	var id string
	err := tx.QueryRow(c, "SELECT id::text FROM email_verification_codes WHERE email=$1 AND purpose=$2 AND code_hash=$3 AND used_at IS NULL AND expires_at > NOW() ORDER BY created_at DESC LIMIT 1 FOR UPDATE", email, purpose, a.emailCodeHash(email, purpose, code)).Scan(&id)
	if err != nil {
		fail(c, http.StatusBadRequest, "邮箱验证码错误或已过期")
		return false
	}
	if _, err := tx.Exec(c, "UPDATE email_verification_codes SET used_at=NOW() WHERE id=$1", id); err != nil {
		fail(c, http.StatusInternalServerError, "邮箱验证码校验失败")
		return false
	}
	return true
}

func (a *app) emailCodeHash(email, purpose, code string) string {
	mac := hmac.New(sha256.New, a.config.jwtSecret)
	mac.Write([]byte(strings.ToLower(strings.TrimSpace(email))))
	mac.Write([]byte("|"))
	mac.Write([]byte(purpose))
	mac.Write([]byte("|"))
	mac.Write([]byte(strings.TrimSpace(code)))
	return hex.EncodeToString(mac.Sum(nil))
}

func randomEmailCode() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1000000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%06d", n.Int64()), nil
}

func (a *app) sendEmailCode(to, code string) error {
	from := mail.Address{Name: sanitizeEmailHeader(a.config.smtpFromName), Address: a.config.smtpFromEmail}
	subject := mime.QEncoding.Encode("UTF-8", "new-canvas 注册验证码")
	body := fmt.Sprintf("你的 new-canvas 注册验证码是：%s\n\n验证码 10 分钟内有效。如果不是你本人操作，请忽略这封邮件。", code)
	message := strings.Join([]string{
		"From: " + from.String(),
		"To: " + to,
		"Subject: " + subject,
		"MIME-Version: 1.0",
		"Content-Type: text/plain; charset=UTF-8",
		"",
		body,
	}, "\r\n")
	addr := net.JoinHostPort(a.config.smtpHost, fmt.Sprint(a.config.smtpPort))
	auth := smtp.PlainAuth("", a.config.smtpUsername, a.config.smtpPassword, a.config.smtpHost)
	if a.config.smtpPort == 465 {
		conn, err := tls.Dial("tcp", addr, &tls.Config{ServerName: a.config.smtpHost, MinVersion: tls.VersionTLS12})
		if err != nil {
			return err
		}
		defer conn.Close()
		client, err := smtp.NewClient(conn, a.config.smtpHost)
		if err != nil {
			return err
		}
		defer client.Close()
		return sendSMTPMessage(client, auth, a.config.smtpFromEmail, to, []byte(message))
	}
	client, err := smtp.Dial(addr)
	if err != nil {
		return err
	}
	defer client.Close()
	if ok, _ := client.Extension("STARTTLS"); ok {
		if err := client.StartTLS(&tls.Config{ServerName: a.config.smtpHost, MinVersion: tls.VersionTLS12}); err != nil {
			return err
		}
	}
	return sendSMTPMessage(client, auth, a.config.smtpFromEmail, to, []byte(message))
}

func sendSMTPMessage(client *smtp.Client, auth smtp.Auth, from, to string, message []byte) error {
	if err := client.Auth(auth); err != nil {
		return err
	}
	if err := client.Mail(from); err != nil {
		return err
	}
	if err := client.Rcpt(to); err != nil {
		return err
	}
	writer, err := client.Data()
	if err != nil {
		return err
	}
	if _, err := writer.Write(message); err != nil {
		_ = writer.Close()
		return err
	}
	if err := writer.Close(); err != nil {
		return err
	}
	return client.Quit()
}

func sanitizeEmailHeader(value string) string {
	return strings.NewReplacer("\r", "", "\n", "").Replace(value)
}
