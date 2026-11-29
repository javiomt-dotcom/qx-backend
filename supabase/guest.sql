-- Modo invitado (2026-11-29): cualquiera con el link entra sin que Javier dé de alta su correo.
-- Usa el inicio de sesión anónimo de Supabase (Authentication > Sign In / Providers > "Allow anonymous sign-ins").
-- Cada invitado recibe su propio usuario anónimo: sus posiciones, favoritos y perfil quedan separados por RLS
-- (user_id = auth.uid()), así que nunca ve ni cambia los de Javier ni los de otro invitado.
-- Lo que sí ve: lo mismo que ya muestra la app a todos (lista swing en papel, resultados, noticias, alertas).
-- Para cerrar el modo invitado basta con apagar ese interruptor en Supabase (o quitar "or u.is_anonymous" abajo).

-- correo aprobado y confirmado, o usuario anónimo (invitado)
create or replace function public.qx_allowed() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(
    select 1 from auth.users u
    where u.id = auth.uid()
      and (u.is_anonymous
           or (u.email_confirmed_at is not null
               and exists(select 1 from qx_viewers v where lower(v.email) = lower(u.email))))
  )
$$;

create or replace function public.qx_is_guest() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select u.is_anonymous from auth.users u where u.id = auth.uid()), false)
$$;

-- Topes diarios para invitados (protegen las cuotas de Finnhub/Alpaca/SEC y los créditos de Claude)
create table if not exists public.qx_guest_usage (
  user_id uuid not null,
  d date not null default (now() at time zone 'America/Mexico_City')::date,
  kind text not null,
  n int not null default 0,
  primary key (user_id, d, kind)
);
alter table public.qx_guest_usage enable row level security;   -- sin políticas: sólo la función de abajo
revoke all on public.qx_guest_usage from anon, authenticated;

-- Suma 1 al contador del invitado y devuelve false si ya pasó su tope del día o el tope de todos los invitados.
-- Para correos aprobados siempre devuelve true y no cuenta nada.
create or replace function public.qx_guest_take(kind text, per_user int, all_guests int default null)
returns boolean language plpgsql volatile security definer set search_path = public as $$
#variable_conflict use_column
declare
  today date := (now() at time zone 'America/Mexico_City')::date;
  mine int; total int;
begin
  if not public.qx_is_guest() then return public.qx_allowed(); end if;
  select n into mine from qx_guest_usage where user_id = auth.uid() and d = today and kind = qx_guest_take.kind;
  if coalesce(mine, 0) >= per_user then return false; end if;
  if all_guests is not null then
    select coalesce(sum(n), 0) into total from qx_guest_usage where d = today and kind = qx_guest_take.kind;
    if total >= all_guests then return false; end if;
  end if;
  insert into qx_guest_usage(user_id, d, kind, n) values (auth.uid(), today, qx_guest_take.kind, 1)
  on conflict (user_id, d, kind) do update set n = qx_guest_usage.n + 1;
  return true;
end $$;

revoke all on function public.qx_is_guest(), public.qx_guest_take(text, int, int) from public, anon;
grant execute on function public.qx_is_guest(), public.qx_guest_take(text, int, int) to authenticated;
