DROP INDEX IF EXISTS idx_issue_dependency_unique_typed_pair;

DELETE FROM issue_dependency WHERE type = 'custom';

ALTER TABLE issue_dependency DROP CONSTRAINT IF EXISTS issue_dependency_type_check;
ALTER TABLE issue_dependency
    ADD CONSTRAINT issue_dependency_type_check
    CHECK (type IN ('blocks', 'blocked_by', 'related'));

ALTER TABLE issue_dependency DROP COLUMN IF EXISTS link_type_id;
DROP INDEX IF EXISTS idx_issue_link_type_workspace;
DROP TABLE IF EXISTS issue_link_type;
