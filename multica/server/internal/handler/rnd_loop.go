package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/projectaccess"
	"github.com/multica-ai/multica/server/internal/service"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

const (
	rndWorkflowName     = "标准门禁协同流"
	rndAgentDevName     = "Dev Executor"
	rndAgentReviewName  = "Review Auditor"
	rndAgentQAName      = "QA Verifier"
	rndSquadName        = "HXIM 协作团队"
	codePlanGateNeeded  = "plan_gate_required"
	codeQaGateNeeded    = "qa_gate_required"
)

// QaCheckItem represents one quantitative check inside the R&D QA gate.
type QaCheckItem struct {
	Key    string `json:"key"`
	Label  string `json:"label"`
	Status string `json:"status"` // passed | failed | pending | running | skipped
	Detail string `json:"detail,omitempty"`
	Count  *int   `json:"count,omitempty"`
}

// IssueRdStateDTO captures the full closed-loop pipeline and gate state for an issue.
type IssueRdStateDTO struct {
	IssueID                 string        `json:"issue_id"`
	WorkspaceID             string        `json:"workspace_id"`
	IssueKey                string        `json:"issue_key"`
	IssueTitle              string        `json:"issue_title"`
	IssueStatus             string        `json:"issue_status"`
	IssuePriority           string        `json:"issue_priority"`
	ProjectID               *string       `json:"project_id"`
	ProjectTitle            *string       `json:"project_title"`
	ProjectKey              *string       `json:"project_key"`
	AssigneeType            *string       `json:"assignee_type"`
	AssigneeID              *string       `json:"assignee_id"`
	AssigneeName            *string       `json:"assignee_name"`
	PipelineStage           string        `json:"pipeline_stage"`
	PlanGateEnabled         bool          `json:"plan_gate_enabled"`
	PlanGateStatus          string        `json:"plan_gate_status"`
	PlanSummary             *string       `json:"plan_summary"`
	PlanFiles               []string      `json:"plan_files"`
	PlanDecidedBy           *string       `json:"plan_decided_by"`
	PlanDecidedAt           *string       `json:"plan_decided_at"`
	PlanNote                *string       `json:"plan_note"`
	QaGateEnabled           bool          `json:"qa_gate_enabled"`
	QaGateStatus            string        `json:"qa_gate_status"`
	QaSummary               *string       `json:"qa_summary"`
	QaChecks                []QaCheckItem `json:"qa_checks"`
	QaDecidedBy             *string       `json:"qa_decided_by"`
	QaDecidedAt             *string       `json:"qa_decided_at"`
	QaNote                  *string       `json:"qa_note"`
	PreferredRuntimeID      *string       `json:"preferred_runtime_id"`
	PreferredRuntimeName    *string       `json:"preferred_runtime_name"`
	PreferredRuntimeProvider *string      `json:"preferred_runtime_provider"`
	WorktreeBranch          *string       `json:"worktree_branch"`
	LastErrorSummary        *string       `json:"last_error_summary"`
	HximChannelID           *string       `json:"hxim_channel_id"`
	HximCardMessageID       *string       `json:"hxim_card_message_id"`
	DeliverablesCount       int                  `json:"deliverables_count"`
	ImageDeliverablesCount  int                  `json:"image_deliverables_count"`
	AcceptanceCriteriaTotal int                  `json:"acceptance_criteria_total"`
	AcceptanceCriteriaDone  int                  `json:"acceptance_criteria_done"`
	PullRequestCount        int                  `json:"pull_request_count"`
	ActiveTaskID            *string              `json:"active_task_id"`
	ActiveTaskStatus        *string              `json:"active_task_status"`
	GateLabel               *string              `json:"gate_label"`
	WorkflowStepKey         *string              `json:"workflow_step_key"`
	CustomGateActive        bool                 `json:"custom_gate_active"`
	WorkflowHasGates        bool                 `json:"workflow_has_gates"`
	WorkflowSteps           []issueworkflow.Step `json:"workflow_steps,omitempty"`
	UpdatedAt               string               `json:"updated_at"`
}

// IssueGateEventDTO describes a single audit transition on an R&D gate or runtime switch.
type IssueGateEventDTO struct {
	ID           string  `json:"id"`
	IssueID      string  `json:"issue_id"`
	IssueKey     string  `json:"issue_key"`
	GateType     string  `json:"gate_type"`
	Action       string  `json:"action"`
	ActorName    string  `json:"actor_name"`
	SourceSystem string  `json:"source_system"`
	Note         *string `json:"note"`
	CreatedAt    string  `json:"created_at"`
}

// IssueRdTaskSummary summarizes one execution run on an issue for monitor/detail cards.
type IssueRdTaskSummary struct {
	TaskID          string  `json:"task_id"`
	Status          string  `json:"status"`
	AgentID         string  `json:"agent_id"`
	AgentName       string  `json:"agent_name"`
	RuntimeID       *string `json:"runtime_id"`
	RuntimeName     *string `json:"runtime_name"`
	RuntimeProvider *string `json:"runtime_provider"`
	IssueID         *string `json:"issue_id"`
	IssueKey        *string `json:"issue_key"`
	IssueTitle      *string `json:"issue_title"`
	ProjectKey      *string `json:"project_key"`
	PipelineStage   *string `json:"pipeline_stage"`
	WorktreeBranch  *string `json:"worktree_branch"`
	ErrorMessage    *string `json:"error_message"`
	CreatedAt       string  `json:"created_at"`
	StartedAt       *string `json:"started_at"`
	CompletedAt     *string `json:"completed_at"`
	DurationSec     int64   `json:"duration_sec"`
}

// MonitorProjectStat holds per-project pipeline counts.
type MonitorProjectStat struct {
	ProjectID    string  `json:"project_id"`
	ProjectKey   *string `json:"project_key"`
	ProjectTitle string  `json:"project_title"`
	TotalIssues  int     `json:"total_issues"`
	InProgress   int     `json:"in_progress"`
	InReview     int     `json:"in_review"`
	PendingGates int     `json:"pending_gates"`
	DoneCount    int     `json:"done_count"`
}

// MonitorRuntimeStat holds local/remote runtime health and active task load.
type MonitorRuntimeStat struct {
	ID              string  `json:"id"`
	Name            string  `json:"name"`
	Provider        string  `json:"provider"`
	Status          string  `json:"status"`
	RuntimeMode     string  `json:"runtime_mode"`
	ActiveTaskCount int     `json:"active_task_count"`
	Completed24h    int     `json:"completed_24h"`
	Failed24h       int     `json:"failed_24h"`
	LastSeenAt      *string `json:"last_seen_at"`
}

// MonitorPipelineSetup describes whether 3-role agents + workflow are active.
type MonitorPipelineSetup struct {
	Bootstrapped  bool     `json:"bootstrapped"`
	WorkflowID    *string  `json:"workflow_id"`
	WorkflowName  *string  `json:"workflow_name"`
	DevAgentID    *string  `json:"dev_agent_id"`
	ReviewAgentID *string  `json:"review_agent_id"`
	QaAgentID     *string  `json:"qa_agent_id"`
	SquadID       *string  `json:"squad_id"`
	BoundProjects []string `json:"bound_projects"`
}

// MonitorOverviewResponse powers the global R&D monitor page.
type MonitorOverviewResponse struct {
	Summary struct {
		ActiveTasks      int `json:"active_tasks"`
		PendingPlanGates int `json:"pending_plan_gates"`
		PendingQaGates   int `json:"pending_qa_gates"`
		InReviewIssues   int `json:"in_review_issues"`
		BlockedOrFailed  int `json:"blocked_or_failed"`
		OnlineRuntimes   int `json:"online_runtimes"`
		TotalRuntimes    int `json:"total_runtimes"`
	} `json:"summary"`
	Projects      []MonitorProjectStat `json:"projects"`
	Runtimes      []MonitorRuntimeStat `json:"runtimes"`
	RunningTasks  []IssueRdTaskSummary `json:"running_tasks"`
	GateQueue     []IssueRdStateDTO    `json:"gate_queue"`
	PipelineIssues []IssueRdStateDTO   `json:"pipeline_issues"`
	RecentRuns    []IssueRdTaskSummary `json:"recent_runs"`
	RecentEvents  []IssueGateEventDTO  `json:"recent_events"`
	PipelineSetup MonitorPipelineSetup `json:"pipeline_setup"`
}

func defaultWorktreeBranch(issueKey string) string {
	cleaned := strings.TrimSpace(issueKey)
	if cleaned == "" {
		return "feat/task"
	}
	return "feat/" + cleaned
}

func parseAcceptanceCriteriaCounts(raw []byte) (int, int) {
	if len(raw) == 0 {
		return 0, 0
	}
	var items []struct {
		Completed bool `json:"completed"`
		Checked   bool `json:"checked"`
		Done      bool `json:"done"`
	}
	if err := json.Unmarshal(raw, &items); err != nil {
		return 0, 0
	}
	done := 0
	for _, it := range items {
		if it.Completed || it.Checked || it.Done {
			done++
		}
	}
	return len(items), done
}

func defaultPipelineStageForIssueStatus(status string) string {
	switch strings.ToLower(strings.TrimSpace(status)) {
	case "backlog":
		return "triage"
	case "todo":
		return "planning"
	case "in_progress":
		return "developing"
	case "in_review":
		return "awaiting_qa_gate"
	case "blocked":
		return "failed"
	case "done", "cancelled":
		return "released"
	default:
		return "triage"
	}
}

func (h *Handler) resolveDisplayIssueKey(ctx context.Context, issueID, workspaceID pgtype.UUID, number int32, projectID pgtype.UUID, wsPrefix string) string {
	var jiraKey string
	if err := h.DB.QueryRow(ctx, `
		SELECT jira_issue_key
		FROM issue_jira_binding
		WHERE issue_id = $1
		LIMIT 1
	`, issueID).Scan(&jiraKey); err == nil && strings.TrimSpace(jiraKey) != "" {
		return strings.TrimSpace(jiraKey)
	}
	if projectID.Valid {
		var projKey string
		if err := h.DB.QueryRow(ctx, `
			SELECT jira_project_key
			FROM project_jira_binding
			WHERE project_id = $1
			LIMIT 1
		`, projectID).Scan(&projKey); err == nil && strings.TrimSpace(projKey) != "" {
			return fmt.Sprintf("%s-%d", strings.ToUpper(strings.TrimSpace(projKey)), number)
		}
	}
	if strings.TrimSpace(wsPrefix) == "" {
		wsPrefix = h.getIssuePrefix(ctx, workspaceID)
	}
	if wsPrefix == "" {
		wsPrefix = "HXIM"
	}
	return fmt.Sprintf("%s-%d", wsPrefix, number)
}

func (h *Handler) actorDisplayNameForRequest(r *http.Request, fallback string) string {
	if trimmed := strings.TrimSpace(fallback); trimmed != "" {
		return trimmed
	}
	userID := requestUserID(r)
	wsID := h.resolveWorkspaceID(r)
	actorType, actorID := h.resolveActor(r, userID, wsID)
	if actorType == "agent" {
		var name string
		if err := h.DB.QueryRow(r.Context(), `SELECT name FROM agent WHERE id = $1`, parseUUID(actorID)).Scan(&name); err == nil && strings.TrimSpace(name) != "" {
			return name
		}
		return "Agent"
	}
	var name string
	if uid := parseUUID(actorID); uid.Valid {
		if err := h.DB.QueryRow(r.Context(), `SELECT name FROM "user" WHERE id = $1`, uid).Scan(&name); err == nil && strings.TrimSpace(name) != "" {
			return name
		}
	}
	return "研发成员"
}

func (h *Handler) ensureIssueRdRow(ctx context.Context, issue db.Issue, _ string) error {
	stage := defaultPipelineStageForIssueStatus(issue.Status)
	_, err := h.DB.Exec(ctx, `
		INSERT INTO issue_rd_state (issue_id, workspace_id, pipeline_stage)
		VALUES ($1, $2, $3)
		ON CONFLICT (issue_id) DO NOTHING
	`, issue.ID, issue.WorkspaceID, stage)
	return err
}

func (h *Handler) appendIssueGateEvent(ctx context.Context, wsUUID, issueUUID pgtype.UUID, gateType, action, actorName, sourceSystem, note string, payload any) {
	if strings.TrimSpace(actorName) == "" {
		actorName = "系统"
	}
	if strings.TrimSpace(sourceSystem) == "" {
		sourceSystem = "multica"
	}
	raw, _ := json.Marshal(payload)
	if len(raw) == 0 {
		raw = []byte("{}")
	}
	_, err := h.DB.Exec(ctx, `
		INSERT INTO issue_gate_event (workspace_id, issue_id, gate_type, action, actor_name, source_system, note, payload_json)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
	`, wsUUID, issueUUID, gateType, action, actorName, sourceSystem, nullableText(note), raw)
	if err != nil {
		slog.Warn("append issue gate event failed", "error", err, "issue_id", uuidToString(issueUUID))
	}
}

func (h *Handler) fetchIssueRdStateDTO(ctx context.Context, issue db.Issue, wsPrefix string) (IssueRdStateDTO, error) {
	if strings.TrimSpace(wsPrefix) == "" {
		wsPrefix = h.getIssuePrefix(ctx, issue.WorkspaceID)
	}
	_ = h.ensureIssueRdRow(ctx, issue, wsPrefix)

	rows, err := h.queryIssueRdStates(ctx, issue.WorkspaceID, wsPrefix, "AND i.id = $2", issue.ID)
	if err != nil {
		return IssueRdStateDTO{}, err
	}
	if len(rows) == 0 {
		return IssueRdStateDTO{}, pgx.ErrNoRows
	}
	return rows[0], nil
}

func (h *Handler) queryIssueRdStates(ctx context.Context, wsUUID pgtype.UUID, wsPrefix string, extraWhere string, extraArgs ...any) ([]IssueRdStateDTO, error) {
	if strings.TrimSpace(wsPrefix) == "" {
		wsPrefix = h.getIssuePrefix(ctx, wsUUID)
	}
	args := make([]any, 0, 2+len(extraArgs))
	args = append(args, wsUUID)
	args = append(args, extraArgs...)

	sqlQuery := `
		SELECT
			i.id,
			i.workspace_id,
			i.number,
			i.title,
			i.status,
			i.priority,
			i.project_id,
			p.title AS project_title,
			pb.jira_project_key,
			ijb.jira_issue_key,
			i.assignee_type,
			i.assignee_id,
			COALESCE(u.name, ag.name, sq.name, NULLIF(i.metadata->>'jira_assignee_name', '')) AS assignee_name,
			i.acceptance_criteria,
			COALESCE(r.pipeline_stage, 'triage'),
			COALESCE(r.plan_gate_enabled, TRUE),
			COALESCE(r.plan_gate_status, 'none'),
			r.plan_summary,
			COALESCE(r.plan_files_json, '[]'::jsonb),
			r.plan_decided_by,
			r.plan_decided_at,
			r.plan_note,
			COALESCE(r.qa_gate_enabled, TRUE),
			COALESCE(r.qa_gate_status, 'none'),
			r.qa_summary,
			COALESCE(r.qa_checks_json, '[]'::jsonb),
			r.qa_decided_by,
			r.qa_decided_at,
			r.qa_note,
			COALESCE(r.preferred_runtime_id, ag.runtime_id) AS eff_runtime_id,
			rt.name AS runtime_name,
			rt.provider AS runtime_provider,
			r.worktree_branch,
			r.last_error_summary,
			COALESCE(r.hxim_channel_id, ext.hxim_channel_id) AS hxim_channel_id,
			r.hxim_card_message_id,
			COALESCE((SELECT COUNT(*) FROM attachment a WHERE a.issue_id = i.id), 0) AS att_total,
			COALESCE((SELECT COUNT(*) FROM attachment a WHERE a.issue_id = i.id AND a.content_type LIKE 'image/%'), 0) AS att_images,
			COALESCE((SELECT COUNT(*) FROM issue_pull_request pr WHERE pr.issue_id = i.id), 0) AS pr_count,
			act.id AS active_task_id,
			act.status AS active_task_status,
			r.gate_label,
			r.workflow_step_key,
			COALESCE(r.custom_gate_active, FALSE) AS custom_gate_active,
			COALESCE(r.updated_at, i.updated_at) AS state_updated_at
		FROM issue i
		LEFT JOIN issue_rd_state r ON r.issue_id = i.id
		LEFT JOIN project p ON p.id = i.project_id
		LEFT JOIN project_jira_binding pb ON pb.project_id = i.project_id
		LEFT JOIN issue_jira_binding ijb ON ijb.issue_id = i.id
		LEFT JOIN "user" u ON i.assignee_type = 'member' AND i.assignee_id = u.id
		LEFT JOIN agent ag ON i.assignee_type = 'agent' AND i.assignee_id = ag.id
		LEFT JOIN squad sq ON i.assignee_type = 'squad' AND i.assignee_id = sq.id
		LEFT JOIN agent_runtime rt ON rt.id = COALESCE(r.preferred_runtime_id, ag.runtime_id)
		LEFT JOIN LATERAL (
			SELECT hxim_channel_id
			FROM external_task_links l
			WHERE l.workspace_id = i.workspace_id
			  AND (
				UPPER(COALESCE(l.jira_issue_key, '')) = UPPER(COALESCE(ijb.jira_issue_key, pb.jira_project_key || '-' || i.number::text, ''))
			  )
			ORDER BY l.created_at DESC
			LIMIT 1
		) ext ON TRUE
		LEFT JOIN LATERAL (
			SELECT t.id, t.status
			FROM agent_task_queue t
			WHERE t.issue_id = i.id
			  AND t.status IN ('queued', 'dispatched', 'running', 'waiting_local_directory', 'deferred')
			ORDER BY t.created_at DESC
			LIMIT 1
		) act ON TRUE
		WHERE i.workspace_id = $1
		  AND i.duplicate_of_issue_id IS NULL
		` + extraWhere + `
		ORDER BY
			CASE
				WHEN COALESCE(r.plan_gate_status, 'none') = 'pending_approval' OR COALESCE(r.qa_gate_status, 'none') IN ('ready_for_release', 'pending_verification') THEN 0
				WHEN act.id IS NOT NULL THEN 1
				ELSE 2
			END,
			COALESCE(r.updated_at, i.updated_at) DESC
	`

	dbRows, err := h.DB.Query(ctx, sqlQuery, args...)
	if err != nil {
		return nil, err
	}
	defer dbRows.Close()

	out := make([]IssueRdStateDTO, 0)
	for dbRows.Next() {
		var (
			id, workspaceID, projID, assigneeID, prefRuntimeID, activeTaskID pgtype.UUID
			number                                                          int32
			title, status, priority                                         string
			projTitle, projKey, jiraKey, assigneeType, assigneeName         pgtype.Text
			acRaw, planFilesRaw, qaChecksRaw                                []byte
			pipelineStage, planGateStatus, qaGateStatus                     string
			planGateEnabled, qaGateEnabled                                  bool
			planSummary, planDecidedBy, planNote                            pgtype.Text
			planDecidedAt, qaDecidedAt, updatedAt                           pgtype.Timestamptz
			qaSummary, qaDecidedBy, qaNote                                  pgtype.Text
			rtName, rtProvider, worktreeBranch, lastErr                     pgtype.Text
			hximChanID, hximCardMsgID, activeTaskStatus                     pgtype.Text
			gateLabel, workflowStepKey                                      pgtype.Text
			customGateActive                                                bool
			attTotal, attImages, prCount                                    int
		)
		if scanErr := dbRows.Scan(
			&id, &workspaceID, &number, &title, &status, &priority,
			&projID, &projTitle, &projKey, &jiraKey,
			&assigneeType, &assigneeID, &assigneeName,
			&acRaw, &pipelineStage,
			&planGateEnabled, &planGateStatus, &planSummary, &planFilesRaw, &planDecidedBy, &planDecidedAt, &planNote,
			&qaGateEnabled, &qaGateStatus, &qaSummary, &qaChecksRaw, &qaDecidedBy, &qaDecidedAt, &qaNote,
			&prefRuntimeID, &rtName, &rtProvider, &worktreeBranch, &lastErr,
			&hximChanID, &hximCardMsgID,
			&attTotal, &attImages, &prCount,
			&activeTaskID, &activeTaskStatus,
			&gateLabel, &workflowStepKey, &customGateActive,
			&updatedAt,
		); scanErr != nil {
			return nil, scanErr
		}

		key := textToPtr(jiraKey)
		resolvedKey := ""
		if key != nil && *key != "" {
			resolvedKey = *key
		} else if pk := textToPtr(projKey); pk != nil && *pk != "" {
			resolvedKey = fmt.Sprintf("%s-%d", strings.ToUpper(*pk), number)
		} else if wsPrefix != "" {
			resolvedKey = fmt.Sprintf("%s-%d", wsPrefix, number)
		} else {
			resolvedKey = fmt.Sprintf("HXIM-%d", number)
		}

		var planFiles []string
		_ = json.Unmarshal(planFilesRaw, &planFiles)
		if planFiles == nil {
			planFiles = []string{}
		}
		var qaChecks []QaCheckItem
		_ = json.Unmarshal(qaChecksRaw, &qaChecks)
		if qaChecks == nil {
			qaChecks = []QaCheckItem{}
		}

		acTotal, acDone := parseAcceptanceCriteriaCounts(acRaw)
		branchPtr := textToPtr(worktreeBranch)

		out = append(out, IssueRdStateDTO{
			IssueID:                  uuidToString(id),
			WorkspaceID:              uuidToString(workspaceID),
			IssueKey:                 resolvedKey,
			IssueTitle:               title,
			IssueStatus:              status,
			IssuePriority:            priority,
			ProjectID:                uuidToPtr(projID),
			ProjectTitle:             textToPtr(projTitle),
			ProjectKey:               textToPtr(projKey),
			AssigneeType:             textToPtr(assigneeType),
			AssigneeID:               uuidToPtr(assigneeID),
			AssigneeName:             textToPtr(assigneeName),
			PipelineStage:            pipelineStage,
			PlanGateEnabled:          planGateEnabled,
			PlanGateStatus:           planGateStatus,
			PlanSummary:              textToPtr(planSummary),
			PlanFiles:                planFiles,
			PlanDecidedBy:            textToPtr(planDecidedBy),
			PlanDecidedAt:            timestampToPtr(planDecidedAt),
			PlanNote:                 textToPtr(planNote),
			QaGateEnabled:            qaGateEnabled,
			QaGateStatus:             qaGateStatus,
			QaSummary:                textToPtr(qaSummary),
			QaChecks:                 qaChecks,
			QaDecidedBy:              textToPtr(qaDecidedBy),
			QaDecidedAt:              timestampToPtr(qaDecidedAt),
			QaNote:                   textToPtr(qaNote),
			PreferredRuntimeID:       uuidToPtr(prefRuntimeID),
			PreferredRuntimeName:     textToPtr(rtName),
			PreferredRuntimeProvider: textToPtr(rtProvider),
			WorktreeBranch:           branchPtr,
			LastErrorSummary:         textToPtr(lastErr),
			HximChannelID:            textToPtr(hximChanID),
			HximCardMessageID:        textToPtr(hximCardMsgID),
			DeliverablesCount:        attTotal,
			ImageDeliverablesCount:   attImages,
			AcceptanceCriteriaTotal:  acTotal,
			AcceptanceCriteriaDone:   acDone,
			PullRequestCount:         prCount,
			ActiveTaskID:             uuidToPtr(activeTaskID),
			ActiveTaskStatus:         textToPtr(activeTaskStatus),
			GateLabel:                textToPtr(gateLabel),
			WorkflowStepKey:          textToPtr(workflowStepKey),
			CustomGateActive:         customGateActive,
			UpdatedAt:                timestampToString(updatedAt),
		})
	}
	return out, dbRows.Err()
}

func (h *Handler) resolveIssueWorkflowSteps(ctx context.Context, issue db.Issue) []issueworkflow.Step {
	wf, _, err := issueworkflow.ForProject(ctx, h.Queries, issue.WorkspaceID, issue.ProjectID)
	if err != nil || wf == nil {
		return nil
	}
	return wf.Steps
}

func findWorkflowStep(steps []issueworkflow.Step, statusKey string) (issueworkflow.Step, bool) {
	for _, s := range steps {
		if s.StatusKey == statusKey {
			return s, true
		}
	}
	return issueworkflow.Step{}, false
}

func workflowHasAnyGateOrChecklist(steps []issueworkflow.Step) bool {
	for _, s := range steps {
		if s.RequireGate || len(s.ChecklistTemplate) > 0 {
			return true
		}
	}
	return false
}

// buildQaChecksFromIssue computes quantitative verification checklist items from workflow templates or live DB records.
func (h *Handler) buildQaChecksFromIssue(ctx context.Context, issue db.Issue, state IssueRdStateDTO, customChecks []QaCheckItem, reviewDone bool, qaDone bool) ([]QaCheckItem, bool) {
	steps := h.resolveIssueWorkflowSteps(ctx, issue)
	activeStep, hasActive := findWorkflowStep(steps, issue.Status)
	if !hasActive || len(activeStep.ChecklistTemplate) == 0 {
		if revStep, ok := findWorkflowStep(steps, "in_review"); ok && len(revStep.ChecklistTemplate) > 0 {
			activeStep = revStep
			hasActive = true
		}
	}

	checks := make([]QaCheckItem, 0, 6)
	if hasActive && len(activeStep.ChecklistTemplate) > 0 {
		for idx, itemLabel := range activeStep.ChecklistTemplate {
			st := "pending"
			detail := "待复核确认"
			if qaDone {
				st = "passed"
				detail = "已完成核验"
			}
			checks = append(checks, QaCheckItem{
				Key:    fmt.Sprintf("tpl_%d", idx+1),
				Label:  itemLabel,
				Status: st,
				Detail: detail,
			})
		}
	} else {
		// 1. Plan Gate check
		planStatus := "passed"
		planDetail := "执行前门禁已确认"
		if state.PlanGateEnabled && state.PlanGateStatus != "approved" {
			if state.PlanGateStatus == "rejected" {
				planStatus = "failed"
				planDetail = "方案曾被打回，待重新确认"
			} else {
				planStatus = "pending"
				planDetail = "尚未通过【进入执行】门禁"
			}
		}
		checks = append(checks, QaCheckItem{Key: "plan_gate", Label: "执行前确认", Status: planStatus, Detail: planDetail})

		// 2. Acceptance criteria check
		acTotal, acDone := parseAcceptanceCriteriaCounts(issue.AcceptanceCriteria)
		acStatus := "passed"
		acDetail := "按任务描述范围交付"
		if acTotal > 0 {
			if acDone >= acTotal {
				acDetail = fmt.Sprintf("验收标准 %d/%d 项已完成", acDone, acTotal)
			} else {
				acStatus = "pending"
				acDetail = fmt.Sprintf("验收标准仅勾选 %d/%d 项", acDone, acTotal)
			}
		}
		checks = append(checks, QaCheckItem{Key: "acceptance", Label: "验收标准清单", Status: acStatus, Detail: acDetail, Count: &acDone})

		// 3. Deliverables & branch evidence check
		var attCount, imgCount, prCount int
		_ = h.DB.QueryRow(ctx, `SELECT COUNT(*), COUNT(*) FILTER (WHERE content_type LIKE 'image/%') FROM attachment WHERE issue_id = $1`, issue.ID).Scan(&attCount, &imgCount)
		_ = h.DB.QueryRow(ctx, `SELECT COUNT(*) FROM issue_pull_request WHERE issue_id = $1`, issue.ID).Scan(&prCount)

		evStatus := "passed"
		evParts := make([]string, 0, 3)
		if imgCount > 0 {
			evParts = append(evParts, fmt.Sprintf("%d 张验证截图", imgCount))
		}
		if attCount > imgCount {
			evParts = append(evParts, fmt.Sprintf("%d 份交付文档", attCount-imgCount))
		}
		if prCount > 0 {
			evParts = append(evParts, fmt.Sprintf("%d 个关联 PR", prCount))
		}
		if state.WorktreeBranch != nil && *state.WorktreeBranch != "" {
			evParts = append(evParts, "分支 "+*state.WorktreeBranch)
		}
		evDetail := strings.Join(evParts, " · ")
		if evDetail == "" {
			evDetail = "无附件/分支绑定（可补充交付物后送审）"
		}
		if attCount == 0 && prCount == 0 && (state.WorktreeBranch == nil || *state.WorktreeBranch == "") {
			evStatus = "pending"
		}
		checks = append(checks, QaCheckItem{Key: "evidence", Label: "交付产物与证据", Status: evStatus, Detail: evDetail, Count: &imgCount})

		// 4. White-box Code Review
		revStatus := "passed"
		revDetail := "静态审阅与边界检查完成"
		if !reviewDone {
			revStatus = "pending"
			revDetail = "待执行或人工复核检查"
		}
		checks = append(checks, QaCheckItem{Key: "code_review", Label: "细节合规审阅", Status: revStatus, Detail: revDetail})

		// 5. Black-box / E2E UI check
		qaCheckStatus := "passed"
		qaCheckDetail := "端到端回归与功能验收通过"
		if !qaDone {
			qaCheckStatus = "pending"
			qaCheckDetail = "待人工/Agent 最终核验"
		}
		checks = append(checks, QaCheckItem{Key: "qa_e2e", Label: "最终结果核验", Status: qaCheckStatus, Detail: qaCheckDetail})
	}

	// Merge custom overrides by key if provided
	if len(customChecks) > 0 {
		overrideMap := make(map[string]QaCheckItem, len(customChecks))
		for _, c := range customChecks {
			if c.Key != "" {
				overrideMap[c.Key] = c
			}
		}
		for i := range checks {
			if ov, ok := overrideMap[checks[i].Key]; ok {
				if ov.Status != "" {
					checks[i].Status = ov.Status
				}
				if ov.Detail != "" {
					checks[i].Detail = ov.Detail
				}
				delete(overrideMap, checks[i].Key)
			}
		}
		for _, extra := range customChecks {
			if _, leftover := overrideMap[extra.Key]; leftover {
				checks = append(checks, extra)
			}
		}
	}

	allCriticalPassed := true
	for _, c := range checks {
		if c.Status == "failed" || c.Status == "pending" || c.Status == "running" {
			if strings.HasPrefix(c.Key, "tpl_") || c.Key == "plan_gate" || c.Key == "code_review" || c.Key == "qa_e2e" {
				allCriticalPassed = false
			}
		}
	}
	return checks, allCriticalPassed
}

// GetIssueRdState handles GET /api/issues/{id}/rd-state.
// Returns nil state for tasks whose project workflow has no gates/checklists and no existing gate history.
func (h *Handler) GetIssueRdState(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	steps := h.resolveIssueWorkflowSteps(r.Context(), issue)
	hasGates := workflowHasAnyGateOrChecklist(steps)

	var exists bool
	_ = h.DB.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM issue_rd_state WHERE issue_id = $1)`, issue.ID).Scan(&exists)

	recentTasks := h.listIssueRdTaskSummaries(r.Context(), issue.WorkspaceID, &issue.ID, 10)

	if !exists && !hasGates {
		writeJSON(w, http.StatusOK, map[string]any{
			"state":              nil,
			"workflow_has_gates": false,
			"workflow_steps":     steps,
			"events":             []IssueGateEventDTO{},
			"recent_tasks":       recentTasks,
		})
		return
	}

	wsPrefix := h.getIssuePrefix(r.Context(), issue.WorkspaceID)
	state, err := h.fetchIssueRdStateDTO(r.Context(), issue, wsPrefix)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load issue workflow gate state")
		return
	}
	state.WorkflowHasGates = hasGates
	state.WorkflowSteps = steps
	if state.GateLabel == nil || strings.TrimSpace(*state.GateLabel) == "" {
		if activeStep, ok := findWorkflowStep(steps, issue.Status); ok && strings.TrimSpace(activeStep.GateLabel) != "" {
			gl := strings.TrimSpace(activeStep.GateLabel)
			state.GateLabel = &gl
		}
	}
	if len(state.QaChecks) == 0 {
		if curStep, ok := findWorkflowStep(steps, issue.Status); ok && len(curStep.ChecklistTemplate) > 0 {
			checks, _ := h.buildQaChecksFromIssue(r.Context(), issue, state, nil, false, false)
			state.QaChecks = checks
		}
	}

	evRows, err := h.DB.Query(r.Context(), `
		SELECT e.id, e.issue_id, e.gate_type, e.action, e.actor_name, e.source_system, e.note, e.created_at
		FROM issue_gate_event e
		WHERE e.issue_id = $1
		ORDER BY e.created_at DESC
		LIMIT 30
	`, issue.ID)
	events := make([]IssueGateEventDTO, 0)
	if err == nil {
		defer evRows.Close()
		for evRows.Next() {
			var id, iid pgtype.UUID
			var gateType, action, actorName, sourceSys string
			var note pgtype.Text
			var createdAt pgtype.Timestamptz
			if scanErr := evRows.Scan(&id, &iid, &gateType, &action, &actorName, &sourceSys, &note, &createdAt); scanErr == nil {
				events = append(events, IssueGateEventDTO{
					ID:           uuidToString(id),
					IssueID:      uuidToString(iid),
					IssueKey:     state.IssueKey,
					GateType:     gateType,
					Action:       action,
					ActorName:    actorName,
					SourceSystem: sourceSys,
					Note:         textToPtr(note),
					CreatedAt:    timestampToString(createdAt),
				})
			}
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"state":              state,
		"workflow_has_gates": hasGates,
		"workflow_steps":     steps,
		"events":             events,
		"recent_tasks":       recentTasks,
	})
}

func (h *Handler) listIssueRdTaskSummaries(ctx context.Context, wsUUID pgtype.UUID, issueFilter *pgtype.UUID, limit int) []IssueRdTaskSummary {
	if limit <= 0 {
		limit = 20
	}
	wsPrefix := h.getIssuePrefix(ctx, wsUUID)
	whereClause := "WHERE ag.workspace_id = $1"
	args := []any{wsUUID}
	if issueFilter != nil && issueFilter.Valid {
		whereClause += " AND t.issue_id = $2"
		args = append(args, *issueFilter)
	}
	args = append(args, limit)
	limitParam := fmt.Sprintf("$%d", len(args))

	rows, err := h.DB.Query(ctx, `
		SELECT
			t.id, t.status, t.agent_id, ag.name,
			t.runtime_id, rt.name, rt.provider,
			t.issue_id, i.number, i.title, i.project_id, pb.jira_project_key,
			r.pipeline_stage, COALESCE(NULLIF(t.branch_name, ''), r.worktree_branch),
			t.error, t.created_at, t.started_at, t.completed_at
		FROM agent_task_queue t
		JOIN agent ag ON ag.id = t.agent_id
		LEFT JOIN agent_runtime rt ON rt.id = COALESCE(t.runtime_id, ag.runtime_id)
		LEFT JOIN issue i ON i.id = t.issue_id
		LEFT JOIN project_jira_binding pb ON pb.project_id = i.project_id
		LEFT JOIN issue_rd_state r ON r.issue_id = t.issue_id
		`+whereClause+`
		ORDER BY t.created_at DESC
		LIMIT `+limitParam, args...)
	if err != nil {
		return []IssueRdTaskSummary{}
	}
	defer rows.Close()

	items := make([]IssueRdTaskSummary, 0)
	for rows.Next() {
		var (
			taskID, agentID                                  pgtype.UUID
			rtID, issueID, projID                            pgtype.UUID
			status, agentName                                string
			rtName, rtProvider, issueTitle, projKey          pgtype.Text
			pipelineStage, branchName, errMsg                pgtype.Text
			issueNum                                         pgtype.Int4
			createdAt, startedAt, completedAt                pgtype.Timestamptz
		)
		if scanErr := rows.Scan(
			&taskID, &status, &agentID, &agentName,
			&rtID, &rtName, &rtProvider,
			&issueID, &issueNum, &issueTitle, &projID, &projKey,
			&pipelineStage, &branchName,
			&errMsg, &createdAt, &startedAt, &completedAt,
		); scanErr != nil {
			continue
		}
		var issueKeyPtr *string
		if issueID.Valid && issueNum.Valid {
			k := h.resolveDisplayIssueKey(ctx, issueID, wsUUID, issueNum.Int32, projID, wsPrefix)
			issueKeyPtr = &k
		}
		var dur int64
		if startedAt.Valid {
			end := time.Now()
			if completedAt.Valid {
				end = completedAt.Time
			}
			dur = int64(end.Sub(startedAt.Time).Seconds())
			if dur < 0 {
				dur = 0
			}
		}
		items = append(items, IssueRdTaskSummary{
			TaskID:          uuidToString(taskID),
			Status:          status,
			AgentID:         uuidToString(agentID),
			AgentName:       agentName,
			RuntimeID:       uuidToPtr(rtID),
			RuntimeName:     textToPtr(rtName),
			RuntimeProvider: textToPtr(rtProvider),
			IssueID:         uuidToPtr(issueID),
			IssueKey:        issueKeyPtr,
			IssueTitle:      textToPtr(issueTitle),
			ProjectKey:      textToPtr(projKey),
			PipelineStage:   textToPtr(pipelineStage),
			WorktreeBranch:  textToPtr(branchName),
			ErrorMessage:    textToPtr(errMsg),
			CreatedAt:       timestampToString(createdAt),
			StartedAt:       timestampToPtr(startedAt),
			CompletedAt:     timestampToPtr(completedAt),
			DurationSec:     dur,
		})
	}
	return items
}

// UpdateIssueRdConfig handles PATCH /api/issues/{id}/rd-config.
func (h *Handler) UpdateIssueRdConfig(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	var req struct {
		PreferredRuntimeID *string `json:"preferred_runtime_id"`
		WorktreeBranch     *string `json:"worktree_branch"`
		PlanGateEnabled    *bool   `json:"plan_gate_enabled"`
		QaGateEnabled      *bool   `json:"qa_gate_enabled"`
		HximChannelID      *string `json:"hxim_channel_id"`
		ApplyToAgent       bool    `json:"apply_to_agent"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	wsPrefix := h.getIssuePrefix(r.Context(), issue.WorkspaceID)
	_ = h.ensureIssueRdRow(r.Context(), issue, wsPrefix)

	var runtimeUUID pgtype.UUID
	var runtimeName string
	if req.PreferredRuntimeID != nil && strings.TrimSpace(*req.PreferredRuntimeID) != "" {
		parsed, ok := parseUUIDOrBadRequest(w, *req.PreferredRuntimeID, "preferred_runtime_id")
		if !ok {
			return
		}
		rt, err := h.Queries.GetAgentRuntimeForWorkspace(r.Context(), db.GetAgentRuntimeForWorkspaceParams{
			ID:          parsed,
			WorkspaceID: issue.WorkspaceID,
		})
		if err != nil {
			writeError(w, http.StatusBadRequest, "runtime not found in this workspace")
			return
		}
		runtimeUUID = rt.ID
		runtimeName = rt.Name
		if _, err := h.DB.Exec(r.Context(), `
			UPDATE issue_rd_state SET preferred_runtime_id = $2, updated_at = NOW() WHERE issue_id = $1
		`, issue.ID, runtimeUUID); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to update runtime preference")
			return
		}
		// Optionally synchronize the bound assignee agent's active runtime when permitted.
		if req.ApplyToAgent && issue.AssigneeType.Valid && issue.AssigneeType.String == "agent" && issue.AssigneeID.Valid {
			_, _ = h.DB.Exec(r.Context(), `
				UPDATE agent SET runtime_id = $2, runtime_mode = $3, updated_at = NOW()
				WHERE id = $1 AND workspace_id = $4
			`, issue.AssigneeID, rt.ID, rt.RuntimeMode, issue.WorkspaceID)
		}
		h.appendIssueGateEvent(r.Context(), issue.WorkspaceID, issue.ID, "runtime", "switch_runtime", h.actorDisplayNameForRequest(r, ""), "multica", fmt.Sprintf("切换执行 Runtime 为 %s (%s)", rt.Name, rt.Provider), map[string]string{
			"runtime_id":   uuidToString(rt.ID),
			"runtime_name": runtimeName,
		})
	}
	if req.WorktreeBranch != nil {
		_, _ = h.DB.Exec(r.Context(), `UPDATE issue_rd_state SET worktree_branch = $2, updated_at = NOW() WHERE issue_id = $1`, issue.ID, nullableText(*req.WorktreeBranch))
	}
	if req.PlanGateEnabled != nil {
		_, _ = h.DB.Exec(r.Context(), `UPDATE issue_rd_state SET plan_gate_enabled = $2, updated_at = NOW() WHERE issue_id = $1`, issue.ID, *req.PlanGateEnabled)
	}
	if req.QaGateEnabled != nil {
		_, _ = h.DB.Exec(r.Context(), `UPDATE issue_rd_state SET qa_gate_enabled = $2, updated_at = NOW() WHERE issue_id = $1`, issue.ID, *req.QaGateEnabled)
	}
	if req.HximChannelID != nil {
		_, _ = h.DB.Exec(r.Context(), `UPDATE issue_rd_state SET hxim_channel_id = $2, updated_at = NOW() WHERE issue_id = $1`, issue.ID, nullableText(*req.HximChannelID))
	}

	state, err := h.fetchIssueRdStateDTO(r.Context(), issue, wsPrefix)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to reload state")
		return
	}
	h.broadcastRdStateChange(issue, state)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "state": state})
}

// SubmitPlanGate handles POST /api/issues/{id}/gates/plan/submit.
// Moves an issue into awaiting_dev_gate with a structured engineering plan and pushes
// an approval card into HXIM.
func (h *Handler) SubmitPlanGate(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	var req struct {
		PlanSummary    string   `json:"plan_summary"`
		PlanFiles      []string `json:"plan_files"`
		WorktreeBranch string   `json:"worktree_branch"`
		ChannelID      string   `json:"channel_id"`
		GateLabel      string   `json:"gate_label"`
		NotifyHxim     *bool    `json:"notify_hxim"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	wsPrefix := h.getIssuePrefix(r.Context(), issue.WorkspaceID)
	_ = h.ensureIssueRdRow(r.Context(), issue, wsPrefix)

	steps := h.resolveIssueWorkflowSteps(r.Context(), issue)
	gateLabel := strings.TrimSpace(req.GateLabel)
	stepKey := "in_progress"
	shouldNotifyHxim := true
	for _, s := range steps {
		if s.RequireGate && (s.GateMode == "" || s.GateMode == "before_enter") {
			stepKey = s.StatusKey
			if gateLabel == "" && strings.TrimSpace(s.GateLabel) != "" {
				gateLabel = strings.TrimSpace(s.GateLabel)
			}
			shouldNotifyHxim = s.NotifyHxim
			break
		}
	}
	if gateLabel == "" {
		gateLabel = "执行前方案确认"
	}
	if req.NotifyHxim != nil {
		shouldNotifyHxim = *req.NotifyHxim
	}

	summary := strings.TrimSpace(req.PlanSummary)
	if summary == "" {
		summary = fmt.Sprintf("1. 明确「%s」目标范围与关键步骤\n2. 按执行方案完成交付产出与自查\n3. 完成后提交审核门禁确认放行", issue.Title)
	}
	filesJSON, _ := json.Marshal(req.PlanFiles)
	if len(req.PlanFiles) == 0 {
		filesJSON = []byte("[]")
	}
	branch := strings.TrimSpace(req.WorktreeBranch)

	_, err := h.DB.Exec(r.Context(), `
		UPDATE issue_rd_state
		SET plan_gate_enabled = TRUE,
			plan_gate_status = 'pending_approval',
			pipeline_stage = 'awaiting_dev_gate',
			plan_summary = $2,
			plan_files_json = $3,
			worktree_branch = COALESCE(NULLIF($4, ''), worktree_branch),
			hxim_channel_id = COALESCE(NULLIF($5, ''), hxim_channel_id),
			gate_label = $6,
			workflow_step_key = $7,
			custom_gate_active = TRUE,
			updated_at = NOW()
		WHERE issue_id = $1
	`, issue.ID, summary, filesJSON, branch, strings.TrimSpace(req.ChannelID), gateLabel, stepKey)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to submit plan gate")
		return
	}

	actorName := h.actorDisplayNameForRequest(r, "")
	h.appendIssueGateEvent(r.Context(), issue.WorkspaceID, issue.ID, "plan_gate", "submit_plan", actorName, "multica", summary, map[string]any{
		"files":      req.PlanFiles,
		"branch":     branch,
		"gate_label": gateLabel,
	})

	state, err := h.fetchIssueRdStateDTO(r.Context(), issue, wsPrefix)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load updated state")
		return
	}
	state.WorkflowHasGates = workflowHasAnyGateOrChecklist(steps)
	state.WorkflowSteps = steps
	if shouldNotifyHxim {
		h.notifyHximGateCard(r.Context(), issue, &state, "plan_gate_pending", "", "", "")
	}
	h.broadcastRdStateChange(issue, state)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "state": state})
}

// applyWorkflowGateDecision unifies Multica Web and HXIM interactive card gate approvals/rejections.
func (h *Handler) applyWorkflowGateDecision(
	r *http.Request,
	issue db.Issue,
	isQA bool,
	decision, actorName, note, sourceSys string,
) (IssueRdStateDTO, error) {
	wsPrefix := h.getIssuePrefix(r.Context(), issue.WorkspaceID)
	_ = h.ensureIssueRdRow(r.Context(), issue, wsPrefix)
	steps := h.resolveIssueWorkflowSteps(r.Context(), issue)

	if isQA {
		nextStage := "developing"
		targetStatus := "in_progress"
		action := "reject_release"
		var nextHandlerID pgtype.UUID
		if step, ok := findWorkflowStep(steps, issue.Status); ok {
			if decision == "approved" && strings.TrimSpace(step.NextStatusKey) != "" {
				targetStatus = strings.TrimSpace(step.NextStatusKey)
			} else if decision == "rejected" && strings.TrimSpace(step.BackStatusKey) != "" {
				targetStatus = strings.TrimSpace(step.BackStatusKey)
			}
		}
		if backStep, ok := findWorkflowStep(steps, targetStatus); ok && backStep.Handler.Type == "agent" && backStep.Handler.ID != "" {
			nextHandlerID = safeParseUUID(backStep.Handler.ID)
		}
		if !nextHandlerID.Valid && decision == "rejected" {
			nextHandlerID, _ = h.findRoleAgentID(r.Context(), issue.WorkspaceID, rndAgentDevName)
		}
		if decision == "approved" {
			nextStage = "released"
			if targetStatus == "in_progress" {
				targetStatus = "done"
			}
			action = "approve_release"
		}

		if _, err := h.DB.Exec(r.Context(), `
			UPDATE issue_rd_state
			SET qa_gate_status = $2,
				pipeline_stage = $3,
				qa_decided_by = $4,
				qa_decided_at = NOW(),
				qa_note = $5,
				updated_at = NOW()
			WHERE issue_id = $1
		`, issue.ID, decision, nextStage, actorName, nullableText(note)); err != nil {
			return IssueRdStateDTO{}, fmt.Errorf("failed to save QA gate decision: %w", err)
		}

		h.appendIssueGateEvent(r.Context(), issue.WorkspaceID, issue.ID, "qa_gate", action, actorName, sourceSys, note, nil)

		if decision == "approved" {
			if updatedIssue, txErr := h.applyGateIssueTransition(r, issue, targetStatus, pgtype.UUID{}, fmt.Sprintf("【门禁放行通过】审批人：%s（来源：%s）", actorName, sourceSys), false); txErr == nil {
				issue = updatedIssue
			}
		} else {
			msgNote := strings.TrimSpace(note)
			if msgNote == "" {
				msgNote = "验收/审核未通过，请结合反馈意见修订后重新提交。"
			}
			if updatedIssue, txErr := h.applyGateIssueTransition(r, issue, targetStatus, nextHandlerID, "【门禁打回】"+msgNote, nextHandlerID.Valid); txErr == nil {
				issue = updatedIssue
			}
			_ = h.postSystemCommentOnIssue(r, issue, fmt.Sprintf("【门禁打回】%s（%s）：%s", actorName, sourceSys, msgNote))
		}
	} else {
		nextStage := "planning"
		if decision == "approved" {
			nextStage = "developing"
		}
		if _, err := h.DB.Exec(r.Context(), `
			UPDATE issue_rd_state
			SET plan_gate_status = $2,
				pipeline_stage = $3,
				plan_decided_by = $4,
				plan_decided_at = NOW(),
				plan_note = $5,
				updated_at = NOW()
			WHERE issue_id = $1
		`, issue.ID, decision, nextStage, actorName, nullableText(note)); err != nil {
			return IssueRdStateDTO{}, fmt.Errorf("failed to record plan gate decision: %w", err)
		}

		action := "reject_dev"
		if decision == "approved" {
			action = "approve_dev"
		}
		h.appendIssueGateEvent(r.Context(), issue.WorkspaceID, issue.ID, "plan_gate", action, actorName, sourceSys, note, nil)

		if decision == "approved" {
			targetStatus := issue.Status
			if issue.Status == "backlog" || issue.Status == "todo" || issue.Status == "blocked" {
				targetStatus = "in_progress"
			}
			var recordedStepKey pgtype.Text
			_ = h.DB.QueryRow(r.Context(), `SELECT workflow_step_key FROM issue_rd_state WHERE issue_id = $1`, issue.ID).Scan(&recordedStepKey)
			if recordedStepKey.Valid && strings.TrimSpace(recordedStepKey.String) != "" {
				if st, ok := findWorkflowStep(steps, strings.TrimSpace(recordedStepKey.String)); ok {
					targetStatus = st.StatusKey
				}
			} else {
				for _, s := range steps {
					if s.RequireGate && (s.GateMode == "" || s.GateMode == "before_enter") {
						targetStatus = s.StatusKey
						break
					}
				}
			}
			nextStep, hasNextStep := findWorkflowStep(steps, targetStatus)
			var nextAgentID pgtype.UUID
			if hasNextStep && nextStep.Handler.Type == "agent" && nextStep.Handler.ID != "" {
				nextAgentID = safeParseUUID(nextStep.Handler.ID)
			} else if len(steps) == 0 {
				nextAgentID, _ = h.findRoleAgentID(r.Context(), issue.WorkspaceID, rndAgentDevName)
			}
			handoffNote := fmt.Sprintf("【门禁许可已签发】审批人：%s（来源：%s）。请基于已确认方案执行任务。", actorName, sourceSys)
			if strings.TrimSpace(note) != "" {
				handoffNote += "\n审批意见：" + strings.TrimSpace(note)
			}
			if updatedIssue, txErr := h.applyGateIssueTransition(r, issue, targetStatus, nextAgentID, handoffNote, nextAgentID.Valid); txErr == nil {
				issue = updatedIssue
			}
		} else if strings.TrimSpace(note) != "" {
			_ = h.postSystemCommentOnIssue(r, issue, fmt.Sprintf("【执行前门禁被打回】%s（%s）：%s", actorName, sourceSys, strings.TrimSpace(note)))
		}
	}

	state, err := h.fetchIssueRdStateDTO(r.Context(), issue, wsPrefix)
	if err != nil {
		return IssueRdStateDTO{}, fmt.Errorf("failed to load updated state: %w", err)
	}
	state.WorkflowHasGates = workflowHasAnyGateOrChecklist(steps)
	state.WorkflowSteps = steps
	if sourceSys != "hxim" && state.HximCardMessageID != nil {
		gt := "plan_gate"
		if isQA {
			gt = "qa_gate"
		}
		h.notifyHximGateCard(r.Context(), issue, &state, "gate_resolved", gt, decision, actorName)
	}
	h.broadcastRdStateChange(issue, state)
	return state, nil
}

// DecidePlanGate handles POST /api/issues/{id}/gates/plan/decide (approve or reject).
func (h *Handler) DecidePlanGate(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	var req struct {
		Decision     string `json:"decision"`
		ActorName    string `json:"actor_name"`
		Note         string `json:"note"`
		SourceSystem string `json:"source_system"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	decision := strings.ToLower(strings.TrimSpace(req.Decision))
	if decision != "approved" && decision != "rejected" {
		writeError(w, http.StatusBadRequest, "decision must be 'approved' or 'rejected'")
		return
	}
	actorName := h.actorDisplayNameForRequest(r, req.ActorName)
	sourceSys := strings.TrimSpace(req.SourceSystem)
	if sourceSys == "" {
		sourceSys = "multica"
	}
	state, err := h.applyWorkflowGateDecision(r, issue, false, decision, actorName, req.Note, sourceSys)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "state": state})
}

// RunQaPipeline handles POST /api/issues/{id}/gates/qa/run.
// Runs review/QA checks, transitions issue to in_review, optionally triggers Review/QA agents,
// and posts the release-gate confirmation card to HXIM.
func (h *Handler) RunQaPipeline(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	var req struct {
		Summary       string        `json:"summary"`
		CustomChecks  []QaCheckItem `json:"custom_checks"`
		TriggerAgents bool          `json:"trigger_agents"`
		MarkVerified  bool          `json:"mark_verified"`
		NotifyHxim    *bool         `json:"notify_hxim"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)

	wsPrefix := h.getIssuePrefix(r.Context(), issue.WorkspaceID)
	curState, err := h.fetchIssueRdStateDTO(r.Context(), issue, wsPrefix)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load issue state")
		return
	}

	reviewDone := req.MarkVerified || !req.TriggerAgents
	qaDone := req.MarkVerified || !req.TriggerAgents
	checks, allPassed := h.buildQaChecksFromIssue(r.Context(), issue, curState, req.CustomChecks, reviewDone, qaDone)

	steps := h.resolveIssueWorkflowSteps(r.Context(), issue)
	revStep, hasRev := findWorkflowStep(steps, "in_review")
	gateLabel := "验收放行门禁"
	if hasRev && strings.TrimSpace(revStep.GateLabel) != "" {
		gateLabel = strings.TrimSpace(revStep.GateLabel)
	}
	shouldNotifyHxim := true
	if hasRev && revStep.RequireGate {
		shouldNotifyHxim = revStep.NotifyHxim
	}
	if req.NotifyHxim != nil {
		shouldNotifyHxim = *req.NotifyHxim
	}

	qaGateStatus := "pending_verification"
	if allPassed {
		qaGateStatus = "ready_for_release"
	}
	qaSummary := strings.TrimSpace(req.Summary)
	if qaSummary == "" {
		passedCount := 0
		for _, c := range checks {
			if c.Status == "passed" {
				passedCount++
			}
		}
		qaSummary = fmt.Sprintf("已完成核验项检查（%d/%d 项达标），等待【%s】确认放行。", passedCount, len(checks), gateLabel)
	}
	checksRaw, _ := json.Marshal(checks)

	if _, err := h.DB.Exec(r.Context(), `
		UPDATE issue_rd_state
		SET qa_gate_enabled = TRUE,
			qa_gate_status = $2,
			pipeline_stage = 'awaiting_qa_gate',
			qa_summary = $3,
			qa_checks_json = $4,
			gate_label = $5,
			workflow_step_key = 'in_review',
			custom_gate_active = TRUE,
			updated_at = NOW()
		WHERE issue_id = $1
	`, issue.ID, qaGateStatus, qaSummary, checksRaw, gateLabel); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to update QA gate state")
		return
	}

	var targetAgentID pgtype.UUID
	if hasRev && revStep.Handler.Type == "agent" && revStep.Handler.ID != "" {
		targetAgentID = safeParseUUID(revStep.Handler.ID)
	}
	if !targetAgentID.Valid {
		targetAgentID, _ = h.findRoleAgentID(r.Context(), issue.WorkspaceID, rndAgentQAName)
		if !targetAgentID.Valid {
			targetAgentID, _ = h.findRoleAgentID(r.Context(), issue.WorkspaceID, rndAgentReviewName)
		}
	}
	if updatedIssue, txErr := h.applyGateIssueTransition(r, issue, "in_review", targetAgentID, "进入核验门禁阶段，请核对检查清单并输出审阅结论。", req.TriggerAgents); txErr == nil {
		issue = updatedIssue
	}

	actorName := h.actorDisplayNameForRequest(r, "")
	h.appendIssueGateEvent(r.Context(), issue.WorkspaceID, issue.ID, "qa_gate", "run_qa", actorName, "multica", qaSummary, map[string]any{
		"qa_gate_status": qaGateStatus,
		"checks":         checks,
		"gate_label":     gateLabel,
	})

	state, err := h.fetchIssueRdStateDTO(r.Context(), issue, wsPrefix)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to reload state")
		return
	}
	state.WorkflowHasGates = workflowHasAnyGateOrChecklist(steps)
	state.WorkflowSteps = steps
	if shouldNotifyHxim {
		h.notifyHximGateCard(r.Context(), issue, &state, "qa_gate_ready", "", "", "")
	}
	h.broadcastRdStateChange(issue, state)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "state": state})
}

// DecideQaGate handles POST /api/issues/{id}/gates/qa/decide.
func (h *Handler) DecideQaGate(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	var req struct {
		Decision     string `json:"decision"`
		ActorName    string `json:"actor_name"`
		Note         string `json:"note"`
		SourceSystem string `json:"source_system"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	decision := strings.ToLower(strings.TrimSpace(req.Decision))
	if decision != "approved" && decision != "rejected" {
		writeError(w, http.StatusBadRequest, "decision must be 'approved' or 'rejected'")
		return
	}
	actorName := h.actorDisplayNameForRequest(r, req.ActorName)
	sourceSys := strings.TrimSpace(req.SourceSystem)
	if sourceSys == "" {
		sourceSys = "multica"
	}
	state, err := h.applyWorkflowGateDecision(r, issue, true, decision, actorName, req.Note, sourceSys)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "state": state})
}

// GetMonitorOverview handles GET /api/monitor/overview.
func (h *Handler) GetMonitorOverview(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	if _, ok := h.workspaceMember(w, r, workspaceID); !ok {
		return
	}
	wsUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace_id")
	if !ok {
		return
	}
	ctx := r.Context()
	wsPrefix := h.getIssuePrefix(ctx, wsUUID)

	allStates, err := h.queryIssueRdStates(ctx, wsUUID, wsPrefix, "")
	if err != nil {
		slog.Warn("monitor overview: load rd states failed", "error", err)
		writeError(w, http.StatusInternalServerError, "failed to load monitor overview")
		return
	}

	gateQueue := make([]IssueRdStateDTO, 0)
	pipelineIssues := make([]IssueRdStateDTO, 0)
	var pendingPlanCount, pendingQaCount, inReviewCount, blockedCount int

	for _, st := range allStates {
		isGate := st.PlanGateStatus == "pending_approval" ||
			st.QaGateStatus == "ready_for_release" ||
			st.QaGateStatus == "pending_verification" ||
			st.PipelineStage == "awaiting_dev_gate" ||
			st.PipelineStage == "awaiting_qa_gate"
		if isGate {
			gateQueue = append(gateQueue, st)
		}
		if st.PlanGateStatus == "pending_approval" || st.PipelineStage == "awaiting_dev_gate" {
			pendingPlanCount++
		}
		if st.QaGateStatus == "ready_for_release" || st.QaGateStatus == "pending_verification" || st.PipelineStage == "awaiting_qa_gate" {
			pendingQaCount++
		}
		if st.IssueStatus == "in_review" {
			inReviewCount++
		}
		if st.IssueStatus == "blocked" || st.PipelineStage == "failed" {
			blockedCount++
		}
		if st.IssueStatus != "cancelled" && len(pipelineIssues) < 40 {
			pipelineIssues = append(pipelineIssues, st)
		}
	}

	// Load per-project stats.
	projRows, _ := h.DB.Query(ctx, `
		SELECT p.id, p.title, pb.jira_project_key
		FROM project p
		LEFT JOIN project_jira_binding pb ON pb.project_id = p.id
		WHERE p.workspace_id = $1 AND p.archived_at IS NULL
		ORDER BY p.created_at ASC
	`, wsUUID)
	projectMap := make(map[string]*MonitorProjectStat)
	projects := make([]MonitorProjectStat, 0)
	if projRows != nil {
		defer projRows.Close()
		for projRows.Next() {
			var pid pgtype.UUID
			var ptitle string
			var pkey pgtype.Text
			if projRows.Scan(&pid, &ptitle, &pkey) == nil {
				ps := MonitorProjectStat{
					ProjectID:    uuidToString(pid),
					ProjectKey:   textToPtr(pkey),
					ProjectTitle: ptitle,
				}
				projects = append(projects, ps)
			}
		}
	}
	for i := range projects {
		projectMap[projects[i].ProjectID] = &projects[i]
	}
	for _, st := range allStates {
		if st.ProjectID == nil {
			continue
		}
		ps, ok := projectMap[*st.ProjectID]
		if !ok {
			continue
		}
		ps.TotalIssues++
		switch st.IssueStatus {
		case "in_progress":
			ps.InProgress++
		case "in_review":
			ps.InReview++
		case "done":
			ps.DoneCount++
		}
		if st.PlanGateStatus == "pending_approval" || st.QaGateStatus == "ready_for_release" || st.QaGateStatus == "pending_verification" {
			ps.PendingGates++
		}
	}

	// Load runtimes and concurrency stats.
	rtRows, _ := h.DB.Query(ctx, `
		SELECT
			rt.id, rt.name, rt.provider, rt.status, rt.runtime_mode, rt.last_seen_at,
			COALESCE((SELECT COUNT(*) FROM agent_task_queue t WHERE t.runtime_id = rt.id AND t.status IN ('queued', 'dispatched', 'running')), 0) AS active_cnt,
			COALESCE((SELECT COUNT(*) FROM agent_task_queue t WHERE t.runtime_id = rt.id AND t.status = 'completed' AND t.completed_at > NOW() - INTERVAL '24 hours'), 0) AS ok_24h,
			COALESCE((SELECT COUNT(*) FROM agent_task_queue t WHERE t.runtime_id = rt.id AND t.status = 'failed' AND t.completed_at > NOW() - INTERVAL '24 hours'), 0) AS fail_24h
		FROM agent_runtime rt
		WHERE rt.workspace_id = $1
		ORDER BY CASE WHEN rt.status = 'online' THEN 0 ELSE 1 END, rt.name ASC
	`, wsUUID)
	runtimes := make([]MonitorRuntimeStat, 0)
	onlineRuntimes := 0
	if rtRows != nil {
		defer rtRows.Close()
		for rtRows.Next() {
			var rid pgtype.UUID
			var rname, rprovider, rstatus, rmode string
			var lastSeen pgtype.Timestamptz
			var activeCnt, ok24, fail24 int
			if rtRows.Scan(&rid, &rname, &rprovider, &rstatus, &rmode, &lastSeen, &activeCnt, &ok24, &fail24) == nil {
				if rstatus == "online" {
					onlineRuntimes++
				}
				runtimes = append(runtimes, MonitorRuntimeStat{
					ID:              uuidToString(rid),
					Name:            rname,
					Provider:        rprovider,
					Status:          rstatus,
					RuntimeMode:     rmode,
					ActiveTaskCount: activeCnt,
					Completed24h:    ok24,
					Failed24h:       fail24,
					LastSeenAt:      timestampToPtr(lastSeen),
				})
			}
		}
	}

	allRecentTasks := h.listIssueRdTaskSummaries(ctx, wsUUID, nil, 30)
	runningTasks := make([]IssueRdTaskSummary, 0)
	recentRuns := make([]IssueRdTaskSummary, 0)
	for _, t := range allRecentTasks {
		if t.Status == "queued" || t.Status == "dispatched" || t.Status == "running" || t.Status == "waiting_local_directory" || t.Status == "deferred" {
			runningTasks = append(runningTasks, t)
		} else if len(recentRuns) < 12 {
			recentRuns = append(recentRuns, t)
		}
	}

	evRows, _ := h.DB.Query(ctx, `
		SELECT e.id, e.issue_id, i.number, i.project_id, e.gate_type, e.action, e.actor_name, e.source_system, e.note, e.created_at
		FROM issue_gate_event e
		JOIN issue i ON i.id = e.issue_id
		WHERE e.workspace_id = $1
		ORDER BY e.created_at DESC
		LIMIT 20
	`, wsUUID)
	recentEvents := make([]IssueGateEventDTO, 0)
	if evRows != nil {
		defer evRows.Close()
		for evRows.Next() {
			var eid, iid, pid pgtype.UUID
			var num int32
			var gtype, action, actor, src string
			var note pgtype.Text
			var created pgtype.Timestamptz
			if evRows.Scan(&eid, &iid, &num, &pid, &gtype, &action, &actor, &src, &note, &created) == nil {
				recentEvents = append(recentEvents, IssueGateEventDTO{
					ID:           uuidToString(eid),
					IssueID:      uuidToString(iid),
					IssueKey:     h.resolveDisplayIssueKey(ctx, iid, wsUUID, num, pid, wsPrefix),
					GateType:     gtype,
					Action:       action,
					ActorName:    actor,
					SourceSystem: src,
					Note:         textToPtr(note),
					CreatedAt:    timestampToString(created),
				})
			}
		}
	}

	setup := h.inspectMonitorPipelineSetup(ctx, wsUUID)

	var resp MonitorOverviewResponse
	resp.Summary.ActiveTasks = len(runningTasks)
	resp.Summary.PendingPlanGates = pendingPlanCount
	resp.Summary.PendingQaGates = pendingQaCount
	resp.Summary.InReviewIssues = inReviewCount
	resp.Summary.BlockedOrFailed = blockedCount
	resp.Summary.OnlineRuntimes = onlineRuntimes
	resp.Summary.TotalRuntimes = len(runtimes)
	resp.Projects = projects
	resp.Runtimes = runtimes
	resp.RunningTasks = runningTasks
	resp.GateQueue = gateQueue
	resp.PipelineIssues = pipelineIssues
	resp.RecentRuns = recentRuns
	resp.RecentEvents = recentEvents
	resp.PipelineSetup = setup

	writeJSON(w, http.StatusOK, resp)
}

func (h *Handler) inspectMonitorPipelineSetup(ctx context.Context, wsUUID pgtype.UUID) MonitorPipelineSetup {
	setup := MonitorPipelineSetup{BoundProjects: []string{}}
	if id, err := h.findRoleAgentID(ctx, wsUUID, rndAgentDevName); err == nil && id.Valid {
		s := uuidToString(id)
		setup.DevAgentID = &s
	}
	if id, err := h.findRoleAgentID(ctx, wsUUID, rndAgentReviewName); err == nil && id.Valid {
		s := uuidToString(id)
		setup.ReviewAgentID = &s
	}
	if id, err := h.findRoleAgentID(ctx, wsUUID, rndAgentQAName); err == nil && id.Valid {
		s := uuidToString(id)
		setup.QaAgentID = &s
	}
	var squadID pgtype.UUID
	if err := h.DB.QueryRow(ctx, `SELECT id FROM squad WHERE workspace_id = $1 AND archived_at IS NULL AND name = $2 LIMIT 1`, wsUUID, rndSquadName).Scan(&squadID); err == nil && squadID.Valid {
		s := uuidToString(squadID)
		setup.SquadID = &s
	}
	var wfID pgtype.UUID
	var wfName string
	if err := h.DB.QueryRow(ctx, `SELECT id, name FROM issue_workflow WHERE workspace_id = $1 AND name = $2 LIMIT 1`, wsUUID, rndWorkflowName).Scan(&wfID, &wfName); err == nil && wfID.Valid {
		s := uuidToString(wfID)
		setup.WorkflowID = &s
		setup.WorkflowName = &wfName
		rows, rErr := h.DB.Query(ctx, `SELECT COALESCE(pb.jira_project_key, p.title) FROM project p LEFT JOIN project_jira_binding pb ON pb.project_id = p.id WHERE p.workspace_id = $1 AND p.workflow_id = $2`, wsUUID, wfID)
		if rErr == nil {
			defer rows.Close()
			for rows.Next() {
				var label string
				if rows.Scan(&label) == nil {
					setup.BoundProjects = append(setup.BoundProjects, label)
				}
			}
		}
	}
	setup.Bootstrapped = setup.DevAgentID != nil && setup.ReviewAgentID != nil && setup.QaAgentID != nil && setup.WorkflowID != nil
	return setup
}

// BootstrapMonitorPipeline handles POST /api/monitor/pipeline-bootstrap.
// Creates optional reusable workflow presets (delivery | content) with configurable step gates & checklists
// without overwriting existing workflows or inserting dummy rows onto unrelated tasks.
func (h *Handler) BootstrapMonitorPipeline(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	member, ok := h.workspaceMember(w, r, workspaceID)
	if !ok {
		return
	}
	wsUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace_id")
	if !ok {
		return
	}
	var req struct {
		Preset         string `json:"preset"` // delivery | content
		BindUnassigned bool   `json:"bind_unassigned"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	preset := strings.ToLower(strings.TrimSpace(req.Preset))
	if preset == "" {
		preset = "delivery"
	}

	ctx := r.Context()

	var wfName, wfDesc string
	var steps []issueworkflow.Step
	if preset == "content" {
		wfName = "内容与文档审批流"
		wfDesc = "适用于文档撰写、方案评审与跨部门审批（支持在设置 → 工作流中自由调整门禁与核验项）"
		steps = []issueworkflow.Step{
			{StatusKey: "backlog"},
			{StatusKey: "todo"},
			{
				StatusKey:     "in_progress",
				Instructions:  "方案/提纲已确认，请撰写正式内容或产出文档后提交终审。",
				NextStatusKey: "in_review",
				RequireGate:   true,
				GateMode:      "before_enter",
				GateLabel:     "大纲与范围确认",
				NotifyHxim:    true,
			},
			{
				StatusKey:         "in_review",
				Instructions:      "请对照核验清单复核事实准确性、表达规范与附带资料后确认放行。",
				NextStatusKey:     "done",
				BackStatusKey:     "in_progress",
				RequireGate:       true,
				GateMode:          "before_leave",
				GateLabel:         "内容终审放行",
				NotifyHxim:        true,
				ChecklistTemplate: []string{"核心观点与事实数据已核对", "格式排版与受众表述完整", "必要参考材料或附件已齐备"},
			},
			{StatusKey: "blocked"},
			{StatusKey: "done"},
			{StatusKey: "cancelled"},
		}
	} else {
		wfName = rndWorkflowName
		wfDesc = "通用门禁交付工作流（执行前确认 -> 实施 -> 审核清单核验 -> 放行）"

		var runtimeID pgtype.UUID
		var runtimeMode string
		_ = h.DB.QueryRow(ctx, `
			SELECT id, runtime_mode FROM agent_runtime
			WHERE workspace_id = $1
			ORDER BY CASE WHEN status = 'online' THEN 0 ELSE 1 END,
			         CASE WHEN provider = 'claude' THEN 0 WHEN provider = 'codex' THEN 1 ELSE 2 END,
			         created_at ASC
			LIMIT 1
		`, wsUUID).Scan(&runtimeID, &runtimeMode)

		var devID, qaID pgtype.UUID
		if runtimeID.Valid {
			devID = h.ensurePipelineAgent(ctx, wsUUID, member.UserID, runtimeID, runtimeMode, rndAgentDevName,
				"负责方案确认后的具体实施、变更交付与自查",
				"你是执行交付 Agent。请遵循工作流步骤完成任务改动、核验产出并输出精简摘要。")
			_ = h.ensurePipelineAgent(ctx, wsUUID, member.UserID, runtimeID, runtimeMode, rndAgentReviewName,
				"负责质量审核、规范一致性与边界排查",
				"你是质量审核 Agent。重点核查关键逻辑、边界条件与风险，给出清晰的审阅结论。")
			qaID = h.ensurePipelineAgent(ctx, wsUUID, member.UserID, runtimeID, runtimeMode, rndAgentQAName,
				"负责核验标准复查、验证证据归集与门禁送审",
				"你是质量核验 Agent。对照验收标准与核验清单完成验证，并推送确认门禁卡片等待放行。")
		}
		inProgressHandler := issueworkflow.Handler{Type: "none"}
		if devID.Valid {
			inProgressHandler = issueworkflow.Handler{Type: "agent", ID: uuidToString(devID)}
		}
		inReviewHandler := issueworkflow.Handler{Type: "none"}
		if qaID.Valid {
			inReviewHandler = issueworkflow.Handler{Type: "agent", ID: uuidToString(qaID)}
		}
		steps = []issueworkflow.Step{
			{StatusKey: "backlog"},
			{StatusKey: "todo"},
			{
				StatusKey:     "in_progress",
				Handler:       inProgressHandler,
				Instructions:  "执行前门禁已通过，请按确认方案实施交付并提交核验。",
				NextStatusKey: "in_review",
				RequireGate:   true,
				GateMode:      "before_enter",
				GateLabel:     "执行方案确认",
				NotifyHxim:    true,
			},
			{
				StatusKey:         "in_review",
				Handler:           inReviewHandler,
				Instructions:      "请对照核验清单检查交付物与验证结论，准备确认放行。",
				NextStatusKey:     "done",
				BackStatusKey:     "in_progress",
				RequireGate:       true,
				GateMode:          "before_leave",
				GateLabel:         "交付与验收放行",
				NotifyHxim:        true,
				ChecklistTemplate: []string{"执行前方案/目标范围已确认", "核心改动与边界自查通过", "交付产物或验证截图已归集"},
			},
			{StatusKey: "blocked"},
			{StatusKey: "done"},
			{StatusKey: "cancelled"},
		}
	}

	rawSteps, _ := issueworkflow.EncodeSteps(steps)
	var wfID pgtype.UUID
	wfErr := h.DB.QueryRow(ctx, `SELECT id FROM issue_workflow WHERE workspace_id = $1 AND name = $2 LIMIT 1`, wsUUID, wfName).Scan(&wfID)
	if errors.Is(wfErr, pgx.ErrNoRows) {
		wfRow, cErr := h.Queries.CreateIssueWorkflow(ctx, db.CreateIssueWorkflowParams{
			WorkspaceID:      wsUUID,
			Name:             wfName,
			Description:      wfDesc,
			InitialStatusKey: "todo",
			Steps:            rawSteps,
			OwnerID:          member.UserID,
		})
		if cErr == nil {
			wfID = wfRow.ID
		}
	} else if wfErr == nil && wfID.Valid {
		_, _ = h.DB.Exec(ctx, `UPDATE issue_workflow SET description = $2, steps = $3, updated_at = NOW() WHERE id = $1`, wfID, wfDesc, rawSteps)
	}

	if wfID.Valid && req.BindUnassigned {
		_, _ = h.DB.Exec(ctx, `
			UPDATE project
			SET workflow_id = $2, updated_at = NOW()
			WHERE workspace_id = $1 AND archived_at IS NULL AND workflow_id IS NULL
		`, wsUUID, wfID)
	}
	if wfID.Valid {
		h.publishIssueWorkflowChanged(workspaceID, member, "updated")
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":             true,
		"workflow_id":    uuidToPtr(wfID),
		"workflow_name":  wfName,
		"preset":         preset,
		"pipeline_setup": h.inspectMonitorPipelineSetup(ctx, wsUUID),
	})
}

// CreateCiTriageIssue handles POST /api/monitor/ci-triage.
// Creates a Bug issue from CI/build failure logs with automatic read-only pre-diagnosis
// and pushes a triage + enter-dev gate card to HXIM.
func (h *Handler) CreateCiTriageIssue(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	member, ok := h.workspaceMember(w, r, workspaceID)
	if !ok {
		return
	}
	wsUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace_id")
	if !ok {
		return
	}
	var req struct {
		ProjectKey string `json:"project_key"`
		Title      string `json:"title"`
		LogTail    string `json:"log_tail"`
		Branch     string `json:"branch"`
		Command    string `json:"command"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	title := strings.TrimSpace(req.Title)
	if title == "" {
		title = "[CI 预诊] 构建/测试失败待排查"
	}
	logTail := strings.TrimSpace(req.LogTail)
	if logTail == "" {
		logTail = "FAIL src/app/regression.spec.ts\nAssertionError: expected HTTP 200 after transition guard, received 409"
	}
	projKey := strings.ToUpper(strings.TrimSpace(req.ProjectKey))
	if projKey == "" {
		projKey = "HXIM"
	}

	var projUUID pgtype.UUID
	_ = h.DB.QueryRow(r.Context(), `
		SELECT p.id FROM project p
		LEFT JOIN project_jira_binding pb ON pb.project_id = p.id
		WHERE p.workspace_id = $1 AND p.archived_at IS NULL
		  AND (UPPER(COALESCE(pb.jira_project_key, '')) = $2 OR UPPER(p.title) = $2)
		ORDER BY p.created_at ASC LIMIT 1
	`, wsUUID, projKey).Scan(&projUUID)
	if !projUUID.Valid {
		_ = h.DB.QueryRow(r.Context(), `SELECT id FROM project WHERE workspace_id = $1 AND archived_at IS NULL ORDER BY created_at ASC LIMIT 1`, wsUUID).Scan(&projUUID)
	}

	desc := fmt.Sprintf("## CI 失败上下文\n- 项目：`%s`\n- 分支：`%s`\n- 失败命令：`%s`\n\n### 末尾报错日志\n```\n%s\n```",
		projKey,
		func() string {
			if strings.TrimSpace(req.Branch) != "" {
				return strings.TrimSpace(req.Branch)
			}
			return "main"
		}(),
		func() string {
			if strings.TrimSpace(req.Command) != "" {
				return strings.TrimSpace(req.Command)
			}
			return "pnpm test"
		}(),
		trimRunesWithEllipsis(logTail, 1200),
	)

	devAgentID, _ := h.findRoleAgentID(r.Context(), wsUUID, rndAgentDevName)
	var assigneeType pgtype.Text
	if devAgentID.Valid {
		assigneeType = pgtype.Text{String: "agent", Valid: true}
	}

	prefix := h.getIssuePrefix(r.Context(), wsUUID)
	createdRes, err := h.IssueService.Create(r.Context(), service.IssueCreateParams{
		WorkspaceID:  wsUUID,
		Title:        title,
		Description:  pgtype.Text{String: desc, Valid: true},
		Status:       "todo",
		Priority:     "high",
		ProjectID:    projUUID,
		CreatorType:  "member",
		CreatorID:    member.UserID,
		AssigneeType: assigneeType,
		AssigneeID:   devAgentID,
	}, service.IssueCreateOpts{
		ActorID: uuidToString(member.UserID),
		BroadcastPayload: func(issue db.Issue, _ []db.Attachment, labels []db.IssueLabel) map[string]any {
			payload := issueToResponse(issue, prefix)
			h.fillStatusCategory(r.Context(), wsUUID, projectaccess.Hidden{}, &payload)
			labelResponses := labelsToResponse(labels)
			payload.Labels = &labelResponses
			return map[string]any{"issue": publicBlockerResponse(payload)}
		},
	})
	if err != nil {
		slog.Warn("ci triage create issue failed", "error", err)
		writeError(w, http.StatusInternalServerError, "failed to create CI triage issue")
		return
	}

	issue := createdRes.Issue
	issueKey := h.resolveDisplayIssueKey(r.Context(), issue.ID, wsUUID, issue.Number, issue.ProjectID, prefix)
	if strings.HasPrefix(issueKey, projKey+"-") {
		_, _ = h.DB.Exec(r.Context(), `
			INSERT INTO issue_jira_binding (issue_id, workspace_id, jira_issue_id, jira_issue_key, jira_issue_type, synced_at)
			VALUES ($1, $2, $3, $4, 'BUG', NOW())
			ON CONFLICT DO NOTHING
		`, issue.ID, wsUUID, "ci-"+uuidToString(issue.ID), issueKey)
	}

	diagSummary := fmt.Sprintf("【只读预诊结论】检测到命令失败。\n1. 异常特征：%s\n2. 建议修复分支：%s\n3. 确认【进入开发】后将自动唤醒 %s 修复并重跑测试验证。",
		trimRunesWithEllipsis(logTail, 180),
		defaultWorktreeBranch(issueKey),
		rndAgentDevName,
	)
	checks, _ := json.Marshal([]QaCheckItem{
		{Key: "ci_command", Label: "CI 构建 / 测试门", Status: "failed", Detail: trimRunesWithEllipsis(logTail, 120)},
		{Key: "plan_gate", Label: "执行前确认", Status: "pending", Detail: "已产出只读预诊方案，待人工确认后进入修复"},
	})
	_, _ = h.DB.Exec(r.Context(), `
		INSERT INTO issue_rd_state (
			issue_id, workspace_id, pipeline_stage, plan_gate_enabled, plan_gate_status,
			plan_summary, qa_checks_json, worktree_branch, last_error_summary
		) VALUES ($1, $2, 'awaiting_dev_gate', TRUE, 'pending_approval', $3, $4, $5, $6)
		ON CONFLICT (issue_id) DO UPDATE SET
			pipeline_stage = 'awaiting_dev_gate',
			plan_gate_status = 'pending_approval',
			plan_summary = EXCLUDED.plan_summary,
			qa_checks_json = EXCLUDED.qa_checks_json,
			last_error_summary = EXCLUDED.last_error_summary,
			updated_at = NOW()
	`, issue.ID, wsUUID, diagSummary, checks, defaultWorktreeBranch(issueKey), trimRunesWithEllipsis(logTail, 400))

	actorName := h.actorDisplayNameForRequest(r, "")
	h.appendIssueGateEvent(r.Context(), wsUUID, issue.ID, "ci_triage", "ci_triage", actorName, "ci", title, map[string]string{
		"branch": req.Branch,
	})

	state, _ := h.fetchIssueRdStateDTO(r.Context(), issue, prefix)
	h.notifyHximGateCard(r.Context(), issue, &state, "ci_triage", "", "", "")
	h.broadcastRdStateChange(issue, state)

	writeJSON(w, http.StatusCreated, map[string]any{"ok": true, "state": state})
}

func (h *Handler) ensurePipelineAgent(ctx context.Context, wsUUID, ownerID, runtimeID pgtype.UUID, runtimeMode, name, desc, instructions string) pgtype.UUID {
	if existing, err := h.findRoleAgentID(ctx, wsUUID, name); err == nil && existing.Valid {
		return existing
	}
	created, err := h.Queries.CreateAgent(ctx, db.CreateAgentParams{
		WorkspaceID:              wsUUID,
		Name:                     name,
		Description:              desc,
		RuntimeMode:              runtimeMode,
		RuntimeConfig:            []byte("{}"),
		RuntimeID:                runtimeID,
		Visibility:               "workspace",
		MaxConcurrentTasks:       2,
		OwnerID:                  ownerID,
		Instructions:             instructions,
		CustomEnv:                []byte("{}"),
		CustomArgs:               []byte("[]"),
		ConversationStarters:     []byte("[]"),
		PermissionMode:           "public_to",
	})
	if err != nil {
		slog.Warn("ensure pipeline agent failed", "name", name, "error", err)
		return pgtype.UUID{}
	}
	return created.ID
}

func (h *Handler) findRoleAgentID(ctx context.Context, wsUUID pgtype.UUID, exactName string) (pgtype.UUID, error) {
	var id pgtype.UUID
	err := h.DB.QueryRow(ctx, `
		SELECT id FROM agent
		WHERE workspace_id = $1 AND archived_at IS NULL AND LOWER(name) = LOWER($2)
		ORDER BY created_at ASC LIMIT 1
	`, wsUUID, exactName).Scan(&id)
	return id, err
}

func (h *Handler) postSystemCommentOnIssue(r *http.Request, issue db.Issue, content string) error {
	actorType, actorID := h.resolveActor(r, requestUserID(r), uuidToString(issue.WorkspaceID))
	aid := parseUUID(actorID)
	if !aid.Valid {
		actorType = issue.CreatorType
		aid = issue.CreatorID
	}
	created, err := h.Queries.CreateComment(r.Context(), db.CreateCommentParams{
		IssueID:     issue.ID,
		WorkspaceID: issue.WorkspaceID,
		AuthorType:  actorType,
		AuthorID:    aid,
		Content:     content,
		Type:        "comment",
	})
	if err == nil {
		comment := created.Comment()
		h.publish(protocol.EventCommentCreated, uuidToString(issue.WorkspaceID), actorType, uuidToString(aid), map[string]any{
			"issue_id": uuidToString(issue.ID),
			"comment":  commentToResponse(comment, nil, nil),
		})
	}
	return err
}

func (h *Handler) applyGateIssueTransition(r *http.Request, prev db.Issue, targetStatus string, assigneeAgentID pgtype.UUID, handoffNote string, enqueueRun bool) (db.Issue, error) {
	ctx := r.Context()
	params := db.UpdateIssueParams{
		SourceTaskID:  h.wakeupSourceTaskID(r),
		ID:            prev.ID,
		Status:        pgtype.Text{String: targetStatus, Valid: true},
		AssigneeType:  prev.AssigneeType,
		AssigneeID:    prev.AssigneeID,
		StartDate:     prev.StartDate,
		DueDate:       prev.DueDate,
		ParentIssueID: prev.ParentIssueID,
		ProjectID:     prev.ProjectID,
		Stage:         prev.Stage,
	}
	if assigneeAgentID.Valid {
		params.AssigneeType = pgtype.Text{String: "agent", Valid: true}
		params.AssigneeID = assigneeAgentID
	}
	rawFields := map[string]json.RawMessage{
		"status": json.RawMessage(`"` + targetStatus + `"`),
	}
	if params.AssigneeID.Valid {
		rawFields["assignee_type"] = json.RawMessage(`"agent"`)
		rawFields["assignee_id"] = json.RawMessage(`"` + uuidToString(params.AssigneeID) + `"`)
	}
	issue, _, err := h.updateIssueWithStatusGuard(ctx, prev.WorkspaceID, targetStatus, params, rawFields, assigneeAgentID.Valid)
	if err != nil {
		return prev, err
	}

	wsID := uuidToString(issue.WorkspaceID)
	actorType, actorID := h.resolveActor(r, requestUserID(r), wsID)
	prefix := h.getIssuePrefix(ctx, issue.WorkspaceID)
	resp := issueToResponse(issue, prefix)
	h.fillStatusCategory(ctx, issue.WorkspaceID, projectaccess.Hidden{}, &resp)
	h.publish(protocol.EventIssueUpdated, wsID, actorType, actorID, map[string]any{
		"issue":          resp,
		"status_changed": prev.Status != issue.Status,
		"prev_status":    prev.Status,
	})

	if enqueueRun && issue.AssigneeType.Valid && issue.AssigneeType.String == "agent" && issue.AssigneeID.Valid {
		_, _ = h.TaskService.EnqueueTaskForIssueWithHandoff(ctx, issue, handoffNote, memberActorUserID(actorType, actorID))
	}
	if !shouldSkipJiraSyncOutbound(r) {
		h.syncIssueToJiraAsync(issue, nil)
	}
	return issue, nil
}

func (h *Handler) broadcastRdStateChange(issue db.Issue, state IssueRdStateDTO) {
	wsID := uuidToString(issue.WorkspaceID)
	prefix := h.getIssuePrefix(context.Background(), issue.WorkspaceID)
	resp := issueToResponse(issue, prefix)
	h.fillStatusCategory(context.Background(), issue.WorkspaceID, projectaccess.Hidden{}, &resp)
	h.publish(protocol.EventIssueUpdated, wsID, "member", "", map[string]any{
		"issue":    resp,
		"rd_state": state,
	})
}

func (h *Handler) autoArmBeforeEnterGate(ctx context.Context, issue db.Issue, steps []issueworkflow.Step, step issueworkflow.Step, targetStatus, label string) {
	wsPrefix := h.getIssuePrefix(ctx, issue.WorkspaceID)
	_ = h.ensureIssueRdRow(ctx, issue, wsPrefix)
	issueKey := h.resolveDisplayIssueKey(ctx, issue.ID, issue.WorkspaceID, issue.Number, issue.ProjectID, wsPrefix)
	summary := fmt.Sprintf("1. 任务【%s · %s】请求流转至「%s」阶段\n2. 已触发工作流前置门禁【%s】\n3. 确认放行后将按工作流配置自动进入执行", issueKey, issue.Title, targetStatus, label)
	_, _ = h.DB.Exec(ctx, `
		UPDATE issue_rd_state
		SET plan_gate_enabled = TRUE,
			plan_gate_status = 'pending_approval',
			pipeline_stage = 'awaiting_dev_gate',
			plan_summary = CASE WHEN COALESCE(plan_summary, '') = '' THEN $2 ELSE plan_summary END,
			gate_label = $3,
			workflow_step_key = $4,
			custom_gate_active = TRUE,
			updated_at = NOW()
		WHERE issue_id = $1
	`, issue.ID, summary, label, targetStatus)
	h.appendIssueGateEvent(ctx, issue.WorkspaceID, issue.ID, "plan_gate", "submit_plan", "工作流引擎", "workflow", summary, map[string]any{
		"gate_label": label,
		"step_key":   targetStatus,
	})
	if state, err := h.fetchIssueRdStateDTO(ctx, issue, wsPrefix); err == nil {
		state.WorkflowHasGates = workflowHasAnyGateOrChecklist(steps)
		state.WorkflowSteps = steps
		if step.NotifyHxim {
			h.notifyHximGateCard(ctx, issue, &state, "plan_gate_pending", "", "", "")
		}
		h.broadcastRdStateChange(issue, state)
	}
}

func (h *Handler) autoArmBeforeLeaveGate(ctx context.Context, issue db.Issue, steps []issueworkflow.Step, step issueworkflow.Step, label string) {
	wsPrefix := h.getIssuePrefix(ctx, issue.WorkspaceID)
	_ = h.ensureIssueRdRow(ctx, issue, wsPrefix)
	curState, err := h.fetchIssueRdStateDTO(ctx, issue, wsPrefix)
	if err != nil {
		return
	}
	checks, allPass := h.buildQaChecksFromIssue(ctx, issue, curState, nil, false, false)
	checksRaw, _ := json.Marshal(checks)
	qaGate := "pending_verification"
	if allPass {
		qaGate = "ready_for_release"
	}
	summary := fmt.Sprintf("任务【%s】请求离开「%s」阶段，触发工作流门禁【%s】核验放行。", curState.IssueKey, step.StatusKey, label)
	_, _ = h.DB.Exec(ctx, `
		UPDATE issue_rd_state
		SET qa_gate_enabled = TRUE,
			qa_gate_status = $2,
			pipeline_stage = 'awaiting_qa_gate',
			qa_summary = CASE WHEN COALESCE(qa_summary, '') = '' THEN $3 ELSE qa_summary END,
			qa_checks_json = $4,
			gate_label = $5,
			workflow_step_key = $6,
			custom_gate_active = TRUE,
			updated_at = NOW()
		WHERE issue_id = $1
	`, issue.ID, qaGate, summary, checksRaw, label, step.StatusKey)
	h.appendIssueGateEvent(ctx, issue.WorkspaceID, issue.ID, "qa_gate", "run_qa", "工作流引擎", "workflow", summary, map[string]any{
		"gate_label": label,
		"step_key":   step.StatusKey,
	})
	if state, reloadErr := h.fetchIssueRdStateDTO(ctx, issue, wsPrefix); reloadErr == nil {
		state.WorkflowHasGates = workflowHasAnyGateOrChecklist(steps)
		state.WorkflowSteps = steps
		if step.NotifyHxim {
			h.notifyHximGateCard(ctx, issue, &state, "qa_gate_ready", "", "", "")
		}
		h.broadcastRdStateChange(issue, state)
	}
}

// enforceIssueRdStatusGate checks both configured IssueWorkflow step gates and explicit per-issue gate state.
func (h *Handler) enforceIssueRdStatusGate(w http.ResponseWriter, ctx context.Context, prev db.Issue, targetStatus string) bool {
	if targetStatus == "" || targetStatus == prev.Status {
		return true
	}

	var planEnabled, qaEnabled bool
	var planStatus, qaStatus string
	var workflowStepKey, gateLabel pgtype.Text
	hasRow := h.DB.QueryRow(ctx, `
		SELECT plan_gate_enabled, plan_gate_status, qa_gate_enabled, qa_gate_status, workflow_step_key, gate_label
		FROM issue_rd_state
		WHERE issue_id = $1
	`, prev.ID).Scan(&planEnabled, &planStatus, &qaEnabled, &qaStatus, &workflowStepKey, &gateLabel) == nil

	// 1. Native IssueWorkflow step gate rules configured bottom-up by workspace admins.
	steps := h.resolveIssueWorkflowSteps(ctx, prev)
	if len(steps) > 0 && targetStatus != "blocked" && targetStatus != "cancelled" {
		if targetStep, ok := findWorkflowStep(steps, targetStatus); ok && targetStep.RequireGate {
			mode := strings.TrimSpace(targetStep.GateMode)
			if mode == "" || mode == "before_enter" {
				approved := hasRow && ((planStatus == "approved" && (workflowStepKey.String == targetStatus || workflowStepKey.String == "" || targetStatus == "in_progress")) ||
					(qaStatus == "approved" && (workflowStepKey.String == targetStatus || targetStatus == "done")))
				if !approved {
					label := strings.TrimSpace(targetStep.GateLabel)
					if label == "" {
						label = "进入前确认"
					}
					if !hasRow || planStatus == "none" {
						h.autoArmBeforeEnterGate(ctx, prev, steps, targetStep, targetStatus, label)
					}
					writeErrorCode(w, http.StatusConflict, codePlanGateNeeded, fmt.Sprintf("已触发【%s】门禁，请在工单顶部确认栏或 HXIM 群聊批复放行后进入「%s」", label, targetStatus))
					return false
				}
			}
		}
		if prevStep, ok := findWorkflowStep(steps, prev.Status); ok && prevStep.RequireGate && prevStep.GateMode == "before_leave" {
			// Backward move to BackStatusKey or todo/backlog skips forward-leave gate so users/agents can always revise.
			isBackward := (prevStep.BackStatusKey != "" && targetStatus == prevStep.BackStatusKey) || targetStatus == "todo" || targetStatus == "backlog"
			if !isBackward {
				approved := hasRow && ((qaStatus == "approved") || (workflowStepKey.String == prev.Status && planStatus == "approved"))
				if !approved {
					label := strings.TrimSpace(prevStep.GateLabel)
					if label == "" {
						label = "离开前确认"
					}
					if !hasRow || qaStatus == "none" {
						h.autoArmBeforeLeaveGate(ctx, prev, steps, prevStep, label)
					}
					writeErrorCode(w, http.StatusConflict, codeQaGateNeeded, fmt.Sprintf("已触发【%s】门禁，请在工单顶部确认栏或 HXIM 群聊核验放行后再推进", label))
					return false
				}
			}
		}
	}

	// 2. Explicit per-issue armed gate enforcement (preserves manual/issue-level gates).
	if !hasRow {
		return true
	}
	if targetStatus == "in_progress" && planEnabled && (planStatus == "drafting" || planStatus == "pending_approval" || planStatus == "rejected") {
		label := "执行前确认"
		if gateLabel.Valid && strings.TrimSpace(gateLabel.String) != "" {
			label = strings.TrimSpace(gateLabel.String)
		}
		writeErrorCode(w, http.StatusConflict, codePlanGateNeeded, fmt.Sprintf("需先通过【%s】门禁确认，方可推进至进行中", label))
		return false
	}
	if targetStatus == "done" && qaEnabled && qaStatus != "approved" && (planStatus != "none" || qaStatus != "none") {
		label := "最终放行确认"
		if gateLabel.Valid && strings.TrimSpace(gateLabel.String) != "" {
			label = strings.TrimSpace(gateLabel.String)
		}
		writeErrorCode(w, http.StatusConflict, codeQaGateNeeded, fmt.Sprintf("需先通过【%s】门禁放行，方可标记完成", label))
		return false
	}
	return true
}

// syncIssueRdStateOnStatusTransition keeps workflow gate state aligned when moving between board columns.
func (h *Handler) syncIssueRdStateOnStatusTransition(ctx context.Context, prev, curr db.Issue, actorName string) {
	if prev.Status == curr.Status {
		return
	}
	steps := h.resolveIssueWorkflowSteps(ctx, curr)
	currStep, hasStep := findWorkflowStep(steps, curr.Status)
	wsPrefix := h.getIssuePrefix(ctx, curr.WorkspaceID)

	var exists bool
	_ = h.DB.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM issue_rd_state WHERE issue_id = $1)`, curr.ID).Scan(&exists)

	// Automatically materialize gate state when entering a gated step (before_leave) or checklist step.
	if !exists && hasStep && (currStep.RequireGate || len(currStep.ChecklistTemplate) > 0) {
		_ = h.ensureIssueRdRow(ctx, curr, wsPrefix)
		exists = true
	}
	if !exists {
		return
	}

	if hasStep && (currStep.RequireGate || len(currStep.ChecklistTemplate) > 0) && currStep.GateMode == "before_leave" {
		curState, err := h.fetchIssueRdStateDTO(ctx, curr, wsPrefix)
		if err == nil {
			checks, allPass := h.buildQaChecksFromIssue(ctx, curr, curState, nil, false, false)
			checksRaw, _ := json.Marshal(checks)
			qaGate := "pending_verification"
			if allPass {
				qaGate = "ready_for_release"
			}
			label := strings.TrimSpace(currStep.GateLabel)
			if label == "" {
				label = "阶段确认门禁"
			}
			_, _ = h.DB.Exec(ctx, `
				UPDATE issue_rd_state
				SET pipeline_stage = 'awaiting_qa_gate',
					qa_gate_enabled = TRUE,
					qa_gate_status = CASE WHEN qa_gate_status = 'approved' THEN 'approved' ELSE $2 END,
					qa_checks_json = $3,
					gate_label = $4,
					workflow_step_key = $5,
					custom_gate_active = TRUE,
					updated_at = NOW()
				WHERE issue_id = $1
			`, curr.ID, qaGate, checksRaw, label, curr.Status)
			if currStep.NotifyHxim {
				if updatedState, sErr := h.fetchIssueRdStateDTO(ctx, curr, wsPrefix); sErr == nil {
					h.notifyHximGateCard(ctx, curr, &updatedState, "qa_gate_ready", "", "", actorName)
				}
			}
		}
		return
	}

	switch curr.Status {
	case "in_progress":
		_, _ = h.DB.Exec(ctx, `UPDATE issue_rd_state SET pipeline_stage = 'developing', updated_at = NOW() WHERE issue_id = $1`, curr.ID)
	case "in_review":
		curState, err := h.fetchIssueRdStateDTO(ctx, curr, wsPrefix)
		if err == nil {
			checks, allPass := h.buildQaChecksFromIssue(ctx, curr, curState, nil, false, false)
			checksRaw, _ := json.Marshal(checks)
			qaGate := "pending_verification"
			if allPass {
				qaGate = "ready_for_release"
			}
			_, _ = h.DB.Exec(ctx, `
				UPDATE issue_rd_state
				SET pipeline_stage = 'awaiting_qa_gate',
					qa_gate_status = CASE WHEN qa_gate_status = 'approved' THEN 'approved' ELSE $2 END,
					qa_checks_json = $3,
					updated_at = NOW()
				WHERE issue_id = $1
			`, curr.ID, qaGate, checksRaw)
		}
	case "done":
		_, _ = h.DB.Exec(ctx, `UPDATE issue_rd_state SET pipeline_stage = 'released', updated_at = NOW() WHERE issue_id = $1`, curr.ID)
	case "blocked":
		_, _ = h.DB.Exec(ctx, `UPDATE issue_rd_state SET pipeline_stage = 'failed', updated_at = NOW() WHERE issue_id = $1`, curr.ID)
	}
	_ = actorName
}

func (h *Handler) notifyHximGateCard(ctx context.Context, issue db.Issue, state *IssueRdStateDTO, event, gateType, decision, actorName string) {
	if state == nil {
		return
	}
	h.deliverWorkflowGateCardToHxim(ctx, issue, state, event, gateType, decision, actorName)
}

func textPtrValue(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}
