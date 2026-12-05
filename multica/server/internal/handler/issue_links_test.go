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

func TestIssueLinkTypesAndDirectionalTypedLinks(t *testing.T) {
	aID := dbfx.Issue(t, "Typed link source A", testutil.Cols{"status": "todo"})
	bID := dbfx.Issue(t, "Typed link target B", testutil.Cols{"status": "in_progress"})

	// 1. Built-in 4 types exist and are locked against update/delete
	var listResp struct {
		LinkTypes []IssueLinkTypeResponse `json:"link_types"`
	}
	testutil.Call(t, testHandler.ListIssueLinkTypes, newRequest(http.MethodGet, "/api/issue-link-types?workspace_id="+testWorkspaceID, nil)).
		Want(http.StatusOK).JSON(&listResp)
	if len(listResp.LinkTypes) < 4 {
		t.Fatalf("expected at least 4 built-in link types, got %d", len(listResp.LinkTypes))
	}
	var blocksID string
	for _, lt := range listResp.LinkTypes {
		if lt.Key == "blocks" {
			blocksID = lt.ID
		}
	}
	if blocksID == "" {
		t.Fatalf("expected built-in 'blocks' link type")
	}
	testutil.Call(t, testHandler.UpdateIssueLinkType, withURLParam(
		newRequest(http.MethodPatch, "/api/issue-link-types/"+blocksID+"?workspace_id="+testWorkspaceID, map[string]any{"name": "hacked"}),
		"id", blocksID,
	)).Want(http.StatusBadRequest)
	testutil.Call(t, testHandler.DeleteIssueLinkType, withURLParam(
		newRequest(http.MethodDelete, "/api/issue-link-types/"+blocksID+"?workspace_id="+testWorkspaceID, nil),
		"id", blocksID,
	)).Want(http.StatusBadRequest)

	// 2. Create custom link type: 因果 (导致 / 由...导致)
	var created IssueLinkTypeResponse
	testutil.Call(t, testHandler.CreateIssueLinkType, newRequest(http.MethodPost, "/api/issue-link-types?workspace_id="+testWorkspaceID, map[string]any{
		"name":          "因果",
		"outward_label": "导致",
		"inward_label":  "由其导致",
	})).Want(http.StatusCreated).JSON(&created)

	// 3. Edit custom link type
	var updated IssueLinkTypeResponse
	testutil.Call(t, testHandler.UpdateIssueLinkType, withURLParam(
		newRequest(http.MethodPatch, "/api/issue-link-types/"+created.ID+"?workspace_id="+testWorkspaceID, map[string]any{
			"inward_label": "被触发",
		}),
		"id", created.ID,
	)).Want(http.StatusOK).JSON(&updated)
	if updated.InwardLabel != "被触发" {
		t.Fatalf("expected inward_label=被触发, got %q", updated.InwardLabel)
	}

	// 4. Add outward link from A -> B using custom link type
	var addA struct {
		TypedLinks []IssueTypedLinkDTO `json:"typed_links"`
	}
	testutil.Call(t, testHandler.AddIssueRelatedLink, withURLParam(
		newRequest(http.MethodPost, "/api/issues/"+aID+"/links", map[string]any{
			"target_issue_id": bID,
			"link_type_id":    created.ID,
			"direction":       "outward",
		}),
		"id", aID,
	)).Want(http.StatusCreated).JSON(&addA)
	if len(addA.TypedLinks) != 1 || addA.TypedLinks[0].Direction != "outward" || addA.TypedLinks[0].RelationLabel != "导致" {
		t.Fatalf("expected outward '导致' on A, got %+v", addA.TypedLinks)
	}

	// 5. Inspect B -> sees inward '被触发'
	var listB struct {
		TypedLinks []IssueTypedLinkDTO `json:"typed_links"`
	}
	testutil.Call(t, testHandler.ListIssueLinks, withURLParam(
		newRequest(http.MethodGet, "/api/issues/"+bID+"/links", nil),
		"id", bID,
	)).Want(http.StatusOK).JSON(&listB)
	if len(listB.TypedLinks) != 1 || listB.TypedLinks[0].Direction != "inward" || listB.TypedLinks[0].RelationLabel != "被触发" {
		t.Fatalf("expected inward '被触发' on B, got %+v", listB.TypedLinks)
	}

	// 6. Remove typed link by row ID from B clears both sides
	testutil.Call(t, testHandler.RemoveIssueRelatedLink, withURLParams(
		newRequest(http.MethodDelete, "/api/issues/"+bID+"/links/"+listB.TypedLinks[0].ID, nil),
		"id", bID,
		"targetId", listB.TypedLinks[0].ID,
	)).Want(http.StatusOK)

	var afterA struct {
		TypedLinks []IssueTypedLinkDTO `json:"typed_links"`
	}
	testutil.Call(t, testHandler.ListIssueLinks, withURLParam(
		newRequest(http.MethodGet, "/api/issues/"+aID+"/links", nil),
		"id", aID,
	)).Want(http.StatusOK).JSON(&afterA)
	if len(afterA.TypedLinks) != 0 {
		t.Fatalf("expected 0 typed links on A after delete, got %+v", afterA.TypedLinks)
	}

	// 7. Delete custom link type
	testutil.Call(t, testHandler.DeleteIssueLinkType, withURLParam(
		newRequest(http.MethodDelete, "/api/issue-link-types/"+created.ID+"?workspace_id="+testWorkspaceID, nil),
		"id", created.ID,
	)).Want(http.StatusOK)
}
