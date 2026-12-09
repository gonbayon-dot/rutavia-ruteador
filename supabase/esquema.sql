-- Rutavia · esquema de la base (Supabase)
-- Pegar completo en Supabase › SQL Editor › New query › Run. Se puede volver a correr sin romper nada.
-- Seguridad: los usuarios solo leen los datos de su empresa y solo pueden escribirlos con la suscripción
-- (o la prueba) vigente. El plan, la prueba y el vencimiento solo los cambia el administrador.
-- Para la app del chofer, correr además supabase/chofer.sql.

create extension if not exists pgcrypto with schema extensions;
drop function if exists public.invitar(text);

create table if not exists public.empresas (
  id            uuid primary key default gen_random_uuid(),
  nombre        text not null check (char_length(nombre) between 2 and 120),
  plan          text not null default 'prueba' check (plan in ('prueba','arranque','flota','empresa')),
  prueba_hasta  timestamptz not null default (now() + interval '30 days'),
  pago_hasta    timestamptz,
  max_vehiculos int not null default 5 check (max_vehiculos between 1 and 1000),
  max_usuarios  int not null default 2 check (max_usuarios between 1 and 200),
  notas         text,
  creada        timestamptz not null default now(),
  creada_por    uuid references auth.users(id) on delete set null
);

create table if not exists public.miembros (
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  email      text,
  rol        text not null default 'usuario' check (rol in ('admin','usuario')),
  desde      timestamptz not null default now(),
  primary key (empresa_id, user_id)
);
create unique index if not exists miembros_un_usuario_una_empresa on public.miembros(user_id);

-- Invitaciones por código: el administrador genera un código y se lo pasa a su compañero (por WhatsApp, por ejemplo).
create table if not exists public.invitaciones (
  codigo     text primary key,
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  creada     timestamptz not null default now(),
  expira     timestamptz not null default (now() + interval '7 days')
);

create table if not exists public.datos (
  empresa_id      uuid primary key references public.empresas(id) on delete cascade,
  contenido       jsonb not null default '{}'::jsonb,
  version         bigint not null default 0,
  actualizado     timestamptz not null default now(),
  actualizado_por uuid references auth.users(id) on delete set null
);

-- Copias automáticas: cada guardado deja la versión anterior (se conservan las últimas 30 por empresa).
create table if not exists public.datos_historial (
  id         bigserial primary key,
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  version    bigint not null,
  contenido  jsonb not null,
  guardado   timestamptz not null default now(),
  guardado_por uuid
);
create index if not exists datos_historial_empresa on public.datos_historial(empresa_id, version desc);

alter table public.empresas        enable row level security;
alter table public.miembros        enable row level security;
alter table public.invitaciones    enable row level security;
alter table public.datos           enable row level security;
alter table public.datos_historial enable row level security;

-- Nadie escribe las tablas directo desde la app: todo pasa por las funciones de abajo.
revoke all on public.empresas, public.miembros, public.invitaciones, public.datos, public.datos_historial from anon, authenticated;
grant select on public.empresas, public.miembros, public.datos to authenticated;

create or replace function public.mi_empresa_id() returns uuid
language sql stable security definer set search_path = public as $$
  select empresa_id from public.miembros where user_id = auth.uid()
$$;

drop policy if exists empresas_ver on public.empresas;
create policy empresas_ver on public.empresas for select to authenticated using (id = public.mi_empresa_id());
drop policy if exists miembros_ver on public.miembros;
create policy miembros_ver on public.miembros for select to authenticated using (empresa_id = public.mi_empresa_id());
drop policy if exists datos_ver on public.datos;
create policy datos_ver on public.datos for select to authenticated using (empresa_id = public.mi_empresa_id());

create or replace function public._estado(e public.empresas) returns text
language sql stable as $$
  select case when e.pago_hasta is not null and e.pago_hasta > now() then 'activa'
              when e.prueba_hasta > now() then 'prueba'
              else 'vencida' end
$$;

-- Devuelve la empresa del usuario, su estado y sus datos.
create or replace function public.mi_empresa() returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); e public.empresas; m public.miembros; d public.datos;
begin
  if uid is null then raise exception 'sin sesión' using errcode = '28000'; end if;
  select * into m from public.miembros where user_id = uid;
  if not found then return jsonb_build_object('empresa', null); end if;
  select * into e from public.empresas where id = m.empresa_id;
  select * into d from public.datos where empresa_id = m.empresa_id;
  return jsonb_build_object(
    'empresa', jsonb_build_object('id', e.id, 'nombre', e.nombre, 'plan', e.plan, 'estado', public._estado(e),
       'prueba_hasta', e.prueba_hasta, 'pago_hasta', e.pago_hasta, 'max_vehiculos', e.max_vehiculos, 'max_usuarios', e.max_usuarios),
    'rol', m.rol, 'version', coalesce(d.version, 0), 'contenido', d.contenido, 'actualizado', d.actualizado,
    'miembros', (select coalesce(jsonb_agg(jsonb_build_object('email', x.email, 'rol', x.rol) order by x.desde), '[]'::jsonb) from public.miembros x where x.empresa_id = e.id),
    'invitaciones', case when m.rol = 'admin' then (select coalesce(jsonb_agg(jsonb_build_object('codigo', i.codigo, 'expira', i.expira) order by i.creada), '[]'::jsonb) from public.invitaciones i where i.empresa_id = e.id and i.expira > now()) else '[]'::jsonb end);
end $$;

-- Crea la empresa del usuario con 30 días de prueba. Una sola empresa por usuario.
create or replace function public.crear_empresa(p_nombre text, p_contenido jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); eid uuid; nom text := btrim(coalesce(p_nombre,''));
begin
  if uid is null then raise exception 'sin sesión' using errcode = '28000'; end if;
  if exists (select 1 from public.miembros where user_id = uid) then raise exception 'ya tenés una empresa' using errcode = 'P0001'; end if;
  if char_length(nom) < 2 or char_length(nom) > 120 then raise exception 'nombre de empresa inválido' using errcode = '22023'; end if;
  if p_contenido is null or jsonb_typeof(p_contenido) <> 'object' or pg_column_size(p_contenido) > 4000000 then raise exception 'datos inválidos' using errcode = '22023'; end if;
  insert into public.empresas(nombre, creada_por) values (nom, uid) returning id into eid;
  insert into public.miembros(empresa_id, user_id, email, rol) values (eid, uid, lower(auth.jwt()->>'email'), 'admin');
  insert into public.datos(empresa_id, contenido, version, actualizado_por) values (eid, p_contenido, 1, uid);
  return public.mi_empresa();
end $$;

-- Guarda los datos si la empresa está activa (o en prueba), respetando el límite de vehículos
-- y avisando si otro usuario guardó antes (versión distinta).
create or replace function public.guardar_datos(p_contenido jsonb, p_version bigint) returns bigint
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); eid uuid; e public.empresas; d public.datos; nveh int;
begin
  if uid is null then raise exception 'sin sesión' using errcode = '28000'; end if;
  eid := public.mi_empresa_id();
  if eid is null then raise exception 'sin empresa' using errcode = 'P0001'; end if;
  select * into e from public.empresas where id = eid;
  if public._estado(e) = 'vencida' then raise exception 'suscripción vencida' using errcode = 'P0002'; end if;
  if p_contenido is null or jsonb_typeof(p_contenido) <> 'object' then raise exception 'datos inválidos' using errcode = '22023'; end if;
  if pg_column_size(p_contenido) > 4000000 then raise exception 'datos demasiado grandes' using errcode = '54000'; end if;
  nveh := case when jsonb_typeof(p_contenido->'veh') = 'array' then jsonb_array_length(p_contenido->'veh') else 0 end;
  if nveh > e.max_vehiculos then raise exception 'tu plan permite hasta % vehículos', e.max_vehiculos using errcode = 'P0003'; end if;
  select * into d from public.datos where empresa_id = eid for update;
  if d.version <> p_version then raise exception 'conflicto de versión' using errcode = 'P0004'; end if;
  insert into public.datos_historial(empresa_id, version, contenido, guardado_por) values (eid, d.version, d.contenido, d.actualizado_por);
  delete from public.datos_historial where empresa_id = eid and version <= d.version - 30;
  update public.datos set contenido = p_contenido, version = d.version + 1, actualizado = now(), actualizado_por = uid where empresa_id = eid;
  return d.version + 1;
end $$;

-- El administrador genera un código de invitación (vale 7 días y un solo uso). Respeta el máximo de usuarios del plan.
create or replace function public.invitar() returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); eid uuid; e public.empresas; n int; cod text;
begin
  if uid is null then raise exception 'sin sesión' using errcode = '28000'; end if;
  select empresa_id into eid from public.miembros where user_id = uid and rol = 'admin';
  if eid is null then raise exception 'solo el administrador puede invitar' using errcode = '42501'; end if;
  select * into e from public.empresas where id = eid;
  delete from public.invitaciones where expira <= now();
  select (select count(*) from public.miembros where empresa_id = eid) + (select count(*) from public.invitaciones where empresa_id = eid) into n;
  if n >= e.max_usuarios then raise exception 'tu plan permite hasta % usuarios', e.max_usuarios using errcode = 'P0003'; end if;
  cod := upper(substr(translate(encode(extensions.gen_random_bytes(12), 'base64'), '+/=O0Il1', ''), 1, 10));
  insert into public.invitaciones(codigo, empresa_id) values (cod, eid);
  return public.mi_empresa();
end $$;

-- Un usuario sin empresa se suma con el código que le pasaron.
create or replace function public.unirse(p_codigo text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); inv public.invitaciones; e public.empresas; n int;
begin
  if uid is null then raise exception 'sin sesión' using errcode = '28000'; end if;
  if exists (select 1 from public.miembros where user_id = uid) then raise exception 'ya tenés una empresa' using errcode = 'P0001'; end if;
  select * into inv from public.invitaciones where codigo = upper(btrim(coalesce(p_codigo,''))) and expira > now() for update;
  if not found then raise exception 'código inválido o vencido' using errcode = 'P0005'; end if;
  select * into e from public.empresas where id = inv.empresa_id;
  select count(*) into n from public.miembros where empresa_id = e.id;
  if n >= e.max_usuarios then raise exception 'la empresa llegó al máximo de usuarios de su plan' using errcode = 'P0003'; end if;
  insert into public.miembros(empresa_id, user_id, email, rol) values (e.id, uid, lower(auth.jwt()->>'email'), 'usuario');
  delete from public.invitaciones where codigo = inv.codigo;
  return public.mi_empresa();
end $$;

create or replace function public.quitar_acceso(p_email text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); eid uuid; mail text := lower(btrim(coalesce(p_email,'')));
begin
  select empresa_id into eid from public.miembros where user_id = uid and rol = 'admin';
  if eid is null then raise exception 'solo el administrador puede quitar accesos' using errcode = '42501'; end if;
  delete from public.invitaciones where empresa_id = eid and codigo = upper(mail);
  delete from public.miembros where empresa_id = eid and lower(email) = mail and user_id <> uid;
  return public.mi_empresa();
end $$;

-- SOLO ADMINISTRADOR DE RUTAVIA (se corre desde el SQL Editor de Supabase, no desde la app).
-- Ejemplo: select activar_pago('nombre o id de la empresa', 'flota', 1);   -- 1 mes de Flota
create or replace function public.activar_pago(p_empresa text, p_plan text, p_meses int default 1) returns text
language plpgsql security definer set search_path = public as $$
declare e public.empresas; veh int; usr int;
begin
  select * into e from public.empresas where id::text = p_empresa or lower(nombre) = lower(p_empresa);
  if not found then raise exception 'no existe la empresa %', p_empresa; end if;
  veh := case p_plan when 'arranque' then 3 when 'flota' then 10 when 'empresa' then 25 else null end;
  usr := case p_plan when 'arranque' then 2 when 'flota' then 5 when 'empresa' then 15 else null end;
  if veh is null then raise exception 'plan inválido: usar arranque, flota o empresa'; end if;
  update public.empresas set plan = p_plan,
    pago_hasta = greatest(coalesce(pago_hasta, now()), now()) + make_interval(months => p_meses),
    max_vehiculos = greatest(max_vehiculos, veh), max_usuarios = greatest(max_usuarios, usr)
  where id = e.id returning * into e;
  return e.nombre || ': plan ' || e.plan || ' hasta ' || to_char(e.pago_hasta at time zone 'America/Argentina/Buenos_Aires', 'DD/MM/YYYY');
end $$;

revoke all on function public.mi_empresa_id(), public._estado(public.empresas), public.mi_empresa(), public.crear_empresa(text, jsonb),
  public.guardar_datos(jsonb, bigint), public.invitar(), public.unirse(text), public.quitar_acceso(text), public.activar_pago(text, text, int) from public, anon, authenticated;
grant execute on function public.mi_empresa_id(), public.mi_empresa(), public.crear_empresa(text, jsonb),
  public.guardar_datos(jsonb, bigint), public.invitar(), public.unirse(text), public.quitar_acceso(text) to authenticated;
-- activar_pago queda solo para el dueño de la base (SQL Editor).

-- Vista para el administrador de Rutavia: estado de todas las empresas (solo SQL Editor / Table Editor).
create or replace view public.panel_empresas with (security_invoker = true) as
  select e.nombre, e.plan, public._estado(e) as estado, e.prueba_hasta, e.pago_hasta, e.max_vehiculos, e.max_usuarios,
         (select string_agg(m.email, ', ') from public.miembros m where m.empresa_id = e.id) as usuarios,
         (select actualizado from public.datos d where d.empresa_id = e.id) as ultimo_uso, e.creada, e.id
  from public.empresas e order by e.creada desc;
revoke all on public.panel_empresas from anon, authenticated;
