-- WhatsApp number (digits only, with country code) the bot sends the
-- customer to when it hands the conversation off. NULL = no redirect.
ALTER TABLE ai_configs ADD COLUMN IF NOT EXISTS handoff_phone text;
ALTER TABLE ai_configs DROP CONSTRAINT IF EXISTS ai_configs_handoff_phone_format;
ALTER TABLE ai_configs ADD CONSTRAINT ai_configs_handoff_phone_format
  CHECK (handoff_phone IS NULL OR handoff_phone ~ '^[1-9][0-9]{7,14}$');
