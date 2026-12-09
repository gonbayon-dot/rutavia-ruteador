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

create table if not exists public.viajes_chofer (
  token      text primary key,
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
  estado     text not null check (estado in ('Iniciado','Entregado','No entregado','Reprogramado')),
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
create index if not exists entregas_empresa_id on public.entregas(empresa_id, id);
create index if not exists entregas_viaje on public.entregas(empresa_id, viaje_id);

alter table public.viajes_chofer enable row level security;
alter table public.entregas      enable row level security;
-- Nadie lee ni escribe estas tablas directo: todo pasa por las funciones de abajo.
revoke all on public.viajes_chofer, public.entregas from anon, authenticated;

-- El ruteador publica (o vuelve a publicar) un viaje para el chofer. Devuelve el token del link.
create or replace function public.publicar_viaje(p_viaje_id text, p_datos jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); eid uuid; e public.empresas; tok text;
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
  if tok is null then
    tok := encode(extensions.gen_random_bytes(18), 'base64');
    tok := translate(tok, '+/=', '-_');
    insert into public.viajes_chofer(token, empresa_id, viaje_id, datos, creado_por) values (tok, eid, p_viaje_id, p_datos, uid);
  else
    update public.viajes_chofer set datos = p_datos, creado = now(), creado_por = uid, expira = now() + interval '7 days' where token = tok;
  end if;
  return tok;
end $$;

-- La app del chofer abre el viaje con el token. Devuelve el viaje y el último estado de cada parada (sin fotos).
create or replace function public.viaje_chofer(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.viajes_chofer; nom text;
begin
  select * into v from public.viajes_chofer where token = p_token;
  if not found then raise exception 'link inválido' using errcode = 'P0010'; end if;
  if v.expira < now() then raise exception 'link vencido' using errcode = 'P0011'; end if;
  select nombre into nom from public.empresas where id = v.empresa_id;
  return jsonb_build_object('empresa', nom, 'viaje', v.datos, 'expira', v.expira,
    'estados', (select coalesce(jsonb_agg(jsonb_build_object('parada', x.parada, 'estado', x.estado, 'motivo', x.motivo,
        'recibio', x.recibio, 'obs', x.obs, 'hora', x.hora, 'foto', x.foto is not null, 'firma', x.firma is not null) order by x.parada nulls first), '[]'::jsonb)
      from (select distinct on (parada) * from public.entregas where empresa_id = v.empresa_id and viaje_id = v.viaje_id order by parada, id desc) x));
end $$;

-- La app del chofer registra una entrega (o el inicio del viaje, con p_parada null y estado 'Iniciado').
create or replace function public.registrar_entrega(p_token text, p_parada int, p_estado text, p_motivo text, p_recibio text, p_obs text,
  p_foto text, p_firma text, p_lat double precision, p_lng double precision, p_precision int, p_hora timestamptz, p_clave text) returns bigint
language plpgsql security definer set search_path = public as $$
declare v public.viajes_chofer; n int; nid bigint; ped text;
begin
  select * into v from public.viajes_chofer where token = p_token;
  if not found then raise exception 'link inválido' using errcode = 'P0010'; end if;
  if v.expira < now() then raise exception 'link vencido' using errcode = 'P0011'; end if;
  if p_clave is null or char_length(p_clave) not between 8 and 80 then raise exception 'clave inválida' using errcode = '22023'; end if;
  select id into nid from public.entregas where clave = p_clave;
  if found then return nid; end if;  -- ya estaba registrada (reintento)
  if p_parada is null then
    if p_estado <> 'Iniciado' then raise exception 'estado inválido' using errcode = '22023'; end if;
  else
    if p_estado not in ('Entregado','No entregado','Reprogramado') then raise exception 'estado inválido' using errcode = '22023'; end if;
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
  return nid;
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

revoke all on function public.publicar_viaje(text, jsonb), public.viaje_chofer(text),
  public.registrar_entrega(text, int, text, text, text, text, text, text, double precision, double precision, int, timestamptz, text),
  public.entregas_empresa(bigint), public.entrega_adjuntos(bigint) from public, anon, authenticated;
grant execute on function public.publicar_viaje(text, jsonb), public.entregas_empresa(bigint), public.entrega_adjuntos(bigint) to authenticated;
grant execute on function public.viaje_chofer(text),
  public.registrar_entrega(text, int, text, text, text, text, text, text, double precision, double precision, int, timestamptz, text) to anon, authenticated;
