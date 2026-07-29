package main

import (
	"context"
	"encoding/json"

	"github.com/jackc/pgx/v5"
)

func writeAdminAudit(ctx context.Context, tx pgx.Tx, adminID, action, targetType, targetID string, details map[string]any) error {
	id, err := randomUUID()
	if err != nil {
		return err
	}
	return writeAdminAuditWithID(ctx, tx, id, adminID, action, targetType, targetID, details)
}

func writeAdminAuditWithID(ctx context.Context, tx pgx.Tx, id, adminID, action, targetType, targetID string, details map[string]any) error {
	payload, err := json.Marshal(details)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, "INSERT INTO admin_audit_logs (id, admin_id, action, target_type, target_id, details) VALUES ($1,$2,$3,$4,$5,$6)", id, adminID, action, targetType, targetID, payload)
	return err
}
