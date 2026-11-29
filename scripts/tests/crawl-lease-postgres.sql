\set ON_ERROR_STOP on

DO $$
BEGIN
  IF NOT pg_catalog.has_function_privilege('service_role', 'public.acquire_mfit_crawl_run_lease(uuid)', 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role', 'public.release_mfit_crawl_run_lease(uuid)', 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role', 'public.upsert_mfit_crawl_jobs_with_lease(uuid,jsonb)', 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role', 'public.retire_mfit_crawl_jobs_with_lease(uuid,text,timestamptz)', 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role is missing a lease RPC grant';
  END IF;
  IF pg_catalog.has_function_privilege('anon', 'public.acquire_mfit_crawl_run_lease(uuid)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.acquire_mfit_crawl_run_lease(uuid)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.release_mfit_crawl_run_lease(uuid)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.release_mfit_crawl_run_lease(uuid)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.upsert_mfit_crawl_jobs_with_lease(uuid,jsonb)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.upsert_mfit_crawl_jobs_with_lease(uuid,jsonb)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.retire_mfit_crawl_jobs_with_lease(uuid,text,timestamptz)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.retire_mfit_crawl_jobs_with_lease(uuid,text,timestamptz)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated unexpectedly have lease RPC access';
  END IF;
  IF pg_catalog.has_table_privilege('service_role', 'public.mfit_crawl_run_leases', 'SELECT')
     OR pg_catalog.has_table_privilege('anon', 'public.mfit_crawl_run_leases', 'SELECT')
     OR pg_catalog.has_table_privilege('authenticated', 'public.mfit_crawl_run_leases', 'SELECT')
     OR pg_catalog.has_table_privilege('service_role', 'public.mfit_crawl_run_leases', 'INSERT')
     OR pg_catalog.has_table_privilege('anon', 'public.mfit_crawl_run_leases', 'INSERT')
     OR pg_catalog.has_table_privilege('authenticated', 'public.mfit_crawl_run_leases', 'INSERT')
     OR pg_catalog.has_table_privilege('service_role', 'public.mfit_crawl_run_leases', 'UPDATE')
     OR pg_catalog.has_table_privilege('anon', 'public.mfit_crawl_run_leases', 'UPDATE')
     OR pg_catalog.has_table_privilege('authenticated', 'public.mfit_crawl_run_leases', 'UPDATE')
     OR pg_catalog.has_table_privilege('service_role', 'public.mfit_crawl_run_leases', 'DELETE')
     OR pg_catalog.has_table_privilege('anon', 'public.mfit_crawl_run_leases', 'DELETE')
     OR pg_catalog.has_table_privilege('authenticated', 'public.mfit_crawl_run_leases', 'DELETE') THEN
    RAISE EXCEPTION 'lease table must not be directly readable or writable';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid = 'public.mfit_crawl_run_leases'::regclass) THEN
    RAISE EXCEPTION 'lease table RLS is not enabled';
  END IF;
END
$$;

SET ROLE service_role;
DO $$
DECLARE
  token_a CONSTANT uuid := '11111111-1111-1111-1111-111111111111';
  token_b CONSTANT uuid := '22222222-2222-2222-2222-222222222222';
  rows_to_write jsonb := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'portal', 'postgres-integration', 'firm', 'PostgreSQL Integration',
    'title', 'Lease A original', 'url', 'https://lease-test.example/job/1',
    'location', 'Remote', 'work_type', 'contract', 'engagement', 'Contract',
    'pay_range', null, 'posted_at', '2026-11-29', 'description', 'synthetic lease test',
    'last_seen_at', pg_catalog.clock_timestamp(), 'active', true
  ));
  written integer;
  retired integer;
BEGIN
  IF public.acquire_mfit_crawl_run_lease(token_a) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'token A should acquire an empty lease';
  END IF;
  IF public.acquire_mfit_crawl_run_lease(token_b) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'token B must not overlap a live token A lease';
  END IF;
  written := public.upsert_mfit_crawl_jobs_with_lease(token_a, rows_to_write);
  IF written <> 1 THEN RAISE EXCEPTION 'token A upsert expected 1 row, got %', written; END IF;
  retired := public.retire_mfit_crawl_jobs_with_lease(token_a, 'postgres-integration', pg_catalog.clock_timestamp() + interval '1 day');
  IF retired <> 1 THEN RAISE EXCEPTION 'token A retirement expected 1 row, got %', retired; END IF;
END
$$;
RESET ROLE;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.mfit_crawl_jobs WHERE portal = 'postgres-integration' AND title = 'Lease A original' AND active = false) THEN
    RAISE EXCEPTION 'token A normal write/retire did not persist';
  END IF;
END
$$;

-- Force expiry in the disposable database, then prove the old token is rejected
-- before another lease is acquired. This avoids waiting 15 real minutes.
UPDATE public.mfit_crawl_run_leases
  SET expires_at = pg_catalog.clock_timestamp() - interval '1 second'
  WHERE lease_key = 'contract-crawler'
    AND lease_token = '11111111-1111-1111-1111-111111111111';
UPDATE public.mfit_crawl_jobs
  SET active = true, last_seen_at = pg_catalog.clock_timestamp() - interval '2 days'
  WHERE portal = 'postgres-integration';

SET ROLE service_role;
DO $$
DECLARE
  token_a CONSTANT uuid := '11111111-1111-1111-1111-111111111111';
  rows_to_write jsonb := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'portal', 'postgres-integration', 'firm', 'PostgreSQL Integration',
    'title', 'Expired token overwrite', 'url', 'https://lease-test.example/job/1',
    'location', 'Remote', 'work_type', 'contract', 'engagement', 'Contract',
    'pay_range', null, 'posted_at', '2026-11-29', 'description', 'synthetic lease test',
    'last_seen_at', pg_catalog.clock_timestamp(), 'active', true
  ));
BEGIN
  BEGIN
    PERFORM public.upsert_mfit_crawl_jobs_with_lease(token_a, rows_to_write);
    RAISE EXCEPTION 'expected expired-token upsert to fail';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'expected expired-token upsert to fail' THEN RAISE; END IF;
    IF SQLERRM <> 'Crawler lease invalid, expired, or replaced' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.retire_mfit_crawl_jobs_with_lease(token_a, 'postgres-integration', pg_catalog.clock_timestamp() + interval '1 day');
    RAISE EXCEPTION 'expected expired-token retirement to fail';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'expected expired-token retirement to fail' THEN RAISE; END IF;
    IF SQLERRM <> 'Crawler lease invalid, expired, or replaced' THEN RAISE; END IF;
  END;
END
$$;
RESET ROLE;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.mfit_crawl_jobs WHERE portal = 'postgres-integration' AND title = 'Lease A original' AND active = true) THEN
    RAISE EXCEPTION 'expired token A mutated the job row';
  END IF;
END
$$;

SET ROLE service_role;
DO $$
DECLARE
  token_a CONSTANT uuid := '11111111-1111-1111-1111-111111111111';
  token_b CONSTANT uuid := '22222222-2222-2222-2222-222222222222';
  rows_to_write jsonb := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'portal', 'postgres-integration', 'firm', 'PostgreSQL Integration',
    'title', 'Lease B replacement', 'url', 'https://lease-test.example/job/1',
    'location', 'Remote', 'work_type', 'contract', 'engagement', 'Contract',
    'pay_range', null, 'posted_at', '2026-11-29', 'description', 'synthetic lease test',
    'last_seen_at', pg_catalog.clock_timestamp(), 'active', true
  ));
  written integer;
  retired integer;
BEGIN
  IF public.acquire_mfit_crawl_run_lease(token_b) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'token B should acquire after A expiry';
  END IF;
  IF public.release_mfit_crawl_run_lease(token_a) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'stale token A must not release token B lease';
  END IF;
  BEGIN
    PERFORM public.upsert_mfit_crawl_jobs_with_lease(token_a, rows_to_write);
    RAISE EXCEPTION 'expected replaced-token upsert to fail';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'expected replaced-token upsert to fail' THEN RAISE; END IF;
    IF SQLERRM <> 'Crawler lease invalid, expired, or replaced' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.retire_mfit_crawl_jobs_with_lease(token_a, 'postgres-integration', pg_catalog.clock_timestamp() + interval '1 day');
    RAISE EXCEPTION 'expected replaced-token retirement to fail';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'expected replaced-token retirement to fail' THEN RAISE; END IF;
    IF SQLERRM <> 'Crawler lease invalid, expired, or replaced' THEN RAISE; END IF;
  END;
  written := public.upsert_mfit_crawl_jobs_with_lease(token_b, rows_to_write);
  IF written <> 1 THEN RAISE EXCEPTION 'token B upsert expected 1 row, got %', written; END IF;
  retired := public.retire_mfit_crawl_jobs_with_lease(token_b, 'postgres-integration', pg_catalog.clock_timestamp() + interval '1 day');
  IF retired <> 1 THEN RAISE EXCEPTION 'token B retirement expected 1 row, got %', retired; END IF;
  IF public.release_mfit_crawl_run_lease(token_b) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'token B should release its lease';
  END IF;
  IF public.release_mfit_crawl_run_lease(token_a) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'stale token A must not release a lease';
  END IF;
END
$$;
RESET ROLE;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.mfit_crawl_jobs WHERE portal = 'postgres-integration' AND title = 'Lease B replacement' AND active = false) THEN
    RAISE EXCEPTION 'token B write/retire was not preserved';
  END IF;
  IF EXISTS (SELECT 1 FROM public.mfit_crawl_run_leases WHERE lease_key = 'contract-crawler') THEN
    RAISE EXCEPTION 'lease was not released';
  END IF;
END
$$;

SELECT 'crawler lease PostgreSQL assertions passed' AS result;
