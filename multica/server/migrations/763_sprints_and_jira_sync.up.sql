-- Native iteration / sprint engine and bidirectional Jira synchronization bindings.
-- Keeps existing issue/project table columns unchanged for sqlc compatibility,
-- storing agile sprint assignments and Jira identity/type/story-points links in
-- normalized companion tables (and mirrored onto issue.metadata JSONB).

CREATE TABLE IF NOT EXISTS sprint (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
    project_id UUID REFERENCES project(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    goal TEXT,
    status TEXT NOT NULL DEFAULT 'future' CHECK (status IN ('future', 'active', 'closed')),
    start_date DATE,
    end_date DATE,
    position INTEGER NOT NULL DEFAULT 0,
    external_jira_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS sprint_workspace_pos_idx
    ON sprint (workspace_id, position, created_at);

CREATE INDEX IF NOT EXISTS sprint_project_status_idx
    ON sprint (project_id, status, position);

CREATE UNIQUE INDEX IF NOT EXISTS sprint_ws_external_jira_uidx
    ON sprint (workspace_id, external_jira_id)
    WHERE external_jira_id IS NOT NULL AND external_jira_id <> '';

CREATE TABLE IF NOT EXISTS issue_sprint (
    issue_id UUID PRIMARY KEY REFERENCES issue(id) ON DELETE CASCADE,
    sprint_id UUID NOT NULL REFERENCES sprint(id) ON DELETE CASCADE,
    rank DOUBLE PRECISION NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS issue_sprint_sprint_rank_idx
    ON issue_sprint (sprint_id, rank);

CREATE TABLE IF NOT EXISTS project_jira_binding (
    project_id UUID PRIMARY KEY REFERENCES project(id) ON DELETE CASCADE,
    workspace_id UUID NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
    jira_project_id TEXT NOT NULL,
    jira_project_key TEXT NOT NULL,
    wip_limits_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS project_jira_binding_ws_key_uidx
    ON project_jira_binding (workspace_id, jira_project_key);

CREATE TABLE IF NOT EXISTS issue_jira_binding (
    issue_id UUID PRIMARY KEY REFERENCES issue(id) ON DELETE CASCADE,
    workspace_id UUID NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
    jira_issue_id TEXT NOT NULL,
    jira_issue_key TEXT NOT NULL,
    jira_issue_type TEXT NOT NULL DEFAULT 'TASK',
    story_points DOUBLE PRECISION,
    synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS issue_jira_binding_ws_key_uidx
    ON issue_jira_binding (workspace_id, jira_issue_key);

CREATE UNIQUE INDEX IF NOT EXISTS issue_jira_binding_ws_id_uidx
    ON issue_jira_binding (workspace_id, jira_issue_id);

CREATE TABLE IF NOT EXISTS comment_jira_binding (
    comment_id UUID PRIMARY KEY REFERENCES comment(id) ON DELETE CASCADE,
    workspace_id UUID NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
    jira_comment_id TEXT NOT NULL,
    synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS comment_jira_binding_ws_jira_uidx
    ON comment_jira_binding (workspace_id, jira_comment_id);
