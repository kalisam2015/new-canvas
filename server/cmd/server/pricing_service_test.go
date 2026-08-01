package main

import "testing"

func TestPricingConditionScore(t *testing.T) {
	audio := true
	meta := generationRequestMeta{Size: "1024x1024", Quality: "high", Duration: 10, GenerateAudio: &audio}
	tests := []struct {
		name       string
		conditions map[string]any
		score      int
		ok         bool
	}{
		{"generic", map[string]any{}, 0, true},
		{"specific", map[string]any{"size": "1024x1024", "quality": "HIGH"}, 2, true},
		{"number", map[string]any{"duration": float64(10)}, 1, true},
		{"boolean", map[string]any{"generateAudio": true}, 1, true},
		{"mismatch", map[string]any{"quality": "low"}, 0, false},
		{"unknown", map[string]any{"unknown": "value"}, 0, false},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			score, ok := pricingConditionScore(test.conditions, meta)
			if score != test.score || ok != test.ok {
				t.Fatalf("score=%d ok=%v, want %d %v", score, ok, test.score, test.ok)
			}
		})
	}
}

func TestCalculatePricing(t *testing.T) {
	tests := []struct {
		mode string
		unit int64
		meta generationRequestMeta
		want int64
	}{
		{"fixed", 9, generationRequestMeta{Count: 4}, 10},
		{"per_item", 3, generationRequestMeta{Count: 4}, 12},
		{"per_second", 2, generationRequestMeta{Duration: 8}, 26},
		{"per_1k_chars", 5, generationRequestMeta{InputChars: 1001}, 20},
		{"per_1k_tokens", 7, generationRequestMeta{InputChars: 8000}, 24},
	}
	for _, test := range tests {
		rule := pricingRule{BillingMode: test.mode, Credits: 10, UnitCredits: test.unit}
		if got := calculatePricing(rule, test.meta); got != test.want {
			t.Errorf("%s=%d, want %d", test.mode, got, test.want)
		}
	}
}

func TestCreditPrecision(t *testing.T) {
	stored, ok := parseCredit(1.5)
	if !ok || stored != 15 || displayCredit(stored) != 1.5 {
		t.Fatalf("1.5 points stored=%d ok=%v displayed=%v", stored, ok, displayCredit(stored))
	}
	if _, ok := parseCredit(1.55); ok {
		t.Fatal("credits with more than one decimal place should be rejected")
	}
}

func TestGeneratedAudioPricingByEstimatedDuration(t *testing.T) {
	rule := pricingRule{Operation: "generate", BillingMode: "per_second", UnitCredits: 10, Conditions: map[string]any{"charsPerSecond": float64(5)}}
	if got := calculatePricing(rule, generationRequestMeta{InputChars: 11}); got != 30 {
		t.Fatalf("generated audio credits=%d, want 30 internal units for 3 estimated seconds", got)
	}
	rule.Operation = "transcription"
	if got := calculatePricing(rule, generationRequestMeta{InputChars: 100, Duration: 7}); got != 70 {
		t.Fatalf("transcription credits=%d, want 70 internal units from actual duration", got)
	}
}

func TestWildcardModelPriority(t *testing.T) {
	if score, ok := pricingModelScore("gpt-image-2", "gpt-image-2"); !ok || score != 1000 {
		t.Fatalf("exact score=%d ok=%v", score, ok)
	}
	if score, ok := pricingModelScore("*", "gpt-image-2"); !ok || score != 0 {
		t.Fatalf("wildcard score=%d ok=%v", score, ok)
	}
	if _, ok := pricingModelScore("other", "gpt-image-2"); ok {
		t.Fatal("unrelated model matched")
	}
}

func TestPricingRuleScopesConflict(t *testing.T) {
	if !pricingRuleScopesConflict("*", "*", map[string]any{}, "*", "generate", map[string]any{}) {
		t.Fatal("unlimited operation must conflict with an overlapping concrete operation")
	}
	if !pricingRuleScopesConflict("*", "generate", map[string]any{}, "gpt-image-2", "generate", map[string]any{}) {
		t.Fatal("overlapping unlimited and concrete model rules must conflict")
	}
	if !pricingRuleScopesConflict("*", "generate", map[string]any{}, "*", "generate", map[string]any{}) {
		t.Fatal("identical scopes must conflict")
	}
	if pricingRuleScopesConflict("*", "generate", map[string]any{}, "*", "edit", map[string]any{}) {
		t.Fatal("different concrete operations do not overlap")
	}
}

func TestVideoPricingTierMatch(t *testing.T) {
	tiers := []videoPricingTier{
		{Resolution: "720p", Credits: 20},
		{Resolution: "1080p", Credits: 40},
	}
	matched, _, ok := matchVideoPricingTier(tiers, generationRequestMeta{Duration: 6, Resolution: "720p"})
	if !ok || matched.Credits != 20 {
		t.Fatalf("resolution tier=%+v ok=%v, want 2 points per second", matched, ok)
	}
	if _, _, ok = matchVideoPricingTier(tiers, generationRequestMeta{Duration: 6, Resolution: "480p"}); ok {
		t.Fatal("unconfigured resolution should use the rule default rate")
	}
}
