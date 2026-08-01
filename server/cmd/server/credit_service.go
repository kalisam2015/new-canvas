package main

import (
	"context"
	"errors"
	"math"
	"strings"

	"github.com/jackc/pgx/v5"
)

var errInsufficientCredit = errors.New("insufficient credit")
var errInvalidCreditChange = errors.New("invalid credit change")

const creditScale int64 = 10

func parseCredit(value float64) (int64, bool) {
	if math.IsNaN(value) || math.IsInf(value, 0) || value < 0 || value > 1_000_000_000 {
		return 0, false
	}
	scaled := value * float64(creditScale)
	rounded := math.Round(scaled)
	if math.Abs(scaled-rounded) > 0.000001 {
		return 0, false
	}
	return int64(rounded), true
}

func displayCredit(value int64) float64 {
	return float64(value) / float64(creditScale)
}

const (
	creditLedgerRecharge          = "recharge"
	creditLedgerAdminAdjust       = "admin_adjust"
	creditLedgerGenerationReserve = "generation_reserve"
	creditLedgerGenerationRefund  = "generation_refund"
)

type creditChange struct {
	UserID      string
	Amount      int64
	Type        string
	ReferenceID string
	SourceType  string
	AuditLogID  string
	OperatorID  string
	Remark      string
}

// applyCreditChange is the only write path for account balances and ledger rows.
func applyCreditChange(ctx context.Context, tx pgx.Tx, change creditChange) (int64, error) {
	if change.Amount == 0 || !validCreditLedgerType(change.Type) {
		return 0, errInvalidCreditChange
	}
	var balance int64
	if err := tx.QueryRow(ctx, "SELECT balance FROM credit_accounts WHERE user_id = $1 FOR UPDATE", change.UserID).Scan(&balance); err != nil {
		return 0, err
	}
	next := balance + change.Amount
	if next < 0 {
		return balance, errInsufficientCredit
	}
	if _, err := tx.Exec(ctx, "UPDATE credit_accounts SET balance = $1, updated_at = NOW() WHERE user_id = $2", next, change.UserID); err != nil {
		return balance, err
	}
	ledgerID, err := randomUUID()
	if err != nil {
		return balance, err
	}
	var referenceID, auditLogID, operatorID any
	if change.ReferenceID != "" {
		referenceID = change.ReferenceID
	}
	if change.OperatorID != "" {
		operatorID = change.OperatorID
	}
	if change.AuditLogID != "" {
		auditLogID = change.AuditLogID
	}
	sourceType := change.SourceType
	if sourceType == "" {
		switch change.Type {
		case creditLedgerRecharge:
			sourceType = "payment_order"
		case creditLedgerGenerationReserve, creditLedgerGenerationRefund:
			sourceType = "generation_order"
		default:
			sourceType = "legacy"
		}
	}
	if _, err := tx.Exec(ctx, "INSERT INTO credit_ledger (id, user_id, amount, balance_after, type, reference_id, source_type, audit_log_id, operator_id, remark) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", ledgerID, change.UserID, change.Amount, next, change.Type, referenceID, sourceType, auditLogID, operatorID, creditRemark(change.Remark)); err != nil {
		return balance, err
	}
	return next, nil
}

func adjustGenerationReservation(ctx context.Context, tx pgx.Tx, orderID, userID string, extra int64) (int64, error) {
	if extra == 0 {
		return 0, errInvalidCreditChange
	}
	change := creditChange{
		UserID:      userID,
		Amount:      -extra,
		ReferenceID: orderID,
		SourceType:  "generation_order",
		Remark:      "生成任务按实际用量结算",
	}
	if extra > 0 {
		change.Type = creditLedgerGenerationReserve
	} else {
		change.Type = creditLedgerGenerationRefund
	}
	return applyCreditChange(ctx, tx, change)
}

func validCreditLedgerType(value string) bool {
	switch value {
	case creditLedgerRecharge, creditLedgerAdminAdjust, creditLedgerGenerationReserve, creditLedgerGenerationRefund:
		return true
	}
	return false
}

func creditRemark(value string) string {
	runes := []rune(strings.TrimSpace(value))
	if len(runes) > 500 {
		runes = runes[:500]
	}
	return string(runes)
}
