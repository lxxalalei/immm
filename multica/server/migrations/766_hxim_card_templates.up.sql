-- Declarative Card V2 Template Registry for HXIM cards, workflow gates, and webhooks.

CREATE TABLE IF NOT EXISTS im_card_template (
    id TEXT PRIMARY KEY,
    workspace_id UUID NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    schema_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    sample_data_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS im_card_template_ws_idx
    ON im_card_template (workspace_id, updated_at DESC);

ALTER TABLE service_webhook_connector
    ADD COLUMN IF NOT EXISTS template_id TEXT REFERENCES im_card_template(id) ON DELETE SET NULL;

ALTER TABLE im_integration_config
    ADD COLUMN IF NOT EXISTS gate_template_id TEXT REFERENCES im_card_template(id) ON DELETE SET NULL;
