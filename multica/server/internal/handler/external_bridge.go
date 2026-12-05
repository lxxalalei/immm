package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	obsmetrics "github.com/multica-ai/multica/server/internal/metrics"
	"github.com/multica-ai/multica/server/internal/service"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/dbid"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

// DispatchExternalCollaborationRequest accepts inbound task/mention dispatches from
// external collaboration systems (e.g. HXIM group mentions or Jira issue triggers),
// executes them through Multica's native ChatSession + AgentTaskQueue + Daemon pipeline,
// and streams live execution progress + completion results back to the caller's bridge URLs.
type DispatchExternalCollaborationRequest struct {
	AgentID         string                         `json:"agent_id"`
	SessionTitle    string                         `json:"session_title"`
	ReuseSession    bool                           `json:"reuse_session"`
	Prompt          string                         `json:"prompt"`
	Callback        *ExternalCollaborationCallback `json:"callback,omitempty"`
	ExternalContext *ExternalCollaborationContext  `json:"external_context,omitempty"`
}

type ExternalCollaborationContext struct {
	SourceSystem    string `json:"source_system,omitempty"`
	JiraIssueKey    string `json:"jira_issue_key,omitempty"`
	JiraIssueTitle  string `json:"jira_issue_title,omitempty"`
	JiraIssueURL    string `json:"jira_issue_url,omitempty"`
	JiraStatusName  string `json:"jira_status_name,omitempty"`
	HximChannelID   string `json:"hxim_channel_id,omitempty"`
	HximChannelName string `json:"hxim_channel_name,omitempty"`
	HximURL         string `json:"hxim_url,omitempty"`
}

type ExternalTaskLinkDTO struct {
	ID              string           `json:"id"`
	WorkspaceID     string           `json:"workspace_id"`
	SessionID       string           `json:"session_id"`
	TaskID          string           `json:"task_id"`
	AgentID         string           `json:"agent_id"`
	AgentName       string           `json:"agent_name"`
	SessionTitle    string           `json:"session_title"`
	SourceSystem    string           `json:"source_system"`
	JiraRunID       string           `json:"jira_run_id,omitempty"`
	JiraIssueKey    string           `json:"jira_issue_key,omitempty"`
	JiraIssueTitle  string           `json:"jira_issue_title,omitempty"`
	JiraIssueURL    string           `json:"jira_issue_url,omitempty"`
	JiraStatusName  string           `json:"jira_status_name,omitempty"`
	HximChannelID   string           `json:"hxim_channel_id,omitempty"`
	HximChannelName string           `json:"hxim_channel_name,omitempty"`
	HximURL         string           `json:"hxim_url,omitempty"`
	ExecutionStatus string           `json:"execution_status"`
	ApprovalStatus  string           `json:"approval_status"`
	Summary         string           `json:"summary,omitempty"`
	ProposedActions []map[string]any `json:"proposed_actions"`
	ResolvedBy      string           `json:"resolved_by,omitempty"`
	ResolvedNote    string           `json:"resolved_note,omitempty"`
	ResolvedAt      *string          `json:"resolved_at,omitempty"`
	CreatedAt       string           `json:"created_at"`
	UpdatedAt       string           `json:"updated_at"`
}

type ExternalCollaborationCallback struct {
	BridgeURL       string `json:"bridge_url,omitempty"`
	JiraCallbackURL string `json:"jira_callback_url,omitempty"`
	CallbackToken   string `json:"callback_token,omitempty"`
	ChannelID       string `json:"channel_id,omitempty"`
	ImRunID         string `json:"im_run_id,omitempty"`
	JiraRunID       string `json:"jira_run_id,omitempty"`
	MulticaAppURL   string `json:"multica_app_url,omitempty"`
	SourceLabel     string `json:"source_label,omitempty"`
}

type DispatchExternalCollaborationResponse struct {
	OK            bool   `json:"ok"`
	Async         bool   `json:"async"`
	SessionID     string `json:"session_id"`
	TaskID        string `json:"task_id"`
	MessageID     string `json:"message_id"`
	AgentID       string `json:"agent_id"`
	AgentName     string `json:"agent_name"`
	WorkspaceSlug string `json:"workspace_slug"`
	SessionURL    string `json:"session_url"`
	Summary       string `json:"summary"`
}

func isValidExternalCallbackURL(raw string) bool {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return false
	}
	parsed, err := url.Parse(trimmed)
	if err != nil {
		return false
	}
	return parsed.Scheme == "http" || parsed.Scheme == "https"
}

func trimRunesWithEllipsis(s string, max int) string {
	s = strings.TrimSpace(s)
	if max <= 0 || utf8.RuneCountInString(s) <= max {
		return s
	}
	runes := []rune(s)
	return string(runes[:max]) + "..."
}

func (h *Handler) findOrCreateExternalSession(
	ctx context.Context,
	workspaceUUID pgtype.UUID,
	agentUUID pgtype.UUID,
	userUUID pgtype.UUID,
	title string,
	reuse bool,
) (db.ChatSession, error) {
	if reuse && strings.TrimSpace(title) != "" {
		existingRows, err := h.Queries.ListChatSessionsByCreator(ctx, db.ListChatSessionsByCreatorParams{
			WorkspaceID: workspaceUUID,
			CreatorID:   userUUID,
		})
		if err == nil {
			for _, row := range existingRows {
				if row.AgentID == agentUUID && row.Status == "active" && row.Title == title {
					session, getErr := h.Queries.GetChatSession(ctx, row.ID)
					if getErr == nil && session.Status == "active" {
						return session, nil
					}
				}
			}
		}
	}

	tx, err := h.TxStarter.Begin(ctx)
	if err != nil {
		return db.ChatSession{}, fmt.Errorf("begin session tx: %w", err)
	}
	defer tx.Rollback(ctx)
	qtx := h.Queries.WithTx(tx)

	if _, err := qtx.LockWorkspaceForChatSessionCreate(ctx, workspaceUUID); err != nil {
		return db.ChatSession{}, err
	}

	sessionTitle := strings.TrimSpace(title)
	if sessionTitle == "" {
		sessionTitle = "External Collaboration"
	}
	if utf8.RuneCountInString(sessionTitle) > chatSessionTitleMaxLen {
		sessionTitle = trimRunesWithEllipsis(sessionTitle, chatSessionTitleMaxLen-3)
	}

	session, err := qtx.CreateChatSession(ctx, db.CreateChatSessionParams{
		ID:          dbid.NewV7(),
		WorkspaceID: workspaceUUID,
		AgentID:     agentUUID,
		CreatorID:   userUUID,
		Title:       sessionTitle,
		ProjectID:   pgtype.UUID{Valid: false},
	})
	if err != nil {
		return db.ChatSession{}, fmt.Errorf("create session: %w", err)
	}
	session, err = qtx.MarkChatSessionExplicitlyCreated(ctx, session.ID)
	if err != nil {
		return db.ChatSession{}, fmt.Errorf("mark session explicit: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return db.ChatSession{}, fmt.Errorf("commit session tx: %w", err)
	}
	return session, nil
}

// DispatchExternalCollaboration schedules an external HXIM/Jira task against a Multica Agent
// and streams execution progress back via configured callback endpoints.
func (h *Handler) DispatchExternalCollaboration(w http.ResponseWriter, r *http.Request) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	workspaceID := ctxWorkspaceID(r.Context())

	var req DispatchExternalCollaborationRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if strings.TrimSpace(req.AgentID) == "" {
		writeError(w, http.StatusBadRequest, "agent_id is required")
		return
	}
	if strings.TrimSpace(req.Prompt) == "" {
		writeError(w, http.StatusBadRequest, "prompt is required")
		return
	}

	agentUUID, ok := parseUUIDOrBadRequest(w, req.AgentID, "agent_id")
	if !ok {
		return
	}
	workspaceUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace id")
	if !ok {
		return
	}

	ws, err := h.Queries.GetWorkspace(r.Context(), workspaceUUID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "workspace not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "failed to load workspace")
		return
	}

	agentRow, err := h.Queries.GetAgentInWorkspace(r.Context(), db.GetAgentInWorkspaceParams{
		ID:          agentUUID,
		WorkspaceID: workspaceUUID,
	})
	if err != nil {
		writeError(w, http.StatusNotFound, "agent not found")
		return
	}
	if agentRow.ArchivedAt.Valid {
		writeError(w, http.StatusConflict, "agent is archived")
		return
	}
	if verdict, err := service.AgentReadiness(r.Context(), h.runtimeLookup(obsmetrics.RuntimeLookupSourceChat), agentRow); err == nil && verdict.Blocked() {
		h.writeDispatchBlocked(w, http.StatusConflict, verdict.Reason)
		return
	}

	actorType, actorID := h.resolveActor(r, userID, workspaceID)
	if !h.canInvokeAgent(r.Context(), agentRow, actorType, actorID, h.invokeOriginatorFromRequest(r, actorType, actorID), workspaceID) {
		h.writeDispatchBlocked(w, http.StatusForbidden, ReasonInvocationNotAllowed)
		return
	}

	session, err := h.findOrCreateExternalSession(r.Context(), workspaceUUID, agentUUID, parseUUID(userID), req.SessionTitle, req.ReuseSession)
	if err != nil {
		slog.Warn("external dispatch session setup failed", "error", err)
		writeError(w, http.StatusInternalServerError, "failed to prepare session")
		return
	}

	sent, err := h.TaskService.SendDirectChatMessage(
		r.Context(),
		session,
		agentRow,
		parseUUID(userID),
		req.Prompt,
		nil,
		actorType,
		parseUUID(actorID),
		false,
	)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrChatTaskAgentArchived):
			writeError(w, http.StatusConflict, "chat agent is archived")
		case errors.Is(err, service.ErrChatTaskAgentNoRuntime):
			writeError(w, http.StatusConflict, "chat agent has no runtime")
		default:
			slog.Warn("external dispatch enqueue failed", "error", err)
			writeError(w, http.StatusInternalServerError, "failed to enqueue task")
		}
		return
	}

	sessionID := uuidToString(session.ID)
	taskID := uuidToString(sent.Task.ID)
	msgID := uuidToString(sent.Message.ID)

	h.publishChat(protocol.EventChatMessage, workspaceID, "member", userID, sessionID, protocol.ChatMessagePayload{
		ChatSessionID: sessionID,
		MessageID:     msgID,
		Role:          "user",
		Content:       req.Prompt,
		TaskID:        taskID,
		CreatedAt:     timestampToString(sent.Message.CreatedAt),
	})

	appBase := ""
	if req.Callback != nil && strings.TrimSpace(req.Callback.MulticaAppURL) != "" {
		appBase = strings.TrimRight(strings.TrimSpace(req.Callback.MulticaAppURL), "/")
	} else if envApp := strings.TrimSpace(os.Getenv("MULTICA_APP_URL")); envApp != "" {
		appBase = strings.TrimRight(envApp, "/")
	} else if envOrigin := strings.TrimSpace(os.Getenv("FRONTEND_ORIGIN")); envOrigin != "" {
		appBase = strings.TrimRight(envOrigin, "/")
	}
	if appBase == "" {
		appBase = "http://localhost:3100"
	}
	sessionURL := fmt.Sprintf("%s/%s/chat?session=%s", appBase, ws.Slug, sessionID)

	h.recordExternalTaskLinkDispatch(
		r.Context(),
		workspaceUUID,
		session.ID,
		sent.Task.ID,
		agentRow.ID,
		req.SessionTitle,
		req.Callback,
		req.ExternalContext,
	)

	if req.Callback != nil && (isValidExternalCallbackURL(req.Callback.BridgeURL) || isValidExternalCallbackURL(req.Callback.JiraCallbackURL)) {
		cbCopy := *req.Callback
		go h.watchExternalBridgeTask(externalBridgeWatchParams{
			TaskID:        sent.Task.ID,
			TaskIDStr:     taskID,
			SessionID:     session.ID,
			SessionIDStr:  sessionID,
			SessionURL:    sessionURL,
			AgentID:       agentRow.ID,
			AgentName:     agentRow.Name,
			WorkspaceSlug: ws.Slug,
			Callback:      cbCopy,
		})
	}

	writeJSON(w, http.StatusAccepted, DispatchExternalCollaborationResponse{
		OK:            true,
		Async:         true,
		SessionID:     sessionID,
		TaskID:        taskID,
		MessageID:     msgID,
		AgentID:       uuidToString(agentRow.ID),
		AgentName:     agentRow.Name,
		WorkspaceSlug: ws.Slug,
		SessionURL:    sessionURL,
		Summary:       fmt.Sprintf("已派发至 Multica Agent「%s」(Task %s)", agentRow.Name, taskID[:8]),
	})
}

type externalBridgeWatchParams struct {
	TaskID        pgtype.UUID
	TaskIDStr     string
	SessionID     pgtype.UUID
	SessionIDStr  string
	SessionURL    string
	AgentID       pgtype.UUID
	AgentName     string
	WorkspaceSlug string
	Callback      ExternalCollaborationCallback
}

type externalBridgeStep struct {
	ID         string `json:"id"`
	Action     string `json:"action"`
	Detail     string `json:"detail,omitempty"`
	Status     string `json:"status"`
	DurationMs int64  `json:"durationMs,omitempty"`
}

func (h *Handler) watchExternalBridgeTask(p externalBridgeWatchParams) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()

	client := &http.Client{Timeout: 10 * time.Second}
	startedAt := time.Now()
	hasBridge := isValidExternalCallbackURL(p.Callback.BridgeURL) && strings.TrimSpace(p.Callback.ChannelID) != ""

	if hasBridge {
		h.postExternalCallbackJSON(ctx, client, p.Callback.BridgeURL, p.Callback.CallbackToken, map[string]any{
			"channelId": p.Callback.ChannelID,
			"type":      "progress",
			"runId":     p.Callback.ImRunID,
			"phase":     "thinking",
			"headline":  fmt.Sprintf("Multica「%s」已接单，等待本地 Daemon 调度...", p.AgentName),
			"modelName": fmt.Sprintf("multica:%s", p.AgentName),
			"steps": []externalBridgeStep{
				{
					ID:     "multica-queued",
					Action: "投递任务至 Multica 队列",
					Detail: fmt.Sprintf("工作区 %s · Task %s", p.WorkspaceSlug, trimRunesWithEllipsis(p.TaskIDStr, 8)),
					Status: "completed",
				},
				{
					ID:     "multica-exec",
					Action: fmt.Sprintf("Multica Daemon (%s) 执行中", p.AgentName),
					Detail: "正在唤醒绑定 Runtime...",
					Status: "running",
				},
			},
			"elapsedMs": 100,
		})
	}

	var lastSeq int32
	var accText strings.Builder
	var lastReasoning string
	var toolNames []string
	var lastPhaseSent string
	var lastToolCount int

	ticker := time.NewTicker(700 * time.Millisecond)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			h.finishExternalBridgeTimeout(client, p, startedAt)
			return
		case <-ticker.C:
			msgs, err := h.Queries.ListTaskMessagesSince(ctx, db.ListTaskMessagesSinceParams{
				TaskID: p.TaskID,
				Seq:    lastSeq,
			})
			if err == nil && len(msgs) > 0 {
				for _, m := range msgs {
					if m.Seq > lastSeq {
						lastSeq = m.Seq
					}
					switch m.Type {
					case "thinking":
						if m.Content.Valid && strings.TrimSpace(m.Content.String) != "" {
							lastReasoning = m.Content.String
						}
					case "tool_use":
						name := m.Tool.String
						if name == "" {
							name = "tool"
						}
						toolNames = append(toolNames, name)
					case "text":
						if m.Content.Valid {
							accText.WriteString(m.Content.String)
						}
					}
				}
			}

			task, err := h.Queries.GetAgentTask(ctx, p.TaskID)
			if err != nil {
				continue
			}

			if task.Status == "completed" || task.Status == "failed" || task.Status == "cancelled" {
				h.finalizeExternalBridgeTask(ctx, client, p, task, accText.String(), toolNames, startedAt)
				return
			}

			if hasBridge {
				phase := "thinking"
				headline := fmt.Sprintf("Multica「%s」正在分析上下文...", p.AgentName)
				if accText.Len() > 0 {
					phase = "generating"
					headline = fmt.Sprintf("Multica「%s」正在输出结论...", p.AgentName)
				} else if len(toolNames) > 0 {
					phase = "tool_running"
					headline = fmt.Sprintf("Multica「%s」正在调用 %s...", p.AgentName, toolNames[len(toolNames)-1])
				}

				if phase != lastPhaseSent || len(toolNames) != lastToolCount || accText.Len() > 0 {
					lastPhaseSent = phase
					lastToolCount = len(toolNames)
					steps := []externalBridgeStep{
						{
							ID:     "multica-queued",
							Action: "Multica 队列接收任务",
							Detail: fmt.Sprintf("工作区 %s", p.WorkspaceSlug),
							Status: "completed",
						},
						{
							ID:     "multica-exec",
							Action: headline,
							Detail: trimRunesWithEllipsis(lastReasoning, 110),
							Status: "running",
						},
					}
					for idx, tn := range toolNames {
						if idx >= 4 {
							break
						}
						steps = append(steps, externalBridgeStep{
							ID:     fmt.Sprintf("multica-tool-%d", idx),
							Action: fmt.Sprintf("Daemon 工具 · %s", tn),
							Status: "completed",
						})
					}
					h.postExternalCallbackJSON(ctx, client, p.Callback.BridgeURL, p.Callback.CallbackToken, map[string]any{
						"channelId":     p.Callback.ChannelID,
						"type":          "progress",
						"runId":         p.Callback.ImRunID,
						"phase":         phase,
						"headline":      headline,
						"modelName":     fmt.Sprintf("multica:%s", p.AgentName),
						"reasoningText": trimRunesWithEllipsis(lastReasoning, 400),
						"streamingText": accText.String(),
						"steps":         steps,
						"elapsedMs":     time.Since(startedAt).Milliseconds(),
					})
				}
			}
		}
	}
}

func (h *Handler) finishExternalBridgeTimeout(client *http.Client, p externalBridgeWatchParams, startedAt time.Time) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	errText := fmt.Sprintf("Multica 任务仍在执行中或等待超时，请点击查看实时状态：%s", p.SessionURL)
	if isValidExternalCallbackURL(p.Callback.BridgeURL) && strings.TrimSpace(p.Callback.ChannelID) != "" {
		h.postExternalCallbackJSON(ctx, client, p.Callback.BridgeURL, p.Callback.CallbackToken, map[string]any{
			"channelId": p.Callback.ChannelID,
			"type":      "message",
			"runId":     p.Callback.ImRunID,
			"content":   errText,
			"elapsedMs": time.Since(startedAt).Milliseconds(),
		})
	}
	if isValidExternalCallbackURL(p.Callback.JiraCallbackURL) && strings.TrimSpace(p.Callback.JiraRunID) != "" {
		h.postExternalCallbackJSON(ctx, client, p.Callback.JiraCallbackURL, p.Callback.CallbackToken, map[string]any{
			"runId":   p.Callback.JiraRunID,
			"status":  "FAILED",
			"summary": "Multica 任务回传等待超时",
			"error":   errText,
		})
	}
}

func (h *Handler) finalizeExternalBridgeTask(
	ctx context.Context,
	client *http.Client,
	p externalBridgeWatchParams,
	task db.AgentTaskQueue,
	streamedText string,
	toolNames []string,
	startedAt time.Time,
) {
	durationMs := time.Since(startedAt).Milliseconds()
	rawReply := h.resolveExternalTaskReply(ctx, p.SessionID, task, streamedText)
	succeeded := task.Status == "completed" && strings.TrimSpace(rawReply) != ""

	parsed := parseExternalJiraActions(rawReply, p.AgentName, p.SessionURL)
	reply := parsed.CleanMarkdown
	if !succeeded && strings.TrimSpace(rawReply) == "" {
		reason := strings.TrimSpace(task.Error.String)
		if reason == "" {
			reason = fmt.Sprintf("Multica 任务以状态 %s 结束", task.Status)
		}
		reply = fmt.Sprintf("Multica「%s」执行未完成：%s\n\n[在 Multica 查看详情](%s)", p.AgentName, reason, p.SessionURL)
	}

	steps := []externalBridgeStep{
		{
			ID:     "multica-queued",
			Action: "Multica 控制面受理并调度",
			Detail: fmt.Sprintf("工作区 %s · Task %s", p.WorkspaceSlug, trimRunesWithEllipsis(p.TaskIDStr, 8)),
			Status: "completed",
		},
	}
	for idx, tn := range toolNames {
		if idx >= 5 {
			break
		}
		steps = append(steps, externalBridgeStep{
			ID:     fmt.Sprintf("multica-tool-%d", idx),
			Action: fmt.Sprintf("Daemon 工具 · %s", tn),
			Status: "completed",
		})
	}
	if parsed.HasMutating {
		steps = append(steps, externalBridgeStep{
			ID:     "multica-jira-actions",
			Action: fmt.Sprintf("生成 %d 项 Jira 结构化写回建议", len(parsed.MutatingActions)),
			Detail: parsed.Summary,
			Status: "completed",
		})
	}
	steps = append(steps, externalBridgeStep{
		ID:         "multica-done",
		Action:     fmt.Sprintf("Multica Daemon (%s) 执行完成", p.AgentName),
		Detail:     fmt.Sprintf("耗时 %.1fs · %s", float64(durationMs)/1000.0, task.Status),
		Status:     "passed",
		DurationMs: durationMs,
	})

	jiraSummary := parsed.Summary
	if jiraSummary == "" {
		jiraSummary = trimRunesWithEllipsis(strings.ReplaceAll(reply, "\n", " "), 180)
	}

	execStatus := "succeeded"
	if !succeeded {
		execStatus = "failed"
	}
	approvalStatus := "none"

	if isValidExternalCallbackURL(p.Callback.JiraCallbackURL) && strings.TrimSpace(p.Callback.JiraRunID) != "" {
		statusStr := "SUCCEEDED"
		if !succeeded {
			statusStr = "FAILED"
		}
		cbPayload := map[string]any{
			"runId":   p.Callback.JiraRunID,
			"status":  statusStr,
			"summary": jiraSummary,
			"actions": parsed.JiraPayloadActions,
		}
		if !succeeded {
			cbPayload["error"] = trimRunesWithEllipsis(reply, 300)
		}
		respBody, _ := h.postExternalCallbackJSON(ctx, client, p.Callback.JiraCallbackURL, p.Callback.CallbackToken, cbPayload)
		if len(respBody) > 0 {
			var cbResp struct {
				Run *struct {
					Status string `json:"status"`
				} `json:"run"`
			}
			if json.Unmarshal(respBody, &cbResp) == nil && cbResp.Run != nil {
				switch cbResp.Run.Status {
				case "PENDING_APPROVAL":
					approvalStatus = "pending_approval"
				case "SUCCEEDED":
					if parsed.HasMutating {
						approvalStatus = "approved"
					}
				case "REJECTED":
					approvalStatus = "rejected"
				}
			}
		}
	}

	h.updateExternalTaskLinkCompletion(ctx, p.TaskID, execStatus, approvalStatus, jiraSummary, parsed.MutatingActions)

	if isValidExternalCallbackURL(p.Callback.BridgeURL) && strings.TrimSpace(p.Callback.ChannelID) != "" {
		body := reply
		if approvalStatus == "pending_approval" {
			body = fmt.Sprintf("%s\n\n> 已向 Jira 提交 **%d 项写回建议**，审批卡片已同步至群聊等待确认。", strings.TrimSpace(body), len(parsed.MutatingActions))
		}
		if succeeded && !strings.Contains(body, p.SessionURL) {
			body = fmt.Sprintf("%s\n\n> 由 **Multica Agent · %s** 在本地 Daemon 执行 · [查看完整会话回放](%s)", strings.TrimSpace(body), p.AgentName, p.SessionURL)
		}
		payload := map[string]any{
			"channelId": p.Callback.ChannelID,
			"type":      "message",
			"runId":     p.Callback.ImRunID,
			"content":   body,
			"elapsedMs": durationMs,
			"agentTrace": map[string]any{
				"id":              fmt.Sprintf("trace-multica-%s", trimRunesWithEllipsis(p.TaskIDStr, 8)),
				"totalDurationMs": durationMs,
				"agentsCount":     1,
				"teamName":        fmt.Sprintf("Multica Runtime · %s", p.AgentName),
				"steps":           steps,
			},
		}
		// Attach a sleek Multica replay card only for detailed multi-line replies so short replies stay clean.
		if succeeded && (strings.Contains(reply, "\n") || utf8.RuneCountInString(reply) > 100) {
			payload["card"] = map[string]any{
				"id":      fmt.Sprintf("card-multica-%d", time.Now().UnixMilli()),
				"version": "2.0",
				"size":    "compact",
				"source": map[string]any{
					"provider": "agent",
					"label":    fmt.Sprintf("Multica · %s", p.AgentName),
					"url":      p.SessionURL,
				},
				"header": map[string]any{
					"title":    fmt.Sprintf("%s · 执行完成", p.AgentName),
					"subtitle": fmt.Sprintf("工作区 %s · 耗时 %.1fs", p.WorkspaceSlug, float64(durationMs)/1000.0),
					"theme":    "purple",
					"tag":      "Multica Runtime",
				},
				"elements": []any{
					map[string]any{
						"type": "actions",
						"actions": []any{
							map[string]any{
								"id":        "open-multica-session",
								"text":      "在 Multica 查看回放",
								"style":     "default",
								"actionKey": "OPEN_MULTICA",
								"url":       p.SessionURL,
							},
						},
					},
				},
			}
		}
		h.postExternalCallbackJSON(ctx, client, p.Callback.BridgeURL, p.Callback.CallbackToken, payload)
	}
}

func (h *Handler) resolveExternalTaskReply(ctx context.Context, sessionID pgtype.UUID, task db.AgentTaskQueue, streamedText string) string {
	if msgs, err := h.Queries.ListChatMessages(ctx, sessionID); err == nil {
		for i := len(msgs) - 1; i >= 0; i-- {
			if msgs[i].TaskID == task.ID && msgs[i].Role == "assistant" && strings.TrimSpace(msgs[i].Content) != "" {
				return msgs[i].Content
			}
		}
	}
	if len(task.Result) > 0 {
		var result struct {
			Output string `json:"output"`
		}
		if err := json.Unmarshal(task.Result, &result); err == nil && strings.TrimSpace(result.Output) != "" {
			return result.Output
		}
	}
	return strings.TrimSpace(streamedText)
}

func (h *Handler) postExternalCallbackJSON(ctx context.Context, client *http.Client, targetURL, bearerToken string, payload any) ([]byte, int) {
	body, err := json.Marshal(payload)
	if err != nil {
		return nil, 0
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, targetURL, bytes.NewReader(body))
	if err != nil {
		slog.Warn("external bridge callback request build failed", "url", targetURL, "error", err)
		return nil, 0
	}
	req.Header.Set("Content-Type", "application/json")
	if tok := strings.TrimSpace(bearerToken); tok != "" {
		req.Header.Set("Authorization", "Bearer "+tok)
	}
	resp, err := client.Do(req)
	if err != nil {
		slog.Warn("external bridge callback delivery failed", "url", targetURL, "error", err)
		return nil, 0
	}
	defer resp.Body.Close()
	respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 16384))
	if resp.StatusCode >= 400 {
		slog.Warn("external bridge callback rejected", "url", targetURL, "status", resp.StatusCode, "body", string(respBody))
	}
	return respBody, resp.StatusCode
}

type externalJiraParseResult struct {
	CleanMarkdown      string
	Summary            string
	JiraPayloadActions []map[string]any
	MutatingActions    []map[string]any
	HasMutating        bool
}

var (
	jiraActionsFenceRe = regexp.MustCompile("(?is)```jira-actions\\s*([\\s\\S]*?)```")
	jiraIssueKeyRe     = regexp.MustCompile(`\b([A-Z][A-Z0-9]{1,9}-\d+)\b`)
)

// parseExternalJiraActions extracts an optional ```jira-actions { ... } ``` JSON block
// from a Multica Agent reply, strips raw JSON from human-facing Markdown, and returns
// canonical Jira callback actions plus mutating action metadata for approval tracking.
func parseExternalJiraActions(rawReply, agentName, sessionURL string) externalJiraParseResult {
	trimmed := strings.TrimSpace(rawReply)
	cleanMarkdown := trimmed
	var summary string
	var mutating []map[string]any
	var explicitComment string

	if match := jiraActionsFenceRe.FindStringSubmatchIndex(trimmed); match != nil {
		blockJSON := strings.TrimSpace(trimmed[match[2]:match[3]])
		var parsed struct {
			Summary string           `json:"summary"`
			Actions []map[string]any `json:"actions"`
		}
		if json.Unmarshal([]byte(blockJSON), &parsed) == nil {
			summary = strings.TrimSpace(parsed.Summary)
			for _, item := range parsed.Actions {
				normalized, typ := normalizeExternalJiraAction(item)
				if normalized == nil {
					continue
				}
				if typ == "COMMENT" {
					if b, ok := normalized["body"].(string); ok && explicitComment == "" {
						explicitComment = b
					}
					continue
				}
				mutating = append(mutating, normalized)
			}
			cleanMarkdown = strings.TrimSpace(trimmed[:match[0]] + "\n" + trimmed[match[1]:])
		}
	}

	if cleanMarkdown == "" && summary != "" {
		cleanMarkdown = summary
	}
	if summary == "" {
		summary = trimRunesWithEllipsis(strings.ReplaceAll(cleanMarkdown, "\n", " "), 180)
	}

	commentText := cleanMarkdown
	if explicitComment != "" && commentText == "" {
		commentText = explicitComment
	}
	escaped := strings.ReplaceAll(html.EscapeString(strings.TrimSpace(commentText)), "\n", "<br/>")
	commentHTML := fmt.Sprintf(
		"<p><strong>[Multica Agent · %s]</strong></p><p>%s</p><p><a href=\"%s\" target=\"_blank\" rel=\"noopener noreferrer\">在 Multica 查看完整执行会话</a></p>",
		html.EscapeString(agentName),
		escaped,
		html.EscapeString(sessionURL),
	)

	payloadActions := []map[string]any{
		{
			"type": "COMMENT",
			"body": commentHTML,
		},
	}
	payloadActions = append(payloadActions, mutating...)

	return externalJiraParseResult{
		CleanMarkdown:      cleanMarkdown,
		Summary:            summary,
		JiraPayloadActions: payloadActions,
		MutatingActions:    mutating,
		HasMutating:        len(mutating) > 0,
	}
}

func normalizeExternalJiraAction(raw map[string]any) (map[string]any, string) {
	if raw == nil {
		return nil, ""
	}
	typ, _ := raw["type"].(string)
	typ = strings.ToUpper(strings.TrimSpace(typ))
	switch typ {
	case "COMMENT":
		body, _ := raw["body"].(string)
		body = strings.TrimSpace(body)
		if body == "" {
			return nil, ""
		}
		return map[string]any{"type": "COMMENT", "body": body}, "COMMENT"
	case "CREATE_SUBTASK":
		title, _ := raw["title"].(string)
		title = strings.TrimSpace(title)
		if title == "" {
			return nil, ""
		}
		out := map[string]any{"type": "CREATE_SUBTASK", "title": title}
		if desc, ok := raw["description"].(string); ok && strings.TrimSpace(desc) != "" {
			out["description"] = strings.TrimSpace(desc)
		}
		if sp, ok := raw["storyPoints"].(float64); ok && sp >= 0 {
			out["storyPoints"] = int(sp)
		} else if sp, ok := raw["story_points"].(float64); ok && sp >= 0 {
			out["storyPoints"] = int(sp)
		}
		return out, "CREATE_SUBTASK"
	case "TRANSITION_STATUS":
		statusKey, _ := raw["statusKey"].(string)
		if strings.TrimSpace(statusKey) == "" {
			statusKey, _ = raw["status_key"].(string)
		}
		if strings.TrimSpace(statusKey) == "" {
			statusKey, _ = raw["targetStatusKey"].(string)
		}
		statusKey = strings.ToUpper(strings.TrimSpace(statusKey))
		if statusKey == "" {
			return nil, ""
		}
		out := map[string]any{"type": "TRANSITION_STATUS", "statusKey": statusKey}
		if c, ok := raw["comment"].(string); ok && strings.TrimSpace(c) != "" {
			out["comment"] = strings.TrimSpace(c)
		}
		return out, "TRANSITION_STATUS"
	case "UPDATE_FIELDS":
		out := map[string]any{"type": "UPDATE_FIELDS"}
		if p, ok := raw["priority"].(string); ok && strings.TrimSpace(p) != "" {
			out["priority"] = strings.ToUpper(strings.TrimSpace(p))
		}
		if sp, ok := raw["storyPoints"].(float64); ok && sp >= 0 {
			out["storyPoints"] = int(sp)
		}
		if labels, ok := raw["labels"].([]any); ok && len(labels) > 0 {
			strLabels := make([]string, 0, len(labels))
			for _, l := range labels {
				if s := strings.TrimSpace(fmt.Sprint(l)); s != "" {
					strLabels = append(strLabels, s)
				}
			}
			if len(strLabels) > 0 {
				out["labels"] = strLabels
			}
		}
		if len(out) == 1 {
			return nil, ""
		}
		return out, "UPDATE_FIELDS"
	default:
		return nil, ""
	}
}

func nullableText(s string) any {
	trimmed := strings.TrimSpace(s)
	if trimmed == "" {
		return nil
	}
	return trimmed
}

func (h *Handler) recordExternalTaskLinkDispatch(
	ctx context.Context,
	workspaceID, sessionID, taskID, agentID pgtype.UUID,
	sessionTitle string,
	cb *ExternalCollaborationCallback,
	ext *ExternalCollaborationContext,
) {
	if h.DB == nil {
		return
	}
	sourceSystem := "jira"
	var jiraRunID, issueKey, issueTitle, issueURL, statusName, hximChanID, hximChanName, hximURL string
	if cb != nil {
		jiraRunID = strings.TrimSpace(cb.JiraRunID)
		hximChanID = strings.TrimSpace(cb.ChannelID)
		hximChanName = strings.TrimSpace(cb.SourceLabel)
		if jiraRunID == "" && hximChanID != "" {
			sourceSystem = "hxim"
		}
	}
	if ext != nil {
		if strings.TrimSpace(ext.SourceSystem) != "" {
			sourceSystem = strings.TrimSpace(ext.SourceSystem)
		}
		if strings.TrimSpace(ext.JiraIssueKey) != "" {
			issueKey = strings.TrimSpace(ext.JiraIssueKey)
		}
		if strings.TrimSpace(ext.JiraIssueTitle) != "" {
			issueTitle = strings.TrimSpace(ext.JiraIssueTitle)
		}
		if strings.TrimSpace(ext.JiraIssueURL) != "" {
			issueURL = strings.TrimSpace(ext.JiraIssueURL)
		}
		if strings.TrimSpace(ext.JiraStatusName) != "" {
			statusName = strings.TrimSpace(ext.JiraStatusName)
		}
		if strings.TrimSpace(ext.HximChannelID) != "" {
			hximChanID = strings.TrimSpace(ext.HximChannelID)
		}
		if strings.TrimSpace(ext.HximChannelName) != "" {
			hximChanName = strings.TrimSpace(ext.HximChannelName)
		}
		if strings.TrimSpace(ext.HximURL) != "" {
			hximURL = strings.TrimSpace(ext.HximURL)
		}
	}
	if issueKey == "" {
		if m := jiraIssueKeyRe.FindStringSubmatch(sessionTitle); len(m) > 1 {
			issueKey = m[1]
		}
	}
	_, err := h.DB.Exec(ctx, `
		INSERT INTO external_task_links (
			workspace_id, session_id, task_id, agent_id, source_system,
			jira_run_id, jira_issue_key, jira_issue_title, jira_issue_url, jira_status_name,
			hxim_channel_id, hxim_channel_name, hxim_url,
			execution_status, approval_status
		) VALUES (
			$1, $2, $3, $4, $5,
			$6, $7, $8, $9, $10,
			$11, $12, $13,
			'running', 'none'
		)
	`, workspaceID, sessionID, taskID, agentID, sourceSystem,
		nullableText(jiraRunID), nullableText(issueKey), nullableText(issueTitle), nullableText(issueURL), nullableText(statusName),
		nullableText(hximChanID), nullableText(hximChanName), nullableText(hximURL),
	)
	if err != nil {
		slog.Warn("external task link insert failed", "error", err)
	}
}

func (h *Handler) updateExternalTaskLinkCompletion(
	ctx context.Context,
	taskID pgtype.UUID,
	execStatus, approvalStatus, summary string,
	actions []map[string]any,
) {
	if h.DB == nil {
		return
	}
	actionsBytes, err := json.Marshal(actions)
	if err != nil || actions == nil {
		actionsBytes = []byte("[]")
	}
	_, execErr := h.DB.Exec(ctx, `
		UPDATE external_task_links
		SET execution_status = $2,
			approval_status = $3,
			summary = COALESCE($4, summary),
			proposed_actions_json = $5::jsonb,
			updated_at = NOW()
		WHERE task_id = $1
	`, taskID, execStatus, approvalStatus, nullableText(summary), string(actionsBytes))
	if execErr != nil {
		slog.Warn("external task link completion update failed", "error", execErr)
	}
}

const selectExternalTaskLinksBase = `
	SELECT
		l.id, l.workspace_id, l.session_id, l.task_id, l.agent_id,
		COALESCE(a.name, ''), COALESCE(s.title, ''),
		l.source_system, COALESCE(l.jira_run_id, ''),
		COALESCE(l.jira_issue_key, ''), COALESCE(l.jira_issue_title, ''),
		COALESCE(l.jira_issue_url, ''), COALESCE(l.jira_status_name, ''),
		COALESCE(l.hxim_channel_id, ''), COALESCE(l.hxim_channel_name, ''), COALESCE(l.hxim_url, ''),
		l.execution_status, l.approval_status, COALESCE(l.summary, ''),
		l.proposed_actions_json, COALESCE(l.resolved_by, ''), COALESCE(l.resolved_note, ''),
		l.resolved_at, l.created_at, l.updated_at
	FROM external_task_links l
	LEFT JOIN agent a ON a.id = l.agent_id
	LEFT JOIN chat_session s ON s.id = l.session_id
`

func scanExternalTaskLinkRow(rows pgx.Rows) (ExternalTaskLinkDTO, error) {
	var (
		id, wsID, sessID, taskID, agentID pgtype.UUID
		actionsRaw                        []byte
		resolvedAt                        pgtype.Timestamptz
		createdAt, updatedAt              pgtype.Timestamptz
		item                              ExternalTaskLinkDTO
	)
	err := rows.Scan(
		&id, &wsID, &sessID, &taskID, &agentID,
		&item.AgentName, &item.SessionTitle,
		&item.SourceSystem, &item.JiraRunID,
		&item.JiraIssueKey, &item.JiraIssueTitle,
		&item.JiraIssueURL, &item.JiraStatusName,
		&item.HximChannelID, &item.HximChannelName, &item.HximURL,
		&item.ExecutionStatus, &item.ApprovalStatus, &item.Summary,
		&actionsRaw, &item.ResolvedBy, &item.ResolvedNote,
		&resolvedAt, &createdAt, &updatedAt,
	)
	if err != nil {
		return ExternalTaskLinkDTO{}, err
	}
	item.ID = uuidToString(id)
	item.WorkspaceID = uuidToString(wsID)
	item.SessionID = uuidToString(sessID)
	item.TaskID = uuidToString(taskID)
	item.AgentID = uuidToString(agentID)
	if len(actionsRaw) > 0 {
		_ = json.Unmarshal(actionsRaw, &item.ProposedActions)
	}
	if item.ProposedActions == nil {
		item.ProposedActions = []map[string]any{}
	}
	if resolvedAt.Valid {
		ts := timestampToString(resolvedAt)
		item.ResolvedAt = &ts
	}
	item.CreatedAt = timestampToString(createdAt)
	item.UpdatedAt = timestampToString(updatedAt)
	return item, nil
}

// ListExternalTaskLinks returns Jira/HXIM work-order links in the active workspace,
// optionally filtered by session_id or issue_key.
func (h *Handler) ListExternalTaskLinks(w http.ResponseWriter, r *http.Request) {
	if _, ok := requireUserID(w, r); !ok {
		return
	}
	workspaceID := ctxWorkspaceID(r.Context())
	workspaceUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace id")
	if !ok {
		return
	}

	querySQL := selectExternalTaskLinksBase + ` WHERE l.workspace_id = $1`
	args := []any{workspaceUUID}
	argIdx := 2

	if sessionFilter := strings.TrimSpace(r.URL.Query().Get("session_id")); sessionFilter != "" {
		sessionUUID, valid := parseUUIDOrBadRequest(w, sessionFilter, "session_id")
		if !valid {
			return
		}
		querySQL += fmt.Sprintf(" AND l.session_id = $%d", argIdx)
		args = append(args, sessionUUID)
		argIdx++
	}
	if issueFilter := strings.TrimSpace(r.URL.Query().Get("issue_key")); issueFilter != "" {
		querySQL += fmt.Sprintf(" AND UPPER(COALESCE(l.jira_issue_key, '')) = $%d", argIdx)
		args = append(args, strings.ToUpper(issueFilter))
		argIdx++
	}
	querySQL += " ORDER BY l.created_at DESC LIMIT 100"

	rows, err := h.DB.Query(r.Context(), querySQL, args...)
	if err != nil {
		slog.Warn("list external task links failed", "error", err)
		writeError(w, http.StatusInternalServerError, "failed to list external links")
		return
	}
	defer rows.Close()

	links := make([]ExternalTaskLinkDTO, 0)
	for rows.Next() {
		item, scanErr := scanExternalTaskLinkRow(rows)
		if scanErr != nil {
			slog.Warn("scan external task link failed", "error", scanErr)
			writeError(w, http.StatusInternalServerError, "failed to read external links")
			return
		}
		links = append(links, item)
	}
	if err := rows.Err(); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to iterate external links")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"links": links})
}

type decideExternalTaskLinkRequest struct {
	Decision       string `json:"decision"`
	ActorName      string `json:"actor_name,omitempty"`
	Note           string `json:"note,omitempty"`
	JiraStatusName string `json:"jira_status_name,omitempty"`
}

// DecideExternalTaskLink synchronizes human approval or rejection decisions from HXIM/Jira
// back onto the tracked Multica external work-order link.
func (h *Handler) DecideExternalTaskLink(w http.ResponseWriter, r *http.Request) {
	if _, ok := requireUserID(w, r); !ok {
		return
	}
	workspaceID := ctxWorkspaceID(r.Context())
	workspaceUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace id")
	if !ok {
		return
	}
	jiraRunID := strings.TrimSpace(chi.URLParam(r, "jiraRunId"))
	if jiraRunID == "" {
		writeError(w, http.StatusBadRequest, "jiraRunId is required")
		return
	}

	var req decideExternalTaskLinkRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	decision := strings.ToLower(strings.TrimSpace(req.Decision))
	if decision != "approved" && decision != "rejected" {
		writeError(w, http.StatusBadRequest, "decision must be 'approved' or 'rejected'")
		return
	}

	tag, err := h.DB.Exec(r.Context(), `
		UPDATE external_task_links
		SET approval_status = $3,
			resolved_by = COALESCE($4, resolved_by),
			resolved_note = COALESCE($5, resolved_note),
			jira_status_name = COALESCE($6, jira_status_name),
			resolved_at = NOW(),
			updated_at = NOW()
		WHERE workspace_id = $1 AND jira_run_id = $2
	`, workspaceUUID, jiraRunID, decision, nullableText(req.ActorName), nullableText(req.Note), nullableText(req.JiraStatusName))
	if err != nil {
		slog.Warn("decide external task link update failed", "error", err)
		writeError(w, http.StatusInternalServerError, "failed to update external link decision")
		return
	}
	if tag.RowsAffected() == 0 {
		writeError(w, http.StatusNotFound, "external task link not found")
		return
	}

	rows, err := h.DB.Query(r.Context(), selectExternalTaskLinksBase+` WHERE l.workspace_id = $1 AND l.jira_run_id = $2 LIMIT 1`, workspaceUUID, jiraRunID)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "approval_status": decision})
		return
	}
	defer rows.Close()
	if rows.Next() {
		item, scanErr := scanExternalTaskLinkRow(rows)
		if scanErr == nil {
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "link": item})
			return
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "approval_status": decision})
}
