package main

import "testing"

func TestChannelTypeProtocols(t *testing.T) {
	tests := map[string]string{"openai": "openai", "gemini": "gemini", "seedance": "seedance", "ark": "ark"}
	for channelType, protocol := range tests {
		definition, ok := findChannelType(channelType)
		if !ok || definition.Protocol != protocol {
			t.Errorf("%s protocol=%s ok=%v, want %s", channelType, definition.Protocol, ok, protocol)
		}
	}
	for _, removed := range []string{"volcengine", "doubao_video"} {
		if _, ok := findChannelType(removed); ok {
			t.Errorf("removed channel type %s is still available", removed)
		}
	}
}

func TestChannelModelIDs(t *testing.T) {
	openAI := channelModelIDs([]byte(`{"data":[{"id":"gpt-image-1"},{"id":"gpt-image-1"}]}`), "openai")
	if len(openAI) != 1 || openAI[0] != "gpt-image-1" {
		t.Fatalf("unexpected OpenAI models: %#v", openAI)
	}
	gemini := channelModelIDs([]byte(`{"models":[{"name":"models/gemini-2.5-flash"}]}`), "gemini")
	if len(gemini) != 1 || gemini[0] != "gemini-2.5-flash" {
		t.Fatalf("unexpected Gemini models: %#v", gemini)
	}
}
