package handler

import (
	"net/http"
	"slices"
	"testing"

	"github.com/multica-ai/multica/server/internal/testutil"
)

func TestRndLoopTokenGatesAndEnforcement(t *testing.T) {
	issueID := dbfx.Issue(t, "R&D Token Gate lifecycle issue", testutil.Cols{
		"status": "todo",
	})

	// 1. Submit plan gate -> pending_approval
	var submitResp struct {
		OK    bool            `json:"ok"`
		State IssueRdStateDTO `json:"state"`
	}
	testutil.Call(t, testHandler.SubmitPlanGate, withURLParam(
		newRequest(http.MethodPost, "/api/issues/"+issueID+"/gates/plan/submit", map[string]any{
			"plan_summary":    "1. Refactor auth guard\n2. Add regression test",
			"plan_files":      []string{"server/internal/handler/rnd_loop.go"},
			"worktree_branch": "feat/HXIM-test-gate",
			"notify_hxim":     false,
		}),
		"id", issueID,
	)).Want(http.StatusOK).JSON(&submitResp)

	if submitResp.State.PlanGateStatus != "pending_approval" || submitResp.State.PipelineStage != "awaiting_dev_gate" {
		t.Fatalf("unexpected state after plan submit: gate=%q stage=%q", submitResp.State.PlanGateStatus, submitResp.State.PipelineStage)
	}

	// 2. Direct Kanban/API move to in_progress MUST be blocked with 409 plan_gate_required
	var errBody map[string]any
	testutil.Call(t, testHandler.UpdateIssue, withURLParam(
		newRequest(http.MethodPut, "/api/issues/"+issueID, map[string]any{"status": "in_progress"}),
		"id", issueID,
	)).Want(http.StatusConflict).JSON(&errBody)
	if errBody["code"] != codePlanGateNeeded {
		t.Fatalf("expected error code %q, got %v", codePlanGateNeeded, errBody["code"])
	}

	// 3. Approve from HXIM -> advances to in_progress & developing
	const planApprover = "HXIM Reviewer"
	var planApproveResp struct {
		OK    bool            `json:"ok"`
		State IssueRdStateDTO `json:"state"`
	}
	testutil.Call(t, testHandler.DecidePlanGate, withURLParam(
		newRequest(http.MethodPost, "/api/issues/"+issueID+"/gates/plan/decide", map[string]any{
			"decision":      "approved",
			"actor_name":    planApprover,
			"source_system": "hxim",
		}),
		"id", issueID,
	)).Want(http.StatusOK).JSON(&planApproveResp)

	if planApproveResp.State.PlanGateStatus != "approved" || planApproveResp.State.IssueStatus != "in_progress" || planApproveResp.State.PipelineStage != "developing" {
		t.Fatalf("unexpected state after plan approve: %+v", planApproveResp.State)
	}

	// 3b. Direct move from developing straight to done (before running QA) MUST be blocked with 409 qa_gate_required
	var earlyDoneErr map[string]any
	testutil.Call(t, testHandler.UpdateIssue, withURLParam(
		newRequest(http.MethodPut, "/api/issues/"+issueID, map[string]any{"status": "done"}),
		"id", issueID,
	)).Want(http.StatusConflict).JSON(&earlyDoneErr)
	if earlyDoneErr["code"] != codeQaGateNeeded {
		t.Fatalf("expected error code %q when skipping QA from developing, got %v", codeQaGateNeeded, earlyDoneErr["code"])
	}

	// 4. Trigger Review + QA pipeline -> moves to in_review & awaits QA release token
	var qaRunResp struct {
		OK    bool            `json:"ok"`
		State IssueRdStateDTO `json:"state"`
	}
	testutil.Call(t, testHandler.RunQaPipeline, withURLParam(
		newRequest(http.MethodPost, "/api/issues/"+issueID+"/gates/qa/run", map[string]any{
			"summary":       "All unit checks green",
			"mark_verified": true,
			"notify_hxim":   false,
		}),
		"id", issueID,
	)).Want(http.StatusOK).JSON(&qaRunResp)

	if qaRunResp.State.IssueStatus != "in_review" || qaRunResp.State.PipelineStage != "awaiting_qa_gate" || len(qaRunResp.State.QaChecks) == 0 {
		t.Fatalf("unexpected state after QA run: %+v", qaRunResp.State)
	}

	// 5. Direct move to done before QA approval MUST be blocked with 409 qa_gate_required
	var qaErrBody map[string]any
	testutil.Call(t, testHandler.UpdateIssue, withURLParam(
		newRequest(http.MethodPut, "/api/issues/"+issueID, map[string]any{"status": "done"}),
		"id", issueID,
	)).Want(http.StatusConflict).JSON(&qaErrBody)
	if qaErrBody["code"] != codeQaGateNeeded {
		t.Fatalf("expected error code %q, got %v", codeQaGateNeeded, qaErrBody["code"])
	}

	// 6. Reject QA -> bounces back to in_progress & developing
	var qaRejectResp struct {
		OK    bool            `json:"ok"`
		State IssueRdStateDTO `json:"state"`
	}
	testutil.Call(t, testHandler.DecideQaGate, withURLParam(
		newRequest(http.MethodPost, "/api/issues/"+issueID+"/gates/qa/decide", map[string]any{
			"decision":      "rejected",
			"actor_name":    "QA Lead",
			"note":          "Fix edge case",
			"source_system": "hxim",
		}),
		"id", issueID,
	)).Want(http.StatusOK).JSON(&qaRejectResp)

	if qaRejectResp.State.QaGateStatus != "rejected" || qaRejectResp.State.IssueStatus != "in_progress" {
		t.Fatalf("unexpected state after QA reject: %+v", qaRejectResp.State)
	}

	// 7. Approve QA -> marks done & released
	var qaApproveResp struct {
		OK    bool            `json:"ok"`
		State IssueRdStateDTO `json:"state"`
	}
	testutil.Call(t, testHandler.DecideQaGate, withURLParam(
		newRequest(http.MethodPost, "/api/issues/"+issueID+"/gates/qa/decide", map[string]any{
			"decision":      "approved",
			"actor_name":    "QA Lead",
			"source_system": "hxim",
		}),
		"id", issueID,
	)).Want(http.StatusOK).JSON(&qaApproveResp)

	if qaApproveResp.State.QaGateStatus != "approved" || qaApproveResp.State.IssueStatus != "done" || qaApproveResp.State.PipelineStage != "released" {
		t.Fatalf("unexpected state after QA approve: %+v", qaApproveResp.State)
	}

	// 8. Monitor overview records the HXIM approval for this issue.
	var overview MonitorOverviewResponse
	testutil.Call(t, testHandler.GetMonitorOverview,
		newRequest(http.MethodGet, "/api/monitor/overview", nil),
	).Want(http.StatusOK).JSON(&overview)
	if !slices.ContainsFunc(overview.RecentEvents, func(event IssueGateEventDTO) bool {
		return event.IssueID == issueID && event.GateType == "plan_gate" &&
			event.Action == "approve_dev" && event.SourceSystem == "hxim" && event.ActorName == planApprover
	}) {
		t.Fatalf("monitor overview is missing the HXIM plan approval for issue %s", issueID)
	}
}
