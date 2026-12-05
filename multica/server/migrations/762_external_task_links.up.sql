-- External work-order links binding Jira issues and HXIM group channels
-- directly to Multica chat sessions and daemon tasks, without duplicating
-- Jira's Kanban backlog inside Multica.
CREATE TABLE IF NOT EXISTS external_task_links (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
    session_id UUID NOT NULL REFERENCES chat_session(id) ON DELETE CASCADE,
    task_id UUID NOT NULL REFERENCES agent_task_queue(id) ON DELETE CASCADE,
    agent_id UUID NOT NULL REFERENCES agent(id) ON DELETE CASCADE,
    source_system TEXT NOT NULL DEFAULT 'jira',
    jira_run_id TEXT,
    jira_issue_key TEXT,
    jira_issue_title TEXT,
    jira_issue_url TEXT,
    jira_status_name TEXT,
    hxim_channel_id TEXT,
    hxim_channel_name TEXT,
    hxim_url TEXT,
    execution_status TEXT NOT NULL DEFAULT 'running',
    approval_status TEXT NOT NULL DEFAULT 'none',
    summary TEXT,
    proposed_actions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    resolved_by TEXT,
    resolved_note TEXT,
    resolved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS external_task_links_ws_created_idx
    ON external_task_links (workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS external_task_links_session_idx
    ON external_task_links (session_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS external_task_links_jira_run_uidx
    ON external_task_links (jira_run_id)
    WHERE jira_run_id IS NOT NULL AND jira_run_id <> '';
