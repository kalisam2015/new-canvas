package main

import "testing"

func TestSeedanceGenerationPath(t *testing.T) {
	if got := seedanceGenerationPath("/videos/task-1"); got != "/contents/generations/tasks/task-1" {
		t.Fatalf("ark task path = %q", got)
	}
	if got := seedanceGenerationPath("/videos"); got != "/contents/generations/tasks" {
		t.Fatalf("ark create path = %q", got)
	}
}

func TestGenerationResponseBusinessError(t *testing.T) {
	if got := generationResponseBusinessError([]byte(`{"error":{"message":"quota exceeded"}}`), "application/json"); got != "quota exceeded" {
		t.Fatalf("json error = %q", got)
	}
	if got := generationResponseBusinessError([]byte("data: {\"error\":{\"message\":\"stream failed\"}}\n\n"), "text/event-stream"); got != "stream failed" {
		t.Fatalf("stream error = %q", got)
	}
}

func TestGenerationResponseHasResult(t *testing.T) {
	if !generationResponseHasResult("text", []byte(`{"choices":[{"message":{"content":"ok"}}]}`), "application/json") {
		t.Fatal("expected text result")
	}
	if generationResponseHasResult("text", []byte(`{"code":0}`), "application/json") {
		t.Fatal("expected empty business response to be rejected")
	}
	if !generationResponseHasResult("text", []byte("data: {\"choices\":[{\"delta\":{\"content\":\"ok\"}}]}\n\ndata: [DONE]\n\n"), "text/event-stream") {
		t.Fatal("expected SSE result")
	}
}

func TestGenerationResponseHasVideoURL(t *testing.T) {
	if !generationResponseHasVideoURL([]byte(`{"status":"completed","content":{"video_url":"https://example.com/video.mp4"}}`)) {
		t.Fatal("completed video response with a delivery URL must be recognized")
	}
	if generationResponseHasVideoURL([]byte(`{"status":"completed"}`)) {
		t.Fatal("status alone is not a deliverable video result")
	}
}
