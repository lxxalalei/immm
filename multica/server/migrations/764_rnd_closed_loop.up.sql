-- R&D closed-loop execution state, human token gates (enter-dev & QA-release),
-- pipeline stage tracking, runtime preference, and gate decision audit events.

CREATE TABLE IF NOT EXISTS issue_rd_state (
    issue_id UUID PRIMARY KEY REFERENCES issue(id) ON DELETE CASCADE,
    workspace_id UUID NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
    pipeline_stage TEXT NOT NULL DEFAULT 'triage'
        CHECK (pipeline_stage IN (
            'triage',
            'planning',
            'awaiting_dev_gate',
            'developing',
            'code_review',
            'qa_verifying',
            'awaiting_qa_gate',
            'released',
            'failed'
        )),
    plan_gate_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    plan_gate_status TEXT NOT NULL DEFAULT 'none'
        CHECK (plan_gate_status IN ('none', 'drafting', 'pending_approval', 'approved', 'rejected')),
    plan_summary TEXT,
    plan_files_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    plan_decided_by TEXT,
    plan_decided_at TIMESTAMPTZ,
    plan_note TEXT,
    qa_gate_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    qa_gate_status TEXT NOT NULL DEFAULT 'none'
        CHECK (qa_gate_status IN ('none', 'pending_verification', 'ready_for_release', 'approved', 'rejected')),
    qa_summary TEXT,
    qa_checks_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    qa_decided_by TEXT,
    qa_decided_at TIMESTAMPTZ,
    qa_note TEXT,
    preferred_runtime_id UUID REFERENCES agent_runtime(id) ON DELETE SET NULL,
    worktree_branch TEXT,
    last_error_summary TEXT,
    hxim_channel_id TEXT,
    hxim_card_message_id TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS issue_rd_state_ws_stage_idx
    ON issue_rd_state (workspace_id, pipeline_stage, updated_at DESC);

CREATE INDEX IF NOT EXISTS issue_rd_state_ws_gates_idx
    ON issue_rd_state (workspace_id, plan_gate_status, qa_gate_status);

CREATE TABLE IF NOT EXISTS issue_gate_event (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
    issue_id UUID NOT NULL REFERENCES issue(id) ON DELETE CASCADE,
    gate_type TEXT NOT NULL,
    action TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    source_system TEXT NOT NULL DEFAULT 'multica',
    note TEXT,
    payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS issue_gate_event_ws_created_idx
    ON issue_gate_event (workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS issue_gate_event_issue_created_idx
    ON issue_gate_event (issue_id, created_at DESC);
