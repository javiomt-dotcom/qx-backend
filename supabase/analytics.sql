-- QX: medición de uso propia (sin terceros). Aplicado en Supabase como migración "qx_analytics".
-- Las páginas llaman la RPC qx_track() con docs/track.js; nadie puede leer ni escribir la tabla directo.
-- Para ver las métricas, en el editor SQL de Supabase:
--   select * from analytics.weekly order by week desc;
--   select * from analytics.activation order by cohort_week desc;
--   select * from analytics.retention_d30 order by cohort_week desc;

create table if not exists public.qx_events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid not null references auth.users(id) on delete cascade,   -- borrar la cuenta borra sus eventos
  guest boolean not null default false,
  app text not null check (app in ('app', 'fundamental')),
  event text not null check (event ~ '^[a-z_]{2,32}$'),
  props jsonb not null default '{}'::jsonb check (pg_column_size(props) <= 512)
);
create index if not exists qx_events_user_at on public.qx_events (user_id, at);
create index if not exists qx_events_at on public.qx_events (at);
alter table public.qx_events enable row level security;   -- sin políticas: sólo la RPC y el service role
revoke all on public.qx_events from anon, authenticated;

create or replace function public.qx_track(p_app text, p_event text, p_props jsonb default '{}'::jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  n int;
  pr jsonb := coalesce(p_props, '{}'::jsonb);
begin
  if uid is null then return; end if;
  if p_app not in ('app', 'fundamental') then return; end if;
  if p_event not in ('session_start', 'signup', 'tab_view', 'company_open', 'fav_add', 'pos_save',
                     'profile_done', 'profile_agree', 'copilot_ask') then return; end if;
  if jsonb_typeof(pr) <> 'object' or pg_column_size(pr) > 512 then pr := '{}'::jsonb; end if;
  select count(*) into n from public.qx_events where user_id = uid and at > now() - interval '1 day';
  if n >= 300 then return; end if;   -- tope por persona para que nadie llene la tabla
  insert into public.qx_events (user_id, guest, app, event, props)
  values (uid, coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false), p_app, p_event, pr);
end;
$$;
revoke all on function public.qx_track(text, text, jsonb) from public, anon;
grant execute on function public.qx_track(text, text, jsonb) to authenticated;   -- invitados anónimos también son "authenticated"

-- Vistas de métricas en un esquema que la API no expone.
create schema if not exists analytics;
revoke all on schema analytics from public, anon, authenticated;

-- Por semana (lunes): personas activas, las que analizaron al menos una empresa (métrica estrella) y las nuevas.
create or replace view analytics.weekly as
with first_seen as (select user_id, min(at) as first_at from public.qx_events group by user_id)
select date_trunc('week', e.at)::date as week,
       count(distinct e.user_id) as active_users,
       count(distinct e.user_id) filter (where e.event = 'company_open') as weekly_analysts,
       count(distinct e.user_id) filter (where date_trunc('week', f.first_at) = date_trunc('week', e.at)) as new_users,
       count(distinct e.user_id) filter (where e.guest) as guests
from public.qx_events e join first_seen f using (user_id)
group by 1;

-- Activación: en sus primeras 24 horas completó el perfil y agregó al menos 3 favoritos.
create or replace view analytics.activation as
with first_seen as (select user_id, min(at) as first_at from public.qx_events group by user_id),
day1 as (
  select f.user_id, f.first_at,
         bool_or(e.event = 'profile_done') as profile,
         count(*) filter (where e.event = 'fav_add') as favs,
         bool_or(e.event = 'company_open') as opened
  from first_seen f join public.qx_events e on e.user_id = f.user_id and e.at < f.first_at + interval '1 day'
  group by f.user_id, f.first_at)
select date_trunc('week', first_at)::date as cohort_week,
       count(*) as new_users,
       count(*) filter (where opened) as opened_a_company,
       count(*) filter (where profile and favs >= 3) as activated,
       round(100.0 * count(*) filter (where profile and favs >= 3) / count(*), 1) as activation_pct
from day1 group by 1;

-- Retención al día 30: volvió entre los días 28 y 35 después de su primera visita.
create or replace view analytics.retention_d30 as
with first_seen as (select user_id, min(at) as first_at from public.qx_events group by user_id)
select date_trunc('week', f.first_at)::date as cohort_week,
       count(*) as users,
       count(*) filter (where exists (select 1 from public.qx_events e where e.user_id = f.user_id
                                      and e.at >= f.first_at + interval '28 days' and e.at < f.first_at + interval '35 days')) as retained,
       round(100.0 * count(*) filter (where exists (select 1 from public.qx_events e where e.user_id = f.user_id
                                      and e.at >= f.first_at + interval '28 days' and e.at < f.first_at + interval '35 days')) / count(*), 1) as retention_pct,
       (max(f.first_at) + interval '35 days' > now()) as cohort_still_open
from first_seen f group by 1;
