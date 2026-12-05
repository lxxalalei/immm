package handler

import (
	"context"
	"crypto/hmac"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/auth"
	"github.com/multica-ai/multica/server/internal/projectaccess"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/dbid"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

// ServerUserDTO matches HXIM's User/ServerUserDTO schema.
type ServerUserDTO struct {
	ID           string            `json:"id"`
	Name         string            `json:"name"`
	Email        string            `json:"email"`
	AvatarColor  string            `json:"avatarColor"`
	AvatarURL    *string           `json:"avatarUrl"`
	Initials     string            `json:"initials"`
	Role         string            `json:"role"`
	Title        *string           `json:"title"`
	Department   *string           `json:"department"`
	UserType     string            `json:"userType"` // HUMAN | BOT
	IsBot        bool              `json:"isBot"`
	AgentProfile *ImAgentProfileDTO `json:"agentProfile"`
}

// ImAgentProfileDTO mirrors HXIM's agentProfile field on digital-employee users.
type ImAgentProfileDTO struct {
	AgentID            string  `json:"agentId"`
	Slug               string  `json:"slug"`
	Name               string  `json:"name"`
	Mode               string  `json:"mode"` // MULTICA | LLM | WEBHOOK
	ModelName          *string `json:"modelName"`
	APIBaseURL         *string `json:"apiBaseUrl"`
	HasModelConfigured bool    `json:"hasModelConfigured"`
}

// ImAttachmentDTO represents a chat attachment downloadable from Multica /api/im/attachments/{id}.
type ImAttachmentDTO struct {
	ID        string  `json:"id"`
	ChannelID string  `json:"channelId"`
	MessageID *string `json:"messageId"`
	UploaderID string `json:"uploaderId"`
	Filename  string  `json:"filename"`
	MimeType  string  `json:"mimeType"`
	SizeBytes int64   `json:"sizeBytes"`
	URL       string  `json:"url"`
	CreatedAt string  `json:"createdAt"`
}

// ImMessageReactionDTO stores emoji reactions on IM messages.
type ImMessageReactionDTO struct {
	Emoji   string   `json:"emoji"`
	Count   int      `json:"count"`
	Users   []string `json:"users"`
	UserIDs []string `json:"userIds"`
}

// ImMessageDTO matches HXIM's ImMessageDTO contract.
type ImMessageDTO struct {
	ID                 string                 `json:"id"`
	ChannelID          string                 `json:"channelId"`
	Seq                int                    `json:"seq"`
	SenderID           string                 `json:"senderId"`
	Sender             ServerUserDTO          `json:"sender"`
	Kind               string                 `json:"kind"`
	Content            string                 `json:"content"`
	Mentions           []string               `json:"mentions"`
	Reactions          []ImMessageReactionDTO `json:"reactions"`
	ReplyTo            *ImReplyToDTO          `json:"replyTo"`
	Card               *FeishuCardDTO         `json:"card"`
	TicketHandover     json.RawMessage        `json:"ticketHandover"`
	AgentTrace         json.RawMessage        `json:"agentTrace"`
	CardResolvedAt     *string                `json:"cardResolvedAt"`
	CardResolvedByName *string                `json:"cardResolvedByName"`
	CardResolvedText   *string                `json:"cardResolvedText"`
	IsPinned           bool                   `json:"isPinned"`
	EditedAt           *string                `json:"editedAt"`
	RecalledAt         *string                `json:"recalledAt"`
	Attachments        []ImAttachmentDTO      `json:"attachments"`
	CreatedAt          string                 `json:"createdAt"`
}

// ImReplyToDTO describes the quoted parent message snippet.
type ImReplyToDTO struct {
	ID         string `json:"id"`
	SenderName string `json:"senderName"`
	Text       string `json:"text"`
}

// ImChannelDTO matches HXIM's ImChannelDTO contract.
type ImChannelDTO struct {
	ID                  string               `json:"id"`
	Name                string               `json:"name"`
	Type                string               `json:"type"`
	Category            string               `json:"category"`
	Avatar              *string              `json:"avatar"`
	Notice              *string              `json:"notice"`
	ProjectID           *string              `json:"projectId"`
	IssueID             *string              `json:"issueId"`
	IssueKey            *string              `json:"issueKey"`
	IssueTitle          *string              `json:"issueTitle"`
	IssueStatusName     *string              `json:"issueStatusName"`
	IssueStatusCategory *string              `json:"issueStatusCategory"`
	IssuePriority       *string              `json:"issuePriority"`
	IsPinned            bool                 `json:"isPinned"`
	SessionStatus       string               `json:"sessionStatus"`
	SeqCounter          int                  `json:"seqCounter"`
	UnreadCount         int                  `json:"unreadCount"`
	IsMuted             bool                 `json:"isMuted"`
	MemberIDs           []string             `json:"memberIds"`
	LastMessage         *ImChannelLastMsgDTO `json:"lastMessage"`
	CreatedAt           string               `json:"createdAt"`
	UpdatedAt           string               `json:"updatedAt"`
}

// ImChannelLastMsgDTO previews the latest message in a conversation list item.
type ImChannelLastMsgDTO struct {
	SenderName string `json:"senderName"`
	Content    string `json:"content"`
	Time       string `json:"time"`
}

// ImInsertParams inserts a new message into im_message and emits an SSE event.
type ImInsertParams struct {
	ChannelID      string
	SenderType     string // member | agent | system
	SenderID       string
	Kind           string // TEXT | CARD | SYSTEM | FILE
	Content        string
	Mentions       []string
	ReplyToID      string
	Card           *FeishuCardDTO
	TicketHandover json.RawMessage
	AgentTrace     json.RawMessage
}

// ImRealtimePacket is broadcast over /api/im/stream SSE subscribers.
type ImRealtimePacket struct {
	Event       string          `json:"event"`
	ChannelID   string          `json:"channelId,omitempty"`
	UserID      string          `json:"userId,omitempty"`
	LastReadSeq *int            `json:"lastReadSeq,omitempty"`
	MessageID   string          `json:"messageId,omitempty"`
	Card        *FeishuCardDTO  `json:"card,omitempty"`
	Data        any             `json:"data,omitempty"`
}

type imSSEClient struct {
	userID      string
	workspaceID string
	ch          chan ImRealtimePacket
}

type imSSEHub struct {
	mu      sync.RWMutex
	clients map[*imSSEClient]struct{}
}

func (h *Handler) imHub() *imSSEHub {
	h.imHubOnce.Do(func() {
		h.imHubInst = &imSSEHub{
			clients: make(map[*imSSEClient]struct{}),
		}
	})
	return h.imHubInst
}

func (hub *imSSEHub) subscribe(userID, workspaceID string) *imSSEClient {
	c := &imSSEClient{
		userID:      userID,
		workspaceID: workspaceID,
		ch:          make(chan ImRealtimePacket, 64),
	}
	hub.mu.Lock()
	hub.clients[c] = struct{}{}
	hub.mu.Unlock()
	return c
}

func (hub *imSSEHub) unsubscribe(c *imSSEClient) {
	hub.mu.Lock()
	delete(hub.clients, c)
	close(c.ch)
	hub.mu.Unlock()
}

func (hub *imSSEHub) broadcast(workspaceID string, pkt ImRealtimePacket) {
	if hub == nil {
		return
	}
	hub.mu.RLock()
	defer hub.mu.RUnlock()
	for c := range hub.clients {
		if workspaceID != "" && c.workspaceID != "" && c.workspaceID != workspaceID {
			continue
		}
		select {
		case c.ch <- pkt:
		default:
			// Slow consumer drops packet rather than stalling mutations.
		}
	}
}

func hashImPassword(password string) (string, error) {
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	dk, err := pbkdf2.Key(sha256.New, password, salt, 60000, 32)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("pbkdf2_sha256$%s$%s", hex.EncodeToString(salt), hex.EncodeToString(dk)), nil
}

func verifyImPassword(password, stored string) bool {
	if strings.HasPrefix(stored, "pbkdf2_sha256$") {
		parts := strings.Split(stored, "$")
		if len(parts) != 3 {
			return false
		}
		salt, err := hex.DecodeString(parts[1])
		if err != nil {
			return false
		}
		expected, err := hex.DecodeString(parts[2])
		if err != nil {
			return false
		}
		actual, err := pbkdf2.Key(sha256.New, password, salt, 60000, len(expected))
		if err != nil || len(actual) != len(expected) {
			return false
		}
		return subtle.ConstantTimeCompare(actual, expected) == 1
	}
	return false
}

func imUploadRoot() string {
	base := strings.TrimSpace(os.Getenv("LOCAL_UPLOAD_DIR"))
	if base == "" {
		base = "./data/uploads"
	}
	dir := filepath.Join(base, "im")
	_ = os.MkdirAll(dir, 0o755)
	return dir
}

func computeInitials(name string) string {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" {
		return "?"
	}
	runes := []rune(trimmed)
	if len(runes) <= 2 {
		return strings.ToUpper(trimmed)
	}
	// If CJK name, last 2 runes read most naturally on avatars; for ASCII use first letters.
	if runes[0] > 127 {
		return string(runes[len(runes)-2:])
	}
	parts := strings.Fields(trimmed)
	if len(parts) >= 2 {
		return strings.ToUpper(string([]rune(parts[0])[:1]) + string([]rune(parts[1])[:1]))
	}
	return strings.ToUpper(string(runes[:2]))
}

func deterministicAvatarColor(seed string) string {
	palette := []string{"#2563eb", "#0f766e", "#7c3aed", "#c2410c", "#0369a1", "#4f46e5", "#18181b"}
	var sum int
	for _, r := range seed {
		sum += int(r)
	}
	return palette[sum%len(palette)]
}

func safeParseUUID(raw string) pgtype.UUID {
	parsed, err := uuid.Parse(strings.TrimSpace(raw))
	if err != nil {
		return pgtype.UUID{}
	}
	return pgtype.UUID{Bytes: parsed, Valid: true}
}

func (h *Handler) resolveDefaultImWorkspace(ctx context.Context, userID pgtype.UUID) (db.Workspace, error) {
	var wsID pgtype.UUID
	if userID.Valid {
		err := h.DB.QueryRow(ctx, `
			SELECT w.id
			FROM workspace w
			JOIN member m ON m.workspace_id = w.id
			WHERE m.user_id = $1
			ORDER BY m.pinned_at DESC NULLS LAST, w.created_at ASC
			LIMIT 1
		`, userID).Scan(&wsID)
		if err == nil && wsID.Valid {
			return h.Queries.GetWorkspace(ctx, wsID)
		}
	}
	if err := h.DB.QueryRow(ctx, `SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1`).Scan(&wsID); err != nil {
		return db.Workspace{}, err
	}
	return h.Queries.GetWorkspace(ctx, wsID)
}

func extractImToken(r *http.Request) string {
	if authHdr := strings.TrimSpace(r.Header.Get("Authorization")); strings.HasPrefix(strings.ToLower(authHdr), "bearer ") {
		if tok := strings.TrimSpace(authHdr[7:]); tok != "" {
			return tok
		}
	}
	if qTok := strings.TrimSpace(r.URL.Query().Get("token")); qTok != "" {
		return qTok
	}
	if cookie, err := r.Cookie("multica_auth"); err == nil && strings.TrimSpace(cookie.Value) != "" {
		return strings.TrimSpace(cookie.Value)
	}
	return ""
}

func (h *Handler) authenticateIM(w http.ResponseWriter, r *http.Request) (db.User, db.Workspace, bool) {
	tok := extractImToken(r)
	var userID string
	if tok != "" {
		if strings.HasPrefix(tok, "mul_") {
			pat, err := h.Queries.GetPersonalAccessTokenByHash(r.Context(), auth.HashToken(tok))
			if err == nil && (!pat.ExpiresAt.Valid || pat.ExpiresAt.Time.After(time.Now())) {
				userID = uuidToString(pat.UserID)
			}
		} else if claims, err := auth.ParseSessionToken(tok); err == nil {
			if sub, _ := claims["sub"].(string); strings.TrimSpace(sub) != "" {
				userID = strings.TrimSpace(sub)
			}
		}
	}
	if userID == "" {
		// Fall back if request arrived through middleware.Auth
		if hdrID := strings.TrimSpace(r.Header.Get("X-User-ID")); hdrID != "" {
			userID = hdrID
		}
	}
	if userID == "" {
		writeError(w, http.StatusUnauthorized, "未登录或登录已过期")
		return db.User{}, db.Workspace{}, false
	}
	userUUID := safeParseUUID(userID)
	if !userUUID.Valid {
		writeError(w, http.StatusUnauthorized, "无效的用户凭证")
		return db.User{}, db.Workspace{}, false
	}
	user, err := h.Queries.GetUser(r.Context(), userUUID)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "用户不存在")
		return db.User{}, db.Workspace{}, false
	}
	wsIDHdr := strings.TrimSpace(r.Header.Get("X-Workspace-ID"))
	var ws db.Workspace
	if wsIDHdr != "" {
		if wsUUID := safeParseUUID(wsIDHdr); wsUUID.Valid {
			ws, err = h.Queries.GetWorkspace(r.Context(), wsUUID)
		} else {
			err = pgx.ErrNoRows
		}
	} else {
		ws, err = h.resolveDefaultImWorkspace(r.Context(), user.ID)
	}
	if err != nil {
		writeError(w, http.StatusNotFound, "未找到可用工作区")
		return db.User{}, db.Workspace{}, false
	}
	return user, ws, true
}

func (h *Handler) serializeImActors(ctx context.Context, wsUUID pgtype.UUID) ([]ServerUserDTO, map[string]ServerUserDTO) {
	actors := make([]ServerUserDTO, 0)
	actorMap := make(map[string]ServerUserDTO)

	rows, err := h.DB.Query(ctx, `
		SELECT u.id, u.name, u.email, u.avatar_url, m.role,
		       p.title, p.department, p.avatar_color
		FROM member m
		JOIN "user" u ON u.id = m.user_id
		LEFT JOIN user_im_profile p ON p.user_id = u.id
		WHERE m.workspace_id = $1
		ORDER BY u.created_at ASC
	`, wsUUID)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var uid pgtype.UUID
			var name, email, role string
			var avatarURL, title, dept, avatarColor pgtype.Text
			if rows.Scan(&uid, &name, &email, &avatarURL, &role, &title, &dept, &avatarColor) != nil {
				continue
			}
			idStr := uuidToString(uid)
			color := deterministicAvatarColor(idStr)
			if avatarColor.Valid && strings.TrimSpace(avatarColor.String) != "" {
				color = avatarColor.String
			}
			deptStr := "产研协同"
			if dept.Valid && strings.TrimSpace(dept.String) != "" {
				deptStr = dept.String
			}
			titleStr := textToPtr(title)
			dto := ServerUserDTO{
				ID:          idStr,
				Name:        name,
				Email:       email,
				AvatarColor: color,
				AvatarURL:   textToPtr(avatarURL),
				Initials:    computeInitials(name),
				Role:        role,
				Title:       titleStr,
				Department:  &deptStr,
				UserType:    "HUMAN",
				IsBot:       false,
			}
			actors = append(actors, dto)
			actorMap[idStr] = dto
		}
	}

	agRows, err := h.DB.Query(ctx, `
		SELECT id, name, avatar_url, runtime_mode, description, model
		FROM agent
		WHERE workspace_id = $1 AND archived_at IS NULL
		ORDER BY created_at ASC
	`, wsUUID)
	if err == nil {
		defer agRows.Close()
		for agRows.Next() {
			var aid pgtype.UUID
			var name, rmode, desc string
			var avatarURL, model pgtype.Text
			if agRows.Scan(&aid, &name, &avatarURL, &rmode, &desc, &model) != nil {
				continue
			}
			idStr := uuidToString(aid)
			dept := "智能体"
			roleTitle := desc
			if strings.TrimSpace(roleTitle) == "" {
				roleTitle = "Multica 数字员工"
			}
			modelPtr := textToPtr(model)
			dto := ServerUserDTO{
				ID:          idStr,
				Name:        name,
				Email:       fmt.Sprintf("agent-%s@multica.local", idStr[:8]),
				AvatarColor: "#18181b",
				AvatarURL:   textToPtr(avatarURL),
				Initials:    computeInitials(name),
				Role:        roleTitle,
				Title:       &roleTitle,
				Department:  &dept,
				UserType:    "BOT",
				IsBot:       true,
				AgentProfile: &ImAgentProfileDTO{
					AgentID:            idStr,
					Slug:               strings.ToLower(strings.ReplaceAll(name, " ", "-")),
					Name:               name,
					Mode:               "MULTICA",
					ModelName:          modelPtr,
					APIBaseURL:         nil,
					HasModelConfigured: true,
				},
			}
			actors = append(actors, dto)
			actorMap[idStr] = dto
		}
	}

	// Virtual webhook / system notification sender used when external triggers omit a specific bot_agent_id.
	dept := "自动通知"
	sysTitle := "系统通知助手"
	sysBot := ServerUserDTO{
		ID:          "bot-log",
		Name:        "系统通知",
		Email:       "bot-log@multica.local",
		AvatarColor: "#475569",
		Initials:    "通知",
		Role:        sysTitle,
		Title:       &sysTitle,
		Department:  &dept,
		UserType:    "BOT",
		IsBot:       true,
	}
	actors = append(actors, sysBot)
	actorMap["bot-log"] = sysBot

	return actors, actorMap
}

// ImAuthLogin handles POST /api/auth/login for HXIM clients, issuing native Multica JWT tokens.
func (h *Handler) ImAuthLogin(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "无效的请求体")
		return
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))
	if email == "" || req.Password == "" {
		writeError(w, http.StatusBadRequest, "请输入邮箱和密码")
		return
	}
	if email == "arale@jira-custom.local" {
		email = "arale@multica.local"
	}

	var uid pgtype.UUID
	var storedHash pgtype.Text
	err := h.DB.QueryRow(r.Context(), `
		SELECT u.id, p.password_hash
		FROM "user" u
		LEFT JOIN user_im_profile p ON p.user_id = u.id
		WHERE LOWER(u.email) = $1
		LIMIT 1
	`, email).Scan(&uid, &storedHash)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusUnauthorized, "账号或密码不正确")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "登录验证失败")
		return
	}

	if !storedHash.Valid || !verifyImPassword(req.Password, storedHash.String) {
		writeError(w, http.StatusUnauthorized, "账号或密码不正确")
		return
	}

	user, err := h.Queries.GetUser(r.Context(), uid)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "读取用户信息失败")
		return
	}
	ws, err := h.resolveDefaultImWorkspace(r.Context(), user.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "未关联可用工作区")
		return
	}

	tok, err := h.issueJWT(user)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "签发认证令牌失败")
		return
	}
	_, actorMap := h.serializeImActors(r.Context(), ws.ID)
	dto := actorMap[uuidToString(user.ID)]
	if dto.ID == "" {
		dto = ServerUserDTO{
			ID:          uuidToString(user.ID),
			Name:        user.Name,
			Email:       user.Email,
			AvatarColor: deterministicAvatarColor(uuidToString(user.ID)),
			Initials:    computeInitials(user.Name),
			Role:        "member",
			UserType:    "HUMAN",
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"token": tok,
		"user":  dto,
	})
}

// ImAuthRegister handles POST /api/auth/register for new HXIM accounts inside the Multica workspace.
func (h *Handler) ImAuthRegister(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name       string `json:"name"`
		Email      string `json:"email"`
		Password   string `json:"password"`
		Title      string `json:"title"`
		Department string `json:"department"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "无效的请求体")
		return
	}
	name := strings.TrimSpace(req.Name)
	email := strings.ToLower(strings.TrimSpace(req.Email))
	if name == "" || email == "" || len(req.Password) < 6 {
		writeError(w, http.StatusBadRequest, "姓名、邮箱且至少6位密码为必填项")
		return
	}

	var exists bool
	if h.DB.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM "user" WHERE LOWER(email) = $1)`, email).Scan(&exists) == nil && exists {
		writeError(w, http.StatusConflict, "该邮箱已注册")
		return
	}

	hash, err := hashImPassword(req.Password)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "密码加密失败")
		return
	}

	var ws db.Workspace
	if wsHdr := strings.TrimSpace(r.Header.Get("X-Workspace-ID")); wsHdr != "" {
		if wsUUID := safeParseUUID(wsHdr); wsUUID.Valid {
			ws, err = h.Queries.GetWorkspace(r.Context(), wsUUID)
		} else {
			err = pgx.ErrNoRows
		}
	} else {
		ws, err = h.resolveDefaultImWorkspace(r.Context(), pgtype.UUID{})
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "未找到默认工作区")
		return
	}

	user, err := h.Queries.CreateUser(r.Context(), db.CreateUserParams{
		Name:  name,
		Email: email,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "创建用户失败")
		return
	}
	_, _ = h.Queries.CreateMember(r.Context(), db.CreateMemberParams{
		WorkspaceID: ws.ID,
		UserID:      user.ID,
		Role:        "member",
	})

	color := deterministicAvatarColor(uuidToString(user.ID))
	_, _ = h.DB.Exec(r.Context(), `
		INSERT INTO user_im_profile (user_id, password_hash, title, department, avatar_color)
		VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (user_id) DO UPDATE SET
			password_hash = EXCLUDED.password_hash,
			title = COALESCE(EXCLUDED.title, user_im_profile.title),
			department = COALESCE(EXCLUDED.department, user_im_profile.department),
			updated_at = NOW()
	`, user.ID, hash, nullableText(req.Title), nullableText(req.Department), color)

	// Automatically join workspace permanent group channels so new users immediately see team chats.
	uidStr := uuidToString(user.ID)
	_, _ = h.DB.Exec(ctxWithDefault(r.Context()), `
		INSERT INTO im_channel_member (channel_id, actor_type, actor_id)
		SELECT id, 'member', $2 FROM im_channel WHERE workspace_id = $1 AND category = 'permanent'
		ON CONFLICT DO NOTHING
	`, ws.ID, uidStr)

	tok, err := h.issueJWT(user)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "签发认证令牌失败")
		return
	}
	_, actorMap := h.serializeImActors(r.Context(), ws.ID)
	writeJSON(w, http.StatusCreated, map[string]any{
		"token": tok,
		"user":  actorMap[uidStr],
	})
}

func ctxWithDefault(ctx context.Context) context.Context {
	if ctx != nil {
		return ctx
	}
	return context.Background()
}

// ImAuthLogout handles POST /api/auth/logout.
func (h *Handler) ImAuthLogout(w http.ResponseWriter, r *http.Request) {
	auth.ClearAuthCookies(w)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// StreamImEvents handles GET /api/im/stream?token=... Server-Sent Events realtime updates.
func (h *Handler) StreamImEvents(w http.ResponseWriter, r *http.Request) {
	user, ws, ok := h.authenticateIM(w, r)
	if !ok {
		return
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeError(w, http.StatusInternalServerError, "streaming unsupported")
		return
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")

	client := h.imHub().subscribe(uuidToString(user.ID), uuidToString(ws.ID))
	defer h.imHub().unsubscribe(client)

	fmt.Fprintf(w, "event: connected\ndata: {\"ok\":true}\n\n")
	flusher.Flush()

	ticker := time.NewTicker(25 * time.Second)
	defer ticker.Stop()

	for {
		select {
		case <-r.Context().Done():
			return
		case <-ticker.C:
			_, _ = fmt.Fprint(w, ": ping\n\n")
			flusher.Flush()
		case pkt, open := <-client.ch:
			if !open {
				return
			}
			raw, err := json.Marshal(pkt)
			if err != nil {
				continue
			}
			fmt.Fprintf(w, "event: %s\ndata: %s\n\n", pkt.Event, raw)
			flusher.Flush()
		}
	}
}

func (h *Handler) ensureDefaultWorkspaceChannel(ctx context.Context, wsUUID pgtype.UUID, userID string) {
	var cnt int
	if h.DB.QueryRow(ctx, `SELECT COUNT(*) FROM im_channel WHERE workspace_id = $1`, wsUUID).Scan(&cnt) == nil && cnt > 0 {
		return
	}
	chanID := "chat-general-" + uuid.NewString()[:8]
	_, _ = h.DB.Exec(ctx, `
		INSERT INTO im_channel (id, workspace_id, name, type, category, notice, is_pinned, seq_counter)
		VALUES ($1, $2, '综合协同群', 'group', 'permanent', '已直连 Multica 工作区（任务 · 智能体 · 门禁闭环）', TRUE, 0)
		ON CONFLICT (id) DO NOTHING
	`, chanID, wsUUID)
	if userID != "" {
		_, _ = h.DB.Exec(ctx, `
			INSERT INTO im_channel_member (channel_id, actor_type, actor_id)
			VALUES ($1, 'member', $2) ON CONFLICT DO NOTHING
		`, chanID, userID)
	}
}

func (h *Handler) loadImChannelDTOs(ctx context.Context, wsUUID pgtype.UUID, viewerID string, actorMap map[string]ServerUserDTO) []ImChannelDTO {
	rows, err := h.DB.Query(ctx, `
		SELECT
			c.id, c.name, c.type, c.category, c.avatar, c.notice,
			c.project_id, c.issue_id, c.is_pinned, c.session_status, c.seq_counter,
			c.created_at, c.updated_at,
			i.number, i.title, i.status, i.priority, pb.jira_project_key, ijb.jira_issue_key,
			COALESCE((SELECT m.last_read_seq FROM im_channel_member m WHERE m.channel_id = c.id AND m.actor_id = $2 LIMIT 1), 0) AS last_read_seq,
			COALESCE((SELECT m.is_muted FROM im_channel_member m WHERE m.channel_id = c.id AND m.actor_id = $2 LIMIT 1), FALSE) AS is_muted
		FROM im_channel c
		LEFT JOIN issue i ON i.id = c.issue_id
		LEFT JOIN project_jira_binding pb ON pb.project_id = i.project_id
		LEFT JOIN issue_jira_binding ijb ON ijb.issue_id = i.id
		WHERE c.workspace_id = $1
		ORDER BY c.is_pinned DESC, c.updated_at DESC
	`, wsUUID, viewerID)
	if err != nil {
		return []ImChannelDTO{}
	}
	defer rows.Close()

	wsPrefix := h.getIssuePrefix(ctx, wsUUID)
	channels := make([]ImChannelDTO, 0)
	for rows.Next() {
		var (
			id, name, ctype, category, sessStatus                      string
			avatar, notice, iTitle, iStatus, iPriority, pKey, iJiraKey pgtype.Text
			projID, issueID                                            pgtype.UUID
			isPinned, isMuted                                          bool
			seqCounter, lastReadSeq                                    int
			createdAt, updatedAt                                       pgtype.Timestamptz
			iNum                                                       pgtype.Int4
		)
		if rows.Scan(
			&id, &name, &ctype, &category, &avatar, &notice,
			&projID, &issueID, &isPinned, &sessStatus, &seqCounter,
			&createdAt, &updatedAt,
			&iNum, &iTitle, &iStatus, &iPriority, &pKey, &iJiraKey,
			&lastReadSeq, &isMuted,
		) != nil {
			continue
		}

		// Load member IDs
		mRows, _ := h.DB.Query(ctx, `SELECT actor_id FROM im_channel_member WHERE channel_id = $1 ORDER BY joined_at ASC`, id)
		memberIDs := make([]string, 0)
		if mRows != nil {
			for mRows.Next() {
				var mid string
				if mRows.Scan(&mid) == nil {
					memberIDs = append(memberIDs, mid)
				}
			}
			mRows.Close()
		}

		// Latest message preview
		var lastMsg *ImChannelLastMsgDTO
		var lmSender, lmContent string
		var lmCreated pgtype.Timestamptz
		if h.DB.QueryRow(ctx, `
			SELECT sender_id, content, created_at
			FROM im_message
			WHERE channel_id = $1 AND recalled_at IS NULL
			ORDER BY seq DESC LIMIT 1
		`, id).Scan(&lmSender, &lmContent, &lmCreated) == nil {
			sName := lmSender
			if actor, ok := actorMap[lmSender]; ok {
				sName = actor.Name
			}
			lastMsg = &ImChannelLastMsgDTO{
				SenderName: sName,
				Content:    lmContent,
				Time:       lmCreated.Time.Local().Format("15:04"),
			}
		}

		var issueKeyPtr *string
		if issueID.Valid {
			k := ""
			if iJiraKey.Valid && strings.TrimSpace(iJiraKey.String) != "" {
				k = iJiraKey.String
			} else if pKey.Valid && strings.TrimSpace(pKey.String) != "" && iNum.Valid {
				k = fmt.Sprintf("%s-%d", strings.ToUpper(pKey.String), iNum.Int32)
			} else if wsPrefix != "" && iNum.Valid {
				k = fmt.Sprintf("%s-%d", wsPrefix, iNum.Int32)
			}
			if k != "" {
				issueKeyPtr = &k
			}
		}

		var statusCat *string
		if iStatus.Valid {
			cat := statusCategoryForIssueStatus(iStatus.String)
			statusCat = &cat
		}

		unread := seqCounter - lastReadSeq
		if unread < 0 {
			unread = 0
		}

		channels = append(channels, ImChannelDTO{
			ID:                  id,
			Name:                name,
			Type:                ctype,
			Category:            category,
			Avatar:              textToPtr(avatar),
			Notice:              textToPtr(notice),
			ProjectID:           uuidToPtr(projID),
			IssueID:             uuidToPtr(issueID),
			IssueKey:            issueKeyPtr,
			IssueTitle:          textToPtr(iTitle),
			IssueStatusName:     textToPtr(iStatus),
			IssueStatusCategory: statusCat,
			IssuePriority:       textToPtr(iPriority),
			IsPinned:            isPinned,
			SessionStatus:       sessStatus,
			SeqCounter:          seqCounter,
			UnreadCount:         unread,
			IsMuted:             isMuted,
			MemberIDs:           memberIDs,
			LastMessage:         lastMsg,
			CreatedAt:           timestampToString(createdAt),
			UpdatedAt:           timestampToString(updatedAt),
		})
	}
	return channels
}

func statusCategoryForIssueStatus(st string) string {
	switch strings.ToLower(strings.TrimSpace(st)) {
	case "done":
		return "DONE"
	case "cancelled":
		return "CANCELLED"
	case "in_progress", "in_review", "blocked":
		return "IN_PROGRESS"
	default:
		return "TODO"
	}
}

func (h *Handler) loadImChannelMessagesAndAttachments(ctx context.Context, channelID string, actorMap map[string]ServerUserDTO) ([]ImMessageDTO, []ImAttachmentDTO) {
	attRows, _ := h.DB.Query(ctx, `
		SELECT id, channel_id, message_id, uploader_id, filename, mime_type, size_bytes, created_at
		FROM im_attachment
		WHERE channel_id = $1
		ORDER BY created_at DESC
	`, channelID)
	attachments := make([]ImAttachmentDTO, 0)
	attByMsg := make(map[string][]ImAttachmentDTO)
	if attRows != nil {
		defer attRows.Close()
		for attRows.Next() {
			var aid, cid, upid, fname, mimeType string
			var mid pgtype.Text
			var sizeB int64
			var created pgtype.Timestamptz
			if attRows.Scan(&aid, &cid, &mid, &upid, &fname, &mimeType, &sizeB, &created) != nil {
				continue
			}
			item := ImAttachmentDTO{
				ID:         aid,
				ChannelID:  cid,
				MessageID:  textToPtr(mid),
				UploaderID: upid,
				Filename:   fname,
				MimeType:   mimeType,
				SizeBytes:  sizeB,
				URL:        fmt.Sprintf("/api/im/attachments/%s", aid),
				CreatedAt:  timestampToString(created),
			}
			attachments = append(attachments, item)
			if item.MessageID != nil {
				attByMsg[*item.MessageID] = append(attByMsg[*item.MessageID], item)
			}
		}
	}

	mRows, err := h.DB.Query(ctx, `
		SELECT m.id, m.channel_id, m.seq, m.sender_type, m.sender_id, m.kind, m.content,
		       m.mentions_json, m.reactions_json, m.reply_to_id, m.card_json,
		       m.ticket_handover_json, m.agent_trace_json,
		       m.card_resolved_at, m.card_resolved_by_name, m.card_resolved_text,
		       m.is_pinned, m.edited_at, m.recalled_at, m.created_at,
		       rm.sender_id AS reply_sender_id, rm.content AS reply_content
		FROM im_message m
		LEFT JOIN im_message rm ON rm.id = m.reply_to_id
		WHERE m.channel_id = $1
		ORDER BY m.seq ASC
		LIMIT 300
	`, channelID)
	messages := make([]ImMessageDTO, 0)
	if err != nil {
		return messages, attachments
	}
	defer mRows.Close()

	for mRows.Next() {
		var (
			id, cid, stype, sid, kind, content                string
			seq                                               int
			mentionsRaw, reactionsRaw, cardRaw, thRaw, trRaw  []byte
			replyToID, resBy, resText, replySender, replyText pgtype.Text
			resAt, editedAt, recalledAt, createdAt            pgtype.Timestamptz
			isPinned                                          bool
		)
		if mRows.Scan(
			&id, &cid, &seq, &stype, &sid, &kind, &content,
			&mentionsRaw, &reactionsRaw, &replyToID, &cardRaw,
			&thRaw, &trRaw,
			&resAt, &resBy, &resText,
			&isPinned, &editedAt, &recalledAt, &createdAt,
			&replySender, &replyText,
		) != nil {
			continue
		}

		sender, ok := actorMap[sid]
		if !ok {
			sender = ServerUserDTO{
				ID:          sid,
				Name:        map[bool]string{true: "团队成员", false: "系统助手"}[stype == "member"],
				Email:       sid + "@multica.local",
				AvatarColor: deterministicAvatarColor(sid),
				Initials:    "HX",
				Role:        "member",
				UserType:    map[bool]string{true: "HUMAN", false: "BOT"}[stype == "member"],
				IsBot:       stype != "member",
			}
		}

		var mentions []string
		_ = json.Unmarshal(mentionsRaw, &mentions)
		if mentions == nil {
			mentions = []string{}
		}
		var reactions []ImMessageReactionDTO
		_ = json.Unmarshal(reactionsRaw, &reactions)
		if reactions == nil {
			reactions = []ImMessageReactionDTO{}
		}

		var card *FeishuCardDTO
		if len(cardRaw) > 0 && string(cardRaw) != "null" {
			var c FeishuCardDTO
			if json.Unmarshal(cardRaw, &c) == nil && c.ID != "" {
				card = &c
			}
		}
		var th json.RawMessage
		if len(thRaw) > 0 && string(thRaw) != "null" {
			th = json.RawMessage(thRaw)
		}
		var tr json.RawMessage
		if len(trRaw) > 0 && string(trRaw) != "null" {
			tr = json.RawMessage(trRaw)
		}

		var replyTo *ImReplyToDTO
		if replyToID.Valid && strings.TrimSpace(replyToID.String) != "" {
			rName := "成员"
			if rs, ok := actorMap[replySender.String]; ok {
				rName = rs.Name
			}
			replyTo = &ImReplyToDTO{
				ID:         replyToID.String,
				SenderName: rName,
				Text:       replyText.String,
			}
		}

		msgAtts := attByMsg[id]
		if msgAtts == nil {
			msgAtts = []ImAttachmentDTO{}
		}
		messages = append(messages, ImMessageDTO{
			ID:                 id,
			ChannelID:          cid,
			Seq:                seq,
			SenderID:           sid,
			Sender:             sender,
			Kind:               kind,
			Content:            content,
			Mentions:           mentions,
			Reactions:          reactions,
			ReplyTo:            replyTo,
			Card:               card,
			TicketHandover:     th,
			AgentTrace:         tr,
			CardResolvedAt:     timestampToPtr(resAt),
			CardResolvedByName: textToPtr(resBy),
			CardResolvedText:   textToPtr(resText),
			IsPinned:           isPinned,
			EditedAt:           timestampToPtr(editedAt),
			RecalledAt:         timestampToPtr(recalledAt),
			Attachments:        msgAtts,
			CreatedAt:          timestampToString(createdAt),
		})
	}
	return messages, attachments
}

func (h *Handler) insertImMessageDirect(ctx context.Context, p ImInsertParams) (ImMessageDTO, error) {
	if p.Kind == "" {
		p.Kind = "TEXT"
	}
	if p.SenderType == "" {
		p.SenderType = "member"
	}
	mentions := p.Mentions
	if mentions == nil {
		mentions = []string{}
	}
	mentionsJSON, _ := json.Marshal(mentions)
	var cardJSON any
	if p.Card != nil {
		if b, err := json.Marshal(p.Card); err == nil {
			cardJSON = b
		}
	}
	var thJSON any
	if len(p.TicketHandover) > 0 {
		thJSON = []byte(p.TicketHandover)
	}
	var trJSON any
	if len(p.AgentTrace) > 0 {
		trJSON = []byte(p.AgentTrace)
	}

	var wsUUID pgtype.UUID
	var nextSeq int
	err := h.DB.QueryRow(ctx, `
		UPDATE im_channel
		SET seq_counter = seq_counter + 1,
		    updated_at = NOW()
		WHERE id = $1
		RETURNING workspace_id, seq_counter
	`, p.ChannelID).Scan(&wsUUID, &nextSeq)
	if err != nil {
		return ImMessageDTO{}, err
	}

	msgID := "msg-" + uuid.NewString()
	_, err = h.DB.Exec(ctx, `
		INSERT INTO im_message (
			id, channel_id, seq, sender_type, sender_id, kind, content,
			mentions_json, reply_to_id, card_json, ticket_handover_json, agent_trace_json
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
	`, msgID, p.ChannelID, nextSeq, p.SenderType, p.SenderID, p.Kind, p.Content,
		mentionsJSON, nullableText(p.ReplyToID), cardJSON, thJSON, trJSON)
	if err != nil {
		return ImMessageDTO{}, err
	}

	if p.SenderType == "member" {
		_, _ = h.DB.Exec(ctx, `
			INSERT INTO im_channel_member (channel_id, actor_type, actor_id, last_read_seq)
			VALUES ($1, 'member', $2, $3)
			ON CONFLICT (channel_id, actor_type, actor_id) DO UPDATE SET last_read_seq = GREATEST(im_channel_member.last_read_seq, EXCLUDED.last_read_seq)
		`, p.ChannelID, p.SenderID, nextSeq)
	}

	_, actorMap := h.serializeImActors(ctx, wsUUID)
	msgs, _ := h.loadImChannelMessagesAndAttachments(ctx, p.ChannelID, actorMap)
	var inserted ImMessageDTO
	for _, m := range msgs {
		if m.ID == msgID {
			inserted = m
			break
		}
	}
	if inserted.ID == "" {
		return ImMessageDTO{}, fmt.Errorf("failed to reload inserted message %s", msgID)
	}

	h.imHub().broadcast(uuidToString(wsUUID), ImRealtimePacket{
		Event:     "im_message",
		ChannelID: p.ChannelID,
		Data:      inserted,
	})
	return inserted, nil
}

func (h *Handler) resolveChannelCardDirect(ctx context.Context, channelIDHint, messageID, actorName, resolvedText, overrideTheme string) *ImMessageDTO {
	if strings.TrimSpace(messageID) == "" {
		return nil
	}
	var chanID string
	var wsUUID pgtype.UUID
	var cardRaw []byte
	err := h.DB.QueryRow(ctx, `
		SELECT m.channel_id, c.workspace_id, m.card_json
		FROM im_message m
		JOIN im_channel c ON c.id = m.channel_id
		WHERE m.id = $1
	`, messageID).Scan(&chanID, &wsUUID, &cardRaw)
	if err != nil {
		return nil
	}
	if chanID == "" {
		chanID = channelIDHint
	}

	var card FeishuCardDTO
	if len(cardRaw) > 0 {
		_ = json.Unmarshal(cardRaw, &card)
	}
	resolvedTheme := "green"
	if strings.TrimSpace(overrideTheme) != "" {
		resolvedTheme = NormalizeCardTheme(overrideTheme)
	}
	card.CardStatus = &FeishuCardStatus{
		IsResolved:    true,
		ResolvedBy:    actorName,
		ResolvedTime:  time.Now().Format("15:04"),
		ResolvedText:  resolvedText,
		ResolvedTheme: resolvedTheme,
	}
	card.Header.Theme = resolvedTheme
	updatedCardRaw, _ := json.Marshal(card)

	_, err = h.DB.Exec(ctx, `
		UPDATE im_message
		SET card_json = $2,
			card_resolved_at = NOW(),
			card_resolved_by_name = $3,
			card_resolved_text = $4
		WHERE id = $1
	`, messageID, updatedCardRaw, actorName, resolvedText)
	if err != nil {
		return nil
	}

	h.imHub().broadcast(uuidToString(wsUUID), ImRealtimePacket{
		Event:     "im_card_updated",
		ChannelID: chanID,
		MessageID: messageID,
		Card:      &card,
	})

	_, actorMap := h.serializeImActors(ctx, wsUUID)
	msgs, _ := h.loadImChannelMessagesAndAttachments(ctx, chanID, actorMap)
	for i := range msgs {
		if msgs[i].ID == messageID {
			return &msgs[i]
		}
	}
	return nil
}

// GetImBootstrap handles GET /api/im/bootstrap?channelId=...
func (h *Handler) GetImBootstrap(w http.ResponseWriter, r *http.Request) {
	user, ws, ok := h.authenticateIM(w, r)
	if !ok {
		return
	}
	uidStr := uuidToString(user.ID)
	h.ensureDefaultWorkspaceChannel(r.Context(), ws.ID, uidStr)

	actors, actorMap := h.serializeImActors(r.Context(), ws.ID)
	channels := h.loadImChannelDTOs(r.Context(), ws.ID, uidStr, actorMap)

	activeChanID := strings.TrimSpace(r.URL.Query().Get("channelId"))
	found := false
	for _, ch := range channels {
		if ch.ID == activeChanID {
			found = true
			break
		}
	}
	if !found && len(channels) > 0 {
		activeChanID = channels[0].ID
	}

	messages := make([]ImMessageDTO, 0)
	attachments := make([]ImAttachmentDTO, 0)
	if activeChanID != "" {
		messages, attachments = h.loadImChannelMessagesAndAttachments(r.Context(), activeChanID, actorMap)
	}

	curUser, hasUser := actorMap[uidStr]
	if !hasUser {
		curUser = ServerUserDTO{
			ID:          uidStr,
			Name:        user.Name,
			Email:       user.Email,
			AvatarColor: deterministicAvatarColor(uidStr),
			Initials:    computeInitials(user.Name),
			Role:        "member",
			UserType:    "HUMAN",
		}
	}

	var activePtr *string
	if activeChanID != "" {
		activePtr = &activeChanID
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"user":            curUser,
		"users":           actors,
		"channels":        channels,
		"activeChannelId": activePtr,
		"messages":        messages,
		"attachments":     attachments,
	})
}

// ListImChannelMessages handles GET /api/im/channels/{channelId}/messages.
func (h *Handler) ListImChannelMessages(w http.ResponseWriter, r *http.Request) {
	_, ws, ok := h.authenticateIM(w, r)
	if !ok {
		return
	}
	chanID := chi.URLParam(r, "channelId")
	_, actorMap := h.serializeImActors(r.Context(), ws.ID)
	msgs, atts := h.loadImChannelMessagesAndAttachments(r.Context(), chanID, actorMap)
	writeJSON(w, http.StatusOK, map[string]any{
		"messages":    msgs,
		"attachments": atts,
	})
}

// PostImChannelMessage handles POST /api/im/channels/{channelId}/messages and triggers real Multica Agent execution for @mentions.
func (h *Handler) PostImChannelMessage(w http.ResponseWriter, r *http.Request) {
	user, ws, ok := h.authenticateIM(w, r)
	if !ok {
		return
	}
	chanID := chi.URLParam(r, "channelId")
	var req struct {
		Kind         string         `json:"kind"`
		Content      string         `json:"content"`
		Mentions     []string       `json:"mentions"`
		ReplyToID    string         `json:"replyToId"`
		Card         *FeishuCardDTO `json:"card"`
		TemplateID   string         `json:"templateId"`
		TemplateData map[string]any `json:"templateData"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "无效的消息内容")
		return
	}

	msgKind := strings.ToUpper(strings.TrimSpace(req.Kind))
	var cardToInsert *FeishuCardDTO
	if req.Card != nil {
		normalized := NormalizeFeishuCard(req.Card)
		cardToInsert = &normalized
		msgKind = "CARD"
	} else if strings.TrimSpace(req.TemplateID) != "" {
		tplDTO, err := h.loadCardTemplateByID(r.Context(), strings.TrimSpace(req.TemplateID))
		if err != nil || tplDTO == nil {
			writeError(w, http.StatusNotFound, "指定的卡片模板不存在")
			return
		}
		data := req.TemplateData
		if len(data) == 0 {
			data = tplDTO.SampleData
		}
		rendered := RenderCardFromTemplate(tplDTO.Schema, data)
		cardToInsert = &rendered
		msgKind = "CARD"
	}
	if msgKind == "" {
		msgKind = "TEXT"
	}
	content := req.Content
	if strings.TrimSpace(content) == "" && cardToInsert != nil {
		content = fmt.Sprintf("[卡片] %s", cardToInsert.Header.Title)
	}
	if strings.TrimSpace(content) == "" {
		writeError(w, http.StatusBadRequest, "消息不能为空")
		return
	}

	uidStr := uuidToString(user.ID)
	msg, err := h.insertImMessageDirect(r.Context(), ImInsertParams{
		ChannelID:  chanID,
		SenderType: "member",
		SenderID:   uidStr,
		Kind:       msgKind,
		Content:    content,
		Mentions:   req.Mentions,
		ReplyToID:  req.ReplyToID,
		Card:       cardToInsert,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "发送消息失败")
		return
	}

	// Handle /task or /jira slash commands natively via Multica Issues.
	if handled := h.handleImSlashCommand(r.Context(), ws, user, chanID, msg.ID, req.Content); !handled {
		// Detect mentioned Multica agents (via mentions array or "@AgentName" in message text).
		mentionedAgents := h.resolveMentionedAgentsForMessage(r.Context(), ws.ID, req.Mentions, req.Content)
		for _, ag := range mentionedAgents {
			agentCopy := ag
			go h.triggerImAgentReply(ws, user, chanID, msg.ID, req.Content, agentCopy)
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{"message": msg})
}

func (h *Handler) handleImSlashCommand(ctx context.Context, ws db.Workspace, user db.User, channelID, userMsgID, content string) bool {
	trimmed := strings.TrimSpace(content)
	lower := strings.ToLower(trimmed)
	var rest string
	if strings.HasPrefix(lower, "/task") {
		rest = strings.TrimSpace(trimmed[5:])
	} else if strings.HasPrefix(lower, "/jira") {
		rest = strings.TrimSpace(trimmed[5:])
	} else {
		return false
	}

	if strings.EqualFold(rest, "list") || rest == "" {
		rows, err := h.DB.Query(ctx, `
			SELECT i.id, i.number, i.title, i.status, pb.jira_project_key
			FROM issue i
			LEFT JOIN project_jira_binding pb ON pb.project_id = i.project_id
			WHERE i.workspace_id = $1 AND i.duplicate_of_issue_id IS NULL
			ORDER BY i.updated_at DESC LIMIT 6
		`, ws.ID)
		if err == nil {
			defer rows.Close()
			wsPrefix := h.getIssuePrefix(ctx, ws.ID)
			var lines []string
			for rows.Next() {
				var iid pgtype.UUID
				var num int32
				var title, st string
				var pk pgtype.Text
				if rows.Scan(&iid, &num, &title, &st, &pk) == nil {
					p := wsPrefix
					if pk.Valid && strings.TrimSpace(pk.String) != "" {
						p = strings.ToUpper(strings.TrimSpace(pk.String))
					}
					key := fmt.Sprintf("%s-%d", p, num)
					lines = append(lines, fmt.Sprintf("- **%s** [%s] %s", key, st, title))
				}
			}
			body := "最近任务列表：\n" + strings.Join(lines, "\n")
			if len(lines) == 0 {
				body = "当前工作区暂无任务记录。"
			}
			card := FeishuCardDTO{
				ID:       makeCardID("list"),
				Version:  "2.0",
				Size:     "standard",
				Source:   &FeishuCardSource{Provider: "agent", Label: "Multica 任务速查", URL: multicaIssueDeepLink(ws.Slug, "", "")},
				Header:   FeishuCardHeader{Title: "最近任务速览", Theme: "blue", Tag: "TASK"},
				Elements: []FeishuCardElement{{Type: "markdown", Content: body}},
			}
			_, _ = h.insertImMessageDirect(ctx, ImInsertParams{
				ChannelID: channelID, SenderType: "agent", SenderID: "bot-log",
				Kind: "CARD", Content: "[任务列表]", ReplyToID: userMsgID, Card: &card,
			})
		}
		return true
	}

	priority := "medium"
	title := rest
	for _, prefix := range []string{"bug ", "high "} {
		if strings.HasPrefix(strings.ToLower(rest), prefix) {
			priority = "high"
			title = strings.TrimSpace(rest[len(prefix):])
			break
		}
	}
	if title == "" {
		return true
	}
	var projID pgtype.UUID
	_ = h.DB.QueryRow(ctx, `SELECT project_id FROM im_channel WHERE id = $1`, channelID).Scan(&projID)
	if !projID.Valid {
		_ = h.DB.QueryRow(ctx, `SELECT id FROM project WHERE workspace_id = $1 AND archived_at IS NULL ORDER BY created_at ASC LIMIT 1`, ws.ID).Scan(&projID)
	}
	issue, key, err := h.createMulticaIssueDirect(ctx, ws.ID, user.ID, projID, title, fmt.Sprintf("由 %s 通过群内快捷指令创建", user.Name), priority)
	if err != nil {
		return true
	}
	deepURL := multicaIssueDeepLink(ws.Slug, uuidToString(issue.ID), key)
	card := FeishuCardDTO{
		ID:      makeCardID("task"),
		Version: "2.0",
		Size:    "standard",
		Source:  &FeishuCardSource{Provider: "agent", Label: "Multica 快捷建单", URL: deepURL},
		JiraKey: key,
		JiraURL: deepURL,
		Header:  FeishuCardHeader{Title: fmt.Sprintf("已创建任务 · %s", key), Subtitle: title, Theme: "green", Tag: strings.ToUpper(priority)},
		Elements: []FeishuCardElement{
			{Type: "markdown", Content: fmt.Sprintf("任务 **%s · %s** 已建立，创建人：%s。", key, title, user.Name)},
			{Type: "actions", Actions: []FeishuCardAction{{ID: "btn-open", Text: "在工作台查看", Style: "primary", ActionKey: "OPEN_URL", URL: deepURL}}},
		},
	}
	_, _ = h.insertImMessageDirect(ctx, ImInsertParams{
		ChannelID: channelID, SenderType: "agent", SenderID: "bot-log",
		Kind: "CARD", Content: fmt.Sprintf("已创建任务 %s：%s", key, title), ReplyToID: userMsgID, Card: &card,
	})
	return true
}

func (h *Handler) resolveMentionedAgentsForMessage(ctx context.Context, wsUUID pgtype.UUID, mentions []string, content string) []db.Agent {
	rows, err := h.Queries.ListAgents(ctx, wsUUID)
	if err != nil {
		return nil
	}
	seen := make(map[string]struct{})
	var out []db.Agent
	mentionSet := make(map[string]struct{}, len(mentions))
	for _, m := range mentions {
		mentionSet[strings.TrimSpace(m)] = struct{}{}
	}
	lowerContent := strings.ToLower(content)
	for _, ag := range rows {
		if ag.ArchivedAt.Valid {
			continue
		}
		aid := uuidToString(ag.ID)
		matched := false
		if _, ok := mentionSet[aid]; ok {
			matched = true
		} else if strings.TrimSpace(ag.Name) != "" && strings.Contains(lowerContent, "@"+strings.ToLower(strings.TrimSpace(ag.Name))) {
			matched = true
		}
		if matched {
			if _, dup := seen[aid]; !dup {
				seen[aid] = struct{}{}
				out = append(out, ag)
			}
		}
	}
	return out
}

func (h *Handler) triggerImAgentReply(ws db.Workspace, user db.User, channelID, userMsgID, userContent string, agent db.Agent) {
	ctx, cancel := context.WithTimeout(context.Background(), 150*time.Second)
	defer cancel()

	agentIDStr := uuidToString(agent.ID)
	runID := "run-" + uuid.NewString()[:8]
	started := time.Now()

	emitProgress := func(phase, headline, streaming string, steps []map[string]any) {
		h.imHub().broadcast(uuidToString(ws.ID), ImRealtimePacket{
			Event:     "im_agent_progress",
			ChannelID: channelID,
			Data: map[string]any{
				"runId":         runID,
				"senderId":      agentIDStr,
				"phase":         phase,
				"headline":      headline,
				"modelName":     agent.Model.String,
				"streamingText": streaming,
				"steps":         steps,
				"elapsedMs":     time.Since(started).Milliseconds(),
				"startedAtMs":   started.UnixMilli(),
			},
		})
	}

	emitProgress("thinking", agent.Name+" 正在分析上下文并准备响应...", "", []map[string]any{
		{"id": "step-1", "action": "读取群聊上下文与任务关联信息", "status": "running"},
	})

	if h.TaskService == nil {
		_, _ = h.insertImMessageDirect(ctx, ImInsertParams{
			ChannelID:  channelID,
			SenderType: "agent",
			SenderID:   agentIDStr,
			Kind:       "TEXT",
			Content:    fmt.Sprintf("已收到 @%s 指令，但当前服务未启用异步任务调度器。", agent.Name),
			ReplyToID:  userMsgID,
		})
		emitProgress("done", "完成", "", nil)
		return
	}

	// Build concise IM group context prompt
	var chName string
	var chProjID, chIssueID pgtype.UUID
	_ = h.DB.QueryRow(ctx, `SELECT name, project_id, issue_id FROM im_channel WHERE id = $1`, channelID).Scan(&chName, &chProjID, &chIssueID)

	histRows, _ := h.DB.Query(ctx, `
		SELECT sender_id, content FROM im_message
		WHERE channel_id = $1 AND recalled_at IS NULL AND seq > (SELECT COALESCE(MAX(seq),0)-8 FROM im_message WHERE channel_id = $1)
		ORDER BY seq ASC
	`, channelID)
	var histBuf strings.Builder
	if histRows != nil {
		for histRows.Next() {
			var s, c string
			if histRows.Scan(&s, &c) == nil && strings.TrimSpace(c) != "" {
				histBuf.WriteString("- " + s + ": " + c + "\n")
			}
		}
		histRows.Close()
	}

	prompt := fmt.Sprintf("你正在参与 HXIM 群聊「%s」，请直接用清晰、结构化的中文回应成员「%s」的请求（无需客套重复）：\n\n请求：%s\n\n最近上下文：\n%s",
		chName, user.Name, userContent, histBuf.String())

	// Reuse or create a Multica chat session dedicated to (channelID, agent.ID, user.ID)
	sessionTitle := fmt.Sprintf("HXIM · %s", chName)
	var session db.ChatSession
	var found bool
	var existingSessionID pgtype.UUID
	if h.DB.QueryRow(ctx, `
		SELECT id FROM chat_session
		WHERE workspace_id = $1 AND agent_id = $2 AND creator_id = $3 AND title = $4 AND status != 'archived'
		ORDER BY created_at DESC LIMIT 1
	`, ws.ID, agent.ID, user.ID, sessionTitle).Scan(&existingSessionID) == nil && existingSessionID.Valid {
		if loaded, lErr := h.Queries.GetChatSession(ctx, existingSessionID); lErr == nil {
			session = loaded
			found = true
		}
	}
	if !found {
		created, cErr := h.Queries.CreateChatSession(ctx, db.CreateChatSessionParams{
			ID:          dbid.NewV7(),
			WorkspaceID: ws.ID,
			AgentID:     agent.ID,
			CreatorID:   user.ID,
			Title:       sessionTitle,
			ProjectID:   chProjID,
		})
		if cErr != nil {
			_, _ = h.insertImMessageDirect(ctx, ImInsertParams{
				ChannelID:  channelID,
				SenderType: "agent",
				SenderID:   agentIDStr,
				Kind:       "TEXT",
				Content:    fmt.Sprintf("无法创建与 %s 的会话：%v", agent.Name, cErr),
				ReplyToID:  userMsgID,
			})
			emitProgress("done", "失败", "", nil)
			return
		}
		session = created
	}

	sendRes, err := h.TaskService.SendDirectChatMessage(
		ctx, session, agent, user.ID, prompt, nil, "member", user.ID,
	)
	if err != nil {
		_, _ = h.insertImMessageDirect(ctx, ImInsertParams{
			ChannelID:  channelID,
			SenderType: "agent",
			SenderID:   agentIDStr,
			Kind:       "TEXT",
			Content:    fmt.Sprintf("%s 当前无法响应：%v（请确认本地/云端 Runtime 在线）", agent.Name, err),
			ReplyToID:  userMsgID,
		})
		emitProgress("done", "不可用", "", nil)
		return
	}

	emitProgress("tool_running", agent.Name+" 正在 Multica Runtime 执行推理...", "", []map[string]any{
		{"id": "step-1", "action": "读取群聊上下文", "status": "completed"},
		{"id": "step-2", "action": "执行智能体推演与工具调用", "status": "running"},
	})

	taskID := sendRes.Task.ID
	ticker := time.NewTicker(600 * time.Millisecond)
	defer ticker.Stop()

	var finalTask db.AgentTaskQueue
	for {
		select {
		case <-ctx.Done():
			_, _ = h.insertImMessageDirect(context.Background(), ImInsertParams{
				ChannelID:  channelID,
				SenderType: "agent",
				SenderID:   agentIDStr,
				Kind:       "TEXT",
				Content:    fmt.Sprintf("%s 响应超时，请稍后前往 Multica Chat 查看执行详情。", agent.Name),
				ReplyToID:  userMsgID,
			})
			emitProgress("done", "超时", "", nil)
			return
		case <-ticker.C:
			t, tErr := h.Queries.GetAgentTask(ctx, taskID)
			if tErr != nil {
				continue
			}
			if t.Status == "completed" || t.Status == "failed" || t.Status == "cancelled" {
				finalTask = t
				goto finished
			}
			emitProgress("generating", agent.Name+" 正在生成回复...", "", []map[string]any{
				{"id": "step-1", "action": "读取群聊上下文", "status": "completed"},
				{"id": "step-2", "action": "执行智能体推演 (" + t.Status + ")", "status": "running"},
			})
		}
	}

finished:
	replyText := ""
	var assistantErr string
	if finalTask.Status == "failed" {
		assistantErr = finalTask.Error.String
		if assistantErr == "" {
			assistantErr = "智能体执行失败"
		}
		replyText = fmt.Sprintf("执行未完成：%s", assistantErr)
	} else {
		_ = h.DB.QueryRow(ctx, `
			SELECT content FROM chat_message
			WHERE chat_session_id = $1 AND role = 'assistant'
			  AND (task_id = $2 OR created_at >= $3)
			ORDER BY created_at DESC LIMIT 1
		`, session.ID, taskID, started.Add(-1*time.Second)).Scan(&replyText)
		if strings.TrimSpace(replyText) == "" {
			replyText = fmt.Sprintf("%s 已处理完成当前请求。", agent.Name)
		}
	}

	traceObj := map[string]any{
		"id":                 runID,
		"totalDurationMs":    time.Since(started).Milliseconds(),
		"agentsCount":        1,
		"isSingleAgent":      true,
		"singleAgentSummary": agent.Name + " 已响应本次群聊协作",
		"steps": []map[string]any{
			{
				"id":         "s-1",
				"agentName":  agent.Name,
				"action":     "Multica Runtime 执行推演",
				"detail":     fmt.Sprintf("Task %s · %s", uuidToString(taskID)[:8], finalTask.Status),
				"status":     map[bool]string{true: "passed", false: "completed"}[finalTask.Status == "completed"],
				"durationMs": time.Since(started).Milliseconds(),
			},
		},
	}
	traceJSON, _ := json.Marshal(traceObj)

	_, _ = h.insertImMessageDirect(context.Background(), ImInsertParams{
		ChannelID:  channelID,
		SenderType: "agent",
		SenderID:   agentIDStr,
		Kind:       "TEXT",
		Content:    replyText,
		ReplyToID:  userMsgID,
		AgentTrace: traceJSON,
	})
	emitProgress("done", "完成", replyText, nil)
}

// MarkImChannelRead handles POST /api/im/channels/{channelId}/read.
func (h *Handler) MarkImChannelRead(w http.ResponseWriter, r *http.Request) {
	user, ws, ok := h.authenticateIM(w, r)
	if !ok {
		return
	}
	chanID := chi.URLParam(r, "channelId")
	var req struct {
		Unread bool `json:"unread"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)

	var seqCounter int
	if err := h.DB.QueryRow(r.Context(), `SELECT seq_counter FROM im_channel WHERE id = $1`, chanID).Scan(&seqCounter); err != nil {
		writeError(w, http.StatusNotFound, "频道不存在")
		return
	}
	targetRead := seqCounter
	if req.Unread {
		targetRead = seqCounter - 1
		if targetRead < 0 {
			targetRead = 0
		}
	}
	uidStr := uuidToString(user.ID)
	_, _ = h.DB.Exec(r.Context(), `
		INSERT INTO im_channel_member (channel_id, actor_type, actor_id, last_read_seq)
		VALUES ($1, 'member', $2, $3)
		ON CONFLICT (channel_id, actor_type, actor_id) DO UPDATE SET last_read_seq = EXCLUDED.last_read_seq
	`, chanID, uidStr, targetRead)

	h.imHub().broadcast(uuidToString(ws.ID), ImRealtimePacket{
		Event:       "im_read_updated",
		ChannelID:   chanID,
		UserID:      uidStr,
		LastReadSeq: &targetRead,
	})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "lastReadSeq": targetRead})
}

// CreateImChannel handles POST /api/im/channels.
func (h *Handler) CreateImChannel(w http.ResponseWriter, r *http.Request) {
	user, ws, ok := h.authenticateIM(w, r)
	if !ok {
		return
	}
	var req struct {
		Name      string   `json:"name"`
		Type      string   `json:"type"`
		Category  string   `json:"category"`
		Notice    string   `json:"notice"`
		ProjectID string   `json:"projectId"`
		IssueID   string   `json:"issueId"`
		MemberIDs []string `json:"memberIds"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "无效参数")
		return
	}
	uidStr := uuidToString(user.ID)
	ctype := req.Type
	if ctype != "direct" {
		ctype = "group"
	}
	cat := req.Category
	if cat == "" {
		if ctype == "direct" {
			cat = "direct"
		} else {
			cat = "permanent"
		}
	}

	members := append([]string{uidStr}, req.MemberIDs...)
	uniqueMembers := make([]string, 0, len(members))
	seen := make(map[string]struct{})
	for _, m := range members {
		if m = strings.TrimSpace(m); m != "" {
			if _, exists := seen[m]; !exists {
				seen[m] = struct{}{}
				uniqueMembers = append(uniqueMembers, m)
			}
		}
	}

	// Reuse existing direct conversation between same 2 participants
	if ctype == "direct" && len(uniqueMembers) == 2 {
		a, b := uniqueMembers[0], uniqueMembers[1]
		var existingID string
		if h.DB.QueryRow(r.Context(), `
			SELECT c.id FROM im_channel c
			WHERE c.workspace_id = $1 AND c.type = 'direct'
			  AND EXISTS(SELECT 1 FROM im_channel_member m1 WHERE m1.channel_id = c.id AND m1.actor_id = $2)
			  AND EXISTS(SELECT 1 FROM im_channel_member m2 WHERE m2.channel_id = c.id AND m2.actor_id = $3)
			LIMIT 1
		`, ws.ID, a, b).Scan(&existingID) == nil && existingID != "" {
			_, actorMap := h.serializeImActors(r.Context(), ws.ID)
			for _, ch := range h.loadImChannelDTOs(r.Context(), ws.ID, uidStr, actorMap) {
				if ch.ID == existingID {
					writeJSON(w, http.StatusOK, map[string]any{"channel": ch, "existed": true})
					return
				}
			}
		}
	}

	chanName := strings.TrimSpace(req.Name)
	if chanName == "" {
		_, actorMap := h.serializeImActors(r.Context(), ws.ID)
		if ctype == "direct" && len(uniqueMembers) == 2 {
			other := uniqueMembers[1]
			if u, exists := actorMap[other]; exists {
				chanName = u.Name
			}
		}
		if chanName == "" {
			chanName = "协同讨论群"
		}
	}

	chanID := "chat-" + uuid.NewString()[:8]
	_, err := h.DB.Exec(r.Context(), `
		INSERT INTO im_channel (id, workspace_id, name, type, category, notice, project_id, issue_id)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
	`, chanID, ws.ID, chanName, ctype, cat, nullableText(req.Notice), safeParseUUID(req.ProjectID), safeParseUUID(req.IssueID))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "创建会话失败")
		return
	}

	_, actorMap := h.serializeImActors(r.Context(), ws.ID)
	for _, mid := range uniqueMembers {
		atype := "member"
		if u, ok := actorMap[mid]; ok && u.IsBot {
			atype = "agent"
		}
		_, _ = h.DB.Exec(r.Context(), `
			INSERT INTO im_channel_member (channel_id, actor_type, actor_id)
			VALUES ($1, $2, $3) ON CONFLICT DO NOTHING
		`, chanID, atype, mid)
	}

	for _, ch := range h.loadImChannelDTOs(r.Context(), ws.ID, uidStr, actorMap) {
		if ch.ID == chanID {
			h.imHub().broadcast(uuidToString(ws.ID), ImRealtimePacket{
				Event:     "im_channel_created",
				ChannelID: chanID,
				Data:      ch,
			})
			writeJSON(w, http.StatusCreated, map[string]any{"channel": ch})
			return
		}
	}
	writeError(w, http.StatusInternalServerError, "读取新会话失败")
}

// OpenOrCreateTicketImChannel handles POST /api/im/channels/by-issue.
func (h *Handler) OpenOrCreateTicketImChannel(w http.ResponseWriter, r *http.Request) {
	user, ws, ok := h.authenticateIM(w, r)
	if !ok {
		return
	}
	var req struct {
		IssueID          string   `json:"issueId"`
		IssueKey         string   `json:"issueKey"`
		Name             string   `json:"name"`
		MemberIDs        []string `json:"memberIds"`
		ReopenIfResolved bool     `json:"reopenIfResolved"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "无效参数")
		return
	}
	issueTarget := strings.TrimSpace(req.IssueID)
	if issueTarget == "" {
		issueTarget = strings.TrimSpace(req.IssueKey)
	}
	issue, err := h.lookupIssueFlexible(r.Context(), ws.ID, issueTarget)
	if err != nil {
		writeError(w, http.StatusNotFound, "未找到关联任务")
		return
	}
	uidStr := uuidToString(user.ID)
	var existingID string
	_ = h.DB.QueryRow(r.Context(), `SELECT id FROM im_channel WHERE issue_id = $1 ORDER BY created_at ASC LIMIT 1`, issue.ID).Scan(&existingID)
	if existingID != "" {
		if req.ReopenIfResolved {
			_, _ = h.DB.Exec(r.Context(), `UPDATE im_channel SET session_status = 'active', updated_at = NOW() WHERE id = $1 AND session_status = 'resolved'`, existingID)
		}
		_, _ = h.DB.Exec(r.Context(), `INSERT INTO im_channel_member (channel_id, actor_type, actor_id) VALUES ($1, 'member', $2) ON CONFLICT DO NOTHING`, existingID, uidStr)
		_, actorMap := h.serializeImActors(r.Context(), ws.ID)
		for _, ch := range h.loadImChannelDTOs(r.Context(), ws.ID, uidStr, actorMap) {
			if ch.ID == existingID {
				writeJSON(w, http.StatusOK, map[string]any{"channel": ch, "created": false})
				return
			}
		}
	}

	wsPrefix := h.getIssuePrefix(r.Context(), ws.ID)
	issueKey := h.resolveDisplayIssueKey(r.Context(), issue.ID, ws.ID, issue.Number, issue.ProjectID, wsPrefix)
	name := strings.TrimSpace(req.Name)
	if name == "" {
		name = fmt.Sprintf("[%s] %s", issueKey, issue.Title)
	}
	chanID := "chat-ticket-" + uuid.NewString()[:8]
	_, err = h.DB.Exec(r.Context(), `
		INSERT INTO im_channel (id, workspace_id, name, type, category, project_id, issue_id, notice)
		VALUES ($1, $2, $3, 'group', 'temporary_ticket', $4, $5, $6)
	`, chanID, ws.ID, name, issue.ProjectID, issue.ID, fmt.Sprintf("任务 %s 专属协同群", issueKey))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "创建任务会话失败")
		return
	}
	members := append([]string{uidStr}, req.MemberIDs...)
	_, actorMap := h.serializeImActors(r.Context(), ws.ID)
	for _, mid := range members {
		if strings.TrimSpace(mid) == "" {
			continue
		}
		atype := "member"
		if u, ok := actorMap[mid]; ok && u.IsBot {
			atype = "agent"
		}
		_, _ = h.DB.Exec(r.Context(), `INSERT INTO im_channel_member (channel_id, actor_type, actor_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, chanID, atype, mid)
	}
	for _, ch := range h.loadImChannelDTOs(r.Context(), ws.ID, uidStr, actorMap) {
		if ch.ID == chanID {
			h.imHub().broadcast(uuidToString(ws.ID), ImRealtimePacket{Event: "im_channel_created", ChannelID: chanID, Data: ch})
			writeJSON(w, http.StatusCreated, map[string]any{"channel": ch, "created": true})
			return
		}
	}
	writeError(w, http.StatusInternalServerError, "创建失败")
}

// UpdateImChannel handles PATCH /api/im/channels/{channelId}.
func (h *Handler) UpdateImChannel(w http.ResponseWriter, r *http.Request) {
	user, ws, ok := h.authenticateIM(w, r)
	if !ok {
		return
	}
	chanID := chi.URLParam(r, "channelId")
	var req struct {
		Notice         *string  `json:"notice"`
		IsPinned       *bool    `json:"isPinned"`
		IsMuted        *bool    `json:"isMuted"`
		SessionStatus  *string  `json:"sessionStatus"`
		Name           *string  `json:"name"`
		AddMemberIDs   []string `json:"addMemberIds"`
		RemoveMemberID *string  `json:"removeMemberId"`
		Leave          bool     `json:"leave"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "无效参数")
		return
	}
	uidStr := uuidToString(user.ID)
	if req.Leave {
		_, _ = h.DB.Exec(r.Context(), `DELETE FROM im_channel_member WHERE channel_id = $1 AND actor_id = $2`, chanID, uidStr)
		h.imHub().broadcast(uuidToString(ws.ID), ImRealtimePacket{Event: "im_channel_removed", ChannelID: chanID})
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "leftChannelId": chanID})
		return
	}
	if req.Notice != nil {
		_, _ = h.DB.Exec(r.Context(), `UPDATE im_channel SET notice = $2, updated_at = NOW() WHERE id = $1`, chanID, nullableText(*req.Notice))
	}
	if req.IsPinned != nil {
		_, _ = h.DB.Exec(r.Context(), `UPDATE im_channel SET is_pinned = $2, updated_at = NOW() WHERE id = $1`, chanID, *req.IsPinned)
	}
	if req.SessionStatus != nil {
		_, _ = h.DB.Exec(r.Context(), `UPDATE im_channel SET session_status = $2, updated_at = NOW() WHERE id = $1`, chanID, *req.SessionStatus)
	}
	if req.Name != nil && strings.TrimSpace(*req.Name) != "" {
		_, _ = h.DB.Exec(r.Context(), `UPDATE im_channel SET name = $2, updated_at = NOW() WHERE id = $1`, chanID, strings.TrimSpace(*req.Name))
	}
	if req.IsMuted != nil {
		_, _ = h.DB.Exec(r.Context(), `
			INSERT INTO im_channel_member (channel_id, actor_type, actor_id, is_muted)
			VALUES ($1, 'member', $2, $3)
			ON CONFLICT (channel_id, actor_type, actor_id) DO UPDATE SET is_muted = EXCLUDED.is_muted
		`, chanID, uidStr, *req.IsMuted)
	}
	_, actorMap := h.serializeImActors(r.Context(), ws.ID)
	for _, mid := range req.AddMemberIDs {
		if m := strings.TrimSpace(mid); m != "" {
			atype := "member"
			if u, exists := actorMap[m]; exists && u.IsBot {
				atype = "agent"
			}
			_, _ = h.DB.Exec(r.Context(), `INSERT INTO im_channel_member (channel_id, actor_type, actor_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, chanID, atype, m)
		}
	}
	if req.RemoveMemberID != nil && strings.TrimSpace(*req.RemoveMemberID) != "" {
		_, _ = h.DB.Exec(r.Context(), `DELETE FROM im_channel_member WHERE channel_id = $1 AND actor_id = $2`, chanID, strings.TrimSpace(*req.RemoveMemberID))
	}

	for _, ch := range h.loadImChannelDTOs(r.Context(), ws.ID, uidStr, actorMap) {
		if ch.ID == chanID {
			h.imHub().broadcast(uuidToString(ws.ID), ImRealtimePacket{Event: "im_channel_updated", ChannelID: chanID, Data: ch})
			writeJSON(w, http.StatusOK, map[string]any{"channel": ch})
			return
		}
	}
	writeError(w, http.StatusNotFound, "群组不存在")
}

// UpdateImMessage handles PATCH /api/im/messages/{messageId} (pin, edit, emoji toggle, recall).
func (h *Handler) UpdateImMessage(w http.ResponseWriter, r *http.Request) {
	user, ws, ok := h.authenticateIM(w, r)
	if !ok {
		return
	}
	msgID := chi.URLParam(r, "messageId")
	var req struct {
		IsPinned    *bool   `json:"isPinned"`
		Content     *string `json:"content"`
		ToggleEmoji *string `json:"toggleEmoji"`
		Recall      bool    `json:"recall"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "无效参数")
		return
	}

	var chanID string
	var reactionsRaw []byte
	if err := h.DB.QueryRow(r.Context(), `SELECT channel_id, reactions_json FROM im_message WHERE id = $1`, msgID).Scan(&chanID, &reactionsRaw); err != nil {
		writeError(w, http.StatusNotFound, "消息不存在")
		return
	}
	if req.IsPinned != nil {
		_, _ = h.DB.Exec(r.Context(), `UPDATE im_message SET is_pinned = $2 WHERE id = $1`, msgID, *req.IsPinned)
	}
	if req.Content != nil {
		_, _ = h.DB.Exec(r.Context(), `UPDATE im_message SET content = $2, edited_at = NOW() WHERE id = $1`, msgID, *req.Content)
	}
	if req.Recall {
		_, _ = h.DB.Exec(r.Context(), `UPDATE im_message SET content = '[已撤回一条消息]', recalled_at = NOW() WHERE id = $1`, msgID)
	}
	if req.ToggleEmoji != nil && strings.TrimSpace(*req.ToggleEmoji) != "" {
		emoji := strings.TrimSpace(*req.ToggleEmoji)
		var reactions []ImMessageReactionDTO
		_ = json.Unmarshal(reactionsRaw, &reactions)
		uidStr := uuidToString(user.ID)
		foundEmoji := false
		for i := range reactions {
			if reactions[i].Emoji == emoji {
				foundEmoji = true
				hasUser := false
				var nextIDs []string
				var nextNames []string
				for j, id := range reactions[i].UserIDs {
					if id == uidStr {
						hasUser = true
						continue
					}
					nextIDs = append(nextIDs, id)
					if j < len(reactions[i].Users) {
						nextNames = append(nextNames, reactions[i].Users[j])
					}
				}
				if !hasUser {
					nextIDs = append(nextIDs, uidStr)
					nextNames = append(nextNames, user.Name)
				}
				reactions[i].UserIDs = nextIDs
				reactions[i].Users = nextNames
				reactions[i].Count = len(nextIDs)
			}
		}
		if !foundEmoji {
			reactions = append(reactions, ImMessageReactionDTO{
				Emoji:   emoji,
				Count:   1,
				Users:   []string{user.Name},
				UserIDs: []string{uidStr},
			})
		}
		var cleaned []ImMessageReactionDTO
		for _, r := range reactions {
			if r.Count > 0 {
				cleaned = append(cleaned, r)
			}
		}
		if cleaned == nil {
			cleaned = []ImMessageReactionDTO{}
		}
		raw, _ := json.Marshal(cleaned)
		_, _ = h.DB.Exec(r.Context(), `UPDATE im_message SET reactions_json = $2 WHERE id = $1`, msgID, raw)
	}

	_, actorMap := h.serializeImActors(r.Context(), ws.ID)
	msgs, _ := h.loadImChannelMessagesAndAttachments(r.Context(), chanID, actorMap)
	for _, m := range msgs {
		if m.ID == msgID {
			h.imHub().broadcast(uuidToString(ws.ID), ImRealtimePacket{Event: "im_message_updated", ChannelID: chanID, Data: m})
			writeJSON(w, http.StatusOK, map[string]any{"message": m})
			return
		}
	}
	writeError(w, http.StatusInternalServerError, "读取消息失败")
}

// UploadImAttachment handles POST /api/im/attachments (multipart form-data file + channelId + caption).
func (h *Handler) UploadImAttachment(w http.ResponseWriter, r *http.Request) {
	user, ws, ok := h.authenticateIM(w, r)
	if !ok {
		return
	}
	if err := r.ParseMultipartForm(32 << 20); err != nil {
		writeError(w, http.StatusBadRequest, "解析文件上传失败")
		return
	}
	chanID := strings.TrimSpace(r.FormValue("channelId"))
	caption := strings.TrimSpace(r.FormValue("caption"))
	if chanID == "" {
		writeError(w, http.StatusBadRequest, "缺少 channelId")
		return
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, "请选择文件")
		return
	}
	defer file.Close()

	attID := "att-" + uuid.NewString()[:8]
	safeName := filepath.Base(header.Filename)
	relDir := filepath.Join(imUploadRoot(), chanID)
	_ = os.MkdirAll(relDir, 0o755)
	diskPath := filepath.Join(relDir, attID+"-"+safeName)

	dst, err := os.Create(diskPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "写入文件失败")
		return
	}
	written, err := io.Copy(dst, file)
	_ = dst.Close()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "保存文件失败")
		return
	}

	mimeType := header.Header.Get("Content-Type")
	if mimeType == "" {
		mimeType = mime.TypeByExtension(filepath.Ext(safeName))
	}
	if mimeType == "" {
		mimeType = "application/octet-stream"
	}

	contentText := caption
	if contentText == "" {
		contentText = "[文件] " + safeName
	}

	uidStr := uuidToString(user.ID)
	msg, err := h.insertImMessageDirect(r.Context(), ImInsertParams{
		ChannelID:  chanID,
		SenderType: "member",
		SenderID:   uidStr,
		Kind:       "FILE",
		Content:    contentText,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "保存文件消息失败")
		return
	}

	_, err = h.DB.Exec(r.Context(), `
		INSERT INTO im_attachment (id, workspace_id, channel_id, message_id, uploader_id, filename, mime_type, size_bytes, storage_path)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
	`, attID, ws.ID, chanID, msg.ID, uidStr, safeName, mimeType, written, diskPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "记录附件元数据失败")
		return
	}

	attDTO := ImAttachmentDTO{
		ID:         attID,
		ChannelID:  chanID,
		MessageID:  &msg.ID,
		UploaderID: uidStr,
		Filename:   safeName,
		MimeType:   mimeType,
		SizeBytes:  written,
		URL:        fmt.Sprintf("/api/im/attachments/%s", attID),
		CreatedAt:  msg.CreatedAt,
	}
	_, actorMap := h.serializeImActors(r.Context(), ws.ID)
	msgs, _ := h.loadImChannelMessagesAndAttachments(r.Context(), chanID, actorMap)
	for _, m := range msgs {
		if m.ID == msg.ID {
			msg = m
			h.imHub().broadcast(uuidToString(ws.ID), ImRealtimePacket{Event: "im_message_updated", ChannelID: chanID, Data: m})
			break
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"attachment": attDTO, "message": msg})
}

// DownloadImAttachment handles GET /api/im/attachments/{attachmentId}?inline=1&token=...
func (h *Handler) DownloadImAttachment(w http.ResponseWriter, r *http.Request) {
	if _, _, ok := h.authenticateIM(w, r); !ok {
		return
	}
	attID := chi.URLParam(r, "attachmentId")
	var fname, mimeType, storagePath string
	err := h.DB.QueryRow(r.Context(), `
		SELECT filename, mime_type, storage_path FROM im_attachment WHERE id = $1
	`, attID).Scan(&fname, &mimeType, &storagePath)
	if err != nil {
		writeError(w, http.StatusNotFound, "附件不存在")
		return
	}
	data, err := os.ReadFile(storagePath)
	if err != nil {
		writeError(w, http.StatusNotFound, "附件文件已被清理或不存在")
		return
	}
	disp := "attachment"
	if r.URL.Query().Get("inline") == "1" {
		disp = "inline"
	}
	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("Content-Disposition", fmt.Sprintf("%s; filename=\"%s\"", disp, url.PathEscape(fname)))
	_, _ = w.Write(data)
}

func (h *Handler) lookupIssueFlexible(ctx context.Context, wsUUID pgtype.UUID, rawTarget string) (db.Issue, error) {
	trimmed := strings.TrimSpace(rawTarget)
	if u := safeParseUUID(trimmed); u.Valid {
		return h.Queries.GetIssue(ctx, u)
	}
	// Resolve keys like HXIM-12, BGPT-4, HXWEB-3
	upper := strings.ToUpper(trimmed)
	if parts := strings.SplitN(upper, "-", 2); len(parts) == 2 {
		projKey := parts[0]
		var num int32
		if _, err := fmt.Sscanf(parts[1], "%d", &num); err == nil && num > 0 {
			var iid pgtype.UUID
			err := h.DB.QueryRow(ctx, `
				SELECT i.id
				FROM issue i
				LEFT JOIN project_jira_binding pb ON pb.project_id = i.project_id
				LEFT JOIN issue_jira_binding ijb ON ijb.issue_id = i.id
				LEFT JOIN workspace w ON w.id = i.workspace_id
				WHERE i.workspace_id = $1
				  AND (
					UPPER(COALESCE(ijb.jira_issue_key, '')) = $2
					OR (i.number = $4 AND (UPPER(COALESCE(pb.jira_project_key, '')) = $3 OR UPPER(COALESCE(w.issue_prefix, '')) = $3))
				  )
				LIMIT 1
			`, wsUUID, upper, projKey, num).Scan(&iid)
			if err == nil && iid.Valid {
				return h.Queries.GetIssue(ctx, iid)
			}
		}
	}
	return db.Issue{}, pgx.ErrNoRows
}

func (h *Handler) createMulticaIssueDirect(ctx context.Context, wsUUID, userUUID, projectID pgtype.UUID, title, description, priority string) (db.Issue, string, error) {
	return h.createMulticaIssueDirectWithAssignee(ctx, wsUUID, userUUID, projectID, title, description, priority, nil)
}

func (h *Handler) createMulticaIssueDirectWithAssignee(ctx context.Context, wsUUID, userUUID, projectID pgtype.UUID, title, description, priority string, assigneeAgent *db.Agent) (db.Issue, string, error) {
	if priority == "" {
		priority = "medium"
	}
	num, err := h.Queries.IncrementIssueCounter(ctx, wsUUID)
	if err != nil {
		return db.Issue{}, "", err
	}
	var assigneeType pgtype.Text
	var assigneeID pgtype.UUID
	if assigneeAgent != nil && assigneeAgent.ID.Valid {
		assigneeType = pgtype.Text{String: "agent", Valid: true}
		assigneeID = assigneeAgent.ID
	}
	issue, err := h.Queries.CreateIssue(ctx, db.CreateIssueParams{
		ID:           dbid.NewV7(),
		WorkspaceID:  wsUUID,
		Title:        title,
		Description:  pgtype.Text{String: description, Valid: strings.TrimSpace(description) != ""},
		Status:       "todo",
		Priority:     strings.ToLower(priority),
		AssigneeType: assigneeType,
		AssigneeID:   assigneeID,
		CreatorType:  "member",
		CreatorID:    userUUID,
		Number:       num,
		ProjectID:    projectID,
		Properties:   []byte("{}"),
	})
	if err != nil {
		return db.Issue{}, "", err
	}
	wsPrefix := h.getIssuePrefix(ctx, wsUUID)
	key := h.resolveDisplayIssueKey(ctx, issue.ID, wsUUID, issue.Number, issue.ProjectID, wsPrefix)

	resp := issueToResponse(issue, wsPrefix)
	h.fillStatusCategory(ctx, wsUUID, projectaccess.Hidden{}, &resp)
	h.publish(protocol.EventIssueCreated, uuidToString(wsUUID), "member", uuidToString(userUUID), map[string]any{
		"issue": resp,
	})
	return issue, key, nil
}

// HandleHximAction handles POST /api/integrations/hxim/action from HXIM interactive Card V2 buttons.
func (h *Handler) HandleHximAction(w http.ResponseWriter, r *http.Request) {
	user, ws, ok := h.authenticateIM(w, r)
	if !ok {
		return
	}
	var req struct {
		ActionKey string         `json:"actionKey"`
		ActorName string         `json:"actorName"`
		Payload   map[string]any `json:"payload"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "无效参数")
		return
	}
	actorName := strings.TrimSpace(req.ActorName)
	if actorName == "" {
		actorName = user.Name
	}
	msgID := stringAny(req.Payload["messageId"])

	switch req.ActionKey {
	case "ACKNOWLEDGE_ALERT", "DISMISS_CARD", "RESOLVE_CARD":
		if msgID == "" {
			writeError(w, http.StatusBadRequest, "缺少 messageId")
			return
		}
		resText := strings.TrimSpace(stringAny(req.Payload["resolvedText"]))
		if resText == "" {
			if req.ActionKey == "DISMISS_CARD" {
				resText = fmt.Sprintf("已由 %s 忽略处理", actorName)
			} else {
				resText = fmt.Sprintf("已由 %s 确认处理", actorName)
			}
		} else {
			resText = strings.ReplaceAll(resText, "{{actor}}", actorName)
		}
		theme := strings.TrimSpace(stringAny(req.Payload["resolvedTheme"]))
		if theme == "" {
			if req.ActionKey == "DISMISS_CARD" {
				theme = "grey"
			} else {
				theme = "green"
			}
		}
		updated := h.resolveChannelCardDirect(r.Context(), "", msgID, actorName, resText, theme)
		var card *FeishuCardDTO
		if updated != nil {
			card = updated.Card
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "resolvedText": resText, "card": card})

	case "CREATE_JIRA_ISSUE", "CREATE_MULTICA_ISSUE", "CREATE_ISSUE":
		title := stringAny(req.Payload["title"])
		if title == "" {
			writeError(w, http.StatusBadRequest, "任务标题不能为空")
			return
		}
		projectKey := strings.ToUpper(stringAny(req.Payload["projectKey"]))
		var projID pgtype.UUID
		if projectKey != "" {
			_ = h.DB.QueryRow(r.Context(), `
				SELECT p.id FROM project p
				LEFT JOIN project_jira_binding pb ON pb.project_id = p.id
				WHERE p.workspace_id = $1 AND p.archived_at IS NULL
				  AND (UPPER(COALESCE(pb.jira_project_key, '')) = $2 OR UPPER(p.title) = $2)
				LIMIT 1
			`, ws.ID, projectKey).Scan(&projID)
		}
		if !projID.Valid {
			_ = h.DB.QueryRow(r.Context(), `SELECT id FROM project WHERE workspace_id = $1 AND archived_at IS NULL ORDER BY created_at ASC LIMIT 1`, ws.ID).Scan(&projID)
		}
		desc := stringAny(req.Payload["description"])
		priority := stringAny(req.Payload["priority"])
		handoffNote := stringAny(req.Payload["handoffNote"])
		agentRef := strings.TrimSpace(stringAny(req.Payload["assigneeAgentId"]))
		if agentRef == "" {
			agentRef = strings.TrimSpace(stringAny(req.Payload["agentId"]))
		}
		if agentRef == "" {
			agentRef = strings.TrimSpace(stringAny(req.Payload["agentName"]))
		}
		var assigneeAgent *db.Agent
		if agentRef != "" {
			if agUUID := safeParseUUID(agentRef); agUUID.Valid {
				if ag, agErr := h.Queries.GetAgent(r.Context(), agUUID); agErr == nil && ag.WorkspaceID == ws.ID && !ag.ArchivedAt.Valid {
					assigneeAgent = &ag
				}
			}
			if assigneeAgent == nil {
				var agID pgtype.UUID
				if qErr := h.DB.QueryRow(r.Context(), `
					SELECT id FROM agent
					WHERE workspace_id = $1 AND archived_at IS NULL AND LOWER(name) = LOWER($2)
					LIMIT 1
				`, ws.ID, agentRef).Scan(&agID); qErr == nil && agID.Valid {
					if ag, agErr := h.Queries.GetAgent(r.Context(), agID); agErr == nil {
						assigneeAgent = &ag
					}
				}
			}
			if assigneeAgent != nil {
				uidStr := uuidToString(user.ID)
				if !h.canInvokeAgent(r.Context(), *assigneeAgent, "member", uidStr, uidStr, uuidToString(ws.ID)) {
					assigneeAgent = nil
				}
			}
		}

		issue, key, err := h.createMulticaIssueDirectWithAssignee(r.Context(), ws.ID, user.ID, projID, title, desc, priority, assigneeAgent)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "创建任务失败")
			return
		}
		dispatched := false
		if assigneeAgent != nil && h.TaskService != nil {
			if _, enqErr := h.TaskService.EnqueueTaskForIssueWithHandoff(r.Context(), issue, handoffNote, user.ID); enqErr == nil {
				dispatched = true
			}
		}

		resText := fmt.Sprintf("已由 %s 创建任务 %s", actorName, key)
		bannerTheme := "blue"
		if assigneeAgent != nil {
			if dispatched {
				resText = fmt.Sprintf("已由 %s 创建任务 %s 并指派给「%s」执行", actorName, key, assigneeAgent.Name)
				bannerTheme = "green"
			} else {
				resText = fmt.Sprintf("已由 %s 创建任务 %s（已指派给「%s」）", actorName, key, assigneeAgent.Name)
			}
		}
		if customRes := strings.TrimSpace(stringAny(req.Payload["resolvedText"])); customRes != "" {
			resText = strings.ReplaceAll(strings.ReplaceAll(customRes, "{{actor}}", actorName), "{{issueKey}}", key)
		}
		var updatedCard *FeishuCardDTO
		if msgID != "" {
			if u := h.resolveChannelCardDirect(r.Context(), "", msgID, actorName, resText, bannerTheme); u != nil {
				updatedCard = u.Card
			}
		}
		deepLink := multicaIssueDeepLink(ws.Slug, uuidToString(issue.ID), key)
		issuePayload := map[string]any{
			"id":       uuidToString(issue.ID),
			"key":      key,
			"title":    issue.Title,
			"priority": strings.ToUpper(issue.Priority),
			"url":      deepLink,
			"status":   map[string]any{"key": issue.Status, "name": issue.Status, "category": "TODO"},
		}
		if assigneeAgent != nil {
			issuePayload["assignee"] = map[string]any{
				"type":       "agent",
				"id":         uuidToString(assigneeAgent.ID),
				"name":       assigneeAgent.Name,
				"dispatched": dispatched,
			}
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":           true,
			"resolvedText": resText,
			"card":         updatedCard,
			"issue":        issuePayload,
		})

	case "MULTICA_APPROVE_PLAN_GATE", "MULTICA_REJECT_PLAN_GATE", "MULTICA_APPROVE_QA_GATE", "MULTICA_REJECT_QA_GATE":
		target := stringAny(req.Payload["issueId"])
		if target == "" {
			target = stringAny(req.Payload["issueKey"])
		}
		issue, err := h.lookupIssueFlexible(r.Context(), ws.ID, target)
		if err != nil {
			writeError(w, http.StatusNotFound, "未找到关联任务")
			return
		}
		isQA := req.ActionKey == "MULTICA_APPROVE_QA_GATE" || req.ActionKey == "MULTICA_REJECT_QA_GATE"
		decision := "approved"
		if req.ActionKey == "MULTICA_REJECT_PLAN_GATE" || req.ActionKey == "MULTICA_REJECT_QA_GATE" {
			decision = "rejected"
		}
		note := stringAny(req.Payload["note"])
		state, gateErr := h.applyWorkflowGateDecision(r, issue, isQA, decision, actorName, note, "hxim")
		if gateErr != nil {
			writeError(w, http.StatusInternalServerError, gateErr.Error())
			return
		}
		var resText, theme string
		if isQA {
			if decision == "approved" {
				resText = fmt.Sprintf("已由 %s 批准放行完成", actorName)
				theme = "green"
			} else {
				resText = fmt.Sprintf("已由 %s 打回返工", actorName)
				theme = "carmine"
			}
		} else {
			if decision == "approved" {
				resText = fmt.Sprintf("已由 %s 签发推进许可", actorName)
				theme = "green"
			} else {
				resText = fmt.Sprintf("已由 %s 打回方案补充", actorName)
				theme = "carmine"
			}
		}
		var card *FeishuCardDTO
		if msgID != "" {
			if u := h.resolveChannelCardDirect(r.Context(), "", msgID, actorName, resText, theme); u != nil {
				card = u.Card
			}
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":           true,
			"resolvedText": resText,
			"card":         card,
			"state":        state,
		})

	case "TRANSITION_ISSUE":
		target := stringAny(req.Payload["issueId"])
		if target == "" {
			target = stringAny(req.Payload["issueKey"])
		}
		if target == "" {
			writeError(w, http.StatusBadRequest, "缺少 issueId 或 issueKey")
			return
		}
		targetStatus := strings.TrimSpace(stringAny(req.Payload["targetStatus"]))
		if targetStatus == "" {
			targetStatus = strings.TrimSpace(stringAny(req.Payload["status"]))
		}
		if targetStatus == "" {
			writeError(w, http.StatusBadRequest, "缺少目标状态 targetStatus")
			return
		}
		issue, err := h.lookupIssueFlexible(r.Context(), ws.ID, target)
		if err != nil {
			writeError(w, http.StatusNotFound, "未找到关联任务")
			return
		}
		if _, err := h.DB.Exec(r.Context(), `
			UPDATE issue
			SET status = $2, revision = revision + 1, updated_at = NOW()
			WHERE id = $1
		`, issue.ID, targetStatus); err != nil {
			writeError(w, http.StatusInternalServerError, "更新任务状态失败")
			return
		}
		updatedIssue, err := h.Queries.GetIssue(r.Context(), issue.ID)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "读取更新后任务失败")
			return
		}
		wsPrefix := h.getIssuePrefix(r.Context(), ws.ID)
		resp := issueToResponse(updatedIssue, wsPrefix)
		h.fillStatusCategory(r.Context(), ws.ID, projectaccess.Hidden{}, &resp)
		h.publish(protocol.EventIssueUpdated, uuidToString(ws.ID), "member", uuidToString(user.ID), map[string]any{
			"issue": resp,
		})
		resText := strings.TrimSpace(stringAny(req.Payload["resolvedText"]))
		if resText == "" {
			resText = fmt.Sprintf("已由 %s 将任务状态更新为 %s", actorName, targetStatus)
		}
		theme := strings.TrimSpace(stringAny(req.Payload["resolvedTheme"]))
		if theme == "" {
			theme = "blue"
		}
		var card *FeishuCardDTO
		if msgID != "" {
			if u := h.resolveChannelCardDirect(r.Context(), "", msgID, actorName, resText, theme); u != nil {
				card = u.Card
			}
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":           true,
			"resolvedText": resText,
			"card":         card,
			"issue":        resp,
		})

	case "REPLY_MESSAGE":
		chanID := strings.TrimSpace(stringAny(req.Payload["channelId"]))
		if chanID == "" && msgID != "" {
			_ = h.DB.QueryRow(r.Context(), `SELECT channel_id FROM im_message WHERE id = $1`, msgID).Scan(&chanID)
		}
		if chanID == "" {
			writeError(w, http.StatusBadRequest, "缺少 channelId")
			return
		}
		replyText := strings.TrimSpace(stringAny(req.Payload["replyContent"]))
		if replyText == "" {
			replyText = strings.TrimSpace(stringAny(req.Payload["content"]))
		}
		if replyText == "" {
			writeError(w, http.StatusBadRequest, "缺少回复内容 content")
			return
		}
		replyMsg, err := h.insertImMessageDirect(r.Context(), ImInsertParams{
			ChannelID:  chanID,
			SenderType: "member",
			SenderID:   uuidToString(user.ID),
			Kind:       "TEXT",
			Content:    replyText,
			ReplyToID:  msgID,
		})
		if err != nil {
			writeError(w, http.StatusInternalServerError, "发送回复消息失败")
			return
		}
		var card *FeishuCardDTO
		resText := strings.TrimSpace(stringAny(req.Payload["resolvedText"]))
		if shouldResolve, ok := req.Payload["resolve"].(bool); (ok && shouldResolve) || resText != "" {
			if resText == "" {
				resText = fmt.Sprintf("已由 %s 回复处理", actorName)
			}
			theme := strings.TrimSpace(stringAny(req.Payload["resolvedTheme"]))
			if theme == "" {
				theme = "blue"
			}
			if u := h.resolveChannelCardDirect(r.Context(), chanID, msgID, actorName, resText, theme); u != nil {
				card = u.Card
			}
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":           true,
			"resolvedText": resText,
			"card":         card,
			"message":      replyMsg,
		})

	default:
		writeError(w, http.StatusBadRequest, "不支持的卡片动作: "+req.ActionKey)
	}
}

// ListImIssues handles GET /api/im/issues?projectKey=... so HXIM drawers load native Multica issues & sprints.
func (h *Handler) ListImIssues(w http.ResponseWriter, r *http.Request) {
	_, ws, ok := h.authenticateIM(w, r)
	if !ok {
		return
	}
	projKey := strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("projectKey")))
	if projKey == "" {
		projKey = "HXIM"
	}

	var projID pgtype.UUID
	err := h.DB.QueryRow(r.Context(), `
		SELECT p.id
		FROM project p
		LEFT JOIN project_jira_binding pb ON pb.project_id = p.id
		WHERE p.workspace_id = $1 AND p.archived_at IS NULL
		  AND (UPPER(COALESCE(pb.jira_project_key, '')) = $2 OR UPPER(p.title) = $2)
		LIMIT 1
	`, ws.ID, projKey).Scan(&projID)
	if err != nil || !projID.Valid {
		// Fall back to returning workspace issues if projectKey wasn't matched directly
		projID = pgtype.UUID{}
	}

	rows, err := h.DB.Query(r.Context(), `
		SELECT i.id, i.number, i.title, i.status, i.priority, i.project_id,
		       pb.jira_project_key, ijb.jira_issue_key,
		       COALESCE(u.name, ag.name, '') AS assignee_name
		FROM issue i
		LEFT JOIN project_jira_binding pb ON pb.project_id = i.project_id
		LEFT JOIN issue_jira_binding ijb ON ijb.issue_id = i.id
		LEFT JOIN "user" u ON i.assignee_type = 'member' AND i.assignee_id = u.id
		LEFT JOIN agent ag ON i.assignee_type = 'agent' AND i.assignee_id = ag.id
		WHERE i.workspace_id = $1
		  AND i.duplicate_of_issue_id IS NULL
		  AND ($2::uuid IS NULL OR i.project_id = $2::uuid)
		ORDER BY i.updated_at DESC
		LIMIT 150
	`, ws.ID, projID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "查询任务列表失败")
		return
	}
	defer rows.Close()

	wsPrefix := h.getIssuePrefix(r.Context(), ws.ID)
	issues := make([]map[string]any, 0)
	for rows.Next() {
		var iid, pid pgtype.UUID
		var num int32
		var title, status, priority, assigneeName string
		var pKey, jKey pgtype.Text
		if rows.Scan(&iid, &num, &title, &status, &priority, &pid, &pKey, &jKey, &assigneeName) != nil {
			continue
		}
		key := textToPtr(jKey)
		resolvedKey := ""
		if key != nil && *key != "" {
			resolvedKey = *key
		} else if pk := textToPtr(pKey); pk != nil && *pk != "" {
			resolvedKey = fmt.Sprintf("%s-%d", strings.ToUpper(*pk), num)
		} else if wsPrefix != "" {
			resolvedKey = fmt.Sprintf("%s-%d", wsPrefix, num)
		}
		item := map[string]any{
			"id":       uuidToString(iid),
			"key":      resolvedKey,
			"title":    title,
			"type":     "TASK",
			"priority": strings.ToUpper(priority),
			"status": map[string]any{
				"key":      status,
				"name":     status,
				"category": statusCategoryForIssueStatus(status),
			},
		}
		if assigneeName != "" {
			item["assignee"] = map[string]any{"name": assigneeName}
		}
		issues = append(issues, item)
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"projectKey": projKey,
		"issues":     issues,
		"sprints":    []any{},
	})
}

// UpdateImIssue handles PATCH /api/im/issues/{issueKey} for quick status/priority updates from HXIM.
func (h *Handler) UpdateImIssue(w http.ResponseWriter, r *http.Request) {
	_, ws, ok := h.authenticateIM(w, r)
	if !ok {
		return
	}
	issueKey := chi.URLParam(r, "issueKey")
	issue, err := h.lookupIssueFlexible(r.Context(), ws.ID, issueKey)
	if err != nil {
		writeError(w, http.StatusNotFound, "未找到任务")
		return
	}
	var req struct {
		Status   *string `json:"status"`
		Priority *string `json:"priority"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "无效参数")
		return
	}
	if req.Status != nil && strings.TrimSpace(*req.Status) != "" {
		target := strings.TrimSpace(*req.Status)
		if !h.enforceIssueRdStatusGate(w, r.Context(), issue, target) {
			return
		}
		updated, txErr := h.applyGateIssueTransition(r, issue, target, pgtype.UUID{}, "", false)
		if txErr != nil {
			writeError(w, http.StatusInternalServerError, txErr.Error())
			return
		}
		issue = updated
	}
	if req.Priority != nil && strings.TrimSpace(*req.Priority) != "" {
		_, _ = h.DB.Exec(r.Context(), `UPDATE issue SET priority = $2, updated_at = NOW() WHERE id = $1`, issue.ID, strings.ToLower(strings.TrimSpace(*req.Priority)))
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// ServiceConnectorDTO describes a persisted third-party webhook connector.
type ServiceConnectorDTO struct {
	ID           string                    `json:"id"`
	WorkspaceID  string                    `json:"workspaceId"`
	ProjectID    *string                   `json:"projectId"`
	Name         string                    `json:"name"`
	Provider     string                    `json:"provider"`
	ChannelID    string                    `json:"channelId"`
	BotAgentID   *string                   `json:"botAgentId"`
	TemplateID   *string                   `json:"templateId"`
	WebhookToken string                    `json:"webhookToken"`
	Enabled      bool                      `json:"enabled"`
	Template     ServiceCardTemplateConfig `json:"template"`
	WebhookURL   string                    `json:"webhookUrl"`
	CreatedAt    string                    `json:"createdAt"`
	UpdatedAt    string                    `json:"updatedAt"`
}

func (h *Handler) serializeServiceConnector(ctx context.Context, r *http.Request, id string) (ServiceConnectorDTO, error) {
	var (
		c            ServiceConnectorDTO
		wsID, projID pgtype.UUID
		botAgentID   pgtype.Text
		templateID   pgtype.Text
		tplRaw       []byte
		createdAt    pgtype.Timestamptz
		updatedAt    pgtype.Timestamptz
	)
	err := h.DB.QueryRow(ctx, `
		SELECT id, workspace_id, project_id, name, provider, channel_id, bot_agent_id,
		       template_id, webhook_token, enabled, template_json, created_at, updated_at
		FROM service_webhook_connector WHERE id = $1
	`, id).Scan(&c.ID, &wsID, &projID, &c.Name, &c.Provider, &c.ChannelID, &botAgentID,
		&templateID, &c.WebhookToken, &c.Enabled, &tplRaw, &createdAt, &updatedAt)
	if err != nil {
		return ServiceConnectorDTO{}, err
	}
	c.WorkspaceID = uuidToString(wsID)
	c.ProjectID = uuidToPtr(projID)
	c.BotAgentID = textToPtr(botAgentID)
	c.TemplateID = textToPtr(templateID)
	c.CreatedAt = timestampToString(createdAt)
	c.UpdatedAt = timestampToString(updatedAt)

	var tpl ServiceCardTemplateConfig
	if len(tplRaw) > 0 {
		_ = json.Unmarshal(tplRaw, &tpl)
	}
	if tpl.TemplateID == "" && c.TemplateID != nil {
		tpl.TemplateID = *c.TemplateID
	} else if tpl.TemplateID != "" && c.TemplateID == nil {
		tid := tpl.TemplateID
		c.TemplateID = &tid
	}
	c.Template = NormalizeTemplateConfig(&tpl)
	apiOrigin := "http://localhost:8080"
	if r != nil && r.Host != "" {
		scheme := "http"
		if r.TLS != nil {
			scheme = "https"
		}
		apiOrigin = fmt.Sprintf("%s://%s", scheme, r.Host)
	}
	c.WebhookURL = fmt.Sprintf("%s/api/webhooks/services/%s?connectorId=%s", apiOrigin, url.PathEscape(c.Provider), url.QueryEscape(c.ID))
	return c, nil
}

// ListImWorkspaceChannels handles GET /api/im/workspace-channels using Multica workspace auth for Settings dropdowns.
func (h *Handler) ListImWorkspaceChannels(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	if _, ok := h.workspaceMember(w, r, workspaceID); !ok {
		return
	}
	wsUUID := parseUUID(workspaceID)
	_, actorMap := h.serializeImActors(r.Context(), wsUUID)
	channels := h.loadImChannelDTOs(r.Context(), wsUUID, "", actorMap)
	writeJSON(w, http.StatusOK, map[string]any{"channels": channels})
}

// GetProjectImConfig handles GET /api/projects/{id}/im-config.
func (h *Handler) GetProjectImConfig(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	if _, ok := h.workspaceMember(w, r, workspaceID); !ok {
		return
	}
	projID := chi.URLParam(r, "id")
	projUUID, ok := parseUUIDOrBadRequest(w, projID, "project id")
	if !ok {
		return
	}
	var id string
	var enabled bool
	var defChan, gateTplID pgtype.Text
	var routesRaw []byte
	var updated pgtype.Timestamptz
	err := h.DB.QueryRow(r.Context(), `
		SELECT id, enabled, default_channel_id, gate_template_id, routes_json, updated_at
		FROM im_integration_config
		WHERE project_id = $1
	`, projUUID).Scan(&id, &enabled, &defChan, &gateTplID, &routesRaw, &updated)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusOK, map[string]any{
			"config": map[string]any{
				"projectId":        projID,
				"enabled":          true,
				"defaultChannelId": nil,
				"gateTemplateId":   nil,
				"routes":           []any{},
			},
		})
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "读取群聊集成配置失败")
		return
	}
	var routes []any
	_ = json.Unmarshal(routesRaw, &routes)
	if routes == nil {
		routes = []any{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"config": map[string]any{
			"id":               id,
			"projectId":        projID,
			"enabled":          enabled,
			"defaultChannelId": textToPtr(defChan),
			"gateTemplateId":   textToPtr(gateTplID),
			"routes":           routes,
			"updatedAt":        timestampToString(updated),
		},
	})
}

// UpsertProjectImConfig handles PUT /api/projects/{id}/im-config.
func (h *Handler) UpsertProjectImConfig(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	if _, ok := h.workspaceMember(w, r, workspaceID); !ok {
		return
	}
	projID := chi.URLParam(r, "id")
	projUUID, ok := parseUUIDOrBadRequest(w, projID, "project id")
	if !ok {
		return
	}
	var req struct {
		Enabled          *bool   `json:"enabled"`
		DefaultChannelID string  `json:"defaultChannelId"`
		GateTemplateID   *string `json:"gateTemplateId"`
		Routes           []any   `json:"routes"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "无效参数")
		return
	}
	enabled := true
	if req.Enabled != nil {
		enabled = *req.Enabled
	}
	var gateTplArg any
	if req.GateTemplateID != nil {
		gateTplArg = nullableText(*req.GateTemplateID)
	}
	routesRaw, _ := json.Marshal(req.Routes)
	if len(routesRaw) == 0 || string(routesRaw) == "null" {
		routesRaw = []byte("[]")
	}
	id := "imcfg-" + uuid.NewString()[:8]
	_, err := h.DB.Exec(r.Context(), `
		INSERT INTO im_integration_config (id, workspace_id, project_id, enabled, default_channel_id, gate_template_id, routes_json, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
		ON CONFLICT (project_id) DO UPDATE SET
			enabled = EXCLUDED.enabled,
			default_channel_id = EXCLUDED.default_channel_id,
			gate_template_id = COALESCE($6, im_integration_config.gate_template_id),
			routes_json = EXCLUDED.routes_json,
			updated_at = NOW()
	`, id, parseUUID(workspaceID), projUUID, enabled, nullableText(req.DefaultChannelID), gateTplArg, routesRaw)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "保存群聊配置失败")
		return
	}
	h.GetProjectImConfig(w, r)
}

// ListServiceConnectors handles GET /api/service-connectors.
func (h *Handler) ListServiceConnectors(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	if _, ok := h.workspaceMember(w, r, workspaceID); !ok {
		return
	}
	rows, err := h.DB.Query(r.Context(), `
		SELECT id FROM service_webhook_connector
		WHERE workspace_id = $1
		ORDER BY created_at DESC
	`, parseUUID(workspaceID))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "加载接入源失败")
		return
	}
	defer rows.Close()
	list := make([]ServiceConnectorDTO, 0)
	for rows.Next() {
		var cid string
		if rows.Scan(&cid) == nil {
			if item, cErr := h.serializeServiceConnector(r.Context(), r, cid); cErr == nil {
				list = append(list, item)
			}
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"connectors": list})
}

// CreateServiceConnector handles POST /api/service-connectors.
func (h *Handler) CreateServiceConnector(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	if _, ok := h.workspaceMember(w, r, workspaceID); !ok {
		return
	}
	var req struct {
		ProjectID    string                     `json:"projectId"`
		Name         string                     `json:"name"`
		Provider     string                     `json:"provider"`
		ChannelID    string                     `json:"channelId"`
		BotAgentID   string                     `json:"botAgentId"`
		TemplateID   string                     `json:"templateId"`
		WebhookToken string                     `json:"webhookToken"`
		Enabled      *bool                      `json:"enabled"`
		Template     *ServiceCardTemplateConfig `json:"template"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "无效参数")
		return
	}
	name := strings.TrimSpace(req.Name)
	channelID := strings.TrimSpace(req.ChannelID)
	if name == "" || channelID == "" {
		writeError(w, http.StatusBadRequest, "接入源名称和目标群聊不能为空")
		return
	}
	provider := strings.ToLower(strings.TrimSpace(req.Provider))
	if provider == "" {
		provider = "webhook"
	}
	token := strings.TrimSpace(req.WebhookToken)
	if token == "" {
		token = "whsec_" + randomID()[:24]
	}
	enabled := true
	if req.Enabled != nil {
		enabled = *req.Enabled
	}
	tpl := NormalizeTemplateConfig(req.Template)
	templateID := strings.TrimSpace(req.TemplateID)
	if templateID == "" {
		templateID = strings.TrimSpace(tpl.TemplateID)
	}
	tpl.TemplateID = templateID
	tplRaw, _ := json.Marshal(tpl)
	id := "conn-" + uuid.NewString()[:8]

	_, err := h.DB.Exec(r.Context(), `
		INSERT INTO service_webhook_connector (
			id, workspace_id, project_id, name, provider, channel_id, bot_agent_id, template_id, webhook_token, enabled, template_json
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
	`, id, safeParseUUID(workspaceID), safeParseUUID(req.ProjectID), name, provider, channelID, nullableText(req.BotAgentID), nullableText(templateID), token, enabled, tplRaw)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "创建服务接入源失败")
		return
	}
	dto, err := h.serializeServiceConnector(r.Context(), r, id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "读取接入源失败")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"connector": dto})
}

// UpdateServiceConnector handles PATCH /api/service-connectors/{id}.
func (h *Handler) UpdateServiceConnector(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	if _, ok := h.workspaceMember(w, r, workspaceID); !ok {
		return
	}
	id := chi.URLParam(r, "id")
	var req struct {
		Name         *string                    `json:"name"`
		Provider     *string                    `json:"provider"`
		ChannelID    *string                    `json:"channelId"`
		BotAgentID   *string                    `json:"botAgentId"`
		TemplateID   *string                    `json:"templateId"`
		WebhookToken *string                    `json:"webhookToken"`
		Enabled      *bool                      `json:"enabled"`
		Template     *ServiceCardTemplateConfig `json:"template"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "无效参数")
		return
	}
	if req.Name != nil && strings.TrimSpace(*req.Name) != "" {
		_, _ = h.DB.Exec(r.Context(), `UPDATE service_webhook_connector SET name = $2, updated_at = NOW() WHERE id = $1`, id, strings.TrimSpace(*req.Name))
	}
	if req.Provider != nil && strings.TrimSpace(*req.Provider) != "" {
		_, _ = h.DB.Exec(r.Context(), `UPDATE service_webhook_connector SET provider = $2, updated_at = NOW() WHERE id = $1`, id, strings.ToLower(strings.TrimSpace(*req.Provider)))
	}
	if req.ChannelID != nil && strings.TrimSpace(*req.ChannelID) != "" {
		_, _ = h.DB.Exec(r.Context(), `UPDATE service_webhook_connector SET channel_id = $2, updated_at = NOW() WHERE id = $1`, id, strings.TrimSpace(*req.ChannelID))
	}
	if req.BotAgentID != nil {
		_, _ = h.DB.Exec(r.Context(), `UPDATE service_webhook_connector SET bot_agent_id = $2, updated_at = NOW() WHERE id = $1`, id, nullableText(*req.BotAgentID))
	}
	if req.TemplateID != nil {
		_, _ = h.DB.Exec(r.Context(), `UPDATE service_webhook_connector SET template_id = $2, updated_at = NOW() WHERE id = $1`, id, nullableText(*req.TemplateID))
	}
	if req.WebhookToken != nil && strings.TrimSpace(*req.WebhookToken) != "" {
		_, _ = h.DB.Exec(r.Context(), `UPDATE service_webhook_connector SET webhook_token = $2, updated_at = NOW() WHERE id = $1`, id, strings.TrimSpace(*req.WebhookToken))
	}
	if req.Enabled != nil {
		_, _ = h.DB.Exec(r.Context(), `UPDATE service_webhook_connector SET enabled = $2, updated_at = NOW() WHERE id = $1`, id, *req.Enabled)
	}
	if req.Template != nil {
		tpl := NormalizeTemplateConfig(req.Template)
		if req.TemplateID != nil {
			tpl.TemplateID = strings.TrimSpace(*req.TemplateID)
		} else if tpl.TemplateID != "" {
			_, _ = h.DB.Exec(r.Context(), `UPDATE service_webhook_connector SET template_id = $2, updated_at = NOW() WHERE id = $1`, id, nullableText(tpl.TemplateID))
		}
		tplRaw, _ := json.Marshal(tpl)
		_, _ = h.DB.Exec(r.Context(), `UPDATE service_webhook_connector SET template_json = $2, updated_at = NOW() WHERE id = $1`, id, tplRaw)
	}
	dto, err := h.serializeServiceConnector(r.Context(), r, id)
	if err != nil {
		writeError(w, http.StatusNotFound, "接入源不存在")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"connector": dto})
}

// DeleteServiceConnector handles DELETE /api/service-connectors/{id}.
func (h *Handler) DeleteServiceConnector(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	if _, ok := h.workspaceMember(w, r, workspaceID); !ok {
		return
	}
	id := chi.URLParam(r, "id")
	_, err := h.DB.Exec(r.Context(), `DELETE FROM service_webhook_connector WHERE id = $1 AND workspace_id = $2`, id, parseUUID(workspaceID))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "删除接入源失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// TestServiceConnector handles POST /api/service-connectors/{id}/test from Multica Settings UI.
func (h *Handler) TestServiceConnector(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	if _, ok := h.workspaceMember(w, r, workspaceID); !ok {
		return
	}
	id := chi.URLParam(r, "id")
	dto, err := h.serializeServiceConnector(r.Context(), r, id)
	if err != nil {
		writeError(w, http.StatusNotFound, "接入源不存在")
		return
	}
	var reqBody map[string]any
	_ = json.NewDecoder(r.Body).Decode(&reqBody)
	payload := reqBody
	if nested, ok := reqBody["payload"].(map[string]any); ok {
		payload = nested
	}

	effectiveTpl := dto.Template
	var boundSample map[string]any
	if dto.TemplateID != nil && strings.TrimSpace(*dto.TemplateID) != "" {
		if loaded, lErr := h.loadCardTemplateByID(r.Context(), *dto.TemplateID); lErr == nil && loaded != nil {
			schema := loaded.Schema
			effectiveTpl.CardTemplate = &schema
			boundSample = loaded.SampleData
		}
	}
	if len(payload) == 0 {
		if len(boundSample) > 0 {
			payload = boundSample
		} else {
			payload = map[string]any{
				"connector": dto.Name,
				"provider":  dto.Provider,
				"status":    "ok",
			}
		}
	}

	card := BuildCardFromConnectorTemplate(dto.Provider, payload, multicaAppBaseURL(), &effectiveTpl, dto.Name)
	senderID := "bot-log"
	if dto.BotAgentID != nil && *dto.BotAgentID != "" {
		senderID = *dto.BotAgentID
	}
	msg, err := h.insertImMessageDirect(r.Context(), ImInsertParams{
		ChannelID:  dto.ChannelID,
		SenderType: "agent",
		SenderID:   senderID,
		Kind:       "CARD",
		Content:    fmt.Sprintf("[%s] %s", card.Header.Title, dto.Name),
		Card:       &card,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "发送测试卡片失败: "+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "message": msg})
}

// HandleServiceWebhookIngress handles public POST /api/webhooks/services/{provider}?connectorId=...
func (h *Handler) HandleServiceWebhookIngress(w http.ResponseWriter, r *http.Request) {
	provider := strings.ToLower(strings.TrimSpace(chi.URLParam(r, "provider")))
	var body map[string]any
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		body = map[string]any{}
	}
	connectorID := strings.TrimSpace(r.URL.Query().Get("connectorId"))
	if connectorID == "" {
		connectorID = stringAny(body["connectorId"])
	}

	var tpl *ServiceCardTemplateConfig
	var connectorName, targetChan, senderID, explicitTplID string
	if connectorID != "" {
		dto, err := h.serializeServiceConnector(r.Context(), r, connectorID)
		if err != nil {
			writeError(w, http.StatusNotFound, "指定的服务接入源不存在")
			return
		}
		if !dto.Enabled {
			writeError(w, http.StatusForbidden, "该服务接入源已禁用")
			return
		}
		provided := strings.TrimSpace(r.Header.Get("X-Webhook-Token"))
		if provided == "" {
			provided = strings.TrimSpace(r.URL.Query().Get("token"))
		}
		if provided != dto.WebhookToken {
			writeError(w, http.StatusUnauthorized, "Invalid connector webhook token")
			return
		}
		provider = dto.Provider
		tplCopy := dto.Template
		tpl = &tplCopy
		connectorName = dto.Name
		targetChan = dto.ChannelID
		if dto.BotAgentID != nil && *dto.BotAgentID != "" {
			senderID = *dto.BotAgentID
		}
		if dto.TemplateID != nil {
			explicitTplID = strings.TrimSpace(*dto.TemplateID)
		}
	} else {
		if expected := strings.TrimSpace(os.Getenv("SERVICE_WEBHOOK_TOKEN")); expected != "" {
			if strings.TrimSpace(r.Header.Get("X-Webhook-Token")) != expected {
				writeError(w, http.StatusUnauthorized, "Invalid webhook token")
				return
			}
		}
		targetChan = stringAny(body["channelId"])
		if targetChan == "" {
			targetChan = strings.TrimSpace(r.URL.Query().Get("channelId"))
		}
		explicitTplID = strings.TrimSpace(r.URL.Query().Get("templateId"))
		if explicitTplID == "" {
			explicitTplID = strings.TrimSpace(stringAny(body["templateId"]))
		}
	}
	if explicitTplID != "" {
		if loaded, lErr := h.loadCardTemplateByID(r.Context(), explicitTplID); lErr == nil && loaded != nil {
			if tpl == nil {
				tpl = &ServiceCardTemplateConfig{}
			}
			schema := loaded.Schema
			tpl.CardTemplate = &schema
		}
	}

	if targetChan == "" {
		_ = h.DB.QueryRow(r.Context(), `
			SELECT id FROM im_channel
			WHERE type = 'group'
			ORDER BY CASE WHEN category = 'permanent' THEN 0 ELSE 1 END, is_pinned DESC, created_at ASC
			LIMIT 1
		`).Scan(&targetChan)
	}
	if targetChan == "" {
		writeError(w, http.StatusNotFound, "未找到可用的 HXIM 群聊目标")
		return
	}
	if senderID == "" {
		senderID = "bot-log"
	}

	card := BuildCardFromConnectorTemplate(provider, body, multicaAppBaseURL(), tpl, connectorName)
	preview := fmt.Sprintf("[%s] %s", card.Header.Title, stringAny(body["summary"]))
	if strings.TrimSpace(preview) == "" {
		preview = card.Header.Title
	}
	msg, err := h.insertImMessageDirect(r.Context(), ImInsertParams{
		ChannelID:  targetChan,
		SenderType: "agent",
		SenderID:   senderID,
		Kind:       "CARD",
		Content:    preview,
		Card:       &card,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "写入群聊消息失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":        true,
		"channelId": targetChan,
		"message":   msg,
	})
}

var _ = util.UUIDToString
var _ = hmac.Equal
var _ = regexp.Compile
var _ = sort.Strings

func (h *Handler) scanCardTemplate(row interface {
	Scan(dest ...any) error
}) (*CardTemplateDTO, error) {
	var (
		dto       CardTemplateDTO
		wsID      pgtype.UUID
		schemaRaw []byte
		sampleRaw []byte
		createdAt pgtype.Timestamptz
		updatedAt pgtype.Timestamptz
	)
	if err := row.Scan(
		&dto.ID, &wsID, &dto.Name, &dto.Description,
		&schemaRaw, &sampleRaw, &createdAt, &updatedAt,
	); err != nil {
		return nil, err
	}
	dto.WorkspaceID = uuidToString(wsID)
	dto.CreatedAt = timestampToString(createdAt)
	dto.UpdatedAt = timestampToString(updatedAt)
	if len(schemaRaw) > 0 {
		_ = json.Unmarshal(schemaRaw, &dto.Schema)
	}
	if len(sampleRaw) > 0 && string(sampleRaw) != "null" {
		_ = json.Unmarshal(sampleRaw, &dto.SampleData)
	}
	if dto.SampleData == nil {
		dto.SampleData = map[string]any{}
	}
	return &dto, nil
}

func (h *Handler) loadCardTemplateByID(ctx context.Context, id string) (*CardTemplateDTO, error) {
	id = strings.TrimSpace(id)
	if id == "" {
		return nil, pgx.ErrNoRows
	}
	row := h.DB.QueryRow(ctx, `
		SELECT id, workspace_id, name, description, schema_json, sample_data_json, created_at, updated_at
		FROM im_card_template
		WHERE id = $1
	`, id)
	return h.scanCardTemplate(row)
}

// ListCardTemplates handles GET /api/card-templates.
func (h *Handler) ListCardTemplates(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	if _, ok := h.workspaceMember(w, r, workspaceID); !ok {
		return
	}
	rows, err := h.DB.Query(r.Context(), `
		SELECT id, workspace_id, name, description, schema_json, sample_data_json, created_at, updated_at
		FROM im_card_template
		WHERE workspace_id = $1
		ORDER BY updated_at DESC, created_at DESC
	`, parseUUID(workspaceID))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "加载卡片模板失败")
		return
	}
	defer rows.Close()
	list := make([]CardTemplateDTO, 0)
	for rows.Next() {
		if item, sErr := h.scanCardTemplate(rows); sErr == nil && item != nil {
			list = append(list, *item)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"templates": list})
}

// CreateCardTemplate handles POST /api/card-templates.
func (h *Handler) CreateCardTemplate(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	if _, ok := h.workspaceMember(w, r, workspaceID); !ok {
		return
	}
	var req struct {
		Name        string           `json:"name"`
		Description string           `json:"description"`
		Schema      CardTemplateSpec `json:"schema"`
		SampleData  map[string]any   `json:"sampleData"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "无效参数")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		writeError(w, http.StatusBadRequest, "模板名称不能为空")
		return
	}
	schemaRaw, _ := json.Marshal(req.Schema)
	if req.SampleData == nil {
		req.SampleData = map[string]any{}
	}
	sampleRaw, _ := json.Marshal(req.SampleData)
	id := "ctpl-" + uuid.NewString()[:8]

	_, err := h.DB.Exec(r.Context(), `
		INSERT INTO im_card_template (
			id, workspace_id, name, description, schema_json, sample_data_json
		) VALUES ($1, $2, $3, $4, $5, $6)
	`, id, parseUUID(workspaceID), name, strings.TrimSpace(req.Description), schemaRaw, sampleRaw)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "创建卡片模板失败")
		return
	}
	dto, err := h.loadCardTemplateByID(r.Context(), id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "读取卡片模板失败")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"template": dto})
}

// UpdateCardTemplate handles PATCH /api/card-templates/{id}.
func (h *Handler) UpdateCardTemplate(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	if _, ok := h.workspaceMember(w, r, workspaceID); !ok {
		return
	}
	id := chi.URLParam(r, "id")
	var req struct {
		Name        *string           `json:"name"`
		Description *string           `json:"description"`
		Schema      *CardTemplateSpec `json:"schema"`
		SampleData  map[string]any    `json:"sampleData"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "无效参数")
		return
	}
	wsUUID := parseUUID(workspaceID)
	if req.Name != nil && strings.TrimSpace(*req.Name) != "" {
		_, _ = h.DB.Exec(r.Context(), `UPDATE im_card_template SET name = $3, updated_at = NOW() WHERE id = $1 AND workspace_id = $2`, id, wsUUID, strings.TrimSpace(*req.Name))
	}
	if req.Description != nil {
		_, _ = h.DB.Exec(r.Context(), `UPDATE im_card_template SET description = $3, updated_at = NOW() WHERE id = $1 AND workspace_id = $2`, id, wsUUID, strings.TrimSpace(*req.Description))
	}
	if req.Schema != nil {
		schemaRaw, _ := json.Marshal(req.Schema)
		_, _ = h.DB.Exec(r.Context(), `UPDATE im_card_template SET schema_json = $3, updated_at = NOW() WHERE id = $1 AND workspace_id = $2`, id, wsUUID, schemaRaw)
	}
	if req.SampleData != nil {
		sampleRaw, _ := json.Marshal(req.SampleData)
		_, _ = h.DB.Exec(r.Context(), `UPDATE im_card_template SET sample_data_json = $3, updated_at = NOW() WHERE id = $1 AND workspace_id = $2`, id, wsUUID, sampleRaw)
	}
	dto, err := h.loadCardTemplateByID(r.Context(), id)
	if err != nil {
		writeError(w, http.StatusNotFound, "卡片模板不存在")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"template": dto})
}

// DeleteCardTemplate handles DELETE /api/card-templates/{id}.
func (h *Handler) DeleteCardTemplate(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	if _, ok := h.workspaceMember(w, r, workspaceID); !ok {
		return
	}
	id := chi.URLParam(r, "id")
	wsUUID := parseUUID(workspaceID)
	_, _ = h.DB.Exec(r.Context(), `UPDATE service_webhook_connector SET template_id = NULL WHERE template_id = $1 AND workspace_id = $2`, id, wsUUID)
	_, _ = h.DB.Exec(r.Context(), `UPDATE im_integration_config SET gate_template_id = NULL WHERE gate_template_id = $1 AND workspace_id = $2`, id, wsUUID)
	_, err := h.DB.Exec(r.Context(), `DELETE FROM im_card_template WHERE id = $1 AND workspace_id = $2`, id, wsUUID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "删除卡片模板失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// PreviewCardTemplate handles POST /api/card-templates/preview.
func (h *Handler) PreviewCardTemplate(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	if _, ok := h.workspaceMember(w, r, workspaceID); !ok {
		return
	}
	var req struct {
		TemplateID string            `json:"templateId"`
		Schema     *CardTemplateSpec `json:"schema"`
		SampleData map[string]any    `json:"sampleData"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "无效参数")
		return
	}
	var spec *CardTemplateSpec
	data := req.SampleData
	if req.Schema != nil {
		spec = req.Schema
	} else if strings.TrimSpace(req.TemplateID) != "" {
		dto, err := h.loadCardTemplateByID(r.Context(), req.TemplateID)
		if err != nil {
			writeError(w, http.StatusNotFound, "卡片模板不存在")
			return
		}
		s := dto.Schema
		spec = &s
		if len(data) == 0 {
			data = dto.SampleData
		}
	}
	if data == nil {
		data = map[string]any{}
	}
	var card FeishuCardDTO
	if spec != nil {
		card = RenderCardFromTemplate(*spec, data)
	} else {
		card = BuildCardFromConnectorTemplate("webhook", data, multicaAppBaseURL(), nil, "")
	}
	writeJSON(w, http.StatusOK, map[string]any{"card": card})
}
