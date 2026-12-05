DROP TABLE IF EXISTS issue_git_ref;
DROP TABLE IF EXISTS git_repo_binding;
DROP TABLE IF EXISTS service_webhook_connector;
DROP TABLE IF EXISTS im_integration_config;
DROP TABLE IF EXISTS im_attachment;
DROP TABLE IF EXISTS im_message;
DROP TABLE IF EXISTS im_channel_member;
DROP TABLE IF EXISTS im_channel;
DROP TABLE IF EXISTS user_im_profile;

ALTER TABLE issue_rd_state
    DROP COLUMN IF EXISTS gate_label,
    DROP COLUMN IF EXISTS workflow_step_key,
    DROP COLUMN IF EXISTS custom_gate_active;
