-- A single service-only lease serializes all manual contract-crawler runs across serverless instances.
-- A quarantined worker keeps the lease until expiry; 15 minutes exceeds the routes' 300-second maximum duration.
create table if not exists public.mfit_crawl_run_leases (
  lease_key text primary key check (lease_key = 'contract-crawler'),
  lease_token uuid not null,
  expires_at timestamptz not null,
  acquired_at timestamptz not null default pg_catalog.clock_timestamp()
);

alter table public.mfit_crawl_run_leases enable row level security;
revoke all on public.mfit_crawl_run_leases from public, anon, authenticated, service_role;

create or replace function public.acquire_mfit_crawl_run_lease(p_lease_token uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_acquired boolean;
begin
  if p_lease_token is null then
    raise exception 'Invalid crawler lease token';
  end if;

  insert into public.mfit_crawl_run_leases as current_lease
    (lease_key, lease_token, expires_at)
  values
    ('contract-crawler', p_lease_token, pg_catalog.clock_timestamp() + interval '15 minutes')
  on conflict (lease_key) do update
    set lease_token = excluded.lease_token,
        expires_at = excluded.expires_at,
        acquired_at = pg_catalog.clock_timestamp()
    where current_lease.expires_at <= pg_catalog.clock_timestamp()
  returning true into v_acquired;

  return coalesce(v_acquired, false);
end;
$$;

create or replace function public.release_mfit_crawl_run_lease(p_lease_token uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_lease_token is null then
    return false;
  end if;

  delete from public.mfit_crawl_run_leases
    where lease_key = 'contract-crawler'
      and lease_token = p_lease_token;
  return found;
end;
$$;

revoke all on function public.acquire_mfit_crawl_run_lease(uuid) from public, anon, authenticated;
revoke all on function public.release_mfit_crawl_run_lease(uuid) from public, anon, authenticated;
grant execute on function public.acquire_mfit_crawl_run_lease(uuid) to service_role;
grant execute on function public.release_mfit_crawl_run_lease(uuid) to service_role;


-- Fenced job writes: an orphaned request cannot write after its lease expires or
-- a later crawl acquires a new token. Locking the lease row serializes each write
-- transaction against acquisition/release; the token and expiry are checked while
-- that lock is held, then the job write completes in the same transaction.
create or replace function public.upsert_mfit_crawl_jobs_with_lease(
  p_lease_token uuid,
  p_rows jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease_token uuid;
  v_expires_at timestamptz;
  v_rows_written integer;
begin
  if p_lease_token is null then
    raise exception 'Invalid crawler lease token';
  end if;
  if p_rows is null or pg_catalog.jsonb_typeof(p_rows) <> 'array' then
    raise exception 'Crawler job rows must be a JSON array';
  end if;

  select lease_token, expires_at
    into v_lease_token, v_expires_at
    from public.mfit_crawl_run_leases
    where lease_key = 'contract-crawler'
    for update;
  if not found then
    raise exception 'Crawler lease is missing';
  end if;
  if v_lease_token is distinct from p_lease_token
     or v_expires_at <= pg_catalog.clock_timestamp() then
    raise exception 'Crawler lease invalid, expired, or replaced';
  end if;

  insert into public.mfit_crawl_jobs (
    portal, firm, title, url, location, work_type, engagement,
    pay_range, posted_at, description, last_seen_at, active
  )
  select
    row_data.portal, row_data.firm, row_data.title, row_data.url,
    row_data.location, row_data.work_type, row_data.engagement,
    row_data.pay_range, row_data.posted_at, row_data.description,
    row_data.last_seen_at, row_data.active
  from pg_catalog.jsonb_to_recordset(p_rows) as row_data (
    portal text, firm text, title text, url text, location text,
    work_type text, engagement text, pay_range text, posted_at date,
    description text, last_seen_at timestamptz, active boolean
  )
  on conflict (portal, url) do update set
    firm = excluded.firm,
    title = excluded.title,
    location = excluded.location,
    work_type = excluded.work_type,
    engagement = excluded.engagement,
    pay_range = excluded.pay_range,
    posted_at = excluded.posted_at,
    description = excluded.description,
    last_seen_at = excluded.last_seen_at,
    active = excluded.active;

  get diagnostics v_rows_written = row_count;
  return v_rows_written;
end;
$$;

create or replace function public.retire_mfit_crawl_jobs_with_lease(
  p_lease_token uuid,
  p_portal text,
  p_cutoff timestamptz
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease_token uuid;
  v_expires_at timestamptz;
  v_rows_retired integer;
begin
  if p_lease_token is null or p_portal is null or p_portal = '' or p_cutoff is null then
    raise exception 'Invalid crawler retirement request';
  end if;

  select lease_token, expires_at
    into v_lease_token, v_expires_at
    from public.mfit_crawl_run_leases
    where lease_key = 'contract-crawler'
    for update;
  if not found then
    raise exception 'Crawler lease is missing';
  end if;
  if v_lease_token is distinct from p_lease_token
     or v_expires_at <= pg_catalog.clock_timestamp() then
    raise exception 'Crawler lease invalid, expired, or replaced';
  end if;

  update public.mfit_crawl_jobs
    set active = false
    where portal = p_portal
      and active = true
      and last_seen_at < p_cutoff;

  get diagnostics v_rows_retired = row_count;
  return v_rows_retired;
end;
$$;

revoke all on function public.upsert_mfit_crawl_jobs_with_lease(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.retire_mfit_crawl_jobs_with_lease(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.upsert_mfit_crawl_jobs_with_lease(uuid, jsonb) to service_role;
grant execute on function public.retire_mfit_crawl_jobs_with_lease(uuid, text, timestamptz) to service_role;
