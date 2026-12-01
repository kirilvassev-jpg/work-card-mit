-- Read-only monthly snapshot for the Ar Si Teknik archive.
-- Does not change work cards, grants on tables, RLS or the existing APIs.
begin;
do $guard$
begin
  if to_regprocedure('public.work_card_monthly_snapshot(date)') is not null
     and obj_description(to_regprocedure('public.work_card_monthly_snapshot(date)'), 'pg_proc')
         is distinct from 'work-card-mit:monthly-snapshot:v1' then
    raise exception 'An unrelated work_card_monthly_snapshot(date) already exists';
  end if;
end;
$guard$;

create or replace function public.work_card_monthly_snapshot(p_month date)
returns jsonb
language plpgsql stable security invoker
set search_path = ''
set statement_timeout = '30s'
as $snapshot$
declare
  result jsonb;
begin
  if p_month is null or p_month <> date_trunc('month', p_month)::date then
    raise exception 'The reporting month must be its first calendar day';
  end if;
  if p_month >= date_trunc('month', current_timestamp at time zone 'Europe/Sofia')::date then
    raise exception 'Only closed months can be archived';
  end if;

  with cards as materialized (
    select c.id, c.work_date, c.mechanic, c.vehicle, c.reg_number, c.km_hours,
           c.client, c.activity_type, c.services, c.repair_systems, c.repair_type,
           c.repair_description, c.has_materials, c.work_hours, c.other_materials,
           c.km_traveled, c.request_id, c.notes, c.external_service,
           c.external_service_note, c.created_at
    from public.work_cards c
    where c.work_date >= p_month and c.work_date < (p_month + interval '1 month')::date
  ), materials as materialized (
    select m.id, m.work_card_id, m.category, m.item_type, m.quantity, m.unit
    from public.work_card_materials m join cards c on c.id = m.work_card_id
  )
  select jsonb_build_object(
    'schema_version', 1,
    'source', 'work-card-mit:work_cards',
    'period', to_char(p_month, 'YYYY-MM'),
    'start', p_month,
    'end_exclusive', (p_month + interval '1 month')::date,
    'generated_at', current_timestamp,
    'controls', jsonb_build_object(
      'cards_count', (select count(*) from cards),
      'materials_count', (select count(*) from materials),
      'work_hours', (select coalesce(sum(work_hours), 0) from cards)
    ),
    'cards', (select coalesce(jsonb_agg(to_jsonb(c) order by c.work_date, c.id), '[]'::jsonb) from cards c),
    'materials', (select coalesce(jsonb_agg(to_jsonb(m) order by m.work_card_id, m.id), '[]'::jsonb) from materials m)
  ) into result;
  return result;
end;
$snapshot$;

comment on function public.work_card_monthly_snapshot(date) is 'work-card-mit:monthly-snapshot:v1';
revoke all on function public.work_card_monthly_snapshot(date) from public, anon, authenticated;
grant execute on function public.work_card_monthly_snapshot(date) to service_role;
commit;
