-- Campaign tracking: links that redirect to WhatsApp and the clicks on
-- them. Meta's click-to-WhatsApp ads already land in
-- contacts.referral_source (063); the view below merges both.

CREATE TABLE IF NOT EXISTS tracking_links (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  slug        text NOT NULL UNIQUE
              DEFAULT substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)
              CHECK (slug ~ '^[a-z0-9]{10}$'),
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  phone       text NOT NULL CHECK (phone ~ '^[0-9]{8,15}$'),
  message     text NOT NULL CHECK (char_length(message) BETWEEN 1 AND 300),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tracking_links_account ON tracking_links (account_id, created_at DESC);

ALTER TABLE tracking_links ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tracking_links_select ON tracking_links;
CREATE POLICY tracking_links_select ON tracking_links FOR SELECT
  USING (is_account_member(account_id));
DROP POLICY IF EXISTS tracking_links_insert ON tracking_links;
CREATE POLICY tracking_links_insert ON tracking_links FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));

-- `code` travels in the prefilled WhatsApp message and ties the click to
-- the contact who sends it. No IP or user agent is kept.
CREATE TABLE IF NOT EXISTS tracking_clicks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  link_id     uuid NOT NULL REFERENCES tracking_links(id) ON DELETE CASCADE,
  code        text NOT NULL UNIQUE,
  params      jsonb NOT NULL DEFAULT '{}'::jsonb,
  clicked_at  timestamptz NOT NULL DEFAULT now(),
  contact_id  uuid REFERENCES contacts(id) ON DELETE SET NULL,
  matched_at  timestamptz
);
CREATE INDEX IF NOT EXISTS idx_tracking_clicks_account ON tracking_clicks (account_id, clicked_at DESC);

-- Read-only for members; only the service role writes.
ALTER TABLE tracking_clicks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tracking_clicks_select ON tracking_clicks;
CREATE POLICY tracking_clicks_select ON tracking_clicks FOR SELECT
  USING (is_account_member(account_id));

-- One row per click, plus one per contact that came from a Meta ad.
-- security_invoker keeps the caller's RLS in force.
CREATE OR REPLACE VIEW tracking_visits WITH (security_invoker = true) AS
  SELECT
    k.account_id,
    k.clicked_at AS at,
    lower(coalesce(
      nullif(k.params->>'utm_source', ''),
      CASE
        WHEN k.params ?| array['gclid', 'gbraid', 'wbraid'] THEN 'google'
        WHEN k.params ? 'fbclid' THEN 'meta'
        ELSE 'link'
      END)) AS source,
    coalesce(nullif(k.params->>'utm_campaign', ''), l.name) AS campaign,
    k.id AS click_id,
    k.contact_id,
    c.name AS contact_name,
    c.phone AS contact_phone
  FROM tracking_clicks k
  JOIN tracking_links l ON l.id = k.link_id
  LEFT JOIN contacts c ON c.id = k.contact_id
  UNION ALL
  SELECT
    c.account_id,
    c.referral_received_at,
    'meta',
    coalesce(c.referral_source->>'headline', c.referral_source->>'source_id', '-'),
    NULL,
    c.id,
    c.name,
    c.phone
  FROM contacts c
  WHERE c.referral_source->>'source_type' = 'ad';

CREATE OR REPLACE FUNCTION tracking_report(p_since timestamptz)
RETURNS TABLE (source text, campaign text, clicks bigint, conversations bigint, demos bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT
    v.source,
    v.campaign,
    count(v.click_id),
    count(DISTINCT v.contact_id),
    count(DISTINCT v.contact_id) FILTER (WHERE EXISTS (
      SELECT 1 FROM appointments a
      WHERE a.contact_id = v.contact_id
        AND a.status <> 'cancelled'
        AND a.created_at >= v.at
    ))
  FROM tracking_visits v
  WHERE v.at >= p_since
  GROUP BY 1, 2
  ORDER BY 4 DESC, 3 DESC;
$$;

-- redeem_invitation: same body as 071 plus the two tracking tables.
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_actions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM calendar_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM appointments WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tracking_links WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tracking_clicks WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;
