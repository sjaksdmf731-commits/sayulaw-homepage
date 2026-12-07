-- Keep automatic inquiry deletion aligned with the published purpose-completion basis.
-- Only completed inquiries are eligible after one year; legal holds are always excluded.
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

revoke all on function public.purge_expired_consultation_data()
  from public, anon, authenticated, service_role;
