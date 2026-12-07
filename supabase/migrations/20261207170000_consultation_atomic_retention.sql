-- Atomic consultation intake and documented retention lifecycle.
-- Cron activation is intentionally kept out of this migration.
-- See docs/consultation-retention-runbook.md for read-only impact checks
-- and the separately approved scheduling step.

alter table public.inquiries
  add column if not exists preferred_date text,
  add column if not exists consult_method text,
  add column if not exists purpose_completed_at timestamptz,
  add column if not exists retention_anchor_at timestamptz,
  add column if not exists legal_hold boolean;

-- Protect inserts made outside submit_consultation (including temporary
-- rollback to the previous Edge Function) from missing a retention anchor.
alter table public.inquiries
  alter column retention_anchor_at set default pg_catalog.now();

-- Legal preservation holds are explicit and default to protecting no rows.
update public.inquiries set legal_hold = false where legal_hold is null;
alter table public.inquiries alter column legal_hold set default false;
alter table public.inquiries alter column legal_hold set not null;

do $constraint$
begin
  if not exists (
    select 1
    from pg_catalog.pg_constraint
    where conname = 'inquiries_consult_method_check'
      and conrelid = 'public.inquiries'::regclass
  ) then
    alter table public.inquiries
      add constraint inquiries_consult_method_check
      check (consult_method is null or consult_method in ('전화상담', '방문상담'));
  end if;
end;
$constraint$;

-- Existing completed inquiries predate purpose_completed_at; use their
-- original receipt time as a conservative, deterministic completion proxy.
update public.inquiries
set purpose_completed_at = coalesce(purpose_completed_at, created_at, pg_catalog.now()),
    retention_anchor_at = coalesce(retention_anchor_at, purpose_completed_at, created_at, pg_catalog.now())
where status = 'done'
  and (purpose_completed_at is null or retention_anchor_at is null);

-- Initialize a retention anchor for every pre-existing row. If created_at is
-- unexpectedly NULL, start a conservative one-year window from migration time.
update public.inquiries
set retention_anchor_at = coalesce(created_at, pg_catalog.now())
where retention_anchor_at is null;

create index if not exists inquiries_retention_anchor_at_idx
  on public.inquiries (retention_anchor_at)
  where retention_anchor_at is not null;

create index if not exists consultation_rate_limits_created_at_idx
  on public.consultation_rate_limits (created_at);

create or replace function public.submit_consultation(
  p_ip_hash text,
  p_request_hash text,
  p_name text,
  p_phone text,
  p_message text,
  p_preferred_date text,
  p_consult_method text
)
returns table(allowed boolean, reason text, inquiry_id uuid)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_recent_count integer;
  v_duplicate_found boolean;
  v_inquiry_id uuid;
begin
  if p_ip_hash is null or p_ip_hash !~ '^[0-9a-f]{64}$'
     or p_request_hash is null or p_request_hash !~ '^[0-9a-f]{64}$'
     or p_name is null or pg_catalog.btrim(p_name) = '' or pg_catalog.char_length(p_name) > 40
     or p_phone is null or pg_catalog.char_length(p_phone) > 30
     or p_phone !~ '^[0-9+()[:space:]-]{7,30}$'
     or p_message is null or pg_catalog.btrim(p_message) = '' or pg_catalog.char_length(p_message) > 2000
     or p_preferred_date is null or pg_catalog.btrim(p_preferred_date) = '' or pg_catalog.char_length(p_preferred_date) > 120
     or p_consult_method is null or p_consult_method not in ('전화상담', '방문상담') then
    raise exception 'Invalid consultation payload';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_ip_hash, 0));

  delete from public.consultation_rate_limits
  where created_at < pg_catalog.now() - interval '1 day';

  select exists (
    select 1
    from public.consultation_rate_limits
    where request_hash = p_request_hash
      and created_at > pg_catalog.now() - interval '60 seconds'
  ) into v_duplicate_found;

  if v_duplicate_found then
    return query select false, 'duplicate'::text, null::uuid;
    return;
  end if;

  select pg_catalog.count(*)
  into v_recent_count
  from public.consultation_rate_limits
  where client_ip_hash = p_ip_hash
    and created_at > pg_catalog.now() - interval '10 minutes';

  if v_recent_count >= 3 then
    return query select false, 'rate_limit'::text, null::uuid;
    return;
  end if;

  insert into public.consultation_rate_limits (client_ip_hash, request_hash)
  values (p_ip_hash, p_request_hash);

  insert into public.inquiries (
    name, phone, message, preferred_date, consult_method,
    privacy_consent, consent_at, retention_anchor_at
  ) values (
    p_name, p_phone, p_message, p_preferred_date, p_consult_method,
    true, pg_catalog.now(), pg_catalog.now()
  )
  returning id into v_inquiry_id;

  return query select true, 'ok'::text, v_inquiry_id;
end;
$function$;

revoke all on function public.submit_consultation(text, text, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.submit_consultation(text, text, text, text, text, text, text)
  to service_role;

create or replace function public.set_inquiry_purpose_completed_at()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.status = 'done' and old.status is distinct from 'done' then
    new.purpose_completed_at := pg_catalog.now();
    new.retention_anchor_at := pg_catalog.now();
  elsif old.status = 'done' and new.status is distinct from 'done' then
    -- Reopening a completed inquiry restarts its retention clock instead of
    -- making an old row immediately eligible for deletion.
    new.retention_anchor_at := pg_catalog.now();
  end if;
  return new;
end;
$function$;

drop trigger if exists set_inquiry_purpose_completed_at on public.inquiries;
create trigger set_inquiry_purpose_completed_at
before update of status on public.inquiries
for each row
execute function public.set_inquiry_purpose_completed_at();

revoke all on function public.set_inquiry_purpose_completed_at() from public, anon, authenticated;

create or replace function public.purge_expired_consultation_data()
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  delete from public.inquiries
  where status = 'done'
    and coalesce(retention_anchor_at, created_at)
      <= pg_catalog.now() - interval '1 year'
    and legal_hold is not true;

  delete from public.consultation_rate_limits
  where created_at <= pg_catalog.now() - interval '24 hours';

end;
$function$;

-- pg_cron runs the scheduled command as the role that registered the job;
-- service_role is used by the public Edge Function and does not need direct purge access.
revoke all on function public.purge_expired_consultation_data()
  from public, anon, authenticated, service_role;

-- Enforce legal holds against manual admin deletion as well as scheduled purge.
drop policy if exists "admin inquiry delete" on public.inquiries;
create policy "admin inquiry delete"
on public.inquiries
for delete
to authenticated
using (
  exists (
    select 1
    from public.profiles p
    where p.id = (select auth.uid())
      and p.is_admin = true
  )
  and legal_hold is not true
);
