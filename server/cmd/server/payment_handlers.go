package main

import (
	"crypto/md5"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
)

const paymentProviderEpay = "epay"

func (a *app) paymentConfigured() bool {
	return a.config.paymentPublicURL != "" && a.config.epayAPIURL != "" && a.config.epayPID != "" && a.config.epayKey != ""
}

func (a *app) listRechargePackages(c *gin.Context) {
	if _, ok := a.currentUser(c); !ok {
		fail(c, http.StatusUnauthorized, "请先登录")
		return
	}
	rows, err := a.db.Query(c, "SELECT id::text, name, amount_cents, credits FROM payment_packages WHERE enabled=TRUE ORDER BY sort_order, amount_cents")
	if err != nil {
		fail(c, http.StatusInternalServerError, "充值套餐读取失败")
		return
	}
	defer rows.Close()
	items := make([]gin.H, 0)
	for rows.Next() {
		var id, name string
		var amountCents int
		var credits int64
		if rows.Scan(&id, &name, &amountCents, &credits) != nil {
			fail(c, http.StatusInternalServerError, "充值套餐读取失败")
			return
		}
		items = append(items, gin.H{"id": id, "name": name, "amount": displayAmount(amountCents), "credits": displayCredit(credits)})
	}
	if rows.Err() != nil {
		fail(c, http.StatusInternalServerError, "充值套餐读取失败")
		return
	}
	c.JSON(http.StatusOK, gin.H{"configured": a.paymentConfigured(), "enabled": a.onlinePaymentEnabled(c), "provider": paymentProviderEpay, "items": items})
}

func (a *app) createRechargeOrder(c *gin.Context) {
	user, ok := a.currentUser(c)
	if !ok {
		fail(c, http.StatusUnauthorized, "请先登录")
		return
	}
	if !a.paymentConfigured() {
		fail(c, http.StatusBadRequest, "支付服务未配置")
		return
	}
	if !a.onlinePaymentEnabled(c) {
		fail(c, http.StatusBadRequest, "在线支付未开启")
		return
	}
	var request struct {
		PackageID string `json:"packageId"`
		Amount    int    `json:"amount"`
	}
	if c.ShouldBindJSON(&request) != nil {
		fail(c, http.StatusBadRequest, "请求格式不正确")
		return
	}
	packageID := strings.TrimSpace(request.PackageID)
	paymentType := "cashier"
	packageName := "自定义充值"
	var amountCents int
	var credits int64
	var packageIDValue any
	if packageID != "" {
		if err := a.db.QueryRow(c, "SELECT name, amount_cents, credits FROM payment_packages WHERE id=$1 AND enabled=TRUE", packageID).Scan(&packageName, &amountCents, &credits); err != nil {
			fail(c, http.StatusBadRequest, "充值套餐不可用")
			return
		}
		packageIDValue = packageID
	} else {
		if request.Amount < 1 || request.Amount > 50000 {
			fail(c, http.StatusBadRequest, "自定义金额必须是 1-50000 元")
			return
		}
		amountCents = request.Amount * 100
		credits = int64(amountCents)
	}
	orderID, err := randomUUID()
	if err != nil {
		fail(c, http.StatusInternalServerError, "充值订单创建失败")
		return
	}
	orderNo := newPaymentOrderNo(orderID)
	expiresAt := time.Now().Add(30 * time.Minute)
	payURL := a.buildEpayURL(orderNo, packageName, amountCents)
	if _, err := a.db.Exec(c, `INSERT INTO payment_orders (id, order_no, user_id, package_id, provider, payment_type, amount_cents, credits, status, pay_url, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9,$10)`, orderID, orderNo, user.ID, packageIDValue, paymentProviderEpay, paymentType, amountCents, credits, payURL, expiresAt); err != nil {
		fail(c, http.StatusInternalServerError, "充值订单创建失败")
		return
	}
	c.JSON(http.StatusOK, gin.H{"id": orderID, "orderNo": orderNo, "provider": paymentProviderEpay, "paymentType": paymentType, "amount": displayAmount(amountCents), "credits": displayCredit(credits), "status": "pending", "payUrl": payURL, "expiresAt": expiresAt})
}

func (a *app) getRechargeOrder(c *gin.Context) {
	user, ok := a.currentUser(c)
	if !ok {
		fail(c, http.StatusUnauthorized, "请先登录")
		return
	}
	var id, orderNo, provider, paymentType, status, payURL, tradeNo string
	var amountCents int
	var credits int64
	var expiresAt, createdAt, updatedAt time.Time
	var paidAt, creditedAt *time.Time
	err := a.db.QueryRow(c, `SELECT id::text, order_no, provider, payment_type, amount_cents, credits, status, pay_url, provider_trade_no, expires_at, paid_at, credited_at, created_at, updated_at FROM payment_orders WHERE id=$1 AND user_id=$2`, c.Param("id"), user.ID).Scan(&id, &orderNo, &provider, &paymentType, &amountCents, &credits, &status, &payURL, &tradeNo, &expiresAt, &paidAt, &creditedAt, &createdAt, &updatedAt)
	if err != nil {
		fail(c, http.StatusNotFound, "充值订单不存在")
		return
	}
	c.JSON(http.StatusOK, gin.H{"id": id, "orderNo": orderNo, "provider": provider, "paymentType": paymentType, "amount": displayAmount(amountCents), "credits": displayCredit(credits), "status": status, "payUrl": payURL, "providerTradeNo": tradeNo, "expiresAt": expiresAt, "paidAt": paidAt, "creditedAt": creditedAt, "createdAt": createdAt, "updatedAt": updatedAt})
}

func (a *app) epayNotify(c *gin.Context) {
	if !a.paymentConfigured() {
		c.String(http.StatusOK, "fail")
		return
	}
	if err := c.Request.ParseForm(); err != nil {
		c.String(http.StatusOK, "fail")
		return
	}
	params := formParams(c.Request.Form)
	if strings.TrimSpace(params["pid"]) != a.config.epayPID || !verifyEpaySign(params, a.config.epayKey) || strings.ToUpper(params["trade_status"]) != "TRADE_SUCCESS" {
		c.String(http.StatusOK, "fail")
		return
	}
	orderNo := strings.TrimSpace(params["out_trade_no"])
	tradeNo := strings.TrimSpace(params["trade_no"])
	paidCents, ok := parseAmountCents(params["money"])
	if orderNo == "" || !ok {
		c.String(http.StatusOK, "fail")
		return
	}
	payload, _ := json.Marshal(params)
	tx, err := a.db.BeginTx(c, pgx.TxOptions{})
	if err != nil {
		c.String(http.StatusOK, "fail")
		return
	}
	defer func() { _ = tx.Rollback(c) }()
	var orderID, userID, status string
	var amountCents int
	var credits int64
	if err := tx.QueryRow(c, "SELECT id::text, user_id::text, amount_cents, credits, status FROM payment_orders WHERE order_no=$1 FOR UPDATE", orderNo).Scan(&orderID, &userID, &amountCents, &credits, &status); err != nil {
		c.String(http.StatusOK, "fail")
		return
	}
	if paidCents != amountCents {
		_, _ = tx.Exec(c, "UPDATE payment_orders SET callback_payload=$1, updated_at=NOW() WHERE id=$2", payload, orderID)
		_ = tx.Commit(c)
		c.String(http.StatusOK, "fail")
		return
	}
	if status == "credited" {
		c.String(http.StatusOK, "success")
		return
	}
	if status == "closed" || status == "expired" {
		c.String(http.StatusOK, "fail")
		return
	}
	if _, err := tx.Exec(c, "UPDATE payment_orders SET status='paid', provider_trade_no=$1, callback_payload=$2, paid_at=COALESCE(paid_at, NOW()), updated_at=NOW() WHERE id=$3", tradeNo, payload, orderID); err != nil {
		c.String(http.StatusOK, "fail")
		return
	}
	if _, err := applyCreditChange(c, tx, creditChange{UserID: userID, Amount: credits, Type: creditLedgerRecharge, ReferenceID: orderID, SourceType: "payment_order", Remark: "在线充值到账"}); err != nil {
		c.String(http.StatusOK, "fail")
		return
	}
	if _, err := tx.Exec(c, "UPDATE payment_orders SET status='credited', credited_at=NOW(), updated_at=NOW() WHERE id=$1", orderID); err != nil {
		c.String(http.StatusOK, "fail")
		return
	}
	if err := tx.Commit(c); err != nil {
		c.String(http.StatusOK, "fail")
		return
	}
	c.String(http.StatusOK, "success")
}

func (a *app) epayReturn(c *gin.Context) {
	target := "/usage"
	if orderNo := strings.TrimSpace(c.Query("out_trade_no")); orderNo != "" {
		target += "?payment=return&orderNo=" + url.QueryEscape(orderNo)
	}
	c.Redirect(http.StatusFound, target)
}

func (a *app) buildEpayURL(orderNo, packageName string, amountCents int) string {
	endpoint := a.config.epayAPIURL
	if !strings.HasSuffix(endpoint, ".php") {
		endpoint = strings.TrimRight(endpoint, "/") + "/submit.php"
	}
	params := map[string]string{
		"pid":          a.config.epayPID,
		"out_trade_no": orderNo,
		"notify_url":   a.config.paymentPublicURL + "/api/payments/epay/notify",
		"return_url":   a.config.paymentPublicURL + "/api/payments/epay/return",
		"name":         packageName,
		"money":        formatAmount(amountCents),
		"sitename":     a.config.epaySiteName,
	}
	params["sign"] = epaySign(params, a.config.epayKey)
	params["sign_type"] = "MD5"
	values := url.Values{}
	for key, value := range params {
		values.Set(key, value)
	}
	return endpoint + "?" + values.Encode()
}

func epaySign(params map[string]string, key string) string {
	keys := make([]string, 0, len(params))
	for name, value := range params {
		if name != "sign" && name != "sign_type" && strings.TrimSpace(value) != "" {
			keys = append(keys, name)
		}
	}
	sort.Strings(keys)
	parts := make([]string, 0, len(keys))
	for _, name := range keys {
		parts = append(parts, name+"="+params[name])
	}
	sum := md5.Sum([]byte(strings.Join(parts, "&") + key))
	return hex.EncodeToString(sum[:])
}

func verifyEpaySign(params map[string]string, key string) bool {
	return strings.EqualFold(strings.TrimSpace(params["sign"]), epaySign(params, key))
}

func formParams(values url.Values) map[string]string {
	params := make(map[string]string, len(values))
	for key := range values {
		params[key] = values.Get(key)
	}
	return params
}

func newPaymentOrderNo(orderID string) string {
	return "NC" + time.Now().Format("20060102150405") + strings.ToUpper(strings.ReplaceAll(orderID, "-", "")[:10])
}

func displayAmount(cents int) float64 {
	return float64(cents) / 100
}

func formatAmount(cents int) string {
	return fmt.Sprintf("%.2f", displayAmount(cents))
}

func parseAmountCents(value string) (int, bool) {
	amount, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
	if err != nil || amount <= 0 {
		return 0, false
	}
	cents := int(amount*100 + 0.5)
	return cents, true
}
