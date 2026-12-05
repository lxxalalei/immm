-- Jira/HiFox-style configurable issue link types and typed directional issue dependencies.
CREATE TABLE IF NOT EXISTS issue_link_type (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    name TEXT NOT NULL,
    outward_label TEXT NOT NULL,
    inward_label TEXT NOT NULL,
    is_system BOOLEAN NOT NULL DEFAULT FALSE,
    position DOUBLE PRECISION NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, key)
);

CREATE INDEX IF NOT EXISTS idx_issue_link_type_workspace
    ON issue_link_type(workspace_id, position, created_at);

INSERT INTO issue_link_type (workspace_id, key, name, outward_label, inward_label, is_system, position)
SELECT w.id, v.key, v.name, v.outward_label, v.inward_label, TRUE, v.position
FROM workspace w
CROSS JOIN (VALUES
    ('blocks', '阻塞', '阻塞', '被阻塞', 1),
    ('clones', '克隆', '克隆', '被克隆', 2),
    ('duplicates', '重复', '重复', '被重复', 3),
    ('relates', '相关', '相关', '相关', 4)
) AS v(key, name, outward_label, inward_label, position)
ON CONFLICT (workspace_id, key) DO NOTHING;

ALTER TABLE issue_dependency
    ADD COLUMN IF NOT EXISTS link_type_id UUID REFERENCES issue_link_type(id) ON DELETE CASCADE;

ALTER TABLE issue_dependency DROP CONSTRAINT IF EXISTS issue_dependency_type_check;
ALTER TABLE issue_dependency
    ADD CONSTRAINT issue_dependency_type_check
    CHECK (type IN ('blocks', 'blocked_by', 'related', 'custom'));

DELETE FROM issue_dependency a
USING issue_dependency b
WHERE a.ctid < b.ctid
  AND a.issue_id = b.issue_id
  AND a.depends_on_issue_id = b.depends_on_issue_id
  AND a.type = b.type
  AND a.link_type_id IS NOT DISTINCT FROM b.link_type_id;

CREATE UNIQUE INDEX IF NOT EXISTS idx_issue_dependency_unique_typed_pair
    ON issue_dependency (
        issue_id,
        depends_on_issue_id,
        type,
        COALESCE(link_type_id, '00000000-0000-0000-0000-000000000000'::uuid)
    );
