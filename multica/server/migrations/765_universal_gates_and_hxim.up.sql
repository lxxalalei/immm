-- Universal workflow-step gates + native HXIM IM, interactive cards,
-- service webhook connectors, and optional per-project Git bindings.

ALTER TABLE issue_rd_state
    ADD COLUMN IF NOT EXISTS gate_label TEXT,
    ADD COLUMN IF NOT EXISTS workflow_step_key TEXT,
    ADD COLUMN IF NOT EXISTS custom_gate_active BOOLEAN NOT NULL DEFAULT FALSE;

-- Clean up previously auto-backfilled no-op rows so tasks without configured
-- workflow gates or active gate state stay completely clutter-free.
DELETE FROM issue_rd_state
WHERE plan_gate_status = 'none'
  AND qa_gate_status = 'none'
  AND plan_summary IS NULL
  AND qa_summary IS NULL
  AND last_error_summary IS NULL
  AND hxim_card_message_id IS NULL;

CREATE TABLE IF NOT EXISTS user_im_profile (
    user_id UUID PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
    password_hash TEXT,
    title TEXT,
    department TEXT,
    avatar_color TEXT NOT NULL DEFAULT '#18181b',
    legacy_jira_id TEXT UNIQUE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS im_channel (
    id TEXT PRIMARY KEY,
    workspace_id UUID NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'group' CHECK (type IN ('group', 'direct')),
    category TEXT NOT NULL DEFAULT 'permanent'
        CHECK (category IN ('permanent', 'temporary_ticket', 'temporary_consult', 'direct')),
    avatar TEXT,
    notice TEXT,
    project_id UUID REFERENCES project(id) ON DELETE SET NULL,
    issue_id UUID REFERENCES issue(id) ON DELETE SET NULL,
    is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
    session_status TEXT NOT NULL DEFAULT 'active'
        CHECK (session_status IN ('active', 'in_progress', 'resolved')),
    seq_counter INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS im_channel_ws_updated_idx
    ON im_channel (workspace_id, is_pinned DESC, updated_at DESC);

CREATE INDEX IF NOT EXISTS im_channel_issue_idx
    ON im_channel (issue_id) WHERE issue_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS im_channel_member (
    channel_id TEXT NOT NULL REFERENCES im_channel(id) ON DELETE CASCADE,
    actor_type TEXT NOT NULL DEFAULT 'member' CHECK (actor_type IN ('member', 'agent')),
    actor_id TEXT NOT NULL,
    last_read_seq INTEGER NOT NULL DEFAULT 0,
    is_muted BOOLEAN NOT NULL DEFAULT FALSE,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (channel_id, actor_type, actor_id)
);

CREATE INDEX IF NOT EXISTS im_channel_member_actor_idx
    ON im_channel_member (actor_type, actor_id);

CREATE TABLE IF NOT EXISTS im_message (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL REFERENCES im_channel(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    sender_type TEXT NOT NULL DEFAULT 'member' CHECK (sender_type IN ('member', 'agent', 'system')),
    sender_id TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'TEXT' CHECK (kind IN ('TEXT', 'CARD', 'SYSTEM', 'FILE')),
    content TEXT NOT NULL DEFAULT '',
    mentions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    reactions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    reply_to_id TEXT,
    card_json JSONB,
    ticket_handover_json JSONB,
    agent_trace_json JSONB,
    card_resolved_at TIMESTAMPTZ,
    card_resolved_by_name TEXT,
    card_resolved_text TEXT,
    is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
    edited_at TIMESTAMPTZ,
    recalled_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS im_message_channel_seq_uidx
    ON im_message (channel_id, seq);

CREATE INDEX IF NOT EXISTS im_message_channel_created_idx
    ON im_message (channel_id, seq ASC);

CREATE TABLE IF NOT EXISTS im_attachment (
    id TEXT PRIMARY KEY,
    workspace_id UUID NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
    channel_id TEXT NOT NULL REFERENCES im_channel(id) ON DELETE CASCADE,
    message_id TEXT,
    uploader_id TEXT NOT NULL,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
    size_bytes BIGINT NOT NULL DEFAULT 0,
    storage_path TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS im_attachment_channel_idx
    ON im_attachment (channel_id, created_at DESC);

CREATE TABLE IF NOT EXISTS im_integration_config (
    id TEXT PRIMARY KEY,
    workspace_id UUID NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
    project_id UUID NOT NULL UNIQUE REFERENCES project(id) ON DELETE CASCADE,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    default_channel_id TEXT,
    routes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS service_webhook_connector (
    id TEXT PRIMARY KEY,
    workspace_id UUID NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
    project_id UUID REFERENCES project(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    provider TEXT NOT NULL DEFAULT 'custom',
    channel_id TEXT NOT NULL,
    bot_agent_id TEXT,
    webhook_token TEXT NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    template_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS service_webhook_connector_ws_idx
    ON service_webhook_connector (workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS git_repo_binding (
    id TEXT PRIMARY KEY,
    workspace_id UUID NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
    project_id UUID REFERENCES project(id) ON DELETE SET NULL,
    channel_id TEXT,
    name TEXT NOT NULL,
    source_type TEXT NOT NULL DEFAULT 'LOCAL' CHECK (source_type IN ('LOCAL', 'REMOTE')),
    location TEXT NOT NULL,
    default_branch TEXT NOT NULL DEFAULT 'main',
    access_token TEXT,
    webhook_secret TEXT,
    last_synced_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS issue_git_ref (
    id TEXT PRIMARY KEY,
    repo_id TEXT NOT NULL REFERENCES git_repo_binding(id) ON DELETE CASCADE,
    issue_id UUID REFERENCES issue(id) ON DELETE CASCADE,
    channel_id TEXT,
    attachment_id TEXT,
    ref_type TEXT NOT NULL DEFAULT 'FILE',
    ref_path TEXT NOT NULL,
    branch TEXT,
    commit_sha TEXT,
    title TEXT,
    web_url TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
