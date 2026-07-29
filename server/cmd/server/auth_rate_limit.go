package main

import (
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
)

type authRateLimitEntry struct {
	count     int
	expiresAt time.Time
}

type authRateLimiter struct {
	mu        sync.Mutex
	entries   map[string]authRateLimitEntry
	cleanupAt time.Time
}

func newAuthRateLimiter() *authRateLimiter {
	return &authRateLimiter{entries: map[string]authRateLimitEntry{}}
}

func (l *authRateLimiter) allow(scope, subject string, limit int, window time.Duration) (bool, time.Duration) {
	now := time.Now()
	key := scope + ":" + subject
	l.mu.Lock()
	defer l.mu.Unlock()
	if now.After(l.cleanupAt) {
		for key, entry := range l.entries {
			if !entry.expiresAt.After(now) {
				delete(l.entries, key)
			}
		}
		l.cleanupAt = now.Add(time.Minute)
	}
	entry := l.entries[key]
	if !entry.expiresAt.After(now) {
		entry = authRateLimitEntry{expiresAt: now.Add(window)}
	}
	if entry.count >= limit {
		return false, time.Until(entry.expiresAt)
	}
	entry.count++
	l.entries[key] = entry
	return true, 0
}

func (a *app) allowAuthRequest(c *gin.Context, scope, subject string, limit int, window time.Duration) bool {
	if subject = strings.TrimSpace(subject); subject == "" {
		subject = "unknown"
	}
	allowed, retryAfter := a.authLimiter.allow(scope, subject, limit, window)
	if allowed {
		return true
	}
	c.Header("Retry-After", strconv.Itoa(max(1, int(retryAfter.Seconds()))))
	fail(c, http.StatusTooManyRequests, "操作过于频繁，请稍后再试")
	return false
}
