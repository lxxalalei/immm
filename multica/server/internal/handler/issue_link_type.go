package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/util"
)

const maxCustomIssueLinkTypeLabelLen = 32

type IssueLinkTypeResponse struct {
	ID           string  `json:"id"`
	WorkspaceID  string  `json:"workspace_id"`
	Key          string  `json:"key"`
	Name         string  `json:"name"`
	OutwardLabel string  `json:"outward_label"`
	InwardLabel  string  `json:"inward_label"`
	IsSystem     bool    `json:"is_system"`
	Position     float64 `json:"position"`
	UsageCount   int64   `json:"usage_count"`
	CreatedAt    string  `json:"created_at"`
	UpdatedAt    string  `json:"updated_at"`
}

func (h *Handler) ensureDefaultIssueLinkTypes(ctx context.Context, wsID pgtype.UUID) error {
	_, err := h.DB.Exec(ctx, `
		INSERT INTO issue_link_type (workspace_id, key, name, outward_label, inward_label, is_system, position)
		SELECT $1, v.key, v.name, v.outward_label, v.inward_label, TRUE, v.position
		FROM (VALUES
			('blocks', '阻塞', '阻塞', '被阻塞', 1),
			('clones', '克隆', '克隆', '被克隆', 2),
			('duplicates', '重复', '重复', '被重复', 3),
			('relates', '相关', '相关', '相关', 4)
		) AS v(key, name, outward_label, inward_label, position)
		ON CONFLICT (workspace_id, key) DO NOTHING
	`, wsID)
	return err
}

func validateLinkTypeText(value, field string) (string, string) {
	trimmed := strings.TrimSpace(sanitizeNullBytes(value))
	if trimmed == "" {
		return "", field + " is required"
	}
	if utf8.RuneCountInString(trimmed) > maxCustomIssueLinkTypeLabelLen {
		return "", field + " must be 32 characters or less"
	}
	return trimmed, ""
}

func (h *Handler) loadIssueLinkTypes(ctx context.Context, wsID pgtype.UUID) ([]IssueLinkTypeResponse, error) {
	if err := h.ensureDefaultIssueLinkTypes(ctx, wsID); err != nil {
		return nil, err
	}
	rows, err := h.DB.Query(ctx, `
		SELECT
			lt.id,
			lt.workspace_id,
			lt.key,
			lt.name,
			lt.outward_label,
			lt.inward_label,
			lt.is_system,
			lt.position,
			lt.created_at,
			lt.updated_at,
			COALESCE((
				SELECT COUNT(*)
				FROM issue_dependency d
				JOIN issue i ON i.id = d.issue_id
				WHERE d.link_type_id = lt.id AND i.workspace_id = lt.workspace_id
			), 0) AS usage_count
		FROM issue_link_type lt
		WHERE lt.workspace_id = $1
		ORDER BY lt.is_system DESC, lt.position ASC, lt.created_at ASC
	`, wsID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]IssueLinkTypeResponse, 0)
	for rows.Next() {
		var (
			id, wID   pgtype.UUID
			key, name string
			outward   string
			inward    string
			isSystem  bool
			pos       float64
			createdAt pgtype.Timestamptz
			updatedAt pgtype.Timestamptz
			usage     int64
		)
		if err := rows.Scan(&id, &wID, &key, &name, &outward, &inward, &isSystem, &pos, &createdAt, &updatedAt, &usage); err != nil {
			return nil, err
		}
		out = append(out, IssueLinkTypeResponse{
			ID:           uuidToString(id),
			WorkspaceID:  uuidToString(wID),
			Key:          key,
			Name:         name,
			OutwardLabel: outward,
			InwardLabel:  inward,
			IsSystem:     isSystem,
			Position:     pos,
			UsageCount:   usage,
			CreatedAt:    timestampToString(createdAt),
			UpdatedAt:    timestampToString(updatedAt),
		})
	}
	return out, rows.Err()
}

// ListIssueLinkTypes handles GET /api/issue-link-types.
func (h *Handler) ListIssueLinkTypes(w http.ResponseWriter, r *http.Request) {
	wsID := h.resolveWorkspaceID(r)
	if _, ok := h.requireWorkspaceMember(w, r, wsID, "workspace not found"); !ok {
		return
	}
	items, err := h.loadIssueLinkTypes(r.Context(), parseUUID(wsID))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list issue link types")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"link_types": items,
	})
}

// CreateIssueLinkType handles POST /api/issue-link-types.
func (h *Handler) CreateIssueLinkType(w http.ResponseWriter, r *http.Request) {
	wsID := h.resolveWorkspaceID(r)
	member, ok := h.requireWorkspaceMember(w, r, wsID, "workspace not found")
	if !ok {
		return
	}
	if member.Role == "guest" {
		writeError(w, http.StatusForbidden, "guests cannot manage link types")
		return
	}
	var req struct {
		Name         string `json:"name"`
		OutwardLabel string `json:"outward_label"`
		InwardLabel  string `json:"inward_label"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	name, errMsg := validateLinkTypeText(req.Name, "name")
	if errMsg != "" {
		writeError(w, http.StatusBadRequest, errMsg)
		return
	}
	outward, errMsg := validateLinkTypeText(req.OutwardLabel, "outward_label")
	if errMsg != "" {
		writeError(w, http.StatusBadRequest, errMsg)
		return
	}
	inward, errMsg := validateLinkTypeText(req.InwardLabel, "inward_label")
	if errMsg != "" {
		writeError(w, http.StatusBadRequest, errMsg)
		return
	}

	wsUUID := parseUUID(wsID)
	if err := h.ensureDefaultIssueLinkTypes(r.Context(), wsUUID); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to prepare link types")
		return
	}

	var dup bool
	_ = h.DB.QueryRow(r.Context(), `
		SELECT EXISTS(
			SELECT 1 FROM issue_link_type
			WHERE workspace_id = $1 AND lower(name) = lower($2)
		)
	`, wsUUID, name).Scan(&dup)
	if dup {
		writeError(w, http.StatusConflict, "a link type with that name already exists")
		return
	}

	key := "custom_" + strings.ReplaceAll(uuid.NewString(), "-", "")[:12]
	var (
		id        pgtype.UUID
		pos       float64
		createdAt pgtype.Timestamptz
		updatedAt pgtype.Timestamptz
	)
	err := h.DB.QueryRow(r.Context(), `
		INSERT INTO issue_link_type (workspace_id, key, name, outward_label, inward_label, is_system, position)
		VALUES (
			$1,
			$2,
			$3,
			$4,
			$5,
			FALSE,
			COALESCE((SELECT MAX(position) FROM issue_link_type WHERE workspace_id = $1), 4) + 1
		)
		RETURNING id, position, created_at, updated_at
	`, wsUUID, key, name, outward, inward).Scan(&id, &pos, &createdAt, &updatedAt)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create link type")
		return
	}

	writeJSON(w, http.StatusCreated, IssueLinkTypeResponse{
		ID:           uuidToString(id),
		WorkspaceID:  wsID,
		Key:          key,
		Name:         name,
		OutwardLabel: outward,
		InwardLabel:  inward,
		IsSystem:     false,
		Position:     pos,
		UsageCount:   0,
		CreatedAt:    timestampToString(createdAt),
		UpdatedAt:    timestampToString(updatedAt),
	})
}

// UpdateIssueLinkType handles PATCH /api/issue-link-types/{id}.
func (h *Handler) UpdateIssueLinkType(w http.ResponseWriter, r *http.Request) {
	wsID := h.resolveWorkspaceID(r)
	member, ok := h.requireWorkspaceMember(w, r, wsID, "workspace not found")
	if !ok {
		return
	}
	if member.Role == "guest" {
		writeError(w, http.StatusForbidden, "guests cannot manage link types")
		return
	}
	ltUUID, err := util.ParseUUID(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid link type id")
		return
	}

	var req struct {
		Name         *string `json:"name"`
		OutwardLabel *string `json:"outward_label"`
		InwardLabel  *string `json:"inward_label"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	wsUUID := parseUUID(wsID)
	var (
		key, curName, curOut, curIn string
		isSystem                    bool
		pos                         float64
		createdAt, updatedAt        pgtype.Timestamptz
	)
	err = h.DB.QueryRow(r.Context(), `
		SELECT key, name, outward_label, inward_label, is_system, position, created_at, updated_at
		FROM issue_link_type
		WHERE id = $1 AND workspace_id = $2
	`, ltUUID, wsUUID).Scan(&key, &curName, &curOut, &curIn, &isSystem, &pos, &createdAt, &updatedAt)
	if err != nil {
		writeError(w, http.StatusNotFound, "link type not found")
		return
	}
	if isSystem {
		writeError(w, http.StatusBadRequest, "built-in link types cannot be modified")
		return
	}

	if req.Name != nil {
		v, msg := validateLinkTypeText(*req.Name, "name")
		if msg != "" {
			writeError(w, http.StatusBadRequest, msg)
			return
		}
		curName = v
	}
	if req.OutwardLabel != nil {
		v, msg := validateLinkTypeText(*req.OutwardLabel, "outward_label")
		if msg != "" {
			writeError(w, http.StatusBadRequest, msg)
			return
		}
		curOut = v
	}
	if req.InwardLabel != nil {
		v, msg := validateLinkTypeText(*req.InwardLabel, "inward_label")
		if msg != "" {
			writeError(w, http.StatusBadRequest, msg)
			return
		}
		curIn = v
	}

	var dup bool
	_ = h.DB.QueryRow(r.Context(), `
		SELECT EXISTS(
			SELECT 1 FROM issue_link_type
			WHERE workspace_id = $1 AND lower(name) = lower($2) AND id <> $3
		)
	`, wsUUID, curName, ltUUID).Scan(&dup)
	if dup {
		writeError(w, http.StatusConflict, "a link type with that name already exists")
		return
	}

	err = h.DB.QueryRow(r.Context(), `
		UPDATE issue_link_type
		SET name = $3, outward_label = $4, inward_label = $5, updated_at = now()
		WHERE id = $1 AND workspace_id = $2
		RETURNING updated_at
	`, ltUUID, wsUUID, curName, curOut, curIn).Scan(&updatedAt)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to update link type")
		return
	}

	var usage int64
	_ = h.DB.QueryRow(r.Context(), `SELECT COUNT(*) FROM issue_dependency WHERE link_type_id = $1`, ltUUID).Scan(&usage)

	writeJSON(w, http.StatusOK, IssueLinkTypeResponse{
		ID:           uuidToString(ltUUID),
		WorkspaceID:  wsID,
		Key:          key,
		Name:         curName,
		OutwardLabel: curOut,
		InwardLabel:  curIn,
		IsSystem:     false,
		Position:     pos,
		UsageCount:   usage,
		CreatedAt:    timestampToString(createdAt),
		UpdatedAt:    timestampToString(updatedAt),
	})
}

// DeleteIssueLinkType handles DELETE /api/issue-link-types/{id}.
func (h *Handler) DeleteIssueLinkType(w http.ResponseWriter, r *http.Request) {
	wsID := h.resolveWorkspaceID(r)
	member, ok := h.requireWorkspaceMember(w, r, wsID, "workspace not found")
	if !ok {
		return
	}
	if member.Role == "guest" {
		writeError(w, http.StatusForbidden, "guests cannot manage link types")
		return
	}
	ltUUID, err := util.ParseUUID(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid link type id")
		return
	}

	wsUUID := parseUUID(wsID)
	var isSystem bool
	err = h.DB.QueryRow(r.Context(), `
		SELECT is_system FROM issue_link_type WHERE id = $1 AND workspace_id = $2
	`, ltUUID, wsUUID).Scan(&isSystem)
	if err != nil {
		writeError(w, http.StatusNotFound, "link type not found")
		return
	}
	if isSystem {
		writeError(w, http.StatusBadRequest, "built-in link types cannot be deleted")
		return
	}

	if _, err := h.DB.Exec(r.Context(), `
		DELETE FROM issue_link_type WHERE id = $1 AND workspace_id = $2 AND is_system = FALSE
	`, ltUUID, wsUUID); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to delete link type")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
