-- 1. whatsapp_config: /api/whatsapp/config checks with Meta that the
--    caller controls the number, then writes with the service role. A
--    direct REST write skipped that check and could claim another
--    company's phone_number_id. Members keep only the column the settings
--    page toggles by itself; RLS still limits it to admins.
REVOKE INSERT, UPDATE ON public.whatsapp_config FROM PUBLIC, anon, authenticated;
GRANT UPDATE (mirror_inbound_media) ON public.whatsapp_config TO authenticated;

-- 2. Functions nobody signed out needs. They already check auth.uid();
--    this removes the entry point. peek_invitation (join page) and
--    is_account_member (used by the policies) stay as they are.
REVOKE ALL ON FUNCTION public.redeem_invitation(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_member_role(uuid, public.account_role_enum) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.touch_presence(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.transfer_account_ownership(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_member_role(uuid, public.account_role_enum) TO authenticated;
GRANT EXECUTE ON FUNCTION public.touch_presence(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.transfer_account_ownership(uuid) TO authenticated;

-- Trigger functions: triggers fire without EXECUTE, so no role needs it.
REVOKE ALL ON FUNCTION public.broadcast_recipient_aggregate_trigger() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notify_conversation_assigned() FROM PUBLIC, anon, authenticated;

-- 3. Pin the search_path of the functions that still inherit the caller's.
DO $$
DECLARE f regprocedure;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN (
        'update_ai_knowledge_documents_updated_at', 'update_updated_at_column',
        '_bcast_cols_for_status', 'update_ai_configs_updated_at')
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path = public', f);
  END LOOP;
END $$;
