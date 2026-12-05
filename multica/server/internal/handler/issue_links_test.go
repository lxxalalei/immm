package handler

import (
	"net/http"
	"testing"

	"github.com/multica-ai/multica/server/internal/testutil"
)

func TestIssueRelatedLinksAndGitRefs(t *testing.T) {
	aID := dbfx.Issue(t, "Rel link source A", testutil.Cols{"status": "todo"})
	bID := dbfx.Issue(t, "Rel link target B", testutil.Cols{"status": "in_progress"})

	// 1. Self-link rejected
	testutil.Call(t, testHandler.AddIssueRelatedLink, withURLParam(
		newRequest(http.MethodPost, "/api/issues/"+aID+"/links", map[string]any{
			"target_issue_id": aID,
		}),
		"id", aID,
	)).Want(http.StatusBadRequest)

	// 2. Add symmetric related link A <-> B
	var addResp struct {
		Related []IssueRelatedLinkDTO `json:"related"`
	}
	testutil.Call(t, testHandler.AddIssueRelatedLink, withURLParam(
		newRequest(http.MethodPost, "/api/issues/"+aID+"/links", map[string]any{
			"target_issue_id": bID,
		}),
		"id", aID,
	)).Want(http.StatusCreated).JSON(&addResp)

	if len(addResp.Related) != 1 || addResp.Related[0].IssueID != bID {
		t.Fatalf("expected B in A.related, got %+v", addResp.Related)
	}

	// 3. Reverse side (B) also sees A symmetrically
	var listB struct {
		Related []IssueRelatedLinkDTO `json:"related"`
	}
	testutil.Call(t, testHandler.ListIssueLinks, withURLParam(
		newRequest(http.MethodGet, "/api/issues/"+bID+"/links", nil),
		"id", bID,
	)).Want(http.StatusOK).JSON(&listB)
	if len(listB.Related) != 1 || listB.Related[0].IssueID != aID {
		t.Fatalf("expected A symmetrically in B.related, got %+v", listB.Related)
	}

	// 4. Duplicate add is idempotent
	testutil.Call(t, testHandler.AddIssueRelatedLink, withURLParam(
		newRequest(http.MethodPost, "/api/issues/"+bID+"/links", map[string]any{
			"target_issue_id": aID,
		}),
		"id", bID,
	)).Want(http.StatusCreated).JSON(&listB)
	if len(listB.Related) != 1 {
		t.Fatalf("expected idempotent deduplication, got %+v", listB.Related)
	}

	// 5. Remove link from B removes it on both sides
	testutil.Call(t, testHandler.RemoveIssueRelatedLink, withURLParams(
		newRequest(http.MethodDelete, "/api/issues/"+bID+"/links/"+aID, nil),
		"id", bID,
		"targetId", aID,
	)).Want(http.StatusOK)

	var afterRemove struct {
		Related []IssueRelatedLinkDTO `json:"related"`
	}
	testutil.Call(t, testHandler.ListIssueLinks, withURLParam(
		newRequest(http.MethodGet, "/api/issues/"+aID+"/links", nil),
		"id", aID,
	)).Want(http.StatusOK).JSON(&afterRemove)
	if len(afterRemove.Related) != 0 {
		t.Fatalf("expected 0 links after remove, got %+v", afterRemove.Related)
	}
}
