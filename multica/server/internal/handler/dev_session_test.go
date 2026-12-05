package handler

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestDevSessionGatedByEnvAndConfig(t *testing.T) {
	h := &Handler{}

	// Even if email is set, production env must reject DevSession with 404.
	t.Setenv("APP_ENV", "production")
	t.Setenv("MULTICA_DEV_AUTO_LOGIN_EMAIL", "dev@example.com")
	rec := httptest.NewRecorder()
	h.DevSession(rec, httptest.NewRequest(http.MethodPost, "/auth/dev-session", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("production DevSession status = %d, want 404", rec.Code)
	}

	// Empty email in development env must also reject with 404.
	t.Setenv("APP_ENV", "development")
	t.Setenv("MULTICA_DEV_AUTO_LOGIN_EMAIL", "")
	rec2 := httptest.NewRecorder()
	h.DevSession(rec2, httptest.NewRequest(http.MethodPost, "/auth/dev-session", nil))
	if rec2.Code != http.StatusNotFound {
		t.Fatalf("empty-email DevSession status = %d, want 404", rec2.Code)
	}
}
