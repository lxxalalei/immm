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
	"github.com/multica-ai/multica/server/internal/util"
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

// IssueTypedLinkDTO represents a Jira-style directional typed link between two issues.
type IssueTypedLinkDTO struct {
	ID            string  `json:"id"`
	LinkTypeID    string  `json:"link_type_id"`
	LinkTypeKey   string  `json:"link_type_key"`
	LinkTypeName  string  `json:"link_type_name"`
	Direction     string  `json:"direction"`
	RelationLabel string  `json:"relation_label"`
	IssueID       string  `json:"issue_id"`
	Identifier    string  `json:"identifier"`
	Title         string  `json:"title"`
	Status        string  `json:"status"`
	Priority      string  `json:"priority"`
	ProjectID     *string `json:"project_id"`
	AssigneeType  *string `json:"assignee_type"`
	AssigneeID    *string `json:"assignee_id"`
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

func (h *Handler) loadTypedIssueLinks(ctx context.Context, r *http.Request, issue db.Issue) ([]IssueTypedLinkDTO, error) {
	hidden, err := h.hiddenProjects(r, uuidToString(issue.WorkspaceID))
	if err != nil {
		return nil, err
	}
	wsPrefix := h.getIssuePrefix(ctx, issue.WorkspaceID)
	rows, err := h.DB.Query(ctx, `
		SELECT
			d.id,
			lt.id,
			lt.key,
			lt.name,
			CASE WHEN d.issue_id = $1 THEN 'outward' ELSE 'inward' END AS direction,
			CASE WHEN d.issue_id = $1 THEN lt.outward_label ELSE lt.inward_label END AS relation_label,
			other.id,
			other.number,
			other.title,
			other.status,
			other.priority,
			other.project_id,
			other.assignee_type,
			other.assignee_id
		FROM issue_dependency d
		JOIN issue_link_type lt ON lt.id = d.link_type_id
		JOIN issue other ON other.id = CASE
			WHEN d.issue_id = $1 THEN d.depends_on_issue_id
			ELSE d.issue_id
		END
		WHERE d.type = 'custom'
		  AND (d.issue_id = $1 OR d.depends_on_issue_id = $1)
		  AND other.workspace_id = $2
		  AND lt.workspace_id = $2
		ORDER BY lt.is_system DESC, lt.position ASC, other.number DESC
	`, issue.ID, issue.WorkspaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	links := make([]IssueTypedLinkDTO, 0)
	for rows.Next() {
		var (
			depID, ltID, otherID, projID pgtype.UUID
			ltKey, ltName, dir, relLabel string
			num                          int32
			title, status, prio          string
			assigneeType                 pgtype.Text
			assigneeID                   pgtype.UUID
		)
		if rows.Scan(&depID, &ltID, &ltKey, &ltName, &dir, &relLabel, &otherID, &num, &title, &status, &prio, &projID, &assigneeType, &assigneeID) != nil {
			continue
		}
		if !hidden.CanSeeProject(projID) {
			continue
		}
		ident := fmt.Sprintf("%s-%d", wsPrefix, num)
		if wsPrefix == "" {
			ident = strconv.Itoa(int(num))
		}
		links = append(links, IssueTypedLinkDTO{
			ID:            uuidToString(depID),
			LinkTypeID:    uuidToString(ltID),
			LinkTypeKey:   ltKey,
			LinkTypeName:  ltName,
			Direction:     dir,
			RelationLabel: relLabel,
			IssueID:       uuidToString(otherID),
			Identifier:    ident,
			Title:         title,
			Status:        status,
			Priority:      prio,
			ProjectID:     uuidToPtr(projID),
			AssigneeType:  textToPtr(assigneeType),
			AssigneeID:    uuidToPtr(assigneeID),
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

func (h *Handler) buildIssueLinksPayload(ctx context.Context, r *http.Request, issue db.Issue) (map[string]any, error) {
	related, err := h.loadRelatedIssueLinks(ctx, r, issue)
	if err != nil {
		return nil, err
	}
	typedLinks, err := h.loadTypedIssueLinks(ctx, r, issue)
	if err != nil {
		return nil, err
	}
	gitRefs := h.loadIssueGitRefsForIssue(ctx, issue.WorkspaceID, issue.ID)
	return map[string]any{
		"related":     related,
		"typed_links": typedLinks,
		"git_refs":    gitRefs,
	}, nil
}

// ListIssueLinks handles GET /api/issues/{id}/links.
func (h *Handler) ListIssueLinks(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	payload, err := h.buildIssueLinksPayload(r.Context(), r, issue)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load issue links")
		return
	}
	writeJSON(w, http.StatusOK, payload)
}

// AddIssueRelatedLink handles POST /api/issues/{id}/links.
func (h *Handler) AddIssueRelatedLink(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	var req struct {
		TargetIssueID string `json:"target_issue_id"`
		LinkTypeID    string `json:"link_type_id"`
		Direction     string `json:"direction"`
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

	linkTypeIDStr := strings.TrimSpace(req.LinkTypeID)
	dir := strings.ToLower(strings.TrimSpace(req.Direction))
	if dir == "" {
		dir = "outward"
	}
	if dir != "outward" && dir != "inward" {
		writeError(w, http.StatusBadRequest, "direction must be outward or inward")
		return
	}

	created := false
	if linkTypeIDStr != "" {
		ltUUID, err := util.ParseUUID(linkTypeIDStr)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid link_type_id")
			return
		}
		var ltKey string
		err = h.DB.QueryRow(r.Context(), `
			SELECT key FROM issue_link_type WHERE id = $1 AND workspace_id = $2
		`, ltUUID, issue.WorkspaceID).Scan(&ltKey)
		if err != nil {
			writeError(w, http.StatusBadRequest, "link type not found")
			return
		}
		switch ltKey {
		case "blocks":
			writeError(w, http.StatusBadRequest, "blocks links must use blocker endpoints")
			return
		case "relates":
			linkTypeIDStr = ""
		default:
			sourceID := issue.ID
			destID := target.ID
			if dir == "inward" {
				sourceID = target.ID
				destID = issue.ID
			}
			tag, err := h.DB.Exec(r.Context(), `
				INSERT INTO issue_dependency (issue_id, depends_on_issue_id, type, link_type_id)
				VALUES ($1, $2, 'custom', $3)
				ON CONFLICT DO NOTHING
			`, sourceID, destID, ltUUID)
			if err != nil {
				writeError(w, http.StatusInternalServerError, "failed to create typed issue link")
				return
			}
			created = tag.RowsAffected() > 0
		}
	}

	if linkTypeIDStr == "" {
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
			created = true
		}
	}

	if created {
		h.publishIssueUpdatedMinimal(r.Context(), r, issue)
		h.publishIssueUpdatedMinimal(r.Context(), r, target)
	}

	payload, err := h.buildIssueLinksPayload(r.Context(), r, issue)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load updated issue links")
		return
	}
	writeJSON(w, http.StatusCreated, payload)
}

// RemoveIssueRelatedLink handles DELETE /api/issues/{id}/links/{targetId}.
// targetId may be either a dependency row ID (for typed directional links) or a target issue ID (for symmetric 'related' links).
func (h *Handler) RemoveIssueRelatedLink(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	rawParam := strings.TrimSpace(chi.URLParam(r, "targetId"))
	if parsedID, err := util.ParseUUID(rawParam); err == nil {
		var otherID pgtype.UUID
		err := h.DB.QueryRow(r.Context(), `
			DELETE FROM issue_dependency
			WHERE id = $1
			  AND (issue_id = $2 OR depends_on_issue_id = $2)
			RETURNING CASE WHEN issue_id = $2 THEN depends_on_issue_id ELSE issue_id END
		`, parsedID, issue.ID).Scan(&otherID)
		if err == nil {
			h.publishIssueUpdatedMinimal(r.Context(), r, issue)
			if otherIssue, err := h.Queries.GetIssue(r.Context(), otherID); err == nil {
				h.publishIssueUpdatedMinimal(r.Context(), r, otherIssue)
			}
			writeJSON(w, http.StatusOK, map[string]any{"ok": true})
			return
		}
	}

	target, ok := h.loadIssueForUser(w, r, rawParam)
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
