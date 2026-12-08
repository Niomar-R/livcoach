-- Rollback van 20261208080000_packages_scheduling. DESTRUCTIEF: verwijdert alle pakketten, pakketkoppelingen en
-- afspraken. Herstelt `crm_erase_client` zoals in 20261207160000_crm. Alleen voor ontwikkeling, test en een bewuste,
-- afgesproken terugdraaiactie; in productie vooraf een back-up.
DROP FUNCTION IF EXISTS "scheduling_erase_client"(uuid);
DROP POLICY IF EXISTS "erase_definer_insert_scheduling" ON "audit_logs";
CREATE OR REPLACE FUNCTION "crm_erase_client"(p_client_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  n_answers int; n_intakes int; n_goals int; n_notes int; n_docs int; n_prefs int; n_consents int;
  n_history int; n_profiles int; n_clients int;
  v_files uuid[]; n_files int;
BEGIN
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'crm_erase_client: geen tenantcontext' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.clients c WHERE c.tenant_id = v_tenant AND c.id = p_client_id) THEN
    RAISE EXCEPTION 'crm_erase_client: klant niet gevonden' USING ERRCODE = 'no_data_found';
  END IF;
  SELECT coalesce(array_agg(d.file_id ORDER BY d.id), ARRAY[]::uuid[]) INTO v_files
    FROM public.client_documents d WHERE d.tenant_id = v_tenant AND d.client_id = p_client_id;
  DELETE FROM public.intake_answers a WHERE a.tenant_id = v_tenant
    AND a.intake_id IN (SELECT i.id FROM public.client_intakes i WHERE i.tenant_id = v_tenant AND i.client_id = p_client_id);
  GET DIAGNOSTICS n_answers = ROW_COUNT;
  DELETE FROM public.client_intakes WHERE tenant_id = v_tenant AND client_id = p_client_id;
  GET DIAGNOSTICS n_intakes = ROW_COUNT;
  DELETE FROM public.client_goals WHERE tenant_id = v_tenant AND client_id = p_client_id;
  GET DIAGNOSTICS n_goals = ROW_COUNT;
  DELETE FROM public.client_notes WHERE tenant_id = v_tenant AND client_id = p_client_id;
  GET DIAGNOSTICS n_notes = ROW_COUNT;
  DELETE FROM public.client_documents WHERE tenant_id = v_tenant AND client_id = p_client_id;
  GET DIAGNOSTICS n_docs = ROW_COUNT;
  DELETE FROM public.client_preferences WHERE tenant_id = v_tenant AND client_id = p_client_id;
  GET DIAGNOSTICS n_prefs = ROW_COUNT;
  DELETE FROM public.client_consents WHERE tenant_id = v_tenant AND client_id = p_client_id;
  GET DIAGNOSTICS n_consents = ROW_COUNT;
  DELETE FROM public.client_status_history WHERE tenant_id = v_tenant AND client_id = p_client_id;
  GET DIAGNOSTICS n_history = ROW_COUNT;
  DELETE FROM public.client_profiles WHERE tenant_id = v_tenant AND client_id = p_client_id;
  GET DIAGNOSTICS n_profiles = ROW_COUNT;
  DELETE FROM public.clients WHERE tenant_id = v_tenant AND id = p_client_id;
  GET DIAGNOSTICS n_clients = ROW_COUNT;
  WITH gone AS (
    UPDATE public.file_assets f SET status = 'deleted', deleted_at = now()
    WHERE f.tenant_id = v_tenant AND f.id = ANY (v_files) AND f.purpose = 'client_document' AND f.status <> 'deleted'
    RETURNING f.id
  ), ev AS (
    INSERT INTO public.outbox_events (id, tenant_id, event_type, payload)
    SELECT uuidv7(), v_tenant, 'files.file.deleted', jsonb_build_object('fileId', g.id) FROM gone g
    RETURNING 1
  ), au AS (
    INSERT INTO public.audit_logs (id, tenant_id, actor_type, action, target_type, target_id)
    SELECT uuidv7(), v_tenant, 'system', 'files.file.deleted', 'file', g.id FROM gone g
    RETURNING 1
  )
  SELECT count(*) INTO n_files FROM gone;
  INSERT INTO public.audit_logs (id, tenant_id, actor_type, action, target_type, target_id, metadata)
  VALUES (uuidv7(), v_tenant, 'system', 'crm.client.erased', 'client', p_client_id,
    jsonb_build_object('files', n_files));
  RETURN jsonb_build_object('file_ids', to_jsonb(v_files), 'files', n_files, 'intake_answers', n_answers, 'client_intakes', n_intakes, 'client_goals', n_goals,
    'client_notes', n_notes, 'client_documents', n_docs, 'client_preferences', n_prefs,
    'client_consents', n_consents, 'client_status_history', n_history, 'client_profiles', n_profiles,
    'clients', n_clients);
END
$$;
REVOKE ALL ON FUNCTION "crm_erase_client"(uuid) FROM PUBLIC;
-- Alleen de worker van het Privacy-verwijderproces; nooit de API-rol (onomkeerbaar, rule 7).
GRANT EXECUTE ON FUNCTION "crm_erase_client"(uuid) TO livcoach_worker;

DROP TABLE IF EXISTS "appointments";
DROP TABLE IF EXISTS "client_packages";
DROP TABLE IF EXISTS "coaching_packages";
DROP FUNCTION IF EXISTS "appointments_guard"();
DROP FUNCTION IF EXISTS "client_packages_guard"();
DROP FUNCTION IF EXISTS "coaching_packages_guard"();
DROP EXTENSION IF EXISTS btree_gist;
