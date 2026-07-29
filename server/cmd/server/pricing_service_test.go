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

func TestVideoPricingTierMatch(t *testing.T) {
	tiers := []videoPricingTier{
		{Credits: 8},
		{Duration: 6, Resolution: "720p", Credits: 20},
		{Duration: 10, Resolution: "480p", Credits: 16},
	}
	matched, _, ok := matchVideoPricingTier(tiers, generationRequestMeta{Duration: 6, Resolution: "720p"})
	if !ok || matched.Credits != 20 {
		t.Fatalf("specific tier=%+v ok=%v, want 20 credits", matched, ok)
	}
	matched, _, ok = matchVideoPricingTier(tiers, generationRequestMeta{Duration: 6, Resolution: "1080p"})
	if !ok || matched.Credits != 8 {
		t.Fatalf("fallback tier=%+v ok=%v, want 8 credits", matched, ok)
	}
}
