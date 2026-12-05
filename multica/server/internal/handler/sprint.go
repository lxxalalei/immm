package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"sort"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/logger"
	"github.com/multica-ai/multica/server/internal/projectaccess"
	"github.com/multica-ai/multica/server/internal/service"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

const jiraSyncOriginHeader = "X-Jira-Sync-Origin"

type SprintDTO struct {
	ID                   string   `json:"id"`
	WorkspaceID          string   `json:"workspace_id"`
	ProjectID            *string  `json:"project_id"`
	Name                 string   `json:"name"`
	Goal                 *string  `json:"goal"`
	Status               string   `json:"status"` // future | active | closed
	StartDate            *string  `json:"start_date"`
	EndDate              *string  `json:"end_date"`
	Position             int32    `json:"position"`
	ExternalJiraID       *string  `json:"external_jira_id"`
	IssueCount           int      `json:"issue_count"`
	DoneCount            int      `json:"done_count"`
	TotalStoryPoints     float64  `json:"total_story_points"`
	CompletedStoryPoints float64  `json:"completed_story_points"`
	CreatedAt            string   `json:"created_at"`
	UpdatedAt            string   `json:"updated_at"`
}

type ProjectJiraBindingDTO struct {
	ProjectID      string         `json:"project_id"`
	JiraProjectID  string         `json:"jira_project_id"`
	JiraProjectKey string         `json:"jira_project_key"`
	WipLimits      map[string]int `json:"wip_limits"`
}

type ListSprintsResponse struct {
	Sprints         []SprintDTO             `json:"sprints"`
	Assignments     map[string]string       `json:"assignments"`
	ProjectBindings []ProjectJiraBindingDTO `json:"project_bindings"`
	WipLimits       map[string]int          `json:"wip_limits"`
}

type CreateSprintRequest struct {
	ProjectID *string `json:"project_id"`
	Name      string  `json:"name"`
	Goal      *string `json:"goal"`
	Status    string  `json:"status"`
	StartDate *string `json:"start_date"`
	EndDate   *string `json:"end_date"`
}

type UpdateSprintRequest struct {
	Name             *string `json:"name"`
	Goal             *string `json:"goal"`
	Status           *string `json:"status"`
	StartDate        *string `json:"start_date"`
	EndDate          *string `json:"end_date"`
	MoveIncompleteTo *string `json:"move_incomplete_to"` // "backlog" or target sprint UUID
}

type AssignIssueSprintRequest struct {
	IssueID  string  `json:"issue_id"`
	SprintID *string `json:"sprint_id"` // null moves issue to backlog
	Rank     float64 `json:"rank"`
}

type UpdateIssueAgileRequest struct {
	StoryPoints *float64 `json:"story_points"`
	JiraType    *string  `json:"jira_type"`
	SprintID    *string  `json:"sprint_id"`
}

type jiraSyncProjectPayload struct {
	ID          string         `json:"id"`
	Key         string         `json:"key"`
	Name        string         `json:"name"`
	Description *string        `json:"description"`
	WipLimits   map[string]int `json:"wipLimits"`
}

type jiraSyncSprintPayload struct {
	ID         string  `json:"id"`
	ProjectKey string  `json:"projectKey"`
	Name       string  `json:"name"`
	Goal       *string `json:"goal"`
	Status     string  `json:"status"` // FUTURE | ACTIVE | CLOSED
	StartDate  *string `json:"startDate"`
	EndDate    *string `json:"endDate"`
	Position   int     `json:"position"`
}

type jiraSyncCommentPayload struct {
	ID         string  `json:"id"`
	IssueKey   string  `json:"issueKey"`
	Body       string  `json:"body"`
	AuthorName string  `json:"authorName"`
	AuthorBot  bool    `json:"authorBot"`
	CreatedAt  string  `json:"createdAt"`
}

type jiraSyncIssuePayload struct {
	ID            string   `json:"id"`
	Key           string   `json:"key"`
	ProjectKey    string   `json:"projectKey"`
	Title         string   `json:"title"`
	Description   *string  `json:"description"`
	Type          string   `json:"type"`
	Priority      string   `json:"priority"`
	StatusKey     string   `json:"statusKey"`
	StatusName    string   `json:"statusName"`
	SprintID      *string  `json:"sprintId"`
	SprintName    *string  `json:"sprintName"`
	ParentKey     *string  `json:"parentKey"`
	ParentTitle   *string  `json:"parentTitle"`
	AssigneeName  *string  `json:"assigneeName"`
	AssigneeEmail *string  `json:"assigneeEmail"`
	AssigneeAgent *string  `json:"assigneeMulticaAgentId"`
	ReporterName  *string  `json:"reporterName"`
	StoryPoints   *float64 `json:"storyPoints"`
	Labels        []string `json:"labels"`
	Rank          float64  `json:"rank"`
	DueDate       *string  `json:"dueDate"`
	Comments      []jiraSyncCommentPayload `json:"comments,omitempty"`
}

type jiraWorkspaceExportPayload struct {
	Projects []jiraSyncProjectPayload `json:"projects"`
	Sprints  []jiraSyncSprintPayload  `json:"sprints"`
	Issues   []jiraSyncIssuePayload   `json:"issues"`
}

type jiraWebhookPayload struct {
	Event            string                    `json:"event"` // upsert_project | upsert_sprint | delete_sprint | upsert_issue | delete_issue | upsert_comment
	Project          *jiraSyncProjectPayload   `json:"project,omitempty"`
	Sprint           *jiraSyncSprintPayload    `json:"sprint,omitempty"`
	SprintID         string                    `json:"sprintId,omitempty"`
	Issue            *jiraSyncIssuePayload     `json:"issue,omitempty"`
	IssueKey         string                    `json:"issueKey,omitempty"`
	Comment          *jiraSyncCommentPayload   `json:"comment,omitempty"`
}

func resolveJiraSyncEndpoint() (string, string) {
	jiraURL := strings.TrimSpace(os.Getenv("EXTERNAL_JIRA_API_URL"))
	if jiraURL == "" {
		jiraURL = strings.TrimSpace(os.Getenv("NEXT_PUBLIC_JIRA_URL"))
	}
	if jiraURL == "" {
		jiraURL = "http://localhost:3000"
	}
	jiraURL = strings.TrimRight(jiraURL, "/")

	secret := strings.TrimSpace(os.Getenv("JIRA_SYNC_SECRET"))
	if secret == "" {
		secret = strings.TrimSpace(os.Getenv("MULTICA_TOKEN"))
	}
	return jiraURL, secret
}

func shouldSkipJiraSyncOutbound(r *http.Request) bool {
	return r != nil && strings.TrimSpace(r.Header.Get(jiraSyncOriginHeader)) == "1"
}

func mapJiraStatusToMultica(jiraStatusKey string) string {
	switch strings.ToUpper(strings.TrimSpace(jiraStatusKey)) {
	case "BACKLOG":
		return "backlog"
	case "TODO", "SELECTED":
		return "todo"
	case "IN_PROGRESS":
		return "in_progress"
	case "IN_REVIEW":
		return "in_review"
	case "DONE", "CLOSED":
		return "done"
	default:
		return "todo"
	}
}

func mapMulticaStatusToJira(statusKey string) string {
	switch strings.ToLower(strings.TrimSpace(statusKey)) {
	case "backlog":
		return "BACKLOG"
	case "todo":
		return "TODO"
	case "in_progress", "blocked":
		return "IN_PROGRESS"
	case "in_review":
		return "IN_REVIEW"
	case "done", "cancelled":
		return "DONE"
	default:
		return "TODO"
	}
}

func mapJiraPriorityToMultica(jiraPriority string) string {
	switch strings.ToUpper(strings.TrimSpace(jiraPriority)) {
	case "HIGHEST":
		return "urgent"
	case "HIGH":
		return "high"
	case "MEDIUM":
		return "medium"
	case "LOW", "LOWEST":
		return "low"
	default:
		return "none"
	}
}

func mapMulticaPriorityToJira(priority string) string {
	switch strings.ToLower(strings.TrimSpace(priority)) {
	case "urgent":
		return "HIGHEST"
	case "high":
		return "HIGH"
	case "medium":
		return "MEDIUM"
	case "low":
		return "LOW"
	default:
		return "MEDIUM"
	}
}

func mapJiraSprintStatusToMultica(status string) string {
	switch strings.ToUpper(strings.TrimSpace(status)) {
	case "ACTIVE":
		return "active"
	case "CLOSED":
		return "closed"
	default:
		return "future"
	}
}

func mapMulticaSprintStatusToJira(status string) string {
	switch strings.ToLower(strings.TrimSpace(status)) {
	case "active":
		return "ACTIVE"
	case "closed":
		return "CLOSED"
	default:
		return "FUTURE"
	}
}

// resolveIssueByJiraKey lets routes such as /api/issues/CORE-24 resolve
// issues synchronized from Jira using their external Jira key.
func (h *Handler) resolveIssueByJiraKey(ctx context.Context, rawKey string, wsUUID pgtype.UUID) (db.Issue, bool, error) {
	trimmed := strings.TrimSpace(rawKey)
	if trimmed == "" {
		return db.Issue{}, false, nil
	}
	var issueUUID pgtype.UUID
	err := h.DB.QueryRow(ctx, `
		SELECT issue_id
		FROM issue_jira_binding
		WHERE workspace_id = $1 AND UPPER(jira_issue_key) = UPPER($2)
		LIMIT 1
	`, wsUUID, trimmed).Scan(&issueUUID)
	if errors.Is(err, pgx.ErrNoRows) {
		if parts := splitIdentifier(trimmed); parts != nil {
			err = h.DB.QueryRow(ctx, `
				SELECT i.id
				FROM issue i
				JOIN project_jira_binding b ON b.project_id = i.project_id
				WHERE i.workspace_id = $1
				  AND UPPER(b.jira_project_key) = UPPER($2)
				  AND i.number = $3
				LIMIT 1
			`, wsUUID, parts.prefix, parts.number).Scan(&issueUUID)
		}
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return db.Issue{}, false, nil
	}
	if err != nil {
		return db.Issue{}, false, err
	}
	issue, err := h.Queries.GetIssueInWorkspace(ctx, db.GetIssueInWorkspaceParams{
		ID:          issueUUID,
		WorkspaceID: wsUUID,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return db.Issue{}, false, nil
	}
	if err != nil {
		return db.Issue{}, false, err
	}
	return issue, true, nil
}

// mergeIssueMetadata writes or removes primitive keys on issue.metadata atomically
// and returns the merged metadata map plus the incremented revision.
func (h *Handler) mergeIssueMetadata(
	ctx context.Context,
	exec dbExecutor,
	issueID pgtype.UUID,
	setKeys map[string]any,
	removeKeys []string,
) (map[string]any, int64, error) {
	var rawMeta []byte
	var currentRev int64
	if err := exec.QueryRow(ctx, `SELECT metadata, revision FROM issue WHERE id = $1`, issueID).Scan(&rawMeta, &currentRev); err != nil {
		return nil, currentRev, err
	}
	meta := util.JSONObjectOrEmpty(rawMeta)
	for _, k := range removeKeys {
		delete(meta, k)
	}
	for k, v := range setKeys {
		if v == nil {
			delete(meta, k)
			continue
		}
		meta[k] = v
	}
	encoded, err := json.Marshal(meta)
	if err != nil {
		return nil, currentRev, err
	}
	var newRev int64
	err = exec.QueryRow(ctx, `
		UPDATE issue
		SET metadata = $2::jsonb,
		    revision = revision + 1,
		    updated_at = NOW(),
		    last_activity_at = GREATEST(COALESCE(last_activity_at, updated_at), NOW())
		WHERE id = $1
		RETURNING revision
	`, issueID, encoded).Scan(&newRev)
	return meta, newRev, err
}

func (h *Handler) broadcastSprintChanged(wsUUID pgtype.UUID, actorType, actorID string) {
	h.publish(protocol.EventSprintChanged, uuidToString(wsUUID), actorType, actorID, map[string]any{
		"workspace_id": uuidToString(wsUUID),
	})
}

func (h *Handler) loadSprintDTOs(ctx context.Context, wsUUID pgtype.UUID, projectFilter *pgtype.UUID) ([]SprintDTO, error) {
	query := `
		SELECT
			s.id, s.workspace_id, s.project_id, s.name, s.goal, s.status,
			to_char(s.start_date, 'YYYY-MM-DD') AS start_date,
			to_char(s.end_date, 'YYYY-MM-DD') AS end_date,
			s.position, s.external_jira_id, s.created_at, s.updated_at,
			COUNT(i.id)::int AS issue_count,
			COUNT(i.id) FILTER (WHERE i.status IN ('done', 'cancelled'))::int AS done_count,
			COALESCE(SUM(COALESCE(b.story_points, CASE WHEN (i.metadata->>'story_points') ~ '^[0-9]+(\.[0-9]+)?$' THEN (i.metadata->>'story_points')::double precision ELSE 0 END)), 0)::double precision AS total_sp,
			COALESCE(SUM(CASE WHEN i.status IN ('done', 'cancelled') THEN COALESCE(b.story_points, CASE WHEN (i.metadata->>'story_points') ~ '^[0-9]+(\.[0-9]+)?$' THEN (i.metadata->>'story_points')::double precision ELSE 0 END) ELSE 0 END), 0)::double precision AS done_sp
		FROM sprint s
		LEFT JOIN issue_sprint isp ON isp.sprint_id = s.id
		LEFT JOIN issue i ON i.id = isp.issue_id
		LEFT JOIN issue_jira_binding b ON b.issue_id = i.id
		WHERE s.workspace_id = $1
	`
	args := []any{wsUUID}
	if projectFilter != nil && projectFilter.Valid {
		query += ` AND s.project_id = $2`
		args = append(args, *projectFilter)
	}
	query += `
		GROUP BY s.id
		ORDER BY CASE s.status WHEN 'active' THEN 0 WHEN 'future' THEN 1 ELSE 2 END, s.position ASC, s.created_at ASC
	`

	rows, err := h.DB.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	sprints := make([]SprintDTO, 0)
	for rows.Next() {
		var (
			id, wsID, projectID        pgtype.UUID
			name, status               string
			goal, startDate, endDate   pgtype.Text
			extJiraID                  pgtype.Text
			pos                        int32
			createdAt, updatedAt       pgtype.Timestamptz
			issueCount, doneCount      int
			totalSP, doneSP            float64
		)
		if err := rows.Scan(
			&id, &wsID, &projectID, &name, &goal, &status,
			&startDate, &endDate, &pos, &extJiraID, &createdAt, &updatedAt,
			&issueCount, &doneCount, &totalSP, &doneSP,
		); err != nil {
			return nil, err
		}
		sprints = append(sprints, SprintDTO{
			ID:                   uuidToString(id),
			WorkspaceID:          uuidToString(wsID),
			ProjectID:            uuidToPtr(projectID),
			Name:                 name,
			Goal:                 textToPtr(goal),
			Status:               status,
			StartDate:            textToPtr(startDate),
			EndDate:              textToPtr(endDate),
			Position:             pos,
			ExternalJiraID:       textToPtr(extJiraID),
			IssueCount:           issueCount,
			DoneCount:            doneCount,
			TotalStoryPoints:     totalSP,
			CompletedStoryPoints: doneSP,
			CreatedAt:            timestampToString(createdAt),
			UpdatedAt:            timestampToString(updatedAt),
		})
	}
	return sprints, rows.Err()
}

func (h *Handler) ListSprints(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace_id")
	if !ok {
		return
	}

	var projectFilter *pgtype.UUID
	if rawProj := strings.TrimSpace(r.URL.Query().Get("project_id")); rawProj != "" {
		pUUID, pOK := parseUUIDOrBadRequest(w, rawProj, "project_id")
		if !pOK {
			return
		}
		projectFilter = &pUUID
	}

	sprints, err := h.loadSprintDTOs(r.Context(), wsUUID, projectFilter)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load sprints")
		return
	}

	assignments := make(map[string]string)
	assignRows, err := h.DB.Query(r.Context(), `
		SELECT isp.issue_id, isp.sprint_id
		FROM issue_sprint isp
		JOIN sprint s ON s.id = isp.sprint_id
		WHERE s.workspace_id = $1
	`, wsUUID)
	if err == nil {
		defer assignRows.Close()
		for assignRows.Next() {
			var iid, sid pgtype.UUID
			if assignRows.Scan(&iid, &sid) == nil {
				assignments[uuidToString(iid)] = uuidToString(sid)
			}
		}
	}

	bindings := make([]ProjectJiraBindingDTO, 0)
	wipLimits := make(map[string]int)
	bindRows, err := h.DB.Query(r.Context(), `
		SELECT project_id, jira_project_id, jira_project_key, wip_limits_json
		FROM project_jira_binding
		WHERE workspace_id = $1
	`, wsUUID)
	if err == nil {
		defer bindRows.Close()
		for bindRows.Next() {
			var pid pgtype.UUID
			var jid, jkey string
			var wipRaw []byte
			if bindRows.Scan(&pid, &jid, &jkey, &wipRaw) == nil {
				limits := make(map[string]int)
				_ = json.Unmarshal(wipRaw, &limits)
				pidStr := uuidToString(pid)
				bindings = append(bindings, ProjectJiraBindingDTO{
					ProjectID:      pidStr,
					JiraProjectID:  jid,
					JiraProjectKey: jkey,
					WipLimits:      limits,
				})
				if projectFilter == nil || uuidToString(*projectFilter) == pidStr {
					for k, v := range limits {
						if v > 0 {
							if _, exists := wipLimits[k]; !exists {
								wipLimits[k] = v
							}
						}
					}
				}
			}
		}
	}

	writeJSON(w, http.StatusOK, ListSprintsResponse{
		Sprints:         sprints,
		Assignments:     assignments,
		ProjectBindings: bindings,
		WipLimits:       wipLimits,
	})
}

func (h *Handler) CreateSprint(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace_id")
	if !ok {
		return
	}
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}

	var req CreateSprintRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	var projUUID pgtype.UUID
	if req.ProjectID != nil && strings.TrimSpace(*req.ProjectID) != "" {
		parsed, ok := parseUUIDOrBadRequest(w, *req.ProjectID, "project_id")
		if !ok {
			return
		}
		projUUID = parsed
	} else {
		// Default to primary CORE Jira-bound project if workspace has one
		_ = h.DB.QueryRow(r.Context(), `
			SELECT project_id FROM project_jira_binding
			WHERE workspace_id = $1
			ORDER BY CASE WHEN jira_project_key = 'HXIM' THEN 0 ELSE 1 END, updated_at ASC
			LIMIT 1
		`, wsUUID).Scan(&projUUID)
	}

	var nextPos int32
	_ = h.DB.QueryRow(r.Context(), `
		SELECT COALESCE(MAX(position) + 1, 0)::int
		FROM sprint WHERE workspace_id = $1
	`, wsUUID).Scan(&nextPos)

	name := strings.TrimSpace(req.Name)
	if name == "" {
		var count int
		_ = h.DB.QueryRow(r.Context(), `SELECT COUNT(*)::int FROM sprint WHERE workspace_id = $1`, wsUUID).Scan(&count)
		name = fmt.Sprintf("Sprint %d", count+1)
	}
	status := strings.ToLower(strings.TrimSpace(req.Status))
	if status != "active" && status != "closed" {
		status = "future"
	}

	var startDate, endDate pgtype.Date
	if req.StartDate != nil && strings.TrimSpace(*req.StartDate) != "" {
		if d, err := util.ParseCalendarDate(strings.TrimSpace(*req.StartDate)); err == nil {
			startDate = d
		}
	}
	if req.EndDate != nil && strings.TrimSpace(*req.EndDate) != "" {
		if d, err := util.ParseCalendarDate(strings.TrimSpace(*req.EndDate)); err == nil {
			endDate = d
		}
	}

	var createdID pgtype.UUID
	err := h.DB.QueryRow(r.Context(), `
		INSERT INTO sprint (workspace_id, project_id, name, goal, status, start_date, end_date, position)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
		RETURNING id
	`, wsUUID, projUUID, name, ptrToText(req.Goal), status, startDate, endDate, nextPos).Scan(&createdID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create sprint")
		return
	}

	if !shouldSkipJiraSyncOutbound(r) {
		h.syncSprintToJiraAsync(wsUUID, createdID, "upsert_sprint", "")
	}
	actorType, actorID := h.resolveActor(r, userID, workspaceID)
	h.broadcastSprintChanged(wsUUID, actorType, actorID)

	sprints, err := h.loadSprintDTOs(r.Context(), wsUUID, nil)
	if err == nil {
		idStr := uuidToString(createdID)
		for _, s := range sprints {
			if s.ID == idStr {
				writeJSON(w, http.StatusCreated, map[string]any{"sprint": s})
				return
			}
		}
	}
	writeJSON(w, http.StatusCreated, map[string]any{"sprint": SprintDTO{
		ID: uuidToString(createdID), WorkspaceID: workspaceID, ProjectID: uuidToPtr(projUUID),
		Name: name, Goal: req.Goal, Status: status, Position: nextPos,
	}})
}

func (h *Handler) UpdateSprint(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace_id")
	if !ok {
		return
	}
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	sprintUUID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "sprintId"), "sprintId")
	if !ok {
		return
	}

	var req UpdateSprintRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	var curProjectID pgtype.UUID
	var curName, curStatus string
	var curGoal, curStart, curEnd pgtype.Text
	err := h.DB.QueryRow(r.Context(), `
		SELECT project_id, name, goal, status,
		       to_char(start_date, 'YYYY-MM-DD'),
		       to_char(end_date, 'YYYY-MM-DD')
		FROM sprint
		WHERE id = $1 AND workspace_id = $2
	`, sprintUUID, wsUUID).Scan(&curProjectID, &curName, &curGoal, &curStatus, &curStart, &curEnd)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "sprint not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load sprint")
		return
	}

	nextName := curName
	if req.Name != nil && strings.TrimSpace(*req.Name) != "" {
		nextName = strings.TrimSpace(*req.Name)
	}
	nextGoal := curGoal
	if req.Goal != nil {
		trimmed := strings.TrimSpace(*req.Goal)
		if trimmed == "" {
			nextGoal = pgtype.Text{Valid: false}
		} else {
			nextGoal = pgtype.Text{String: trimmed, Valid: true}
		}
	}
	nextStatus := curStatus
	if req.Status != nil {
		cand := strings.ToLower(strings.TrimSpace(*req.Status))
		if cand == "future" || cand == "active" || cand == "closed" {
			nextStatus = cand
		}
	}

	if nextStatus == "active" && curStatus != "active" {
		var otherActive int
		if curProjectID.Valid {
			_ = h.DB.QueryRow(r.Context(), `
				SELECT COUNT(*)::int FROM sprint
				WHERE workspace_id = $1 AND project_id = $2 AND status = 'active' AND id <> $3
			`, wsUUID, curProjectID, sprintUUID).Scan(&otherActive)
		} else {
			_ = h.DB.QueryRow(r.Context(), `
				SELECT COUNT(*)::int FROM sprint
				WHERE workspace_id = $1 AND project_id IS NULL AND status = 'active' AND id <> $2
			`, wsUUID, sprintUUID).Scan(&otherActive)
		}
		if otherActive > 0 {
			writeError(w, http.StatusConflict, "another active sprint already exists in this project")
			return
		}
	}

	var startDate, endDate pgtype.Date
	if req.StartDate != nil {
		if strings.TrimSpace(*req.StartDate) != "" {
			startDate, _ = util.ParseCalendarDate(strings.TrimSpace(*req.StartDate))
		}
	} else if curStart.Valid {
		startDate, _ = util.ParseCalendarDate(curStart.String)
	}
	if req.EndDate != nil {
		if strings.TrimSpace(*req.EndDate) != "" {
			endDate, _ = util.ParseCalendarDate(strings.TrimSpace(*req.EndDate))
		}
	} else if curEnd.Valid {
		endDate, _ = util.ParseCalendarDate(curEnd.String)
	}
	if nextStatus == "active" {
		today := time.Now().Format("2006-01-02")
		twoWeeks := time.Now().AddDate(0, 0, 14).Format("2006-01-02")
		if !startDate.Valid {
			startDate, _ = util.ParseCalendarDate(today)
		}
		if !endDate.Valid {
			endDate, _ = util.ParseCalendarDate(twoWeeks)
		}
	}

	tx, err := h.TxStarter.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to update sprint")
		return
	}
	defer tx.Rollback(r.Context())

	if _, err := tx.Exec(r.Context(), `
		UPDATE sprint
		SET name = $2, goal = $3, status = $4, start_date = $5, end_date = $6, updated_at = NOW()
		WHERE id = $1
	`, sprintUUID, nextName, nextGoal, nextStatus, startDate, endDate); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to update sprint")
		return
	}

	moveTarget := ""
	if req.MoveIncompleteTo != nil {
		moveTarget = strings.TrimSpace(*req.MoveIncompleteTo)
	}

	var affectedIssueIDs []pgtype.UUID
	// If closing an active sprint, roll over non-done issues to target sprint or backlog.
	if nextStatus == "closed" && curStatus != "closed" {
		incompRows, qErr := tx.Query(r.Context(), `
			SELECT isp.issue_id
			FROM issue_sprint isp
			JOIN issue i ON i.id = isp.issue_id
			WHERE isp.sprint_id = $1 AND i.status NOT IN ('done', 'cancelled')
		`, sprintUUID)
		if qErr == nil {
			for incompRows.Next() {
				var iid pgtype.UUID
				if incompRows.Scan(&iid) == nil {
					affectedIssueIDs = append(affectedIssueIDs, iid)
				}
			}
			incompRows.Close()
		}

		var targetSprintUUID pgtype.UUID
		var targetSprintName string
		if moveTarget != "" && !strings.EqualFold(moveTarget, "backlog") {
			if parsedTarget, err := util.ParseUUID(moveTarget); err == nil {
				if err := tx.QueryRow(r.Context(), `
					SELECT name FROM sprint WHERE id = $1 AND workspace_id = $2
				`, parsedTarget, wsUUID).Scan(&targetSprintName); err == nil {
					targetSprintUUID = parsedTarget
				}
			}
		}

		for _, iid := range affectedIssueIDs {
			if targetSprintUUID.Valid {
				_, _ = tx.Exec(r.Context(), `
					UPDATE issue_sprint SET sprint_id = $2, updated_at = NOW() WHERE issue_id = $1
				`, iid, targetSprintUUID)
				_, _, _ = h.mergeIssueMetadata(r.Context(), tx, iid, map[string]any{
					"sprint_id":   uuidToString(targetSprintUUID),
					"sprint_name": targetSprintName,
				}, nil)
			} else {
				_, _ = tx.Exec(r.Context(), `DELETE FROM issue_sprint WHERE issue_id = $1`, iid)
				_, _, _ = h.mergeIssueMetadata(r.Context(), tx, iid, nil, []string{"sprint_id", "sprint_name"})
			}
		}
	} else if nextName != curName {
		rows, qErr := tx.Query(r.Context(), `SELECT issue_id FROM issue_sprint WHERE sprint_id = $1`, sprintUUID)
		if qErr == nil {
			var ids []pgtype.UUID
			for rows.Next() {
				var iid pgtype.UUID
				if rows.Scan(&iid) == nil {
					ids = append(ids, iid)
				}
			}
			rows.Close()
			for _, iid := range ids {
				_, _, _ = h.mergeIssueMetadata(r.Context(), tx, iid, map[string]any{
					"sprint_name": nextName,
				}, nil)
			}
		}
	}

	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to commit sprint update")
		return
	}

	if !shouldSkipJiraSyncOutbound(r) {
		op := "upsert_sprint"
		if nextStatus == "closed" && curStatus != "closed" {
			op = "complete_sprint"
		}
		h.syncSprintToJiraAsync(wsUUID, sprintUUID, op, moveTarget)
	}

	actorType, actorID := h.resolveActor(r, userID, workspaceID)
	h.broadcastSprintChanged(wsUUID, actorType, actorID)

	sprints, err := h.loadSprintDTOs(r.Context(), wsUUID, nil)
	if err == nil {
		idStr := uuidToString(sprintUUID)
		for _, s := range sprints {
			if s.ID == idStr {
				writeJSON(w, http.StatusOK, map[string]any{"sprint": s})
				return
			}
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (h *Handler) DeleteSprint(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace_id")
	if !ok {
		return
	}
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	sprintUUID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "sprintId"), "sprintId")
	if !ok {
		return
	}

	var extJiraID pgtype.Text
	if err := h.DB.QueryRow(r.Context(), `
		SELECT external_jira_id FROM sprint WHERE id = $1 AND workspace_id = $2
	`, sprintUUID, wsUUID).Scan(&extJiraID); errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "sprint not found")
		return
	} else if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load sprint")
		return
	}

	rows, _ := h.DB.Query(r.Context(), `SELECT issue_id FROM issue_sprint WHERE sprint_id = $1`, sprintUUID)
	var affected []pgtype.UUID
	if rows != nil {
		for rows.Next() {
			var iid pgtype.UUID
			if rows.Scan(&iid) == nil {
				affected = append(affected, iid)
			}
		}
		rows.Close()
	}

	if _, err := h.DB.Exec(r.Context(), `DELETE FROM sprint WHERE id = $1 AND workspace_id = $2`, sprintUUID, wsUUID); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to delete sprint")
		return
	}
	for _, iid := range affected {
		meta, rev, err := h.mergeIssueMetadata(r.Context(), h.DB, iid, nil, []string{"sprint_id", "sprint_name"})
		if err == nil {
			h.publish(protocol.EventIssueMetadataChanged, workspaceID, "member", userID, map[string]any{
				"issue_id":       uuidToString(iid),
				"metadata":       meta,
				"issue_revision": rev,
			})
		}
	}

	if !shouldSkipJiraSyncOutbound(r) && extJiraID.Valid && extJiraID.String != "" {
		h.postJiraSyncEventAsync(map[string]any{
			"event":        "delete_sprint",
			"jiraSprintId": extJiraID.String,
		})
	}
	actorType, actorID := h.resolveActor(r, userID, workspaceID)
	h.broadcastSprintChanged(wsUUID, actorType, actorID)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (h *Handler) AssignIssueSprint(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace_id")
	if !ok {
		return
	}
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}

	var req AssignIssueSprintRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	issue, ok := h.loadIssueForUser(w, r, req.IssueID)
	if !ok {
		return
	}

	var sprintUUID pgtype.UUID
	var sprintName string
	if req.SprintID != nil && strings.TrimSpace(*req.SprintID) != "" {
		parsed, ok := parseUUIDOrBadRequest(w, *req.SprintID, "sprint_id")
		if !ok {
			return
		}
		if err := h.DB.QueryRow(r.Context(), `
			SELECT name FROM sprint WHERE id = $1 AND workspace_id = $2
		`, parsed, wsUUID).Scan(&sprintName); err != nil {
			writeError(w, http.StatusNotFound, "sprint not found")
			return
		}
		sprintUUID = parsed
	}

	var meta map[string]any
	var rev int64
	if sprintUUID.Valid {
		_, err := h.DB.Exec(r.Context(), `
			INSERT INTO issue_sprint (issue_id, sprint_id, rank, updated_at)
			VALUES ($1, $2, $3, NOW())
			ON CONFLICT (issue_id) DO UPDATE SET
				sprint_id = EXCLUDED.sprint_id,
				rank = EXCLUDED.rank,
				updated_at = NOW()
		`, issue.ID, sprintUUID, req.Rank)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "failed to assign issue to sprint")
			return
		}
		meta, rev, err = h.mergeIssueMetadata(r.Context(), h.DB, issue.ID, map[string]any{
			"sprint_id":   uuidToString(sprintUUID),
			"sprint_name": sprintName,
		}, nil)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "failed to update issue sprint metadata")
			return
		}
	} else {
		_, _ = h.DB.Exec(r.Context(), `DELETE FROM issue_sprint WHERE issue_id = $1`, issue.ID)
		var err error
		meta, rev, err = h.mergeIssueMetadata(r.Context(), h.DB, issue.ID, nil, []string{"sprint_id", "sprint_name"})
		if err != nil {
			writeError(w, http.StatusInternalServerError, "failed to remove issue from sprint")
			return
		}
	}

	actorType, actorID := h.resolveActor(r, userID, workspaceID)
	h.publish(protocol.EventIssueMetadataChanged, workspaceID, actorType, actorID, map[string]any{
		"issue_id":       uuidToString(issue.ID),
		"metadata":       meta,
		"issue_revision": rev,
	})
	h.broadcastSprintChanged(wsUUID, actorType, actorID)

	if !shouldSkipJiraSyncOutbound(r) {
		h.syncIssueToJiraAsync(issue, nil)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":        true,
		"issue_id":  uuidToString(issue.ID),
		"sprint_id": uuidToPtr(sprintUUID),
		"metadata":  meta,
	})
}

func (h *Handler) UpdateIssueAgile(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	issue, ok := h.loadIssueForUser(w, r, id)
	if !ok {
		return
	}
	workspaceID := uuidToString(issue.WorkspaceID)
	userID := requestUserID(r)

	bodyBytes, err := io.ReadAll(r.Body)
	if err != nil {
		writeError(w, http.StatusBadRequest, "failed to read body")
		return
	}
	var req UpdateIssueAgileRequest
	if err := json.Unmarshal(bodyBytes, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	var raw map[string]json.RawMessage
	_ = json.Unmarshal(bodyBytes, &raw)

	setKeys := make(map[string]any)
	var removeKeys []string

	if _, hasSP := raw["story_points"]; hasSP {
		if req.StoryPoints == nil {
			removeKeys = append(removeKeys, "story_points")
			_, _ = h.DB.Exec(r.Context(), `UPDATE issue_jira_binding SET story_points = NULL, synced_at = NOW() WHERE issue_id = $1`, issue.ID)
		} else {
			setKeys["story_points"] = *req.StoryPoints
			_, _ = h.DB.Exec(r.Context(), `UPDATE issue_jira_binding SET story_points = $2, synced_at = NOW() WHERE issue_id = $1`, issue.ID, *req.StoryPoints)
		}
	}
	if _, hasType := raw["jira_type"]; hasType && req.JiraType != nil {
		jType := strings.ToUpper(strings.TrimSpace(*req.JiraType))
		if jType == "" {
			jType = "TASK"
		}
		setKeys["jira_type"] = jType
		_, _ = h.DB.Exec(r.Context(), `UPDATE issue_jira_binding SET jira_issue_type = $2, synced_at = NOW() WHERE issue_id = $1`, issue.ID, jType)
	}
	if _, hasSprint := raw["sprint_id"]; hasSprint {
		if req.SprintID == nil || strings.TrimSpace(*req.SprintID) == "" {
			_, _ = h.DB.Exec(r.Context(), `DELETE FROM issue_sprint WHERE issue_id = $1`, issue.ID)
			removeKeys = append(removeKeys, "sprint_id", "sprint_name")
		} else {
			sprintUUID, sOK := parseUUIDOrBadRequest(w, *req.SprintID, "sprint_id")
			if !sOK {
				return
			}
			var sprintName string
			if err := h.DB.QueryRow(r.Context(), `SELECT name FROM sprint WHERE id = $1 AND workspace_id = $2`, sprintUUID, issue.WorkspaceID).Scan(&sprintName); err != nil {
				writeError(w, http.StatusNotFound, "sprint not found")
				return
			}
			_, _ = h.DB.Exec(r.Context(), `
				INSERT INTO issue_sprint (issue_id, sprint_id, rank, updated_at)
				VALUES ($1, $2, 0, NOW())
				ON CONFLICT (issue_id) DO UPDATE SET sprint_id = EXCLUDED.sprint_id, updated_at = NOW()
			`, issue.ID, sprintUUID)
			setKeys["sprint_id"] = uuidToString(sprintUUID)
			setKeys["sprint_name"] = sprintName
		}
	}

	meta, rev, err := h.mergeIssueMetadata(r.Context(), h.DB, issue.ID, setKeys, removeKeys)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to update agile metadata")
		return
	}

	actorType, actorID := h.resolveActor(r, userID, workspaceID)
	h.publish(protocol.EventIssueMetadataChanged, workspaceID, actorType, actorID, map[string]any{
		"issue_id":       uuidToString(issue.ID),
		"metadata":       meta,
		"issue_revision": rev,
	})
	h.broadcastSprintChanged(issue.WorkspaceID, actorType, actorID)

	if !shouldSkipJiraSyncOutbound(r) {
		h.syncIssueToJiraAsync(issue, nil)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":       true,
		"metadata": meta,
	})
}

func (h *Handler) ImportFromJira(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace_id")
	if !ok {
		return
	}
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}

	jiraURL, secret := resolveJiraSyncEndpoint()
	var optBody struct {
		JiraURL string `json:"jira_url"`
	}
	_ = json.NewDecoder(r.Body).Decode(&optBody)
	if strings.TrimSpace(optBody.JiraURL) != "" {
		jiraURL = strings.TrimRight(strings.TrimSpace(optBody.JiraURL), "/")
	}

	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, jiraURL+"/api/sync/export", nil)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to construct Jira export request")
		return
	}
	if secret != "" {
		req.Header.Set("Authorization", "Bearer "+secret)
	}

	client := &http.Client{Timeout: 20 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		writeError(w, http.StatusBadGateway, fmt.Sprintf("failed to connect to Jira export endpoint: %v", err))
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		writeError(w, http.StatusBadGateway, fmt.Sprintf("Jira export failed (%d): %s", resp.StatusCode, strings.TrimSpace(string(body))))
		return
	}

	var snapshot jiraWorkspaceExportPayload
	if err := json.NewDecoder(resp.Body).Decode(&snapshot); err != nil {
		writeError(w, http.StatusBadGateway, "invalid JSON payload from Jira export")
		return
	}

	projectsImported, sprintsImported, issuesImported, commentsImported, err := h.applyJiraSnapshot(r.Context(), wsUUID, userID, snapshot)
	if err != nil {
		slog.Warn("jira snapshot import failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to import Jira snapshot: "+err.Error())
		return
	}

	actorType, actorID := h.resolveActor(r, userID, workspaceID)
	h.broadcastSprintChanged(wsUUID, actorType, actorID)

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":        true,
		"projects":  projectsImported,
		"sprints":   sprintsImported,
		"issues":    issuesImported,
		"comments":  commentsImported,
	})
}

func (h *Handler) ReceiveJiraWebhook(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace_id")
	if !ok {
		return
	}
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}

	var payload jiraWebhookPayload
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		writeError(w, http.StatusBadRequest, "invalid webhook payload")
		return
	}

	switch payload.Event {
	case "upsert_project":
		if payload.Project == nil {
			writeError(w, http.StatusBadRequest, "project is required")
			return
		}
		if _, err := h.upsertJiraProject(r.Context(), wsUUID, userID, *payload.Project); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
	case "upsert_sprint":
		if payload.Sprint == nil {
			writeError(w, http.StatusBadRequest, "sprint is required")
			return
		}
		if _, err := h.upsertJiraSprint(r.Context(), wsUUID, *payload.Sprint); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
	case "delete_sprint":
		if strings.TrimSpace(payload.SprintID) != "" {
			var deletedIssueIDs []pgtype.UUID
			rows, _ := h.DB.Query(r.Context(), `
				SELECT isp.issue_id FROM issue_sprint isp
				JOIN sprint s ON s.id = isp.sprint_id
				WHERE s.workspace_id = $1 AND s.external_jira_id = $2
			`, wsUUID, payload.SprintID)
			if rows != nil {
				for rows.Next() {
					var iid pgtype.UUID
					if rows.Scan(&iid) == nil {
						deletedIssueIDs = append(deletedIssueIDs, iid)
					}
				}
				rows.Close()
			}
			_, _ = h.DB.Exec(r.Context(), `
				DELETE FROM sprint WHERE workspace_id = $1 AND external_jira_id = $2
			`, wsUUID, payload.SprintID)
			for _, iid := range deletedIssueIDs {
				_, _, _ = h.mergeIssueMetadata(r.Context(), h.DB, iid, nil, []string{"sprint_id", "sprint_name"})
			}
		}
	case "upsert_issue":
		if payload.Issue == nil {
			writeError(w, http.StatusBadRequest, "issue is required")
			return
		}
		if _, err := h.upsertJiraIssue(r.Context(), wsUUID, userID, *payload.Issue); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
	case "delete_issue":
		if strings.TrimSpace(payload.IssueKey) != "" {
			var iid pgtype.UUID
			if err := h.DB.QueryRow(r.Context(), `
				SELECT issue_id FROM issue_jira_binding WHERE workspace_id = $1 AND UPPER(jira_issue_key) = UPPER($2)
			`, wsUUID, payload.IssueKey).Scan(&iid); err == nil {
				_, _ = h.DB.Exec(r.Context(), `DELETE FROM issue WHERE id = $1`, iid)
				h.publish(protocol.EventIssueDeleted, workspaceID, "member", userID, map[string]any{"issue_id": uuidToString(iid)})
			}
		}
	case "upsert_comment":
		if payload.Comment == nil {
			writeError(w, http.StatusBadRequest, "comment is required")
			return
		}
		if _, err := h.upsertJiraComment(r.Context(), wsUUID, userID, *payload.Comment); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
	default:
		writeError(w, http.StatusBadRequest, "unsupported webhook event: "+payload.Event)
		return
	}

	actorType, actorID := h.resolveActor(r, userID, workspaceID)
	h.broadcastSprintChanged(wsUUID, actorType, actorID)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (h *Handler) applyJiraSnapshot(
	ctx context.Context,
	wsUUID pgtype.UUID,
	actorUserID string,
	snapshot jiraWorkspaceExportPayload,
) (int, int, int, int, error) {
	for _, proj := range snapshot.Projects {
		if _, err := h.upsertJiraProject(ctx, wsUUID, actorUserID, proj); err != nil {
			return 0, 0, 0, 0, err
		}
	}
	for _, sp := range snapshot.Sprints {
		if _, err := h.upsertJiraSprint(ctx, wsUUID, sp); err != nil {
			return 0, 0, 0, 0, err
		}
	}

	// Order issues top-down so parent EPICs/Stories are created before child Subtasks.
	ordered := make([]jiraSyncIssuePayload, len(snapshot.Issues))
	copy(ordered, snapshot.Issues)
	sort.SliceStable(ordered, func(i, j int) bool {
		pi := ordered[i].ParentKey == nil
		pj := ordered[j].ParentKey == nil
		if pi != pj {
			return pi
		}
		ti := strings.EqualFold(ordered[i].Type, "EPIC")
		tj := strings.EqualFold(ordered[j].Type, "EPIC")
		return ti && !tj
	})

	commentsImported := 0
	for _, iss := range ordered {
		if _, err := h.upsertJiraIssue(ctx, wsUUID, actorUserID, iss); err != nil {
			return 0, 0, 0, 0, err
		}
	}
	// Second pass ensures parent_issue_id & comments are fully resolved across forward references.
	for _, iss := range ordered {
		if iss.ParentKey != nil && strings.TrimSpace(*iss.ParentKey) != "" {
			if _, err := h.upsertJiraIssue(ctx, wsUUID, actorUserID, iss); err != nil {
				return 0, 0, 0, 0, err
			}
		}
		for _, c := range iss.Comments {
			c.IssueKey = iss.Key
			inserted, err := h.upsertJiraComment(ctx, wsUUID, actorUserID, c)
			if err == nil && inserted {
				commentsImported++
			}
		}
	}

	return len(snapshot.Projects), len(snapshot.Sprints), len(ordered), commentsImported, nil
}

func (h *Handler) upsertJiraProject(
	ctx context.Context,
	wsUUID pgtype.UUID,
	actorUserID string,
	proj jiraSyncProjectPayload,
) (pgtype.UUID, error) {
	jKey := strings.ToUpper(strings.TrimSpace(proj.Key))
	var existingID pgtype.UUID
	err := h.DB.QueryRow(ctx, `
		SELECT project_id FROM project_jira_binding
		WHERE workspace_id = $1 AND jira_project_key = $2
	`, wsUUID, jKey).Scan(&existingID)
	wipRaw, _ := json.Marshal(proj.WipLimits)
	if len(wipRaw) == 0 {
		wipRaw = []byte("{}")
	}

	if err == nil && existingID.Valid {
		_, _ = h.DB.Exec(ctx, `
			UPDATE project SET title = $2, description = $3, icon = CASE WHEN icon IN ('⚡', '🛡️', '📦') THEN NULL ELSE icon END, updated_at = NOW()
			WHERE id = $1
		`, existingID, proj.Name, ptrToText(proj.Description))
		_, _ = h.DB.Exec(ctx, `
			UPDATE project_jira_binding SET jira_project_id = $2, wip_limits_json = $3::jsonb, updated_at = NOW()
			WHERE project_id = $1
		`, existingID, proj.ID, wipRaw)
		return existingID, nil
	}

	creatorUUID := parseUUID(actorUserID)
	created, err := h.Queries.CreateProject(ctx, db.CreateProjectParams{
		WorkspaceID: wsUUID,
		Title:       proj.Name,
		Description: ptrToText(proj.Description),
		Icon:        pgtype.Text{Valid: false},
		Status:      "in_progress",
		LeadType:    pgtype.Text{String: "member", Valid: true},
		LeadID:      creatorUUID,
		Priority:    "high",
		CreatorType: pgtype.Text{String: "member", Valid: true},
		CreatorID:   creatorUUID,
	})
	if err != nil {
		return pgtype.UUID{}, err
	}

	_, err = h.DB.Exec(ctx, `
		INSERT INTO project_jira_binding (project_id, workspace_id, jira_project_id, jira_project_key, wip_limits_json, updated_at)
		VALUES ($1, $2, $3, $4, $5::jsonb, NOW())
		ON CONFLICT (project_id) DO UPDATE SET
			jira_project_id = EXCLUDED.jira_project_id,
			jira_project_key = EXCLUDED.jira_project_key,
			wip_limits_json = EXCLUDED.wip_limits_json,
			updated_at = NOW()
	`, created.ID, wsUUID, proj.ID, jKey, wipRaw)
	if err != nil {
		return pgtype.UUID{}, err
	}
	h.publish(protocol.EventProjectCreated, uuidToString(wsUUID), "member", actorUserID, map[string]any{
		"project": projectToResponse(created),
	})
	return created.ID, nil
}

func (h *Handler) upsertJiraSprint(ctx context.Context, wsUUID pgtype.UUID, sp jiraSyncSprintPayload) (pgtype.UUID, error) {
	var projectID pgtype.UUID
	if strings.TrimSpace(sp.ProjectKey) != "" {
		_ = h.DB.QueryRow(ctx, `
			SELECT project_id FROM project_jira_binding
			WHERE workspace_id = $1 AND UPPER(jira_project_key) = UPPER($2)
		`, wsUUID, sp.ProjectKey).Scan(&projectID)
	}
	status := mapJiraSprintStatusToMultica(sp.Status)
	var startDate, endDate pgtype.Date
	if sp.StartDate != nil && len(*sp.StartDate) >= 10 {
		startDate, _ = util.ParseCalendarDate((*sp.StartDate)[:10])
	}
	if sp.EndDate != nil && len(*sp.EndDate) >= 10 {
		endDate, _ = util.ParseCalendarDate((*sp.EndDate)[:10])
	}

	var sprintID pgtype.UUID
	err := h.DB.QueryRow(ctx, `
		INSERT INTO sprint (workspace_id, project_id, name, goal, status, start_date, end_date, position, external_jira_id, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
		ON CONFLICT (workspace_id, external_jira_id) WHERE external_jira_id IS NOT NULL AND external_jira_id <> ''
		DO UPDATE SET
			project_id = COALESCE(EXCLUDED.project_id, sprint.project_id),
			name = EXCLUDED.name,
			goal = EXCLUDED.goal,
			status = EXCLUDED.status,
			start_date = EXCLUDED.start_date,
			end_date = EXCLUDED.end_date,
			position = EXCLUDED.position,
			updated_at = NOW()
		RETURNING id
	`, wsUUID, projectID, sp.Name, ptrToText(sp.Goal), status, startDate, endDate, int32(sp.Position), sp.ID).Scan(&sprintID)
	return sprintID, err
}

func (h *Handler) resolveMulticaAssigneeForJira(
	ctx context.Context,
	wsUUID pgtype.UUID,
	iss jiraSyncIssuePayload,
) (pgtype.Text, pgtype.UUID) {
	if iss.AssigneeAgent != nil && strings.TrimSpace(*iss.AssigneeAgent) != "" {
		if aUUID, err := util.ParseUUID(strings.TrimSpace(*iss.AssigneeAgent)); err == nil {
			var found pgtype.UUID
			if err := h.DB.QueryRow(ctx, `SELECT id FROM agent WHERE id = $1 AND workspace_id = $2`, aUUID, wsUUID).Scan(&found); err == nil {
				return pgtype.Text{String: "agent", Valid: true}, found
			}
		}
	}
	email := strings.ToLower(strings.TrimSpace(derefStringPtr(iss.AssigneeEmail)))
	name := strings.ToLower(strings.TrimSpace(derefStringPtr(iss.AssigneeName)))
	if email != "" || name != "" {
		var uID pgtype.UUID
		err := h.DB.QueryRow(ctx, `
			SELECT m.user_id
			FROM member m
			JOIN "user" u ON u.id = m.user_id
			WHERE m.workspace_id = $1
			  AND (LOWER(u.email) = $2 OR LOWER(u.name) = $3 OR SPLIT_PART(LOWER(u.email), '@', 1) = $3)
			LIMIT 1
		`, wsUUID, email, name).Scan(&uID)
		if err == nil && uID.Valid {
			return pgtype.Text{String: "member", Valid: true}, uID
		}
	}
	return pgtype.Text{Valid: false}, pgtype.UUID{Valid: false}
}

func derefStringPtr(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

func (h *Handler) ensureIssueLabels(ctx context.Context, wsUUID pgtype.UUID, issueID pgtype.UUID, labelNames []string) {
	if len(labelNames) == 0 {
		return
	}
	existing, err := h.Queries.ListLabels(ctx, db.ListLabelsParams{
		WorkspaceID:  wsUUID,
		ResourceType: "issue",
	})
	if err != nil {
		return
	}
	byName := make(map[string]pgtype.UUID, len(existing))
	for _, l := range existing {
		byName[strings.ToLower(l.Name)] = l.ID
	}
	for _, rawName := range labelNames {
		trimmed := strings.TrimSpace(rawName)
		if trimmed == "" {
			continue
		}
		lid, ok := byName[strings.ToLower(trimmed)]
		if !ok {
			color := "#6b7280"
			if strings.Contains(trimmed, "hxim") {
				color = "#3b82f6"
			} else if strings.Contains(trimmed, "agent") {
				color = "#8b5cf6"
			}
			created, cErr := h.Queries.CreateLabel(ctx, db.CreateLabelParams{
				WorkspaceID:  wsUUID,
				ResourceType: "issue",
				Name:         trimmed,
				Description:  "",
				Color:        color,
			})
			if cErr != nil {
				continue
			}
			lid = created.ID
			byName[strings.ToLower(trimmed)] = lid
		}
		_, _ = h.Queries.AttachLabelToIssue(ctx, db.AttachLabelToIssueParams{
			IssueID:     issueID,
			LabelID:     lid,
			WorkspaceID: wsUUID,
		})
	}
}

func (h *Handler) upsertJiraIssue(
	ctx context.Context,
	wsUUID pgtype.UUID,
	actorUserID string,
	iss jiraSyncIssuePayload,
) (pgtype.UUID, error) {
	jKey := strings.ToUpper(strings.TrimSpace(iss.Key))
	var projectID pgtype.UUID
	if strings.TrimSpace(iss.ProjectKey) != "" {
		_ = h.DB.QueryRow(ctx, `
			SELECT project_id FROM project_jira_binding
			WHERE workspace_id = $1 AND UPPER(jira_project_key) = UPPER($2)
		`, wsUUID, iss.ProjectKey).Scan(&projectID)
	}
	var parentIssueID pgtype.UUID
	if iss.ParentKey != nil && strings.TrimSpace(*iss.ParentKey) != "" {
		_ = h.DB.QueryRow(ctx, `
			SELECT issue_id FROM issue_jira_binding
			WHERE workspace_id = $1 AND UPPER(jira_issue_key) = UPPER($2)
		`, wsUUID, strings.TrimSpace(*iss.ParentKey)).Scan(&parentIssueID)
	}

	var sprintUUID pgtype.UUID
	var resolvedSprintName string
	if iss.SprintID != nil && strings.TrimSpace(*iss.SprintID) != "" {
		_ = h.DB.QueryRow(ctx, `
			SELECT id, name FROM sprint
			WHERE workspace_id = $1 AND external_jira_id = $2
		`, wsUUID, strings.TrimSpace(*iss.SprintID)).Scan(&sprintUUID, &resolvedSprintName)
	}
	if resolvedSprintName == "" && iss.SprintName != nil {
		resolvedSprintName = strings.TrimSpace(*iss.SprintName)
	}

	status := mapJiraStatusToMultica(iss.StatusKey)
	priority := mapJiraPriorityToMultica(iss.Priority)
	assigneeType, assigneeID := h.resolveMulticaAssigneeForJira(ctx, wsUUID, iss)

	var dueDate pgtype.Date
	if iss.DueDate != nil && len(*iss.DueDate) >= 10 {
		dueDate, _ = util.ParseCalendarDate((*iss.DueDate)[:10])
	}

	var existingIssueID pgtype.UUID
	err := h.DB.QueryRow(ctx, `
		SELECT issue_id FROM issue_jira_binding
		WHERE workspace_id = $1 AND UPPER(jira_issue_key) = UPPER($2)
	`, wsUUID, jKey).Scan(&existingIssueID)

	if err == nil && existingIssueID.Valid {
		_, updErr := h.DB.Exec(ctx, `
			UPDATE issue
			SET title = $2,
			    description = $3,
			    status = $4,
			    priority = $5,
			    assignee_type = $6,
			    assignee_id = $7,
			    parent_issue_id = $8,
			    project_id = $9,
			    due_date = $10,
			    revision = revision + 1,
			    updated_at = NOW(),
			    last_activity_at = GREATEST(COALESCE(last_activity_at, updated_at), NOW())
			WHERE id = $1
		`, existingIssueID, iss.Title, ptrToText(iss.Description), status, priority, assigneeType, assigneeID, parentIssueID, projectID, dueDate)
		if updErr != nil {
			return pgtype.UUID{}, updErr
		}
	} else {
		prefix := h.getIssuePrefix(ctx, wsUUID)
		res, cErr := h.IssueService.Create(ctx, service.IssueCreateParams{
			WorkspaceID:    wsUUID,
			Title:          iss.Title,
			Description:    ptrToText(iss.Description),
			Status:         status,
			Priority:       priority,
			AssigneeType:   assigneeType,
			AssigneeID:     assigneeID,
			CreatorType:    "member",
			CreatorID:      parseUUID(actorUserID),
			ParentIssueID:  parentIssueID,
			ProjectID:      projectID,
			DueDate:        dueDate,
			AllowDuplicate: true,
		}, service.IssueCreateOpts{
			ActorID:              actorUserID,
			SuppressAgentEnqueue: true,
			BroadcastPayload: func(issue db.Issue, atts []db.Attachment, labels []db.IssueLabel) map[string]any {
				p := issueToResponse(issue, prefix)
				h.fillStatusCategory(ctx, issue.WorkspaceID, projectaccess.Hidden{}, &p)
				return map[string]any{"issue": publicBlockerResponse(p)}
			},
		})
		if cErr != nil {
			return pgtype.UUID{}, cErr
		}
		existingIssueID = res.Issue.ID
	}

	jType := strings.ToUpper(strings.TrimSpace(iss.Type))
	if jType == "" {
		jType = "TASK"
	}
	var spArg pgtype.Float8
	if iss.StoryPoints != nil {
		spArg = pgtype.Float8{Float64: *iss.StoryPoints, Valid: true}
	}
	_, _ = h.DB.Exec(ctx, `
		INSERT INTO issue_jira_binding (issue_id, workspace_id, jira_issue_id, jira_issue_key, jira_issue_type, story_points, synced_at)
		VALUES ($1, $2, $3, $4, $5, $6, NOW())
		ON CONFLICT (issue_id) DO UPDATE SET
			jira_issue_id = EXCLUDED.jira_issue_id,
			jira_issue_key = EXCLUDED.jira_issue_key,
			jira_issue_type = EXCLUDED.jira_issue_type,
			story_points = EXCLUDED.story_points,
			synced_at = NOW()
	`, existingIssueID, wsUUID, iss.ID, jKey, jType, spArg)

	if sprintUUID.Valid {
		_, _ = h.DB.Exec(ctx, `
			INSERT INTO issue_sprint (issue_id, sprint_id, rank, updated_at)
			VALUES ($1, $2, $3, NOW())
			ON CONFLICT (issue_id) DO UPDATE SET sprint_id = EXCLUDED.sprint_id, rank = EXCLUDED.rank, updated_at = NOW()
		`, existingIssueID, sprintUUID, iss.Rank)
	} else {
		_, _ = h.DB.Exec(ctx, `DELETE FROM issue_sprint WHERE issue_id = $1`, existingIssueID)
	}

	setKeys := map[string]any{
		"jira_key":  jKey,
		"jira_type": jType,
	}
	var removeKeys []string
	if iss.StoryPoints != nil {
		setKeys["story_points"] = *iss.StoryPoints
	} else {
		removeKeys = append(removeKeys, "story_points")
	}
	if sprintUUID.Valid {
		setKeys["sprint_id"] = uuidToString(sprintUUID)
		setKeys["sprint_name"] = resolvedSprintName
	} else {
		removeKeys = append(removeKeys, "sprint_id", "sprint_name")
	}
	if iss.ParentKey != nil && strings.TrimSpace(*iss.ParentKey) != "" {
		setKeys["jira_parent_key"] = strings.TrimSpace(*iss.ParentKey)
		if iss.ParentTitle != nil && strings.TrimSpace(*iss.ParentTitle) != "" {
			setKeys["jira_parent_title"] = strings.TrimSpace(*iss.ParentTitle)
		}
	} else {
		removeKeys = append(removeKeys, "jira_parent_key", "jira_parent_title")
	}
	if iss.AssigneeName != nil && strings.TrimSpace(*iss.AssigneeName) != "" {
		setKeys["jira_assignee_name"] = strings.TrimSpace(*iss.AssigneeName)
	} else {
		removeKeys = append(removeKeys, "jira_assignee_name")
	}

	meta, rev, err := h.mergeIssueMetadata(ctx, h.DB, existingIssueID, setKeys, removeKeys)
	if err == nil {
		h.publish(protocol.EventIssueMetadataChanged, uuidToString(wsUUID), "member", actorUserID, map[string]any{
			"issue_id":       uuidToString(existingIssueID),
			"metadata":       meta,
			"issue_revision": rev,
		})
	}
	h.ensureIssueLabels(ctx, wsUUID, existingIssueID, iss.Labels)

	if updatedIssue, gErr := h.Queries.GetIssueInWorkspace(ctx, db.GetIssueInWorkspaceParams{
		ID:          existingIssueID,
		WorkspaceID: wsUUID,
	}); gErr == nil {
		resp := issueToResponse(updatedIssue, h.getIssuePrefix(ctx, wsUUID))
		h.fillStatusCategory(ctx, wsUUID, projectaccess.Hidden{}, &resp)
		h.publish(protocol.EventIssueUpdated, uuidToString(wsUUID), "member", actorUserID, map[string]any{
			"issue": resp,
		})
	}
	return existingIssueID, nil
}

func (h *Handler) upsertJiraComment(
	ctx context.Context,
	wsUUID pgtype.UUID,
	fallbackMemberID string,
	c jiraSyncCommentPayload,
) (bool, error) {
	if strings.TrimSpace(c.ID) == "" || strings.TrimSpace(c.IssueKey) == "" {
		return false, nil
	}
	var existingCommentID pgtype.UUID
	if err := h.DB.QueryRow(ctx, `
		SELECT comment_id FROM comment_jira_binding
		WHERE workspace_id = $1 AND jira_comment_id = $2
	`, wsUUID, c.ID).Scan(&existingCommentID); err == nil && existingCommentID.Valid {
		_, _ = h.DB.Exec(ctx, `UPDATE comment SET content = $2, updated_at = NOW() WHERE id = $1`, existingCommentID, c.Body)
		return false, nil
	}

	var issueID pgtype.UUID
	if err := h.DB.QueryRow(ctx, `
		SELECT issue_id FROM issue_jira_binding
		WHERE workspace_id = $1 AND UPPER(jira_issue_key) = UPPER($2)
	`, wsUUID, c.IssueKey).Scan(&issueID); err != nil {
		return false, nil
	}

	content := strings.TrimSpace(c.Body)
	if strings.TrimSpace(c.AuthorName) != "" && !strings.HasPrefix(content, "**") {
		content = fmt.Sprintf("**%s (Jira)**:\n\n%s", strings.TrimSpace(c.AuthorName), content)
	}
	created, err := h.Queries.CreateComment(ctx, db.CreateCommentParams{
		IssueID:     issueID,
		WorkspaceID: wsUUID,
		AuthorType:  "member",
		AuthorID:    parseUUID(fallbackMemberID),
		Content:     content,
		Type:        "comment",
	})
	if err != nil {
		return false, err
	}
	_, _ = h.DB.Exec(ctx, `
		INSERT INTO comment_jira_binding (comment_id, workspace_id, jira_comment_id, synced_at)
		VALUES ($1, $2, $3, NOW())
		ON CONFLICT DO NOTHING
	`, created.ID, wsUUID, c.ID)
	return true, nil
}

func (h *Handler) postJiraSyncEventAsync(payload map[string]any) {
	jiraURL, secret := resolveJiraSyncEndpoint()
	body, err := json.Marshal(payload)
	if err != nil {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
		defer cancel()
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, jiraURL+"/api/sync/inbound", bytes.NewReader(body))
		if err != nil {
			return
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Multica-Sync", "1")
		if secret != "" {
			req.Header.Set("Authorization", "Bearer "+secret)
		}
		resp, err := (&http.Client{Timeout: 6 * time.Second}).Do(req)
		if err != nil {
			slog.Warn("outbound Jira sync request failed", "error", err)
			return
		}
		defer resp.Body.Close()
	}()
}

// syncIssueToJiraAsync pushes a created or updated Multica issue to Jira when the issue
// or its project is bound to Jira, binding newly created issues back synchronously-like via HTTP.
func (h *Handler) syncIssueToJiraAsync(issue db.Issue, sprintOverride *string) {
	if !issue.ProjectID.Valid {
		// Unprojected native issues stay inside Multica unless bound previously.
		var checkKey string
		if err := h.DB.QueryRow(context.Background(), `SELECT jira_issue_key FROM issue_jira_binding WHERE issue_id = $1`, issue.ID).Scan(&checkKey); err != nil {
			return
		}
	}

	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()

		var jiraKey, jiraType string
		var storyPoints pgtype.Float8
		hasBinding := h.DB.QueryRow(ctx, `
			SELECT jira_issue_key, jira_issue_type, story_points
			FROM issue_jira_binding WHERE issue_id = $1
		`, issue.ID).Scan(&jiraKey, &jiraType, &storyPoints) == nil

		var jiraProjKey string
		if issue.ProjectID.Valid {
			_ = h.DB.QueryRow(ctx, `SELECT jira_project_key FROM project_jira_binding WHERE project_id = $1`, issue.ProjectID).Scan(&jiraProjKey)
		}
		if !hasBinding && jiraProjKey == "" {
			return
		}

		var extSprintID pgtype.Text
		_ = h.DB.QueryRow(ctx, `
			SELECT s.external_jira_id
			FROM issue_sprint isp
			JOIN sprint s ON s.id = isp.sprint_id
			WHERE isp.issue_id = $1
		`, issue.ID).Scan(&extSprintID)

		var assigneeEmail string
		if issue.AssigneeType.Valid && issue.AssigneeType.String == "member" && issue.AssigneeID.Valid {
			_ = h.DB.QueryRow(ctx, `SELECT email FROM "user" WHERE id = $1`, issue.AssigneeID).Scan(&assigneeEmail)
		} else if issue.AssigneeType.Valid && issue.AssigneeType.String == "agent" {
			assigneeEmail = "bot-dev@hxim.local"
		}

		var spVal *float64
		if storyPoints.Valid {
			v := storyPoints.Float64
			spVal = &v
		}
		var sprintIDOut *string
		if sprintOverride != nil {
			if *sprintOverride != "" {
				sprintIDOut = sprintOverride
			}
		} else if extSprintID.Valid && extSprintID.String != "" {
			s := extSprintID.String
			sprintIDOut = &s
		}

		var dueDate *string
		if issue.DueDate.Valid {
			s := issue.DueDate.Time.Format("2006-01-02")
			dueDate = &s
		}

		payload := map[string]any{
			"event": "upsert_issue",
			"issue": map[string]any{
				"multicaIssueId": uuidToString(issue.ID),
				"jiraKey":        jiraKey,
				"projectKey":     jiraProjKey,
				"title":          issue.Title,
				"description":    textToPtr(issue.Description),
				"statusKey":      mapMulticaStatusToJira(issue.Status),
				"priority":       mapMulticaPriorityToJira(issue.Priority),
				"assigneeEmail":  assigneeEmail,
				"jiraSprintId":   sprintIDOut,
				"storyPoints":    spVal,
				"type":           jiraType,
				"dueDate":        dueDate,
			},
		}
		jiraURL, secret := resolveJiraSyncEndpoint()
		rawBody, _ := json.Marshal(payload)
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, jiraURL+"/api/sync/inbound", bytes.NewReader(rawBody))
		if err != nil {
			return
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Multica-Sync", "1")
		if secret != "" {
			req.Header.Set("Authorization", "Bearer "+secret)
		}
		resp, err := (&http.Client{Timeout: 8 * time.Second}).Do(req)
		if err != nil {
			slog.Warn("syncIssueToJiraAsync failed", "issue_id", uuidToString(issue.ID), "error", err)
			return
		}
		defer resp.Body.Close()
		var res struct {
			OK           bool   `json:"ok"`
			JiraIssueID  string `json:"jiraIssueId"`
			JiraIssueKey string `json:"jiraIssueKey"`
		}
		if json.NewDecoder(resp.Body).Decode(&res) == nil && res.JiraIssueKey != "" && !hasBinding {
			_, _ = h.DB.Exec(ctx, `
				INSERT INTO issue_jira_binding (issue_id, workspace_id, jira_issue_id, jira_issue_key, jira_issue_type, synced_at)
				VALUES ($1, $2, $3, $4, COALESCE(NULLIF($5, ''), 'TASK'), NOW())
				ON CONFLICT (issue_id) DO NOTHING
			`, issue.ID, issue.WorkspaceID, res.JiraIssueID, res.JiraIssueKey, jiraType)
			meta, rev, err := h.mergeIssueMetadata(ctx, h.DB, issue.ID, map[string]any{
				"jira_key":  res.JiraIssueKey,
				"jira_type": "TASK",
			}, nil)
			if err == nil {
				h.publish(protocol.EventIssueMetadataChanged, uuidToString(issue.WorkspaceID), "system", "jira-sync", map[string]any{
					"issue_id":       uuidToString(issue.ID),
					"metadata":       meta,
					"issue_revision": rev,
				})
			}
		}
	}()
}

func (h *Handler) syncSprintToJiraAsync(wsUUID, sprintUUID pgtype.UUID, op, moveIncompleteTo string) {
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
		defer cancel()
		var name, status string
		var goal, extJiraID, projKey pgtype.Text
		var startDate, endDate pgtype.Text
		var pos int32
		err := h.DB.QueryRow(ctx, `
			SELECT s.name, s.goal, s.status,
			       to_char(s.start_date, 'YYYY-MM-DD'),
			       to_char(s.end_date, 'YYYY-MM-DD'),
			       s.position, s.external_jira_id, b.jira_project_key
			FROM sprint s
			LEFT JOIN project_jira_binding b ON b.project_id = s.project_id
			WHERE s.id = $1 AND s.workspace_id = $2
		`, sprintUUID, wsUUID).Scan(&name, &goal, &status, &startDate, &endDate, &pos, &extJiraID, &projKey)
		if err != nil || (!extJiraID.Valid && !projKey.Valid) {
			return
		}
		var targetJiraSprintID string
		if moveIncompleteTo != "" && !strings.EqualFold(moveIncompleteTo, "backlog") {
			if tUUID, pErr := util.ParseUUID(moveIncompleteTo); pErr == nil {
				_ = h.DB.QueryRow(ctx, `SELECT external_jira_id FROM sprint WHERE id = $1`, tUUID).Scan(&targetJiraSprintID)
			}
		}
		payload := map[string]any{
			"event": op,
			"sprint": map[string]any{
				"multicaSprintId":  uuidToString(sprintUUID),
				"jiraSprintId":     textToPtr(extJiraID),
				"projectKey":       textToPtr(projKey),
				"name":             name,
				"goal":             textToPtr(goal),
				"status":           mapMulticaSprintStatusToJira(status),
				"startDate":        textToPtr(startDate),
				"endDate":          textToPtr(endDate),
				"position":         pos,
				"moveIncompleteTo": targetJiraSprintID,
			},
		}
		jiraURL, secret := resolveJiraSyncEndpoint()
		rawBody, _ := json.Marshal(payload)
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, jiraURL+"/api/sync/inbound", bytes.NewReader(rawBody))
		if err != nil {
			return
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Multica-Sync", "1")
		if secret != "" {
			req.Header.Set("Authorization", "Bearer "+secret)
		}
		resp, err := (&http.Client{Timeout: 6 * time.Second}).Do(req)
		if err != nil {
			return
		}
		defer resp.Body.Close()
		var res struct {
			JiraSprintID string `json:"jiraSprintId"`
		}
		if json.NewDecoder(resp.Body).Decode(&res) == nil && res.JiraSprintID != "" && !extJiraID.Valid {
			_, _ = h.DB.Exec(ctx, `UPDATE sprint SET external_jira_id = $2 WHERE id = $1`, sprintUUID, res.JiraSprintID)
		}
	}()
}

func (h *Handler) syncCommentToJiraAsync(comment db.Comment, issue db.Issue, authorType, authorID string) {
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
		defer cancel()
		var boundJiraComment pgtype.UUID
		if h.DB.QueryRow(ctx, `SELECT comment_id FROM comment_jira_binding WHERE comment_id = $1`, comment.ID).Scan(&boundJiraComment) == nil {
			return
		}
		var jiraKey string
		if h.DB.QueryRow(ctx, `SELECT jira_issue_key FROM issue_jira_binding WHERE issue_id = $1`, issue.ID).Scan(&jiraKey) != nil {
			return
		}
		var authorEmail string
		bodyContent := comment.Content
		if authorType == "member" {
			_ = h.DB.QueryRow(ctx, `SELECT email FROM "user" WHERE id = $1`, parseUUID(authorID)).Scan(&authorEmail)
		} else if authorType == "agent" {
			authorEmail = "bot-dev@hxim.local"
			var agentName string
			if h.DB.QueryRow(ctx, `SELECT name FROM agent WHERE id = $1`, parseUUID(authorID)).Scan(&agentName) == nil && agentName != "" {
				bodyContent = fmt.Sprintf("[Multica Agent · %s]\n\n%s", agentName, bodyContent)
			}
		}
		payload := map[string]any{
			"event": "upsert_comment",
			"comment": map[string]any{
				"multicaCommentId": uuidToString(comment.ID),
				"issueKey":         jiraKey,
				"body":             bodyContent,
				"authorEmail":      authorEmail,
			},
		}
		jiraURL, secret := resolveJiraSyncEndpoint()
		rawBody, _ := json.Marshal(payload)
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, jiraURL+"/api/sync/inbound", bytes.NewReader(rawBody))
		if err != nil {
			return
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Multica-Sync", "1")
		if secret != "" {
			req.Header.Set("Authorization", "Bearer "+secret)
		}
		resp, err := (&http.Client{Timeout: 6 * time.Second}).Do(req)
		if err != nil {
			return
		}
		defer resp.Body.Close()
		var res struct {
			JiraCommentID string `json:"jiraCommentId"`
		}
		if json.NewDecoder(resp.Body).Decode(&res) == nil && res.JiraCommentID != "" {
			_, _ = h.DB.Exec(ctx, `
				INSERT INTO comment_jira_binding (comment_id, workspace_id, jira_comment_id, synced_at)
				VALUES ($1, $2, $3, NOW())
				ON CONFLICT DO NOTHING
			`, comment.ID, issue.WorkspaceID, res.JiraCommentID)
		}
	}()
}
