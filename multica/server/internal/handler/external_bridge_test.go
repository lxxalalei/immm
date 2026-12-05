package handler

import "testing"

func TestExternalBridgeCallbackValidationAndTruncation(t *testing.T) {
	if !isValidExternalCallbackURL("http://localhost:3000/api/runtime/im-bridge") {
		t.Fatal("expected http localhost URL to be valid")
	}
	if !isValidExternalCallbackURL("https://example.com/hook") {
		t.Fatal("expected https URL to be valid")
	}
	if isValidExternalCallbackURL("javascript:alert(1)") || isValidExternalCallbackURL("") || isValidExternalCallbackURL("/relative") {
		t.Fatal("expected non-http/https URLs to be rejected")
	}

	got := trimRunesWithEllipsis("你好世界ABCD", 4)
	if got != "你好世界..." {
		t.Fatalf("trimRunesWithEllipsis = %q, want %q", got, "你好世界...")
	}
}

func TestParseExternalJiraActionsExtractsAndStripsFence(t *testing.T) {
	raw := `我已经排查完登录超时的根因，建议按下方方案拆解子任务并推进状态。

- 根因：Token 刷新窗口未加并发锁

` + "```jira-actions\n" + `{
  "summary": "拆解 2 项修复子任务并将工单推进至 IN_PROGRESS",
  "actions": [
    { "type": "CREATE_SUBTASK", "title": "补充并发 Refresh 互斥锁", "description": "防止并发 401 重试风暴", "storyPoints": 3 },
    { "type": "TRANSITION_STATUS", "targetStatusKey": "in_progress", "comment": "开始工程修复" }
  ]
}` + "\n```"

	res := parseExternalJiraActions(raw, "Dev Executor", "http://localhost:3100/hxim-lab/chat?session=s1")
	if !res.HasMutating {
		t.Fatal("expected HasMutating = true")
	}
	if len(res.MutatingActions) != 2 {
		t.Fatalf("expected 2 mutating actions, got %d", len(res.MutatingActions))
	}
	if res.MutatingActions[0]["type"] != "CREATE_SUBTASK" || res.MutatingActions[0]["title"] != "补充并发 Refresh 互斥锁" {
		t.Fatalf("unexpected subtask action: %+v", res.MutatingActions[0])
	}
	if res.MutatingActions[1]["statusKey"] != "IN_PROGRESS" {
		t.Fatalf("expected canonical IN_PROGRESS statusKey, got %+v", res.MutatingActions[1])
	}
	if len(res.JiraPayloadActions) != 3 || res.JiraPayloadActions[0]["type"] != "COMMENT" {
		t.Fatalf("expected COMMENT + 2 mutating actions, got %+v", res.JiraPayloadActions)
	}
	if res.Summary != "拆解 2 项修复子任务并将工单推进至 IN_PROGRESS" {
		t.Fatalf("unexpected summary: %q", res.Summary)
	}
	if res.CleanMarkdown == raw || len(res.CleanMarkdown) == 0 {
		t.Fatalf("expected fenced json to be stripped cleanly, got %q", res.CleanMarkdown)
	}
}
