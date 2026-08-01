package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"

	"github.com/jackc/pgx/v5"
)

func loadPricingRule(ctx context.Context, tx pgx.Tx, capability, model string, meta generationRequestMeta, result *pricingRule) error {
	rows, err := tx.Query(ctx, "SELECT id::text, model, operation, priority, billing_mode, credits, unit_credits, conditions FROM pricing_rules WHERE capability = $1 AND model IN ($2, '*') AND operation IN ($3, '*') AND enabled = TRUE FOR UPDATE", capability, model, meta.Operation)
	if err != nil {
		return err
	}
	defer rows.Close()
	best := -1
	bestPriority := 0
	ambiguous := false
	for rows.Next() {
		var item pricingRule
		var raw []byte
		if rows.Scan(&item.ID, &item.Model, &item.Operation, &item.Priority, &item.BillingMode, &item.Credits, &item.UnitCredits, &raw) != nil {
			continue
		}
		_ = json.Unmarshal(raw, &item.Conditions)
		if item.Conditions == nil {
			item.Conditions = map[string]any{}
		}
		if capability == "video" {
			if item.BillingMode != "per_second" {
				continue
			}
			tiers, conditions := readVideoPricingTiers(item.Conditions)
			item.Conditions = conditions
			if tier, _, tierMatches := matchVideoPricingTier(tiers, meta); tierMatches {
				item.UnitCredits = tier.Credits
				item.BillingMode = "per_second"
				item.MatchedTier = videoPricingTierMap(tier)
			} else if len(tiers) > 0 {
				continue
			}
			score, ok := pricingConditionScore(item.Conditions, meta)
			if !ok {
				continue
			}
			modelScore, modelMatches := pricingModelScore(item.Model, model)
			if !modelMatches {
				continue
			}
			tierScore := 0
			if item.MatchedTier != nil {
				tierScore = 1
			}
			score += tierScore + modelScore + pricingOperationScore(item.Operation, meta.Operation)
			if score > best || score == best && item.Priority > bestPriority {
				best = score
				bestPriority = item.Priority
				ambiguous = false
				*result = item
			} else if score == best && item.Priority == bestPriority {
				ambiguous = true
			}
			continue
		}
		score, ok := pricingConditionScore(item.Conditions, meta)
		modelScore, modelMatches := pricingModelScore(item.Model, model)
		if !modelMatches {
			continue
		}
		score += modelScore + pricingOperationScore(item.Operation, meta.Operation)
		if ok && (score > best || score == best && item.Priority > bestPriority) {
			best = score
			bestPriority = item.Priority
			ambiguous = false
			*result = item
		} else if ok && score == best && item.Priority == bestPriority {
			ambiguous = true
		}
	}
	if best < 0 || ambiguous {
		return errors.New("pricing unavailable")
	}
	return nil
}

func pricingOperationScore(ruleOperation, requestedOperation string) int {
	if ruleOperation == requestedOperation {
		return 100
	}
	return 0
}

type pricingRuleConflict struct {
	Number    int64
	Capability string
	Model     string
	Operation string
}

func findPricingRuleConflict(ctx context.Context, tx pgx.Tx, capability, model, operation string, conditions map[string]any, excludeID string, enabled bool) (*pricingRuleConflict, error) {
	if !enabled {
		return nil, nil
	}
	rows, err := tx.Query(ctx, "SELECT id::text, rule_number, model, operation, conditions FROM pricing_rules WHERE capability = $1 AND enabled = TRUE ORDER BY rule_number", capability)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	conditions = pricingMatchConditions(conditions)
	for rows.Next() {
		var id, existingModel, existingOperation string
		var number int64
		var raw []byte
		if err := rows.Scan(&id, &number, &existingModel, &existingOperation, &raw); err != nil {
			return nil, err
		}
		if id == excludeID {
			continue
		}
		existingConditions := map[string]any{}
		_ = json.Unmarshal(raw, &existingConditions)
		existingConditions = pricingMatchConditions(existingConditions)
		if !pricingRuleScopesConflict(model, operation, conditions, existingModel, existingOperation, existingConditions) {
			continue
		}
		return &pricingRuleConflict{Number: number, Capability: capability, Model: existingModel, Operation: existingOperation}, nil
	}
	return nil, rows.Err()
}

func pricingRuleScopesConflict(model, operation string, conditions map[string]any, existingModel, existingOperation string, existingConditions map[string]any) bool {
	return pricingScopesOverlap(model, operation, conditions, existingModel, existingOperation, existingConditions)
}

func pricingMatchConditions(conditions map[string]any) map[string]any {
	result := map[string]any{}
	for key, value := range conditions {
		if key != "videoTiers" && key != "charsPerSecond" {
			result[key] = value
		}
	}
	return result
}

func pricingScopesOverlap(modelA, operationA string, conditionsA map[string]any, modelB, operationB string, conditionsB map[string]any) bool {
	if modelA != "*" && modelB != "*" && modelA != modelB {
		return false
	}
	if operationA != "*" && operationB != "*" && operationA != operationB {
		return false
	}
	for key, valueA := range conditionsA {
		if valueB, ok := conditionsB[key]; ok && !pricingValueEqual(valueA, valueB) {
			return false
		}
	}
	return true
}

func formatPricingRuleConflict(conflict pricingRuleConflict) string {
	model := conflict.Model
	if model == "*" {
		model = "不限模型"
	}
	operation := conflict.Operation
	switch operation {
	case "*":
		operation = "不限操作"
	case "edit":
		operation = "图生图（编辑）"
	case "analyze":
		operation = "分析视频"
	case "transcription":
		operation = "语音转写"
	case "generate":
		operation = map[string]string{"image": "文生图", "video": "生成视频", "audio": "生成音频", "text": "生成文本"}[conflict.Capability]
	}
	capability := map[string]string{"image": "图片", "video": "视频", "video-analysis": "视频理解", "audio": "音频", "transcription": "语音转写", "text": "文本"}[conflict.Capability]
	return fmt.Sprintf("与计费规则 #%d（%s / %s / %s）存在交叉匹配，请调整模型、操作或条件", conflict.Number, capability, model, operation)
}

type videoPricingTier struct {
	Resolution string
	Credits    int64
}

func readVideoPricingTiers(conditions map[string]any) ([]videoPricingTier, map[string]any) {
	base := map[string]any{}
	for key, value := range conditions {
		if key != "videoTiers" {
			base[key] = value
		}
	}
	raw, ok := conditions["videoTiers"].([]any)
	if !ok {
		return nil, base
	}
	tiers := make([]videoPricingTier, 0, len(raw))
	for _, value := range raw {
		item, ok := value.(map[string]any)
		if !ok {
			continue
		}
		credits, creditOK := numericValue(item["credits"])
		resolution, _ := item["resolution"].(string)
		if !creditOK || credits < 1 {
			continue
		}
		tiers = append(tiers, videoPricingTier{Resolution: strings.TrimSpace(resolution), Credits: int64(credits)})
	}
	return tiers, base
}

func matchVideoPricingTier(tiers []videoPricingTier, meta generationRequestMeta) (videoPricingTier, int, bool) {
	best := -1
	var matched videoPricingTier
	for _, tier := range tiers {
		score := 0
		if tier.Resolution != "" {
			if !strings.EqualFold(tier.Resolution, meta.Resolution) {
				continue
			}
			score++
		}
		if score > best {
			best, matched = score, tier
		} else if score == best {
			return videoPricingTier{}, 0, false
		}
	}
	return matched, best, best >= 0
}

func videoPricingTierMap(tier videoPricingTier) map[string]any {
	result := map[string]any{"credits": displayCredit(tier.Credits)}
	if tier.Resolution != "" {
		result["resolution"] = tier.Resolution
	}
	return result
}

func normalizeVideoPricingTiers(conditions map[string]any) error {
	raw, exists := conditions["videoTiers"]
	if !exists {
		return nil
	}
	items, ok := raw.([]any)
	if !ok || len(items) == 0 {
		return errors.New("video tiers are invalid")
	}
	tiers := make([]map[string]any, 0, len(items))
	seen := map[string]bool{}
	for _, value := range items {
		item, ok := value.(map[string]any)
		if !ok {
			return errors.New("video tiers are invalid")
		}
		credits, creditsOK := numericValue(item["credits"])
		storedCredits, validCredits := parseCredit(credits)
		if !creditsOK || !validCredits || storedCredits < 1 || storedCredits > 10_000_000 {
			return errors.New("video tier credits are invalid")
		}
		resolution, _ := item["resolution"].(string)
		resolution = strings.TrimSpace(resolution)
		key := strings.ToLower(resolution)
		if seen[key] {
			return errors.New("video tier is duplicated")
		}
		seen[key] = true
		next := map[string]any{"resolution": resolution, "credits": storedCredits}
		tiers = append(tiers, next)
	}
	conditions["videoTiers"] = tiers
	return nil
}

func displayPricingConditions(conditions map[string]any) map[string]any {
	result := map[string]any{}
	for key, value := range conditions {
		if key != "videoTiers" {
			result[key] = value
			continue
		}
		raw, ok := value.([]any)
		if !ok {
			result[key] = value
			continue
		}
		tiers := make([]any, 0, len(raw))
		for _, item := range raw {
			entry, ok := item.(map[string]any)
			if !ok {
				continue
			}
			copyEntry := map[string]any{}
			for entryKey, entryValue := range entry {
				copyEntry[entryKey] = entryValue
			}
			if credits, ok := numericValue(entry["credits"]); ok {
				copyEntry["credits"] = displayCredit(int64(credits))
			}
			tiers = append(tiers, copyEntry)
		}
		result[key] = tiers
	}
	return result
}

func pricingModelScore(ruleModel, requestedModel string) (int, bool) {
	if ruleModel == requestedModel {
		return 1000, true
	}
	return 0, ruleModel == "*"
}

func pricingConditionScore(conditions map[string]any, meta generationRequestMeta) (int, bool) {
	score := 0
	for key, expected := range conditions {
		var actual any
		switch key {
		case "charsPerSecond":
			continue
		case "size":
			actual = meta.Size
		case "quality":
			actual = meta.Quality
		case "duration":
			actual = meta.Duration
		case "resolution":
			actual = meta.Resolution
		case "ratio":
			actual = meta.Ratio
		case "generateAudio":
			if meta.GenerateAudio == nil {
				return 0, false
			}
			actual = *meta.GenerateAudio
		case "format":
			actual = meta.Format
		case "tokenTier":
			actual = "input_estimate"
		default:
			return 0, false
		}
		if !pricingValueEqual(actual, expected) {
			return 0, false
		}
		score++
	}
	return score, true
}

func normalizeAudioPricingConditions(operation, billingMode string, conditions map[string]any) error {
	if conditions == nil {
		if operation == "generate" && billingMode == "per_second" {
			return errors.New("audio characters per second is required")
		}
		return nil
	}
	if operation != "generate" || billingMode != "per_second" {
		delete(conditions, "charsPerSecond")
		return nil
	}
	value, ok := numericValue(conditions["charsPerSecond"])
	if !ok || value < 1 || value > 100 || value != math.Trunc(value) {
		return errors.New("audio characters per second is invalid")
	}
	conditions["charsPerSecond"] = int64(value)
	return nil
}

func pricingValueEqual(actual, expected any) bool {
	if actual == nil {
		return false
	}
	if a, ok := numericValue(actual); ok {
		if b, ok := numericValue(expected); ok {
			return a == b
		}
	}
	if a, ok := boolValue(actual); ok {
		if b, ok := boolValue(expected); ok {
			return a == b
		}
	}
	return strings.EqualFold(strings.TrimSpace(fmt.Sprint(actual)), strings.TrimSpace(fmt.Sprint(expected)))
}

func calculatePricing(rule pricingRule, meta generationRequestMeta) int64 {
	base := rule.Credits
	unit := rule.UnitCredits
	switch rule.BillingMode {
	case "per_item":
		return unit * maxInt64(meta.Count, 1)
	case "per_second":
		duration := meta.Duration
		if rule.Operation == "generate" && meta.InputChars > 0 {
			if charsPerSecond, ok := numericValue(rule.Conditions["charsPerSecond"]); ok && charsPerSecond >= 1 {
				duration = int64(math.Ceil(float64(meta.InputChars) / charsPerSecond))
			}
		}
		return base + unit*maxInt64(duration, 1)
	case "per_1k_chars":
		return base + unit*int64(math.Ceil(float64(maxInt64(meta.InputChars, 1))/1000))
	case "per_1k_tokens":
		return base + unit*int64(math.Ceil(float64(maxInt64(meta.InputChars/4, 1))/1000))
	default:
		return base
	}
}
func maxInt64(value, fallback int64) int64 {
	if value > 0 {
		return value
	}
	return fallback
}
