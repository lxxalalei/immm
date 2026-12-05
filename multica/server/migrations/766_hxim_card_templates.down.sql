ALTER TABLE im_integration_config
    DROP COLUMN IF EXISTS gate_template_id;

ALTER TABLE service_webhook_connector
    DROP COLUMN IF EXISTS template_id;

DROP TABLE IF EXISTS im_card_template;
