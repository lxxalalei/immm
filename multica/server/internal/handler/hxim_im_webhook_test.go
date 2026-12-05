package handler

import (
	"net/http"
	"testing"

	"github.com/multica-ai/multica/server/internal/testutil"
)

func TestHximAuthBootstrapWebhooksAndCardActions(t *testing.T) {
	// 1. Register + login password-based HXIM user and obtain real JWT token
	email := "hxim-e2e-" + randomID()[:8] + "@multica.local"
	var regResp struct {
		Token string        `json:"token"`
		User  ServerUserDTO `json:"user"`
	}
	testutil.Call(t, testHandler.ImAuthRegister, newRequest(http.MethodPost, "/api/auth/register", map[string]any{
		"name":       "测试运营专员",
		"email":      email,
		"password":   "secret123",
		"department": "运营协同",
		"title":      "运营主管",
	})).Want(http.StatusCreated).JSON(&regResp)
	if regResp.Token == "" || regResp.User.Email != email {
		t.Fatalf("unexpected register response: %+v", regResp)
	}

	var loginResp struct {
		Token string        `json:"token"`
		User  ServerUserDTO `json:"user"`
	}
	testutil.Call(t, testHandler.ImAuthLogin, newRequest(http.MethodPost, "/api/auth/login", map[string]any{
		"email":    email,
		"password": "secret123",
	})).Want(http.StatusOK).JSON(&loginResp)
	if loginResp.Token == "" {
		t.Fatalf("expected non-empty JWT on login")
	}

	// 2. Bootstrap creates default group & loads workspace members cleanly
	bootReq := newRequest(http.MethodGet, "/api/im/bootstrap", nil)
	bootReq.Header.Set("Authorization", "Bearer "+loginResp.Token)
	var bootResp struct {
		User     ServerUserDTO  `json:"user"`
		Channels []ImChannelDTO `json:"channels"`
	}
	testutil.Call(t, testHandler.GetImBootstrap, bootReq).Want(http.StatusOK).JSON(&bootResp)
	if len(bootResp.Channels) == 0 {
		t.Fatalf("expected at least 1 group channel in bootstrap")
	}
	targetChannelID := bootResp.Channels[0].ID

	// 3. Create service webhook connector with custom dot-path FieldMapping
	var connResp struct {
		Connector ServiceConnectorDTO `json:"connector"`
	}
	testutil.Call(t, testHandler.CreateServiceConnector, newRequest(http.MethodPost, "/api/service-connectors", map[string]any{
		"name":      "风控核对推送",
		"provider":  "custom",
		"channelId": targetChannelID,
		"template": map[string]any{
			"theme": "orange",
			"fieldMapping": map[string]any{
				"titlePath":   "meta.headline",
				"summaryPath": "meta.detail",
				"extraFields": []map[string]any{
					{"label": "业务线", "path": "meta.biz", "tone": "blue"},
				},
			},
		},
	})).Want(http.StatusCreated).JSON(&connResp)

	// 4. Reject invalid webhook token, accept valid token & render Card V2 via dot-paths
	badWhReq := withURLParam(newRequest(http.MethodPost, "/api/webhooks/services/custom?connectorId="+connResp.Connector.ID, map[string]any{
		"meta": map[string]any{"headline": "无效"},
	}), "provider", "custom")
	badWhReq.Header.Set("X-Webhook-Token", "wrong-token")
	testutil.Call(t, testHandler.HandleServiceWebhookIngress, badWhReq).Want(http.StatusUnauthorized)

	goodWhReq := withURLParam(newRequest(http.MethodPost, "/api/webhooks/services/custom?connectorId="+connResp.Connector.ID, map[string]any{
		"meta": map[string]any{
			"headline": "合同条款异常波动提醒",
			"detail":   "华东区入驻协议第 4.2 条审批超时，请运营同学及时复核。",
			"biz":      "企业合规部",
		},
	}), "provider", "custom")
	goodWhReq.Header.Set("X-Webhook-Token", connResp.Connector.WebhookToken)
	var whResp struct {
		OK        bool         `json:"ok"`
		ChannelID string       `json:"channelId"`
		Message   ImMessageDTO `json:"message"`
	}
	testutil.Call(t, testHandler.HandleServiceWebhookIngress, goodWhReq).Want(http.StatusOK).JSON(&whResp)
	if !whResp.OK || whResp.Message.Card == nil || whResp.Message.Card.Header.Title != "合同条款异常波动提醒" {
		t.Fatalf("expected mapped Card V2 title, got %+v", whResp.Message.Card)
	}

	// 5. Convert card into a real Multica issue via HandleHximAction
	actionReq := newRequest(http.MethodPost, "/api/integrations/hxim/action", map[string]any{
		"actionKey": "CREATE_JIRA_ISSUE",
		"payload": map[string]any{
			"messageId":   whResp.Message.ID,
			"title":       whResp.Message.Card.Header.Title,
			"description": "自动从告警卡片创建",
			"priority":    "high",
		},
	})
	actionReq.Header.Set("Authorization", "Bearer "+loginResp.Token)
	var actResp struct {
		OK           bool           `json:"ok"`
		ResolvedText string         `json:"resolvedText"`
		Card         *FeishuCardDTO `json:"card"`
		Issue        map[string]any `json:"issue"`
	}
	testutil.Call(t, testHandler.HandleHximAction, actionReq).Want(http.StatusOK).JSON(&actResp)
	if !actResp.OK || actResp.Card == nil || actResp.Card.CardStatus == nil || !actResp.Card.CardStatus.IsResolved {
		t.Fatalf("expected resolved card after creating issue, got %+v", actResp)
	}
	if actResp.Issue["key"] == "" {
		t.Fatalf("expected non-empty issue key in action response")
	}
}

func TestUniversalWorkflowGatesNonCodingAndSuppression(t *testing.T) {
	// 1. Plain issue without gated project workflow MUST return nil state & workflow_has_gates=false
	plainID := dbfx.Issue(t, "Plain non-gated admin task", testutil.Cols{"status": "todo"})
	var plainResp struct {
		State            *IssueRdStateDTO `json:"state"`
		WorkflowHasGates bool             `json:"workflow_has_gates"`
	}
	testutil.Call(t, testHandler.GetIssueRdState, withURLParam(
		newRequest(http.MethodGet, "/api/issues/"+plainID+"/rd-state", nil),
		"id", plainID,
	)).Want(http.StatusOK).JSON(&plainResp)
	if plainResp.WorkflowHasGates || plainResp.State != nil {
		t.Fatalf("expected plain issue to have nil state & workflow_has_gates=false, got gates=%v state=%+v", plainResp.WorkflowHasGates, plainResp.State)
	}

	// 2. Apply "content" (非研发文档审批流) preset and bind a new project to it
	var presetResp struct {
		OK         bool    `json:"ok"`
		WorkflowID *string `json:"workflow_id"`
	}
	testutil.Call(t, testHandler.BootstrapMonitorPipeline, newRequest(http.MethodPost, "/api/monitor/pipeline-bootstrap", map[string]any{
		"preset":          "content",
		"bind_unassigned": false,
	})).Want(http.StatusOK).JSON(&presetResp)
	if !presetResp.OK || presetResp.WorkflowID == nil {
		t.Fatalf("expected content workflow preset creation, got %+v", presetResp)
	}

	projID := dbfx.Project(t, "HR 制度中心", testutil.Cols{
		"workflow_id": *presetResp.WorkflowID,
	})
	docIssueID := dbfx.Issue(t, "员工手册 2026 修订版发布", testutil.Cols{
		"project_id": projID,
		"status":     "todo",
	})

	// 3. Trying to move straight from todo -> in_progress MUST be blocked by workflow's before_enter gate ("大纲与范围确认")
	var enterErr map[string]any
	testutil.Call(t, testHandler.UpdateIssue, withURLParam(
		newRequest(http.MethodPut, "/api/issues/"+docIssueID, map[string]any{"status": "in_progress"}),
		"id", docIssueID,
	)).Want(http.StatusConflict).JSON(&enterErr)
	if enterErr["code"] != codePlanGateNeeded {
		t.Fatalf("expected %q when entering gated workflow step, got %v", codePlanGateNeeded, enterErr)
	}

	// 4. Approve enter gate -> enters in_progress, move to in_review -> arms "内容终审放行" + pushes Card V2 to HXIM!
	testutil.Call(t, testHandler.SubmitPlanGate, withURLParam(
		newRequest(http.MethodPost, "/api/issues/"+docIssueID+"/gates/plan/submit", map[string]any{
			"plan_summary": "明确修订章节范围与法务审阅点",
		}),
		"id", docIssueID,
	)).Want(http.StatusOK)

	testutil.Call(t, testHandler.DecidePlanGate, withURLParam(
		newRequest(http.MethodPost, "/api/issues/"+docIssueID+"/gates/plan/decide", map[string]any{
			"decision":      "approved",
			"actor_name":    "HRD",
			"source_system": "multica",
		}),
		"id", docIssueID,
	)).Want(http.StatusOK)

	testutil.Call(t, testHandler.UpdateIssue, withURLParam(
		newRequest(http.MethodPut, "/api/issues/"+docIssueID, map[string]any{"status": "in_review"}),
		"id", docIssueID,
	)).Want(http.StatusOK)

	var gatedStateResp struct {
		State            *IssueRdStateDTO `json:"state"`
		WorkflowHasGates bool             `json:"workflow_has_gates"`
	}
	testutil.Call(t, testHandler.GetIssueRdState, withURLParam(
		newRequest(http.MethodGet, "/api/issues/"+docIssueID+"/rd-state", nil),
		"id", docIssueID,
	)).Want(http.StatusOK).JSON(&gatedStateResp)
	if !gatedStateResp.WorkflowHasGates || gatedStateResp.State == nil || len(gatedStateResp.State.QaChecks) != 3 {
		t.Fatalf("expected 3 content checklist items from workflow step, got %+v", gatedStateResp.State)
	}

	// Moving out of in_review -> done MUST be blocked by workflow's before_leave gate until approved
	testutil.Call(t, testHandler.UpdateIssue, withURLParam(
		newRequest(http.MethodPut, "/api/issues/"+docIssueID, map[string]any{"status": "done"}),
		"id", docIssueID,
	)).Want(http.StatusConflict)

	// Approve QA gate cleanly via HXIM Card action -> marks done & released!
	testutil.Call(t, testHandler.HandleHximAction, newRequest(http.MethodPost, "/api/integrations/hxim/action", map[string]any{
		"actionKey": "MULTICA_APPROVE_QA_GATE",
		"actorName": "HR 负责人",
		"payload": map[string]any{
			"issueId": docIssueID,
		},
	})).Want(http.StatusOK)

	testutil.Call(t, testHandler.GetIssueRdState, withURLParam(
		newRequest(http.MethodGet, "/api/issues/"+docIssueID+"/rd-state", nil),
		"id", docIssueID,
	)).Want(http.StatusOK).JSON(&gatedStateResp)
	if gatedStateResp.State.IssueStatus != "done" || gatedStateResp.State.QaGateStatus != "approved" {
		t.Fatalf("expected doc issue done & qa approved, got %+v", gatedStateResp.State)
	}
}

func TestHximCardTemplatesV2LifecycleAndActions(t *testing.T) {
	// 1. Create a declarative Card V2 template with interpolation & dynamic blocks
	var createTplResp struct {
		Template CardTemplateDTO `json:"template"`
	}
	schema := CardTemplateSpec{
		Size: "standard",
		Header: FeishuCardHeader{
			Tag:      "{{service}}",
			Title:    "{{event.title | 通用事件通知}}",
			Subtitle: "来源 {{source | webhook}}",
			Theme:    "{{severityTheme | blue}}",
		},
		Elements: []CardTemplateElementSpec{
			{Type: "markdown", Content: "**详情**: {{event.message}}"},
			{Type: "fields", FieldsFrom: "meta"},
			{Type: "actions", Actions: []FeishuCardAction{
				{ID: "ack", Text: "确认已处理", Style: "primary", ActionKey: "RESOLVE_CARD", Payload: map[string]any{
					"resolvedText":  "{{actor}} 已完成排查",
					"resolvedTheme": "purple",
				}},
			}},
		},
	}
	testutil.Call(t, testHandler.CreateCardTemplate, newRequest(http.MethodPost, "/api/card-templates", map[string]any{
		"name":        "通用事件模板",
		"description": "无硬编码后端模板测试",
		"schema":      schema,
		"sampleData": map[string]any{
			"service":       "order-api",
			"severityTheme": "orange",
			"event": map[string]any{
				"title":   "订单回调延迟",
				"message": "P99 超过 2.5s",
			},
			"meta": map[string]any{
				"region": "cn-east",
				"owner":  "payments",
			},
		},
	})).Want(http.StatusCreated).JSON(&createTplResp)
	if createTplResp.Template.ID == "" || createTplResp.Template.Name != "通用事件模板" {
		t.Fatalf("expected created template DTO, got %+v", createTplResp)
	}

	// 2. Preview endpoint interpolates sampleData cleanly
	var previewResp struct {
		Card FeishuCardDTO `json:"card"`
	}
	testutil.Call(t, testHandler.PreviewCardTemplate, newRequest(http.MethodPost, "/api/card-templates/preview", map[string]any{
		"templateId": createTplResp.Template.ID,
	})).Want(http.StatusOK).JSON(&previewResp)
	if previewResp.Card.Header.Title != "订单回调延迟" || previewResp.Card.Header.Theme != "orange" {
		t.Fatalf("expected interpolated preview card, got %+v", previewResp.Card.Header)
	}
	if len(previewResp.Card.Elements) != 3 {
		t.Fatalf("expected 3 rendered card elements, got %d", len(previewResp.Card.Elements))
	}

	// 3. Register IM user & bootstrap channel, then create connector bound to this template
	email := "hxim-v2-" + randomID()[:8] + "@multica.local"
	var regResp struct {
		Token string `json:"token"`
	}
	testutil.Call(t, testHandler.ImAuthRegister, newRequest(http.MethodPost, "/api/auth/register", map[string]any{
		"name":     "模板测试员",
		"email":    email,
		"password": "secret123",
	})).Want(http.StatusCreated).JSON(&regResp)
	var bootResp struct {
		Channels []ImChannelDTO `json:"channels"`
	}
	bootReq := newRequest(http.MethodGet, "/api/im/bootstrap", nil)
	bootReq.Header.Set("Authorization", "Bearer "+regResp.Token)
	testutil.Call(t, testHandler.GetImBootstrap, bootReq).Want(http.StatusOK).JSON(&bootResp)
	if len(bootResp.Channels) == 0 {
		t.Fatalf("expected seeded IM channel")
	}
	targetChanID := bootResp.Channels[0].ID

	// Create connector & trigger TestServiceConnector with empty payload (uses template sampleData)
	var connResp struct {
		Connector ServiceConnectorDTO `json:"connector"`
	}
	testutil.Call(t, testHandler.CreateServiceConnector, newRequest(http.MethodPost, "/api/service-connectors", map[string]any{
		"name":       "Order Webhook",
		"provider":   "webhook",
		"channelId":  targetChanID,
		"templateId": createTplResp.Template.ID,
	})).Want(http.StatusCreated).JSON(&connResp)
	if connResp.Connector.TemplateID == nil || *connResp.Connector.TemplateID != createTplResp.Template.ID {
		t.Fatalf("expected templateId bound on connector, got %+v", connResp.Connector.TemplateID)
	}

	var testConnResp struct {
		OK      bool         `json:"ok"`
		Message ImMessageDTO `json:"message"`
	}
	testutil.Call(t, testHandler.TestServiceConnector, withURLParam(
		newRequest(http.MethodPost, "/api/service-connectors/"+connResp.Connector.ID+"/test", map[string]any{}),
		"id", connResp.Connector.ID,
	)).Want(http.StatusOK).JSON(&testConnResp)
	if !testConnResp.OK || testConnResp.Message.Card == nil || testConnResp.Message.Card.Header.Title != "订单回调延迟" {
		t.Fatalf("expected test connector to use bound template sampleData, got %+v", testConnResp.Message.Card)
	}

	// 4. Generic RESOLVE_CARD action updates cardStatus with resolvedTheme
	resolveReq := newRequest(http.MethodPost, "/api/integrations/hxim/action", map[string]any{
		"actionKey": "RESOLVE_CARD",
		"actorName": "值班同学",
		"payload": map[string]any{
			"messageId":     testConnResp.Message.ID,
			"resolvedText":  "{{actor}} 已完成排查",
			"resolvedTheme": "purple",
		},
	})
	resolveReq.Header.Set("Authorization", "Bearer "+regResp.Token)
	var resActResp struct {
		OK           bool           `json:"ok"`
		ResolvedText string         `json:"resolvedText"`
		Card         *FeishuCardDTO `json:"card"`
	}
	testutil.Call(t, testHandler.HandleHximAction, resolveReq).Want(http.StatusOK).JSON(&resActResp)
	if !resActResp.OK || resActResp.ResolvedText != "值班同学 已完成排查" || resActResp.Card == nil || resActResp.Card.CardStatus == nil || resActResp.Card.CardStatus.ResolvedTheme != "purple" {
		t.Fatalf("expected resolved purple banner card, got %+v", resActResp)
	}

	// 5. Direct Card V2 JSON passthrough via public webhook ingress
	whReq := withURLParam(newRequest(http.MethodPost, "/api/webhooks/services/custom?connectorId="+connResp.Connector.ID, map[string]any{
		"card": map[string]any{
			"header": map[string]any{
				"tagText": "PASSTHROUGH",
				"title":   "直接透传的 Card V2",
				"theme":   "red",
			},
			"elements": []any{
				map[string]any{"type": "markdown", "content": "完全由外部系统提供结构"},
			},
		},
	}), "provider", "custom")
	whReq.Header.Set("X-Webhook-Token", connResp.Connector.WebhookToken)
	var whResp struct {
		OK      bool         `json:"ok"`
		Message ImMessageDTO `json:"message"`
	}
	testutil.Call(t, testHandler.HandleServiceWebhookIngress, whReq).Want(http.StatusOK).JSON(&whResp)
	if !whResp.OK || whResp.Message.Card == nil || whResp.Message.Card.Header.Title != "直接透传的 Card V2" || whResp.Message.Card.Header.Theme != "red" {
		t.Fatalf("expected passthrough Card V2, got %+v", whResp.Message.Card)
	}
}

func TestHximFeedbackWebhookToCardToAgentDispatch(t *testing.T) {
	// 1. Seed a workspace-visible agent that can handle user feedback tasks
	var agentID string
	err := testPool.QueryRow(t.Context(), `
		INSERT INTO agent (
			workspace_id, name, description, runtime_mode, runtime_config,
			runtime_id, visibility, permission_mode, max_concurrent_tasks, owner_id,
			instructions, custom_env, custom_args, mcp_config
		)
		VALUES ($1, $2, '处理用户产品反馈', 'cloud', '{}'::jsonb, $3, 'workspace', 'public_to', 2, $4, '', '{}'::jsonb, '[]'::jsonb, '{}'::jsonb)
		RETURNING id
	`, testWorkspaceID, "反馈分诊助手", testRuntimeID, testUserID).Scan(&agentID)
	if err != nil {
		t.Fatalf("seed workspace agent: %v", err)
	}
	_, err = testPool.Exec(t.Context(), `
		INSERT INTO agent_invocation_target (agent_id, target_type, target_id, created_by)
		VALUES ($1, 'workspace', $2, $3)
	`, agentID, testWorkspaceID, testUserID)
	if err != nil {
		t.Fatalf("seed agent invocation target: %v", err)
	}
	t.Cleanup(func() {
		_, _ = testPool.Exec(t.Context(), `DELETE FROM agent_task_queue WHERE agent_id = $1`, agentID)
		_, _ = testPool.Exec(t.Context(), `DELETE FROM agent_invocation_target WHERE agent_id = $1`, agentID)
		_, _ = testPool.Exec(t.Context(), `DELETE FROM issue WHERE assignee_id = $1`, agentID)
		_, _ = testPool.Exec(t.Context(), `DELETE FROM agent WHERE id = $1`, agentID)
	})

	// 2. Register IM user & obtain seeded group channel
	email := "hxim-fb-" + randomID()[:8] + "@multica.local"
	var regResp struct {
		Token string `json:"token"`
	}
	testutil.Call(t, testHandler.ImAuthRegister, newRequest(http.MethodPost, "/api/auth/register", map[string]any{
		"name":     "产品运营小周",
		"email":    email,
		"password": "secret123",
	})).Want(http.StatusCreated).JSON(&regResp)
	var bootResp struct {
		Channels []ImChannelDTO `json:"channels"`
	}
	bootReq := newRequest(http.MethodGet, "/api/im/bootstrap", nil)
	bootReq.Header.Set("Authorization", "Bearer "+regResp.Token)
	testutil.Call(t, testHandler.GetImBootstrap, bootReq).Want(http.StatusOK).JSON(&bootResp)
	chanID := bootResp.Channels[0].ID

	// 3. Create reusable Feedback Card template with CREATE_MULTICA_ISSUE bound to agentID
	var tplResp struct {
		Template CardTemplateDTO `json:"template"`
	}
	testutil.Call(t, testHandler.CreateCardTemplate, newRequest(http.MethodPost, "/api/card-templates", map[string]any{
		"name":        "产品反馈收集卡",
		"description": "用户提交反馈推群后一键转任务给智能体",
		"schema": CardTemplateSpec{
			Size: "standard",
			Header: FeishuCardHeader{
				Tag:      "{{category | 产品反馈}}",
				Title:    "{{title}}",
				Subtitle: "来自 {{source | 反馈中心}} · {{reporter}}",
				Theme:    "{{theme | blue}}",
			},
			Elements: []CardTemplateElementSpec{
				{Type: "markdown", Content: "{{content}}"},
				{Type: "fields", FieldsFrom: "meta"},
				{Type: "actions", Actions: []FeishuCardAction{
					{
						ID:        "assign-agent",
						Text:      "转为任务并交给智能体",
						Style:     "primary",
						ActionKey: "CREATE_MULTICA_ISSUE",
						Payload: map[string]any{
							"title":           "{{title}}",
							"description":     "{{content}}",
							"priority":        "high",
							"assigneeAgentId": agentID,
						},
					},
				}},
			},
		},
	})).Want(http.StatusCreated).JSON(&tplResp)

	// 4. Bind external webhook connector to the Feedback template
	var connResp struct {
		Connector ServiceConnectorDTO `json:"connector"`
	}
	testutil.Call(t, testHandler.CreateServiceConnector, newRequest(http.MethodPost, "/api/service-connectors", map[string]any{
		"name":       "反馈管理中心回调",
		"provider":   "webhook",
		"channelId":  chanID,
		"templateId": tplResp.Template.ID,
	})).Want(http.StatusCreated).JSON(&connResp)

	// 5. Simulate external feedback portal pushing a new submission via Webhook
	whReq := withURLParam(newRequest(http.MethodPost, "/api/webhooks/services/webhook?connectorId="+connResp.Connector.ID, map[string]any{
		"category": "体验建议",
		"title":    "导出报表筛选后缺少合计行",
		"reporter": "客户-王明",
		"content":  "按月份筛选完导出表格，底部的总计金额不见了。",
		"meta": map[string]any{
			"模块": "数据分析",
			"版本": "v2.4",
		},
	}), "provider", "webhook")
	whReq.Header.Set("X-Webhook-Token", connResp.Connector.WebhookToken)
	var whResp struct {
		OK      bool         `json:"ok"`
		Message ImMessageDTO `json:"message"`
	}
	testutil.Call(t, testHandler.HandleServiceWebhookIngress, whReq).Want(http.StatusOK).JSON(&whResp)
	if !whResp.OK || whResp.Message.Card == nil {
		t.Fatalf("expected rendered feedback card, got %+v", whResp)
	}

	// Grab interpolated action button payload rendered onto the card
	var btnPayload map[string]any
	for _, el := range whResp.Message.Card.Elements {
		if el.Type == "actions" && len(el.Actions) > 0 {
			btnPayload = el.Actions[0].Payload
			break
		}
	}
	if btnPayload == nil || btnPayload["title"] != "导出报表筛选后缺少合计行" || btnPayload["assigneeAgentId"] != agentID {
		t.Fatalf("expected interpolated button payload with assigneeAgentId, got %+v", btnPayload)
	}
	btnPayload["messageId"] = whResp.Message.ID

	// 6. Click "转为任务并交给智能体" -> creates Multica issue assigned to agent & enqueues agent task!
	actReq := newRequest(http.MethodPost, "/api/integrations/hxim/action", map[string]any{
		"actionKey": "CREATE_MULTICA_ISSUE",
		"actorName": "产品运营小周",
		"payload":   btnPayload,
	})
	actReq.Header.Set("Authorization", "Bearer "+regResp.Token)
	var actResp struct {
		OK           bool           `json:"ok"`
		ResolvedText string         `json:"resolvedText"`
		Card         *FeishuCardDTO `json:"card"`
		Issue        map[string]any `json:"issue"`
	}
	testutil.Call(t, testHandler.HandleHximAction, actReq).Want(http.StatusOK).JSON(&actResp)
	if !actResp.OK || actResp.Card == nil || actResp.Card.CardStatus == nil || !actResp.Card.CardStatus.IsResolved {
		t.Fatalf("expected resolved card after dispatching to agent, got %+v", actResp)
	}
	assignee, _ := actResp.Issue["assignee"].(map[string]any)
	if assignee == nil || assignee["id"] != agentID || assignee["dispatched"] != true {
		t.Fatalf("expected dispatched agent assignee metadata, got %+v", actResp.Issue["assignee"])
	}

	// Verify agent_task_queue has a queued execution for the created issue
	var queuedCount int
	if err := testPool.QueryRow(t.Context(), `
		SELECT count(*) FROM agent_task_queue
		WHERE issue_id = $1 AND agent_id = $2
	`, actResp.Issue["id"], agentID).Scan(&queuedCount); err != nil || queuedCount != 1 {
		t.Fatalf("expected 1 queued agent task for feedback issue, got count=%d err=%v", queuedCount, err)
	}
}
