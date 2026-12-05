package handler

import "testing"

func TestJiraStatusAndPriorityMappings(t *testing.T) {
	if got := mapJiraStatusToMultica("IN_REVIEW"); got != "in_review" {
		t.Fatalf("expected in_review, got %q", got)
	}
	if got := mapJiraStatusToMultica("BACKLOG"); got != "backlog" {
		t.Fatalf("expected backlog, got %q", got)
	}
	if got := mapMulticaStatusToJira("in_progress"); got != "IN_PROGRESS" {
		t.Fatalf("expected IN_PROGRESS, got %q", got)
	}
	if got := mapJiraPriorityToMultica("HIGHEST"); got != "urgent" {
		t.Fatalf("expected urgent, got %q", got)
	}
	if got := mapMulticaPriorityToJira("high"); got != "HIGH" {
		t.Fatalf("expected HIGH, got %q", got)
	}
	if got := mapJiraSprintStatusToMultica("ACTIVE"); got != "active" {
		t.Fatalf("expected active, got %q", got)
	}
	if got := mapMulticaSprintStatusToJira("closed"); got != "CLOSED" {
		t.Fatalf("expected CLOSED, got %q", got)
	}
}
