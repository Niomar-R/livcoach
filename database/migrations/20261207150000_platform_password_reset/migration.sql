-- Wachtwoordherstel vanuit de Control Plane (P2.1b, D-061). Tot nu toe liep dit via `livcoach_app` met
-- de tenantcontext van de gekozen onderneming; de platformrol kreeg daardoor via de applicatiecode
-- app-toegang tot elke onderneming. Nu schrijft een smalle SECURITY DEFINER-functie precies dit:
-- een herstel-token (alleen de hash) voor een actief account van een actieve onderneming, het
-- vervallen van eerdere openstaande tokens en het mail-event (versleuteld geheim, door de API
-- gemaakt). `livcoach_platform` krijgt alleen EXECUTE; geen grant op `password_reset_tokens`.
-- De eigenaar valt zelf onder FORCE ROW LEVEL SECURITY en krijgt daarom per tabel een eigen,
-- zo smal mogelijke policy.

-- Alleen actieve accounts zijn zichtbaar voor de functie.
CREATE POLICY "pwreset_definer_select" ON "users"
  AS PERMISSIVE FOR SELECT TO livcoach_owner USING ("status" = 'active');
-- Lezen is nodig voor het vervallen van openstaande tokens; PostgreSQL toetst bij een UPDATE ook de
-- nieuwe rij aan de SELECT-policy, dus die moet gebruikte tokens toelaten. De schrijfbeperking zit
-- in de INSERT- en UPDATE-policy hieronder.
CREATE POLICY "pwreset_definer_select" ON "password_reset_tokens"
  AS PERMISSIVE FOR SELECT TO livcoach_owner USING (true);
-- Nieuwe tokens zijn nooit meteen gebruikt; bestaande tokens kunnen alleen als gebruikt worden gemarkeerd.
CREATE POLICY "pwreset_definer_insert" ON "password_reset_tokens"
  AS PERMISSIVE FOR INSERT TO livcoach_owner WITH CHECK ("used_at" IS NULL);
CREATE POLICY "pwreset_definer_update" ON "password_reset_tokens"
  AS PERMISSIVE FOR UPDATE TO livcoach_owner
  USING ("used_at" IS NULL) WITH CHECK ("used_at" IS NOT NULL);
CREATE POLICY "pwreset_emit_definer_insert" ON "outbox_events"
  AS PERMISSIVE FOR INSERT TO livcoach_owner
  WITH CHECK ("event_type" = 'identity.password_reset.requested');

CREATE FUNCTION "platform_start_password_reset"(
  p_tenant_id uuid, p_user_id uuid, p_token_hash text, p_expires_at timestamptz,
  p_event_payload jsonb
) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF p_expires_at <= now() OR p_expires_at > now() + interval '7 days' THEN
    RAISE EXCEPTION 'invalid expiry for a reset token' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.tenants t WHERE t.id = p_tenant_id AND t.status = 'active'
  ) THEN
    RAISE EXCEPTION 'tenant is not active' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.tenant_id = p_tenant_id AND u.id = p_user_id AND u.status = 'active'
  ) THEN
    RAISE EXCEPTION 'account is not active' USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public.password_reset_tokens
     SET used_at = now()
   WHERE tenant_id = p_tenant_id AND user_id = p_user_id AND used_at IS NULL;
  INSERT INTO public.password_reset_tokens (id, tenant_id, user_id, token_hash, expires_at)
  VALUES (uuidv7(), p_tenant_id, p_user_id, p_token_hash, p_expires_at);
  INSERT INTO public.outbox_events (id, tenant_id, event_type, payload)
  VALUES (uuidv7(), p_tenant_id, 'identity.password_reset.requested', p_event_payload);
END
$$;
REVOKE ALL ON FUNCTION "platform_start_password_reset"(uuid, uuid, text, timestamptz, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "platform_start_password_reset"(uuid, uuid, text, timestamptz, jsonb) TO livcoach_platform;
