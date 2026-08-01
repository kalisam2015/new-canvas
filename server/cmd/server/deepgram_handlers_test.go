package main

import (
	"net"
	"testing"
)

func TestNormalizeDeepgramResponse(t *testing.T) {
	result, err := normalizeDeepgramResponse([]byte(`{"results":{"channels":[{"alternatives":[{"transcript":"你好。","words":[{"word":"你好","punctuated_word":"你好。","start":0.12,"end":0.56,"confidence":0.98}]}]}]}}`))
	if err != nil {
		t.Fatal(err)
	}
	if result.Text != "你好。" || len(result.Words) != 1 || result.Words[0].StartMs != 120 || result.Words[0].EndMs != 560 {
		t.Fatalf("unexpected transcription: %#v", result)
	}
}

func TestValidDeepgramSourceURL(t *testing.T) {
	if !validDeepgramSourceURL("https://cdn.example.com/source.mp4") {
		t.Fatal("expected HTTPS source URL to be valid")
	}
	if validDeepgramSourceURL("file:///tmp/source.mp4") {
		t.Fatal("expected local file URL to be rejected")
	}
}

func TestIsPublicMediaIP(t *testing.T) {
	for _, value := range []string{"127.0.0.1", "10.0.0.1", "192.168.1.1", "169.254.169.254", "::1"} {
		if isPublicMediaIP(net.ParseIP(value)) {
			t.Fatalf("expected %s to be rejected", value)
		}
	}
	if !isPublicMediaIP(net.ParseIP("8.8.8.8")) {
		t.Fatal("expected public IP to be accepted")
	}
}
