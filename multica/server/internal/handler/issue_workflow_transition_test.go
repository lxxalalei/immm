package handler

import (
	"net/http"
	"testing"

	"github.com/multica-ai/multica/server/internal/testutil"
)

func TestWorkflowManualExecutionAndTransitionGuards(t *testing.T) {
	seedTestCatalog(t)
	rtID := dbfx.Runtime(t, "workflow-transition-rt")
	agentID := dbfx.Agent(t, "workflow-transition-agent", rtID)

	wf := createTestWorkflow(t, "Task Flow "+workflowTestSuffix(), "in_progress", "in_review")
	projectID := createWorkflowTestProject(t, "Task Flow Project")
	setProjectWorkflow(t, projectID, map[string]any{"workflow_id": wf.ID}).Want(http.StatusOK)

	// todo: manual execution + allowed only to in_progress / blocked
	setWorkflowHandoff(t, wf.ID, "todo", map[string]any{
		"handler":           map[string]any{"type": "none"},
		"execution_mode":    "manual",
		"next_status_key":   "in_progress",
		"allowed_next_keys": []string{"in_progress", "blocked"},
	}).Want(http.StatusOK)
	// in_review: human-only transition so AI agents cannot self-approve to done
	setWorkflowHandoff(t, wf.ID, "in_review", map[string]any{
		"handler":               map[string]any{"type": "none"},
		"human_only_transition": true,
		"next_status_key":       "done",
		"back_status_key":       "in_progress",
		"allowed_next_keys":     []string{"done", "in_progress"},
	}).Want(http.StatusOK)

	var created CreateIssueResponse
	testutil.Call(t, testHandler.CreateIssue, newRequest(http.MethodPost, "/api/issues?workspace_id="+testWorkspaceID, map[string]any{
		"title":         "Decoupled manual todo issue",
		"project_id":    projectID,
		"status":        "todo",
		"assignee_type": "agent",
		"assignee_id":   agentID,
	})).Want(http.StatusCreated).JSON(&created)

	tasksAfterCreate, err := testHandler.Queries.ListTasksByIssue(t.Context(), parseUUID(created.ID))
	if err != nil {
		t.Fatalf("ListTasksByIssue: %v", err)
	}
	if len(tasksAfterCreate) != 0 {
		t.Fatalf("manual todo step must not auto-enqueue run on create, got %d task(s)", len(tasksAfterCreate))
	}

	// Jumping directly from todo -> done violates allowed_next_keys.
	res := updateIssueForTest(t, created.ID, map[string]any{"status": "done"}).Want(http.StatusBadRequest)
	var errPayload map[string]any
	res.JSON(&errPayload)
	if errPayload["code"] != "workflow_transition_not_allowed" {
		t.Fatalf("expected workflow_transition_not_allowed, got %v", errPayload)
	}

	// Advancing from manual todo -> auto in_progress triggers the already-assigned agent run.
	updateIssueForTest(t, created.ID, map[string]any{"status": "in_progress"}).Want(http.StatusOK)
	tasksAfterPromote, err := testHandler.Queries.ListTasksByIssue(t.Context(), parseUUID(created.ID))
	if err != nil {
		t.Fatalf("ListTasksByIssue after promote: %v", err)
	}
	if len(tasksAfterPromote) != 1 {
		t.Fatalf("promoting manual todo -> auto in_progress should enqueue 1 run, got %d", len(tasksAfterPromote))
	}

	// Moving into blocked records blocked_from_status in metadata; leaving clears it.
	var blocked IssueResponse
	updateIssueForTest(t, created.ID, map[string]any{"status": "blocked"}).Want(http.StatusOK).JSON(&blocked)
	if blocked.Metadata["blocked_from_status"] != "in_progress" {
		t.Fatalf("expected metadata.blocked_from_status=in_progress, got %#v", blocked.Metadata)
	}
	var resumed IssueResponse
	updateIssueForTest(t, created.ID, map[string]any{"status": "in_progress"}).Want(http.StatusOK).JSON(&resumed)
	if _, stillSet := resumed.Metadata["blocked_from_status"]; stillSet {
		t.Fatalf("expected metadata.blocked_from_status cleared after unblocking, got %#v", resumed.Metadata)
	}

	// Move to human-only in_review step, then verify agent request is blocked with 403 while human succeeds.
	updateIssueForTest(t, created.ID, map[string]any{"status": "in_review"}).Want(http.StatusOK)
	agentReq := newRequest(http.MethodPatch, "/api/issues/"+created.ID+"?workspace_id="+testWorkspaceID, map[string]any{
		"status": "done",
	})
	agentReq.Header.Set("X-Agent-ID", agentID)
	agentReq.Header.Set("X-Task-ID", uuidToString(tasksAfterPromote[0].ID))
	var agentErr map[string]any
	testutil.Call(t, testHandler.UpdateIssue, withURLParam(agentReq, "id", created.ID)).Want(http.StatusForbidden).JSON(&agentErr)
	if agentErr["code"] != "workflow_human_only_transition" {
		t.Fatalf("expected workflow_human_only_transition, got %v", agentErr)
	}

	updateIssueForTest(t, created.ID, map[string]any{"status": "done"}).Want(http.StatusOK)
}

func TestIssueTaskTypePersistence(t *testing.T) {
	var created IssueResponse
	testutil.Call(t, testHandler.CreateIssue, newRequest(http.MethodPost, "/api/issues?workspace_id="+testWorkspaceID, map[string]any{
		"title":     "Requirement issue",
		"task_type": "requirement",
	})).Want(http.StatusCreated).JSON(&created)
	if created.Metadata["task_type"] != "requirement" {
		t.Fatalf("expected metadata.task_type=requirement on create, got %#v", created.Metadata)
	}

	var updated IssueResponse
	updateIssueForTest(t, created.ID, map[string]any{"task_type": "bug"}).Want(http.StatusOK).JSON(&updated)
	if updated.Metadata["task_type"] != "bug" {
		t.Fatalf("expected metadata.task_type=bug on update, got %#v", updated.Metadata)
	}

	// Clearing task_type removes metadata.task_type cleanly.
	var cleared IssueResponse
	updateIssueForTest(t, created.ID, map[string]any{"task_type": ""}).Want(http.StatusOK).JSON(&cleared)
	if _, ok := cleared.Metadata["task_type"]; ok {
		t.Fatalf("expected metadata.task_type cleared, got %#v", cleared.Metadata)
	}

	// Invalid task_type returns 400.
	updateIssueForTest(t, created.ID, map[string]any{"task_type": "invalid_type"}).Want(http.StatusBadRequest)
}
