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
	rows, err := tx.Query(ctx, "SELECT id::text, model, priority, billing_mode, credits, unit_credits, conditions FROM pricing_rules WHERE capability = $1 AND model IN ($2, '*') AND operation = $3 AND enabled = TRUE FOR UPDATE", capability, model, meta.Operation)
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
		if rows.Scan(&item.ID, &item.Model, &item.Priority, &item.BillingMode, &item.Credits, &item.UnitCredits, &raw) != nil {
			continue
		}
		_ = json.Unmarshal(raw, &item.Conditions)
		if item.Conditions == nil {
			item.Conditions = map[string]any{}
		}
		if capability == "video" {
			tiers, conditions := readVideoPricingTiers(item.Conditions)
			item.Conditions = conditions
			if len(tiers) > 0 {
				tier, tierScore, tierMatches := matchVideoPricingTier(tiers, meta)
				if !tierMatches {
					continue
				}
				item.Credits = tier.Credits
				item.UnitCredits = 0
				item.BillingMode = "fixed"
				item.MatchedTier = videoPricingTierMap(tier)
				score, ok := pricingConditionScore(item.Conditions, meta)
				if !ok {
					continue
				}
				modelScore, modelMatches := pricingModelScore(item.Model, model)
				if !modelMatches {
					continue
				}
				score += tierScore + modelScore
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
		}
		score, ok := pricingConditionScore(item.Conditions, meta)
		modelScore, modelMatches := pricingModelScore(item.Model, model)
		if !modelMatches {
			continue
		}
		score += modelScore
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

type videoPricingTier struct {
	Duration   int64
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
		duration, _ := numericValue(item["duration"])
		credits, creditOK := numericValue(item["credits"])
		resolution, _ := item["resolution"].(string)
		if !creditOK || credits < 1 {
			continue
		}
		tiers = append(tiers, videoPricingTier{Duration: int64(duration), Resolution: strings.TrimSpace(resolution), Credits: int64(credits)})
	}
	return tiers, base
}

func matchVideoPricingTier(tiers []videoPricingTier, meta generationRequestMeta) (videoPricingTier, int, bool) {
	best := -1
	var matched videoPricingTier
	for _, tier := range tiers {
		score := 0
		if tier.Duration > 0 {
			if tier.Duration != meta.Duration {
				continue
			}
			score++
		}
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
	result := map[string]any{"credits": tier.Credits}
	if tier.Duration > 0 {
		result["duration"] = tier.Duration
	}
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
		duration, durationOK := numericValue(item["duration"])
		if item["duration"] != nil && (!durationOK || duration <= 0 || duration != math.Trunc(duration)) {
			return errors.New("video tier duration is invalid")
		}
		credits, creditsOK := numericValue(item["credits"])
		if !creditsOK || credits < 1 || credits > 1_000_000 || credits != math.Trunc(credits) {
			return errors.New("video tier credits are invalid")
		}
		resolution, _ := item["resolution"].(string)
		resolution = strings.TrimSpace(resolution)
		key := fmt.Sprintf("%d|%s", int64(duration), strings.ToLower(resolution))
		if seen[key] {
			return errors.New("video tier is duplicated")
		}
		seen[key] = true
		next := map[string]any{"credits": int64(credits)}
		if duration > 0 {
			next["duration"] = int64(duration)
		}
		if resolution != "" {
			next["resolution"] = resolution
		}
		tiers = append(tiers, next)
	}
	conditions["videoTiers"] = tiers
	return nil
}

func pricingModelScore(ruleModel, requestedModel string) (int, bool) {
	if ruleModel == requestedModel {
		return 1000, true
	}
	return 0, ruleModel == "*"
}

func pricingConditionScore(conditions map[string]any, meta generationRequestMeta) (int, bool) {
	for key, expected := range conditions {
		var actual any
		switch key {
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
	}
	return len(conditions), true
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
		return base + unit*maxInt64(meta.Duration, 1)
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
