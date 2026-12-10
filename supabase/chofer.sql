-- Rutavia Chofer · tablas y funciones para la app del chofer
-- Correr DESPUÉS de esquema.sql. Pegar completo en Supabase › SQL Editor › New query › Run.
-- Se puede volver a correr sin romper nada.
--
-- Cómo funciona:
-- - Desde el ruteador, un usuario de la empresa "envía" un viaje: se guarda una copia del viaje con un código secreto
--   (token) y se manda el link al chofer por WhatsApp. El chofer no necesita cuenta: el link es su llave.
-- - El chofer confirma cada entrega (estado, motivo, quién recibió, foto, firma, hora y ubicación). Cada confirmación es
--   un registro nuevo; si corrige, vale la última.
-- - El ruteador lee las confirmaciones de su empresa y actualiza el estado de las entregas.
-- - El link vence a los 7 días de enviado (se renueva si se vuelve a enviar).
-- - Novedades del viaje (demora, desvío, corte, falla…), aviso de llegada al cliente e inicio/fin también se registran.
-- - Con la app abierta, el chofer manda su ubicación cada minuto: la oficina lo ve en el mapa en vivo.
-- - Cada parada tiene su propio link de seguimiento para el destinatario: ve solo su entrega, la hora estimada
--   y el camión cuando se acerca. No ve las direcciones de otros clientes.

create table if not exists public.viajes_chofer (
  token      text primary key,
  corto      text unique,           -- alias corto del link (8 caracteres), también sirve para abrir la app del chofer
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  viaje_id   text not null check (char_length(viaje_id) between 1 and 60),
  datos      jsonb not null,
  creado     timestamptz not null default now(),
  creado_por uuid references auth.users(id) on delete set null,
  expira     timestamptz not null default (now() + interval '7 days'),
  unique (empresa_id, viaje_id)
);

create table if not exists public.entregas (
  id         bigserial primary key,
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  viaje_id   text not null,
  parada     int,                -- índice de la parada en el viaje (0, 1, 2…); null = evento del viaje (inicio)
  ped_id     text,
  estado     text not null,
  motivo     text check (char_length(motivo) <= 120),
  recibio    text check (char_length(recibio) <= 120),
  obs        text check (char_length(obs) <= 500),
  foto       text check (char_length(foto) <= 400000),   -- imagen JPEG comprimida (data URL)
  firma      text check (char_length(firma) <= 150000),  -- firma en pantalla (data URL)
  lat        double precision,
  lng        double precision,
  precision_m int,
  hora       timestamptz,        -- hora en que el chofer la marcó (puede llegar más tarde si no tenía señal)
  recibido   timestamptz not null default now(),
  clave      text unique         -- evita duplicados cuando el celular reintenta el envío
);
alter table public.entregas drop constraint if exists entregas_estado_check;
alter table public.entregas add constraint entregas_estado_check
  check (estado in ('Iniciado','Finalizado','Novedad','Llegando','Entregado','No entregado','Reprogramado'));
alter table public.viajes_chofer add column if not exists corto text unique;
alter table public.viajes_chofer add column if not exists pos_lat double precision;
alter table public.viajes_chofer add column if not exists pos_lng double precision;
alter table public.viajes_chofer add column if not exists pos_prec int;
alter table public.viajes_chofer add column if not exists pos_hora timestamptz;

-- Recorrido real del chofer (un punto por minuto como máximo). Se borran solos a los 30 días.
create table if not exists public.posiciones (
  id         bigserial primary key,
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  viaje_id   text not null,
  lat        double precision not null,
  lng        double precision not null,
  prec       int,
  hora       timestamptz not null default now()
);
create index if not exists posiciones_viaje on public.posiciones(empresa_id, viaje_id, id);

-- Links de seguimiento para el destinatario: un código secreto por pedido del viaje.
create table if not exists public.seguimientos (
  codigo text primary key,
  token  text not null references public.viajes_chofer(token) on delete cascade,
  ped_id text not null,
  unique (token, ped_id)
);
create index if not exists entregas_empresa_id on public.entregas(empresa_id, id);
create index if not exists entregas_viaje on public.entregas(empresa_id, viaje_id);

alter table public.viajes_chofer enable row level security;
alter table public.entregas      enable row level security;
alter table public.posiciones    enable row level security;
alter table public.seguimientos  enable row level security;
-- Nadie lee ni escribe estas tablas directo: todo pasa por las funciones de abajo.
revoke all on public.viajes_chofer, public.entregas, public.posiciones, public.seguimientos from anon, authenticated;

create or replace function public._codigo(n int) returns text language sql volatile as $$
  select translate(encode(extensions.gen_random_bytes(n), 'base64'), '+/=', '-_')
$$;

-- El ruteador publica (o vuelve a publicar) un viaje para el chofer.
-- Devuelve el token del link del chofer y el código de seguimiento de cada pedido: {"token": "...", "seg": {"P-1": "..."}}.
drop function if exists public.publicar_viaje(text, jsonb);
create or replace function public.publicar_viaje(p_viaje_id text, p_datos jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); eid uuid; e public.empresas; tok text; st jsonb;
begin
  if uid is null then raise exception 'sin sesión' using errcode = '28000'; end if;
  eid := public.mi_empresa_id();
  if eid is null then raise exception 'sin empresa' using errcode = 'P0001'; end if;
  select * into e from public.empresas where id = eid;
  if public._estado(e) = 'vencida' then raise exception 'suscripción vencida' using errcode = 'P0002'; end if;
  if p_viaje_id is null or char_length(p_viaje_id) not between 1 and 60 then raise exception 'viaje inválido' using errcode = '22023'; end if;
  if p_datos is null or jsonb_typeof(p_datos) <> 'object' or jsonb_typeof(p_datos->'stops') <> 'array'
     or jsonb_array_length(p_datos->'stops') > 200 or pg_column_size(p_datos) > 300000 then
    raise exception 'datos del viaje inválidos' using errcode = '22023';
  end if;
  select token into tok from public.viajes_chofer where empresa_id = eid and viaje_id = p_viaje_id;
  -- el alias corto se crea una vez por viaje y no cambia al reenviar
  if tok is null then
    tok := public._codigo(18);
    insert into public.viajes_chofer(token, corto, empresa_id, viaje_id, datos, creado_por) values (tok, public._codigo(6), eid, p_viaje_id, p_datos, uid);
  else
    update public.viajes_chofer set datos = p_datos, creado = now(), creado_por = uid, expira = now() + interval '7 days' where token = tok;
  end if;
  for st in select * from jsonb_array_elements(p_datos->'stops') loop
    if coalesce(st->>'pedId','') <> '' then
      insert into public.seguimientos(codigo, token, ped_id) values (public._codigo(9), tok, left(st->>'pedId', 60)) on conflict (token, ped_id) do nothing;
    end if;
  end loop;
  return jsonb_build_object('token', tok, 'corto', (select corto from public.viajes_chofer where token = tok), 'seg', (select coalesce(jsonb_object_agg(ped_id, codigo), '{}'::jsonb) from public.seguimientos where token = tok));
end $$;

-- La app del chofer abre el viaje con el token. Devuelve el viaje y el último estado de cada parada (sin fotos).
create or replace function public.viaje_chofer(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.viajes_chofer; nom text;
begin
  select * into v from public.viajes_chofer where token = p_token or corto = p_token;
  if not found then raise exception 'link inválido' using errcode = 'P0010'; end if;
  if v.expira < now() then raise exception 'link vencido' using errcode = 'P0011'; end if;
  select nombre into nom from public.empresas where id = v.empresa_id;
  return jsonb_build_object('empresa', nom, 'viaje', v.datos, 'expira', v.expira,
    'seg', (select coalesce(jsonb_object_agg(ped_id, codigo), '{}'::jsonb) from public.seguimientos where token = v.token),
    'finalizado', (select max(hora) from public.entregas where empresa_id = v.empresa_id and viaje_id = v.viaje_id and estado = 'Finalizado'),
    'novedades', (select coalesce(jsonb_agg(jsonb_build_object('parada', x.parada, 'motivo', x.motivo, 'obs', x.obs, 'hora', x.hora) order by x.id), '[]'::jsonb)
      from public.entregas x where x.empresa_id = v.empresa_id and x.viaje_id = v.viaje_id and x.estado = 'Novedad'),
    'estados', (select coalesce(jsonb_agg(jsonb_build_object('parada', x.parada, 'estado', x.estado, 'motivo', x.motivo,
        'recibio', x.recibio, 'obs', x.obs, 'hora', x.hora, 'foto', x.foto is not null, 'firma', x.firma is not null) order by x.parada nulls first), '[]'::jsonb)
      from (select distinct on (parada) * from public.entregas where empresa_id = v.empresa_id and viaje_id = v.viaje_id
        and estado in ('Iniciado','Entregado','No entregado','Reprogramado') order by parada, id desc) x));
end $$;

-- La app del chofer registra una entrega (o el inicio del viaje, con p_parada null y estado 'Iniciado').
create or replace function public.registrar_entrega(p_token text, p_parada int, p_estado text, p_motivo text, p_recibio text, p_obs text,
  p_foto text, p_firma text, p_lat double precision, p_lng double precision, p_precision int, p_hora timestamptz, p_clave text) returns bigint
language plpgsql security definer set search_path = public as $$
declare v public.viajes_chofer; n int; nid bigint; ped text;
begin
  select * into v from public.viajes_chofer where token = p_token or corto = p_token;
  if not found then raise exception 'link inválido' using errcode = 'P0010'; end if;
  if v.expira < now() then raise exception 'link vencido' using errcode = 'P0011'; end if;
  if p_clave is null or char_length(p_clave) not between 8 and 80 then raise exception 'clave inválida' using errcode = '22023'; end if;
  select id into nid from public.entregas where clave = p_clave;
  if found then return nid; end if;  -- ya estaba registrada (reintento)
  if p_parada is null then
    if p_estado not in ('Iniciado','Finalizado','Novedad') then raise exception 'estado inválido' using errcode = '22023'; end if;
  else
    if p_estado not in ('Entregado','No entregado','Reprogramado','Novedad','Llegando') then raise exception 'estado inválido' using errcode = '22023'; end if;
    if p_parada < 0 or p_parada >= jsonb_array_length(v.datos->'stops') then raise exception 'parada inválida' using errcode = '22023'; end if;
    ped := v.datos->'stops'->p_parada->>'pedId';
  end if;
  if p_foto is not null and p_foto !~ '^data:image/(jpeg|png|webp);base64,' then raise exception 'foto inválida' using errcode = '22023'; end if;
  if p_firma is not null and p_firma !~ '^data:image/(png|jpeg|webp);base64,' then raise exception 'firma inválida' using errcode = '22023'; end if;
  select count(*) into n from public.entregas where empresa_id = v.empresa_id and viaje_id = v.viaje_id;
  if n >= 50 + 10 * jsonb_array_length(v.datos->'stops') then raise exception 'demasiados registros para este viaje' using errcode = '54000'; end if;
  insert into public.entregas(empresa_id, viaje_id, parada, ped_id, estado, motivo, recibio, obs, foto, firma, lat, lng, precision_m, hora, clave)
  values (v.empresa_id, v.viaje_id, p_parada, ped, p_estado, nullif(btrim(left(p_motivo,120)),''), nullif(btrim(left(p_recibio,120)),''),
          nullif(btrim(left(p_obs,500)),''), p_foto, p_firma,
          case when p_lat between -90 and 90 then p_lat end, case when p_lng between -180 and 180 then p_lng end,
          case when p_precision is not null then least(greatest(p_precision, 0), 100000) end,
          least(coalesce(p_hora, now()), now() + interval '5 minutes'), p_clave)
  returning id into nid;
  if p_lat between -90 and 90 and p_lng between -180 and 180 then
    update public.viajes_chofer set pos_lat = p_lat, pos_lng = p_lng, pos_prec = p_precision, pos_hora = least(coalesce(p_hora, now()), now())
    where token = v.token and (pos_hora is null or pos_hora < coalesce(p_hora, now()));
    insert into public.posiciones(empresa_id, viaje_id, lat, lng, prec, hora)
    values (v.empresa_id, v.viaje_id, p_lat, p_lng, p_precision, least(coalesce(p_hora, now()), now()));
  end if;
  return nid;
end $$;

-- La app del chofer manda su ubicación (como máximo una vez cada 30 segundos se guarda en el recorrido).
create or replace function public.registrar_posicion(p_token text, p_lat double precision, p_lng double precision, p_precision int) returns boolean
language plpgsql security definer set search_path = public as $$
declare v public.viajes_chofer;
begin
  select * into v from public.viajes_chofer where token = p_token or corto = p_token;
  if not found then raise exception 'link inválido' using errcode = 'P0010'; end if;
  if v.expira < now() then raise exception 'link vencido' using errcode = 'P0011'; end if;
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then raise exception 'ubicación inválida' using errcode = '22023'; end if;
  if v.pos_hora is not null and v.pos_hora > now() - interval '30 seconds' then return false; end if;
  update public.viajes_chofer set pos_lat = p_lat, pos_lng = p_lng, pos_prec = least(greatest(p_precision, 0), 100000), pos_hora = now() where token = v.token;
  insert into public.posiciones(empresa_id, viaje_id, lat, lng, prec) values (v.empresa_id, v.viaje_id, p_lat, p_lng, least(greatest(p_precision, 0), 100000));
  if random() < 0.01 then delete from public.posiciones where hora < now() - interval '30 days'; end if;
  return true;
end $$;

-- La oficina ve la última ubicación de cada viaje enviado en las últimas 24 horas.
create or replace function public.posiciones_empresa() returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); eid uuid;
begin
  if uid is null then raise exception 'sin sesión' using errcode = '28000'; end if;
  eid := public.mi_empresa_id();
  if eid is null then raise exception 'sin empresa' using errcode = 'P0001'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('viaje', viaje_id, 'lat', pos_lat, 'lng', pos_lng, 'prec', pos_prec, 'hora', pos_hora)), '[]'::jsonb)
    from public.viajes_chofer where empresa_id = eid and pos_hora > now() - interval '24 hours');
end $$;

-- Recorrido real de un viaje (para dibujarlo en el mapa de la oficina).
create or replace function public.recorrido_viaje(p_viaje_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); eid uuid;
begin
  if uid is null then raise exception 'sin sesión' using errcode = '28000'; end if;
  eid := public.mi_empresa_id();
  return (select coalesce(jsonb_agg(jsonb_build_array(round(lat::numeric, 5), round(lng::numeric, 5)) order by id), '[]'::jsonb)
    from (select * from public.posiciones where empresa_id = eid and viaje_id = p_viaje_id order by id desc limit 2000) x);
end $$;

-- Distancia en km entre dos puntos (línea recta).
create or replace function public._km(a_lat double precision, a_lng double precision, b_lat double precision, b_lng double precision) returns double precision
language sql immutable as $$
  select 6371 * 2 * asin(sqrt(power(sin(radians(b_lat - a_lat) / 2), 2) + cos(radians(a_lat)) * cos(radians(b_lat)) * power(sin(radians(b_lng - a_lng) / 2), 2)))
$$;

-- Página de seguimiento del destinatario: solo su entrega, la hora estimada y el camión cuando está en camino.
create or replace function public.seguimiento(p_codigo text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g public.seguimientos; v public.viajes_chofer; nom text; idx int := -1; i int; st jsonb; e public.entregas;
        ult record; ini timestamptz; fin timestamptz; antes int := 0; plat double precision; plng double precision; t timestamptz;
        vel double precision; mpar double precision; eta timestamptz; prog timestamptz; vivo boolean;
begin
  select * into g from public.seguimientos where codigo = p_codigo;
  if not found then raise exception 'link inválido' using errcode = 'P0010'; end if;
  select * into v from public.viajes_chofer where token = g.token;
  if v.expira < now() - interval '2 days' then raise exception 'link vencido' using errcode = 'P0011'; end if;
  select nombre into nom from public.empresas where id = v.empresa_id;
  for i in 0 .. jsonb_array_length(v.datos->'stops') - 1 loop
    if v.datos->'stops'->i->>'pedId' = g.ped_id then idx := i; end if;
  end loop;
  if idx < 0 then raise exception 'el pedido ya no está en este viaje' using errcode = 'P0010'; end if;
  st := v.datos->'stops'->idx;
  select * into e from public.entregas where empresa_id = v.empresa_id and viaje_id = v.viaje_id and parada = idx
    and estado in ('Entregado','No entregado','Reprogramado') order by id desc limit 1;
  select max(hora) filter (where estado = 'Iniciado'), max(hora) filter (where estado = 'Finalizado') into ini, fin
    from public.entregas where empresa_id = v.empresa_id and viaje_id = v.viaje_id and parada is null;
  vel := greatest(coalesce((v.datos->>'vel')::double precision, 22), 5);
  mpar := greatest(coalesce((v.datos->>'minPar')::double precision, 8), 1);
  prog := ((v.datos->>'fecha') || ' 00:00')::timestamp at time zone 'America/Argentina/Buenos_Aires' + make_interval(mins => coalesce((st->>'arr')::int, 0));
  vivo := ini is not null and fin is null and e.id is null and v.pos_hora > now() - interval '20 minutes';
  if vivo then
    -- Hora estimada: desde la posición actual, pasando por las paradas pendientes anteriores (línea recta × 1,3).
    plat := v.pos_lat; plng := v.pos_lng; t := now();
    for i in 0 .. idx loop
      if i < idx and exists (select 1 from public.entregas x where x.empresa_id = v.empresa_id and x.viaje_id = v.viaje_id and x.parada = i
                             and x.estado in ('Entregado','No entregado','Reprogramado')) then continue; end if;
      t := t + make_interval(secs => public._km(plat, plng, (v.datos->'stops'->i->>'lat')::double precision, (v.datos->'stops'->i->>'lng')::double precision) * 1.3 / vel * 3600);
      plat := (v.datos->'stops'->i->>'lat')::double precision; plng := (v.datos->'stops'->i->>'lng')::double precision;
      if i < idx then t := t + mpar * interval '1 minute'; antes := antes + 1; end if;
    end loop;
    eta := t;
  end if;
  return jsonb_build_object('empresa', nom, 'cliente', st->>'cli', 'dir', st->>'dir', 'lat', st->'lat', 'lng', st->'lng', 'pedido', g.ped_id,
    'fecha', v.datos->>'fecha', 'desde', st->>'desde', 'hasta', st->>'hasta', 'programada', prog, 'iniciado', ini, 'finalizado', fin,
    'estado', coalesce(e.estado, case when ini is null then 'Programado' else 'En camino' end), 'hora', e.hora, 'motivo', e.motivo, 'recibio', e.recibio,
    'antes', antes, 'eta', eta,
    'camion', case when vivo then jsonb_build_object('lat', round(v.pos_lat::numeric, 4), 'lng', round(v.pos_lng::numeric, 4), 'hora', v.pos_hora) end);
end $$;

-- El ruteador trae las confirmaciones nuevas de su empresa (sin fotos ni firmas, que se piden aparte).
create or replace function public.entregas_empresa(p_desde_id bigint default 0) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); eid uuid;
begin
  if uid is null then raise exception 'sin sesión' using errcode = '28000'; end if;
  eid := public.mi_empresa_id();
  if eid is null then raise exception 'sin empresa' using errcode = 'P0001'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'viaje', x.viaje_id, 'parada', x.parada, 'ped', x.ped_id, 'estado', x.estado,
      'motivo', x.motivo, 'recibio', x.recibio, 'obs', x.obs, 'lat', x.lat, 'lng', x.lng, 'prec', x.precision_m, 'hora', x.hora,
      'foto', x.foto is not null, 'firma', x.firma is not null) order by x.id), '[]'::jsonb)
    from (select * from public.entregas where empresa_id = eid and id > coalesce(p_desde_id, 0)
          and recibido > now() - interval '60 days' order by id limit 1000) x);
end $$;

-- El ruteador pide la foto y la firma de una confirmación.
create or replace function public.entrega_adjuntos(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); x public.entregas;
begin
  if uid is null then raise exception 'sin sesión' using errcode = '28000'; end if;
  select * into x from public.entregas where id = p_id and empresa_id = public.mi_empresa_id();
  if not found then raise exception 'no encontrada' using errcode = 'P0001'; end if;
  return jsonb_build_object('foto', x.foto, 'firma', x.firma);
end $$;

revoke all on function public._codigo(int), public._km(double precision, double precision, double precision, double precision),
  public.registrar_posicion(text, double precision, double precision, int), public.posiciones_empresa(), public.recorrido_viaje(text), public.seguimiento(text)
  from public, anon, authenticated;
grant execute on function public.posiciones_empresa(), public.recorrido_viaje(text) to authenticated;
grant execute on function public.registrar_posicion(text, double precision, double precision, int), public.seguimiento(text) to anon, authenticated;
revoke all on function public.publicar_viaje(text, jsonb), public.viaje_chofer(text),
  public.registrar_entrega(text, int, text, text, text, text, text, text, double precision, double precision, int, timestamptz, text),
  public.entregas_empresa(bigint), public.entrega_adjuntos(bigint) from public, anon, authenticated;
grant execute on function public.publicar_viaje(text, jsonb), public.entregas_empresa(bigint), public.entrega_adjuntos(bigint) to authenticated;
grant execute on function public.viaje_chofer(text),
  public.registrar_entrega(text, int, text, text, text, text, text, text, double precision, double precision, int, timestamptz, text) to anon, authenticated;
