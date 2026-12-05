DROP INDEX IF EXISTS comment_jira_binding_ws_jira_uidx;
DROP TABLE IF EXISTS comment_jira_binding;

DROP INDEX IF EXISTS issue_jira_binding_ws_id_uidx;
DROP INDEX IF EXISTS issue_jira_binding_ws_key_uidx;
DROP TABLE IF EXISTS issue_jira_binding;

DROP INDEX IF EXISTS project_jira_binding_ws_key_uidx;
DROP TABLE IF EXISTS project_jira_binding;

DROP INDEX IF EXISTS issue_sprint_sprint_rank_idx;
DROP TABLE IF EXISTS issue_sprint;

DROP INDEX IF EXISTS sprint_ws_external_jira_uidx;
DROP INDEX IF EXISTS sprint_project_status_idx;
DROP INDEX IF EXISTS sprint_workspace_pos_idx;
DROP TABLE IF EXISTS sprint;
