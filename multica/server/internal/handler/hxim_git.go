package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
)

// GitRepoBindingDTO matches HXIM's GitRepoBindingDTO.
type GitRepoBindingDTO struct {
	ID               string  `json:"id"`
	Name             string  `json:"name"`
	SourceType       string  `json:"sourceType"` // LOCAL | REMOTE
	Location         string  `json:"location"`
	DefaultBranch    string  `json:"defaultBranch"`
	HasToken         bool    `json:"hasToken"`
	HasWebhookSecret bool    `json:"hasWebhookSecret"`
	ChannelID        *string `json:"channelId"`
	ProjectID        *string `json:"projectId"`
	LastSyncedAt     *string `json:"lastSyncedAt"`
	CreatedAt        string  `json:"createdAt"`
}

// WorkspaceRepoCandidate represents an auto-discovered local repository candidate.
type WorkspaceRepoCandidate struct {
	Name      string `json:"name"`
	Path      string `json:"path"`
	IsGitRepo bool   `json:"isGitRepo"`
}

// GitTreeNodeDTO describes one file/dir node in a repository file tree.
type GitTreeNodeDTO struct {
	Name     string           `json:"name"`
	Path     string           `json:"path"`
	Type     string           `json:"type"` // dir | file
	Size     *int64           `json:"size,omitempty"`
	Children []GitTreeNodeDTO `json:"children,omitempty"`
}

// GitCommitDTO summarizes a recent git commit.
type GitCommitDTO struct {
	SHA         string `json:"sha"`
	ShortSHA    string `json:"shortSha"`
	AuthorName  string `json:"authorName"`
	AuthorEmail string `json:"authorEmail"`
	Date        string `json:"date"`
	Message     string `json:"message"`
}

// GitRepoStateDTO aggregates branch, tree, and commit status for HXIM's Git drawer.
type GitRepoStateDTO struct {
	IsGitRepo     bool             `json:"isGitRepo"`
	CurrentBranch string           `json:"currentBranch"`
	Branches      []string         `json:"branches"`
	Tree          []GitTreeNodeDTO `json:"tree"`
	Commits       []GitCommitDTO   `json:"commits"`
}

// IssueGitRefDTO links a repository artifact/branch/commit with an issue and IM channel.
type IssueGitRefDTO struct {
	ID             string  `json:"id"`
	RepoID         string  `json:"repoId"`
	RepoName       string  `json:"repoName"`
	IssueID        *string `json:"issueId"`
	IssueKey       *string `json:"issueKey"`
	ChannelID      *string `json:"channelId"`
	AttachmentID   *string `json:"attachmentId"`
	AttachmentName *string `json:"attachmentName"`
	RefType        string  `json:"refType"`
	RefPath        string  `json:"refPath"`
	Branch         *string `json:"branch"`
	CommitSHA      *string `json:"commitSha"`
	Title          *string `json:"title"`
	WebURL         *string `json:"webUrl"`
	CreatedAt      string  `json:"createdAt"`
}

var gitIgnoredDirs = map[string]struct{}{
	".git":         {},
	"node_modules": {},
	".next":        {},
	"dist":         {},
	"build":        {},
	"uploads":      {},
	"git-cache":    {},
	"target":       {},
	".venv":        {},
}

func sanitizeRepoRelPath(input string) string {
	normalized := strings.ReplaceAll(strings.TrimSpace(input), "\\", "/")
	normalized = strings.TrimLeft(normalized, "/")
	parts := make([]string, 0)
	for _, p := range strings.Split(normalized, "/") {
		if p == "" || p == "." || p == ".." {
			continue
		}
		parts = append(parts, p)
	}
	return strings.Join(parts, "/")
}

func resolveBindingDiskPath(sourceType, location, id string) string {
	if sourceType == "LOCAL" {
		if filepath.IsAbs(location) {
			return filepath.Clean(location)
		}
		return filepath.Clean(filepath.Join("/Users/arale", location))
	}
	base := strings.TrimSpace(os.Getenv("LOCAL_UPLOAD_DIR"))
	if base == "" {
		base = "./data/uploads"
	}
	dir := filepath.Join(base, "git-cache", id)
	_ = os.MkdirAll(dir, 0o755)
	return dir
}

func runGitCommand(ctx context.Context, dir string, args ...string) (string, error) {
	cctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(cctx, "git", args...)
	cmd.Dir = dir
	var out, errBuf bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &errBuf
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(errBuf.String())
		if msg == "" {
			msg = err.Error()
		}
		return "", fmt.Errorf("git %s: %s", strings.Join(args, " "), msg)
	}
	return strings.TrimSpace(out.String()), nil
}

func scanDiskTree(root, cur string, depth int) []GitTreeNodeDTO {
	if depth > 4 {
		return nil
	}
	entries, err := os.ReadDir(cur)
	if err != nil {
		return nil
	}
	nodes := make([]GitTreeNodeDTO, 0, len(entries))
	for _, entry := range entries {
		name := entry.Name()
		if _, skip := gitIgnoredDirs[name]; skip {
			continue
		}
		full := filepath.Join(cur, name)
		rel, err := filepath.Rel(root, full)
		if err != nil {
			continue
		}
		rel = filepath.ToSlash(rel)
		if entry.IsDir() {
			nodes = append(nodes, GitTreeNodeDTO{
				Name:     name,
				Path:     rel,
				Type:     "dir",
				Children: scanDiskTree(root, full, depth+1),
			})
		} else {
			var sz *int64
			if info, err := entry.Info(); err == nil {
				v := info.Size()
				sz = &v
			}
			nodes = append(nodes, GitTreeNodeDTO{
				Name: name,
				Path: rel,
				Type: "file",
				Size: sz,
			})
		}
		if len(nodes) >= 120 {
			break
		}
	}
	sort.Slice(nodes, func(i, j int) bool {
		if nodes[i].Type != nodes[j].Type {
			return nodes[i].Type == "dir"
		}
		return nodes[i].Name < nodes[j].Name
	})
	return nodes
}

func inspectGitRepoState(ctx context.Context, diskPath, defaultBranch string) GitRepoStateDTO {
	if defaultBranch == "" {
		defaultBranch = "main"
	}
	state := GitRepoStateDTO{
		IsGitRepo:     false,
		CurrentBranch: defaultBranch,
		Branches:      []string{},
		Tree:          []GitTreeNodeDTO{},
		Commits:       []GitCommitDTO{},
	}
	info, err := os.Stat(diskPath)
	if err != nil || !info.IsDir() {
		return state
	}
	if _, err := os.Stat(filepath.Join(diskPath, ".git")); err == nil {
		state.IsGitRepo = true
		if b, bErr := runGitCommand(ctx, diskPath, "rev-parse", "--abbrev-ref", "HEAD"); bErr == nil && b != "" {
			state.CurrentBranch = b
		}
		if bs, bErr := runGitCommand(ctx, diskPath, "branch", "--format=%(refname:short)"); bErr == nil && bs != "" {
			for _, line := range strings.Split(bs, "\n") {
				if l := strings.TrimSpace(line); l != "" {
					state.Branches = append(state.Branches, l)
				}
			}
		}
		if logOut, lErr := runGitCommand(ctx, diskPath, "log", "-n", "12", "--pretty=format:%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%s"); lErr == nil && logOut != "" {
			for _, line := range strings.Split(logOut, "\n") {
				parts := strings.Split(line, "\x1f")
				if len(parts) >= 6 {
					state.Commits = append(state.Commits, GitCommitDTO{
						SHA:         parts[0],
						ShortSHA:    parts[1],
						AuthorName:  parts[2],
						AuthorEmail: parts[3],
						Date:        parts[4],
						Message:     parts[5],
					})
				}
			}
		}
	}
	state.Tree = scanDiskTree(diskPath, diskPath, 0)
	if state.Tree == nil {
		state.Tree = []GitTreeNodeDTO{}
	}
	return state
}

func discoverLocalRepoCandidates() []WorkspaceRepoCandidate {
	roots := []string{"/Users/arale/Projects", "/Users/arale"}
	seen := make(map[string]struct{})
	out := make([]WorkspaceRepoCandidate, 0)
	for _, root := range roots {
		entries, err := os.ReadDir(root)
		if err != nil {
			continue
		}
		for _, e := range entries {
			if !e.IsDir() || strings.HasPrefix(e.Name(), ".") {
				continue
			}
			full := filepath.Join(root, e.Name())
			if _, ok := seen[full]; ok {
				continue
			}
			seen[full] = struct{}{}
			_, gitErr := os.Stat(filepath.Join(full, ".git"))
			if gitErr == nil || root == "/Users/arale/Projects" {
				out = append(out, WorkspaceRepoCandidate{
					Name:      e.Name(),
					Path:      full,
					IsGitRepo: gitErr == nil,
				})
			}
		}
	}
	return out
}

func (h *Handler) serializeGitBindings(ctx context.Context, wsUUID pgtype.UUID, channelID string) []GitRepoBindingDTO {
	rows, err := h.DB.Query(ctx, `
		SELECT id, name, source_type, location, default_branch, access_token, webhook_secret,
		       channel_id, project_id, last_synced_at, created_at
		FROM git_repo_binding
		WHERE workspace_id = $1
		  AND ($2 = '' OR channel_id = $2 OR channel_id IS NULL)
		ORDER BY created_at DESC
	`, wsUUID, channelID)
	if err != nil {
		return []GitRepoBindingDTO{}
	}
	defer rows.Close()
	list := make([]GitRepoBindingDTO, 0)
	for rows.Next() {
		var (
			id, name, stype, loc, defBranch       string
			tok, sec, chanID                      pgtype.Text
			projID                                pgtype.UUID
			lastSync, createdAt                   pgtype.Timestamptz
		)
		if rows.Scan(&id, &name, &stype, &loc, &defBranch, &tok, &sec, &chanID, &projID, &lastSync, &createdAt) != nil {
			continue
		}
		list = append(list, GitRepoBindingDTO{
			ID:               id,
			Name:             name,
			SourceType:       stype,
			Location:         loc,
			DefaultBranch:    defBranch,
			HasToken:         tok.Valid && strings.TrimSpace(tok.String) != "",
			HasWebhookSecret: sec.Valid && strings.TrimSpace(sec.String) != "",
			ChannelID:        textToPtr(chanID),
			ProjectID:        uuidToPtr(projID),
			LastSyncedAt:     timestampToPtr(lastSync),
			CreatedAt:        timestampToString(createdAt),
		})
	}
	return list
}

func (h *Handler) scanIssueGitRefs(ctx context.Context, wsUUID pgtype.UUID, whereClause string, arg any) []IssueGitRefDTO {
	query := fmt.Sprintf(`
		SELECT r.id, r.repo_id, b.name, r.issue_id, i.number, i.project_id, pb.jira_project_key, ijb.jira_issue_key,
		       r.channel_id, r.attachment_id, att.filename, r.ref_type, r.ref_path, r.branch, r.commit_sha, r.title, r.web_url, r.created_at
		FROM issue_git_ref r
		JOIN git_repo_binding b ON b.id = r.repo_id
		LEFT JOIN issue i ON i.id = r.issue_id
		LEFT JOIN project_jira_binding pb ON pb.project_id = i.project_id
		LEFT JOIN issue_jira_binding ijb ON ijb.issue_id = i.id
		LEFT JOIN im_attachment att ON att.id = r.attachment_id
		WHERE b.workspace_id = $1 AND (%s)
		ORDER BY r.created_at DESC
		LIMIT 60
	`, whereClause)
	rows, err := h.DB.Query(ctx, query, wsUUID, arg)
	if err != nil {
		return []IssueGitRefDTO{}
	}
	defer rows.Close()
	wsPrefix := h.getIssuePrefix(ctx, wsUUID)
	refs := make([]IssueGitRefDTO, 0)
	for rows.Next() {
		var (
			id, rid, rname, refType, refPath                               string
			iid, pid                                                       pgtype.UUID
			num                                                            pgtype.Int4
			pKey, jKey, chanID, attID, attName, branch, sha, title, webURL pgtype.Text
			createdAt                                                      pgtype.Timestamptz
		)
		if rows.Scan(&id, &rid, &rname, &iid, &num, &pid, &pKey, &jKey, &chanID, &attID, &attName, &refType, &refPath, &branch, &sha, &title, &webURL, &createdAt) != nil {
			continue
		}
		var ikeyPtr *string
		if iid.Valid {
			k := ""
			if jKey.Valid && strings.TrimSpace(jKey.String) != "" {
				k = jKey.String
			} else if pKey.Valid && num.Valid {
				k = fmt.Sprintf("%s-%d", strings.ToUpper(pKey.String), num.Int32)
			} else if wsPrefix != "" && num.Valid {
				k = fmt.Sprintf("%s-%d", wsPrefix, num.Int32)
			}
			if k != "" {
				ikeyPtr = &k
			}
		}
		refs = append(refs, IssueGitRefDTO{
			ID:             id,
			RepoID:         rid,
			RepoName:       rname,
			IssueID:        uuidToPtr(iid),
			IssueKey:       ikeyPtr,
			ChannelID:      textToPtr(chanID),
			AttachmentID:   textToPtr(attID),
			AttachmentName: textToPtr(attName),
			RefType:        refType,
			RefPath:        refPath,
			Branch:         textToPtr(branch),
			CommitSHA:      textToPtr(sha),
			Title:          textToPtr(title),
			WebURL:         textToPtr(webURL),
			CreatedAt:      timestampToString(createdAt),
		})
	}
	return refs
}

func (h *Handler) loadIssueGitRefsForRepo(ctx context.Context, wsUUID pgtype.UUID, repoID string) []IssueGitRefDTO {
	return h.scanIssueGitRefs(ctx, wsUUID, "r.repo_id = $2", repoID)
}

func (h *Handler) loadIssueGitRefsForIssue(ctx context.Context, wsUUID, issueUUID pgtype.UUID) []IssueGitRefDTO {
	return h.scanIssueGitRefs(ctx, wsUUID, "r.issue_id = $2", issueUUID)
}

// ListGitBindings handles GET /api/git/bindings?channelId=...
func (h *Handler) ListGitBindings(w http.ResponseWriter, r *http.Request) {
	_, ws, ok := h.authenticateIM(w, r)
	if !ok {
		return
	}
	channelID := strings.TrimSpace(r.URL.Query().Get("channelId"))
	writeJSON(w, http.StatusOK, map[string]any{
		"bindings":   h.serializeGitBindings(r.Context(), ws.ID, channelID),
		"candidates": discoverLocalRepoCandidates(),
	})
}

// CreateGitBinding handles POST /api/git/bindings.
func (h *Handler) CreateGitBinding(w http.ResponseWriter, r *http.Request) {
	_, ws, ok := h.authenticateIM(w, r)
	if !ok {
		return
	}
	var req struct {
		Name          string `json:"name"`
		SourceType    string `json:"sourceType"`
		Location      string `json:"location"`
		DefaultBranch string `json:"defaultBranch"`
		AccessToken   string `json:"accessToken"`
		ChannelID     string `json:"channelId"`
		ProjectKey    string `json:"projectKey"`
		InitGit       bool   `json:"initGit"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "无效参数")
		return
	}
	name := strings.TrimSpace(req.Name)
	loc := strings.TrimSpace(req.Location)
	if name == "" || loc == "" {
		writeError(w, http.StatusBadRequest, "仓库名称和路径/地址不能为空")
		return
	}
	stype := strings.ToUpper(strings.TrimSpace(req.SourceType))
	if stype != "REMOTE" {
		stype = "LOCAL"
	}
	defBranch := strings.TrimSpace(req.DefaultBranch)
	if defBranch == "" {
		defBranch = "main"
	}
	var projID pgtype.UUID
	if pk := strings.ToUpper(strings.TrimSpace(req.ProjectKey)); pk != "" {
		_ = h.DB.QueryRow(r.Context(), `
			SELECT p.id FROM project p LEFT JOIN project_jira_binding pb ON pb.project_id = p.id
			WHERE p.workspace_id = $1 AND (UPPER(COALESCE(pb.jira_project_key, '')) = $2 OR UPPER(p.title) = $2) LIMIT 1
		`, ws.ID, pk).Scan(&projID)
	}
	id := "git-" + uuid.NewString()[:8]
	diskPath := resolveBindingDiskPath(stype, loc, id)
	if stype == "LOCAL" && req.InitGit {
		if _, err := os.Stat(filepath.Join(diskPath, ".git")); err != nil {
			_ = os.MkdirAll(diskPath, 0o755)
			_, _ = runGitCommand(r.Context(), diskPath, "init", "-b", defBranch)
		}
	}
	_, err := h.DB.Exec(r.Context(), `
		INSERT INTO git_repo_binding (
			id, workspace_id, project_id, channel_id, name, source_type, location, default_branch, access_token, last_synced_at
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
	`, id, ws.ID, projID, nullableText(req.ChannelID), name, stype, loc, defBranch, nullableText(req.AccessToken))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "绑定仓库失败")
		return
	}
	bindings := h.serializeGitBindings(r.Context(), ws.ID, "")
	var created *GitRepoBindingDTO
	for i := range bindings {
		if bindings[i].ID == id {
			created = &bindings[i]
			break
		}
	}
	state := inspectGitRepoState(r.Context(), diskPath, defBranch)
	writeJSON(w, http.StatusCreated, map[string]any{"binding": created, "state": state})
}

// DeleteGitBinding handles DELETE /api/git/bindings/{bindingId}.
func (h *Handler) DeleteGitBinding(w http.ResponseWriter, r *http.Request) {
	_, ws, ok := h.authenticateIM(w, r)
	if !ok {
		return
	}
	id := chi.URLParam(r, "bindingId")
	_, _ = h.DB.Exec(r.Context(), `DELETE FROM git_repo_binding WHERE id = $1 AND workspace_id = $2`, id, ws.ID)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (h *Handler) loadBindingRow(ctx context.Context, id string) (sourceType, location, defBranch, channelID string, err error) {
	var ch pgtype.Text
	err = h.DB.QueryRow(ctx, `SELECT source_type, location, default_branch, channel_id FROM git_repo_binding WHERE id = $1`, id).
		Scan(&sourceType, &location, &defBranch, &ch)
	if ch.Valid {
		channelID = ch.String
	}
	return
}

// GetGitRepoTree handles GET /api/git/bindings/{bindingId}/tree.
func (h *Handler) GetGitRepoTree(w http.ResponseWriter, r *http.Request) {
	_, ws, ok := h.authenticateIM(w, r)
	if !ok {
		return
	}
	id := chi.URLParam(r, "bindingId")
	stype, loc, defBranch, _, err := h.loadBindingRow(r.Context(), id)
	if err != nil {
		writeError(w, http.StatusNotFound, "仓库绑定不存在")
		return
	}
	diskPath := resolveBindingDiskPath(stype, loc, id)
	state := inspectGitRepoState(r.Context(), diskPath, defBranch)
	refs := h.loadIssueGitRefsForRepo(r.Context(), ws.ID, id)
	writeJSON(w, http.StatusOK, map[string]any{"state": state, "refs": refs})
}

// SyncGitRepo handles POST /api/git/bindings/{bindingId}/sync.
func (h *Handler) SyncGitRepo(w http.ResponseWriter, r *http.Request) {
	_, ws, ok := h.authenticateIM(w, r)
	if !ok {
		return
	}
	id := chi.URLParam(r, "bindingId")
	var req struct {
		Action string `json:"action"`
		Branch string `json:"branch"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	stype, loc, defBranch, _, err := h.loadBindingRow(r.Context(), id)
	if err != nil {
		writeError(w, http.StatusNotFound, "仓库绑定不存在")
		return
	}
	diskPath := resolveBindingDiskPath(stype, loc, id)
	if strings.ToUpper(req.Action) == "INIT_GIT" {
		_ = os.MkdirAll(diskPath, 0o755)
		_, _ = runGitCommand(r.Context(), diskPath, "init", "-b", defBranch)
	} else if stype == "REMOTE" {
		if _, statErr := os.Stat(filepath.Join(diskPath, ".git")); statErr != nil {
			_, _ = runGitCommand(r.Context(), filepath.Dir(diskPath), "clone", loc, diskPath)
		} else {
			_, _ = runGitCommand(r.Context(), diskPath, "fetch", "--all")
		}
	}
	_, _ = h.DB.Exec(r.Context(), `UPDATE git_repo_binding SET last_synced_at = NOW(), updated_at = NOW() WHERE id = $1`, id)
	var updated *GitRepoBindingDTO
	for _, b := range h.serializeGitBindings(r.Context(), ws.ID, "") {
		if b.ID == id {
			bCopy := b
			updated = &bCopy
			break
		}
	}
	state := inspectGitRepoState(r.Context(), diskPath, defBranch)
	writeJSON(w, http.StatusOK, map[string]any{"binding": updated, "state": state})
}

// GetGitRepoFile handles GET /api/git/bindings/{bindingId}/file?path=...
func (h *Handler) GetGitRepoFile(w http.ResponseWriter, r *http.Request) {
	if _, _, ok := h.authenticateIM(w, r); !ok {
		return
	}
	id := chi.URLParam(r, "bindingId")
	rel := sanitizeRepoRelPath(r.URL.Query().Get("path"))
	if rel == "" {
		writeError(w, http.StatusBadRequest, "缺少 path 参数")
		return
	}
	stype, loc, _, _, err := h.loadBindingRow(r.Context(), id)
	if err != nil {
		writeError(w, http.StatusNotFound, "仓库绑定不存在")
		return
	}
	diskPath := resolveBindingDiskPath(stype, loc, id)
	fullPath := filepath.Clean(filepath.Join(diskPath, rel))
	if !strings.HasPrefix(fullPath, diskPath) {
		writeError(w, http.StatusForbidden, "非法文件路径")
		return
	}
	data, err := os.ReadFile(fullPath)
	if err != nil {
		writeError(w, http.StatusNotFound, "文件不存在")
		return
	}
	binary := !utf8.Valid(data)
	content := ""
	if !binary {
		if len(data) > 256*1024 {
			content = string(data[:256*1024]) + "\n\n... (文件过大，仅预览前 256KB)"
		} else {
			content = string(data)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"path":      rel,
		"content":   content,
		"binary":    binary,
		"sizeBytes": len(data),
	})
}

// CommitImAttachmentToGit handles POST /api/git/bindings/{bindingId}/commit-attachment.
func (h *Handler) CommitImAttachmentToGit(w http.ResponseWriter, r *http.Request) {
	user, ws, ok := h.authenticateIM(w, r)
	if !ok {
		return
	}
	id := chi.URLParam(r, "bindingId")
	var req struct {
		AttachmentID  string `json:"attachmentId"`
		TargetPath    string `json:"targetPath"`
		Branch        string `json:"branch"`
		CommitMessage string `json:"commitMessage"`
		IssueKey      string `json:"issueKey"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "无效参数")
		return
	}
	stype, loc, defBranch, chanID, err := h.loadBindingRow(r.Context(), id)
	if err != nil {
		writeError(w, http.StatusNotFound, "仓库不存在")
		return
	}
	var srcPath, attChan, fname string
	if err := h.DB.QueryRow(r.Context(), `SELECT storage_path, channel_id, filename FROM im_attachment WHERE id = $1`, req.AttachmentID).
		Scan(&srcPath, &attChan, &fname); err != nil {
		writeError(w, http.StatusNotFound, "附件不存在")
		return
	}
	data, err := os.ReadFile(srcPath)
	if err != nil {
		writeError(w, http.StatusNotFound, "读取附件内容失败")
		return
	}
	rel := sanitizeRepoRelPath(req.TargetPath)
	if rel == "" {
		rel = fname
	}
	diskPath := resolveBindingDiskPath(stype, loc, id)
	targetFull := filepath.Clean(filepath.Join(diskPath, rel))
	if !strings.HasPrefix(targetFull, diskPath) {
		writeError(w, http.StatusForbidden, "非法目标路径")
		return
	}
	_ = os.MkdirAll(filepath.Dir(targetFull), 0o755)
	if err := os.WriteFile(targetFull, data, 0o644); err != nil {
		writeError(w, http.StatusInternalServerError, "写入仓库文件失败")
		return
	}
	if _, statErr := os.Stat(filepath.Join(diskPath, ".git")); statErr != nil {
		_, _ = runGitCommand(r.Context(), diskPath, "init", "-b", defBranch)
	}
	_, _ = runGitCommand(r.Context(), diskPath, "add", rel)
	msg := strings.TrimSpace(req.CommitMessage)
	if msg == "" {
		msg = fmt.Sprintf("chore: add %s from HXIM", rel)
	}
	_, _ = runGitCommand(r.Context(), diskPath, "-c", "user.name="+user.Name, "-c", "user.email="+user.Email, "commit", "-m", msg)
	sha, _ := runGitCommand(r.Context(), diskPath, "rev-parse", "--short", "HEAD")

	var issueUUID pgtype.UUID
	if strings.TrimSpace(req.IssueKey) != "" {
		if iss, iErr := h.lookupIssueFlexible(r.Context(), ws.ID, req.IssueKey); iErr == nil {
			issueUUID = iss.ID
		}
	}
	effChan := attChan
	if effChan == "" {
		effChan = chanID
	}
	refID := "ref-" + uuid.NewString()[:8]
	_, _ = h.DB.Exec(r.Context(), `
		INSERT INTO issue_git_ref (id, repo_id, issue_id, channel_id, attachment_id, ref_type, ref_path, branch, commit_sha, title)
		VALUES ($1, $2, $3, $4, $5, 'FILE', $6, $7, $8, $9)
	`, refID, id, issueUUID, nullableText(effChan), nullableText(req.AttachmentID), rel, nullableText(req.Branch), nullableText(sha), nullableText(msg))

	for _, ref := range h.loadIssueGitRefsForRepo(r.Context(), ws.ID, id) {
		if ref.ID == refID {
			writeJSON(w, http.StatusOK, map[string]any{"ref": ref})
			return
		}
	}
	writeError(w, http.StatusInternalServerError, "读取提交记录失败")
}

// CreateIssueGitRef handles POST /api/git/refs.
func (h *Handler) CreateIssueGitRef(w http.ResponseWriter, r *http.Request) {
	_, ws, ok := h.authenticateIM(w, r)
	if !ok {
		return
	}
	var req struct {
		RepoID    string `json:"repoId"`
		IssueKey  string `json:"issueKey"`
		ChannelID string `json:"channelId"`
		RefType   string `json:"refType"`
		RefPath   string `json:"refPath"`
		Branch    string `json:"branch"`
		CommitSHA string `json:"commitSha"`
		Title     string `json:"title"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "无效参数")
		return
	}
	issue, err := h.lookupIssueFlexible(r.Context(), ws.ID, req.IssueKey)
	if err != nil {
		writeError(w, http.StatusNotFound, "未找到对应任务 "+req.IssueKey)
		return
	}
	refType := strings.ToUpper(strings.TrimSpace(req.RefType))
	if refType == "" {
		refType = "FILE"
	}
	refID := "ref-" + uuid.NewString()[:8]
	_, err = h.DB.Exec(r.Context(), `
		INSERT INTO issue_git_ref (id, repo_id, issue_id, channel_id, ref_type, ref_path, branch, commit_sha, title)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
	`, refID, req.RepoID, issue.ID, nullableText(req.ChannelID), refType, strings.TrimSpace(req.RefPath), nullableText(req.Branch), nullableText(req.CommitSHA), nullableText(req.Title))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "关联任务失败")
		return
	}
	for _, ref := range h.loadIssueGitRefsForRepo(r.Context(), ws.ID, req.RepoID) {
		if ref.ID == refID {
			writeJSON(w, http.StatusCreated, map[string]any{"ref": ref})
			return
		}
	}
	writeError(w, http.StatusInternalServerError, "读取关联记录失败")
}

// DeleteIssueGitRef handles DELETE /api/issues/{id}/git-refs/{refId}.
func (h *Handler) DeleteIssueGitRef(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	refID := strings.TrimSpace(chi.URLParam(r, "refId"))
	if refID == "" {
		writeError(w, http.StatusBadRequest, "refId is required")
		return
	}
	tag, err := h.DB.Exec(r.Context(), `
		DELETE FROM issue_git_ref
		WHERE id = $1 AND issue_id = $2
	`, refID, issue.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to remove git ref")
		return
	}
	if tag.RowsAffected() == 0 {
		writeError(w, http.StatusNotFound, "git ref not found")
		return
	}
	h.publishIssueUpdatedMinimal(r.Context(), r, issue)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
