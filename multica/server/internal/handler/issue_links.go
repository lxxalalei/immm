package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/projectaccess"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

// IssueRelatedLinkDTO represents a symmetric "relates to" link between two issues.
type IssueRelatedLinkDTO struct {
	ID           string  `json:"id"`
	IssueID      string  `json:"issue_id"`
	Identifier   string  `json:"identifier"`
	Title        string  `json:"title"`
	Status       string  `json:"status"`
	Priority     string  `json:"priority"`
	ProjectID    *string `json:"project_id"`
	AssigneeType *string `json:"assignee_type"`
	AssigneeID   *string `json:"assignee_id"`
}

func (h *Handler) loadRelatedIssueLinks(ctx context.Context, r *http.Request, issue db.Issue) ([]IssueRelatedLinkDTO, error) {
	hidden, err := h.hiddenProjects(r, uuidToString(issue.WorkspaceID))
	if err != nil {
		return nil, err
	}
	wsPrefix := h.getIssuePrefix(ctx, issue.WorkspaceID)
	rows, err := h.DB.Query(ctx, `
		SELECT
			d.id,
			other.id,
			other.number,
			other.title,
			other.status,
			other.priority,
			other.project_id,
			other.assignee_type,
			other.assignee_id
		FROM issue_dependency d
		JOIN issue other ON other.id = CASE
			WHEN d.issue_id = $1 THEN d.depends_on_issue_id
			ELSE d.issue_id
		END
		WHERE d.type = 'related'
		  AND (d.issue_id = $1 OR d.depends_on_issue_id = $1)
		  AND other.workspace_id = $2
		ORDER BY other.number DESC
	`, issue.ID, issue.WorkspaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	links := make([]IssueRelatedLinkDTO, 0)
	for rows.Next() {
		var (
			depID, otherID, projID pgtype.UUID
			num                    int32
			title, status, prio    string
			assigneeType           pgtype.Text
			assigneeID             pgtype.UUID
		)
		if rows.Scan(&depID, &otherID, &num, &title, &status, &prio, &projID, &assigneeType, &assigneeID) != nil {
			continue
		}
		if !hidden.CanSeeProject(projID) {
			continue
		}
		// Match issueToResponse canonical workspace-prefixed identifiers so link badges
		// and issue route refs always match the target issue URL (/issues/HXIM-5).
		ident := fmt.Sprintf("%s-%d", wsPrefix, num)
		if wsPrefix == "" {
			ident = strconv.Itoa(int(num))
		}
		links = append(links, IssueRelatedLinkDTO{
			ID:           uuidToString(depID),
			IssueID:      uuidToString(otherID),
			Identifier:   ident,
			Title:        title,
			Status:       status,
			Priority:     prio,
			ProjectID:    uuidToPtr(projID),
			AssigneeType: textToPtr(assigneeType),
			AssigneeID:   uuidToPtr(assigneeID),
		})
	}
	return links, nil
}

func (h *Handler) publishIssueUpdatedMinimal(ctx context.Context, r *http.Request, issue db.Issue) {
	wsID := uuidToString(issue.WorkspaceID)
	prefix := h.getIssuePrefix(ctx, issue.WorkspaceID)
	resp := issueToResponse(issue, prefix)
	h.fillStatusCategory(ctx, issue.WorkspaceID, projectaccess.Hidden{}, &resp)
	actorType, actorID := h.resolveActor(r, requestUserID(r), wsID)
	h.publish(protocol.EventIssueUpdated, wsID, actorType, actorID, map[string]any{
		"issue": resp,
	})
}

// ListIssueLinks handles GET /api/issues/{id}/links.
func (h *Handler) ListIssueLinks(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	related, err := h.loadRelatedIssueLinks(r.Context(), r, issue)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load issue links")
		return
	}
	gitRefs := h.loadIssueGitRefsForIssue(r.Context(), issue.WorkspaceID, issue.ID)
	writeJSON(w, http.StatusOK, map[string]any{
		"related":  related,
		"git_refs": gitRefs,
	})
}

// AddIssueRelatedLink handles POST /api/issues/{id}/links.
func (h *Handler) AddIssueRelatedLink(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	var req struct {
		TargetIssueID string `json:"target_issue_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || strings.TrimSpace(req.TargetIssueID) == "" {
		writeError(w, http.StatusBadRequest, "target_issue_id is required")
		return
	}
	target, ok := h.loadIssueForUser(w, r, strings.TrimSpace(req.TargetIssueID))
	if !ok {
		return
	}
	if target.ID == issue.ID {
		writeError(w, http.StatusBadRequest, "an issue cannot be linked to itself")
		return
	}
	if target.WorkspaceID != issue.WorkspaceID {
		writeError(w, http.StatusBadRequest, "issues must belong to the same workspace")
		return
	}

	var existing bool
	_ = h.DB.QueryRow(r.Context(), `
		SELECT EXISTS(
			SELECT 1 FROM issue_dependency
			WHERE type = 'related'
			  AND ((issue_id = $1 AND depends_on_issue_id = $2)
			    OR (issue_id = $2 AND depends_on_issue_id = $1))
		)
	`, issue.ID, target.ID).Scan(&existing)

	if !existing {
		if _, err := h.DB.Exec(r.Context(), `
			INSERT INTO issue_dependency (issue_id, depends_on_issue_id, type)
			VALUES ($1, $2, 'related')
		`, issue.ID, target.ID); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to create issue link")
			return
		}
		h.publishIssueUpdatedMinimal(r.Context(), r, issue)
		h.publishIssueUpdatedMinimal(r.Context(), r, target)
	}

	related, err := h.loadRelatedIssueLinks(r.Context(), r, issue)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load updated issue links")
		return
	}
	gitRefs := h.loadIssueGitRefsForIssue(r.Context(), issue.WorkspaceID, issue.ID)
	writeJSON(w, http.StatusCreated, map[string]any{
		"related":  related,
		"git_refs": gitRefs,
	})
}

// RemoveIssueRelatedLink handles DELETE /api/issues/{id}/links/{targetId}.
func (h *Handler) RemoveIssueRelatedLink(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	target, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "targetId"))
	if !ok {
		return
	}
	_, err := h.DB.Exec(r.Context(), `
		DELETE FROM issue_dependency
		WHERE type = 'related'
		  AND ((issue_id = $1 AND depends_on_issue_id = $2)
		    OR (issue_id = $2 AND depends_on_issue_id = $1))
	`, issue.ID, target.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to remove issue link")
		return
	}
	h.publishIssueUpdatedMinimal(r.Context(), r, issue)
	h.publishIssueUpdatedMinimal(r.Context(), r, target)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
