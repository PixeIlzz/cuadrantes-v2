-- =====================================================================
--  058 · Cargo de encargado: supervisar sin poder tocar nada
-- =====================================================================
--  Un tercer cargo entre gestor y empleado. El encargado sigue siendo un
--  trabajador normal —ficha, tiene su registro, sus turnos y sus
--  solicitudes— y además ve el estado del equipo y sus fichajes, en
--  SOLO LECTURA, para saber quién está trabajando y con qué horas.
--
--  DECISIÓN CLAVE: is_manager() NO se toca.
--
--  Esa función es la que usan 15 políticas de RLS, casi todas de
--  escritura. Si el encargado entrase por ahí, tendría permiso para
--  modificar cuadrantes, equipo, ajustes y fichajes. Se crea un
--  predicado aparte y se ensanchan SOLO las políticas de SELECT que
--  necesita. Lo que escribe sigue siendo cosa del gestor.
--
--  QUÉ NO VE
--
--  NIF y nº de Seguridad Social. equipo_datos_legales() sigue exigiendo
--  is_manager, así que al encargado le llega vacío y no puede sacar el
--  PDF ni el CSV legales. Para supervisar no le hacen falta, y son datos
--  personales de sus compañeros.
--
--  Tampoco: Equipo, Ajustes, Solicitudes, Programadas ni Tareas. Los
--  cuadrantes publicados los ve por la vista de empleado, que ya es de
--  solo lectura y pinta la rejilla entera.
--
--  Requiere la 47.
-- =====================================================================


-- ---------------------------------------------------------------------
--  1. El cargo nuevo
-- ---------------------------------------------------------------------

alter table public.memberships drop constraint if exists memberships_role_check;
alter table public.memberships add constraint memberships_role_check
  check (role = any (array['manager'::text, 'encargado'::text, 'employee'::text]));

comment on column public.memberships.role is
  'manager = dueño del negocio · encargado = supervisa en solo lectura · employee = trabajador';


-- ---------------------------------------------------------------------
--  2. Predicados
-- ---------------------------------------------------------------------
--  is_encargado() es EXACTAMENTE el cargo, no "manager o encargado": se
--  usa en políticas nuevas que se suman a las que ya hay, y si incluyera
--  al gestor duplicaría permisos que ya tiene por otra vía.

create or replace function public.is_encargado(biz uuid)
returns boolean
language sql
stable security definer
set search_path to 'public'
as $function$
  select exists (
    select 1 from public.memberships m
      join public.businesses b on b.id = m.business_id
     where m.business_id = biz
       and m.profile_id = auth.uid()
       and m.role = 'encargado'
       and b.activo
  );
$function$;

revoke execute on function public.is_encargado(uuid) from public, anon;
grant  execute on function public.is_encargado(uuid) to authenticated;


--  Para las funciones que antes exigían is_manager y ahora valen para los dos
create or replace function public.puede_supervisar(biz uuid)
returns boolean
language sql
stable security definer
set search_path to 'public'
as $function$
  select public.is_manager(biz) or public.is_encargado(biz);
$function$;

revoke execute on function public.puede_supervisar(uuid) from public, anon;
grant  execute on function public.puede_supervisar(uuid) to authenticated;


-- ---------------------------------------------------------------------
--  3. Lectura: políticas que SE SUMAN a las que ya existen
-- ---------------------------------------------------------------------
--  Son PERMISSIVE, así que se acumulan con las del empleado y las del
--  gestor. Ninguna política existente se modifica.

--  Semanas publicadas, sin el límite de fecha que tiene el empleado: el
--  encargado puede mirar atrás.
drop policy if exists "semanas: el encargado ve las publicadas" on public.weeks;
create policy "semanas: el encargado ve las publicadas"
  on public.weeks for select
  using (
    public.is_encargado(business_id)
    and visibility <> 'hidden'
    and (visibility = 'shown' or (publish_at is not null and publish_at <= now()))
  );

drop policy if exists "asignaciones: las del encargado" on public.assignments;
create policy "asignaciones: las del encargado"
  on public.assignments for select
  using (exists (
    select 1 from public.weeks w
     where w.id = assignments.week_id
       and public.is_encargado(w.business_id)
       and w.visibility <> 'hidden'
       and (w.visibility = 'shown'
            or (w.publish_at is not null and w.publish_at <= now()))
  ));

--  Fichajes de todo el equipo. Sujeto al mismo interruptor que el resto:
--  si el negocio tiene el fichaje apagado, no hay nada que ver.
drop policy if exists "fich: el encargado ve los del negocio" on public.time_entries;
create policy "fich: el encargado ve los del negocio"
  on public.time_entries for select
  using (
    (public.fichaje_activo(business_id) or public.soy_probador())
    and public.is_encargado(business_id)
  );

--  Vacaciones: hacen falta para saber quién libra hoy
drop policy if exists "vacaciones: las ve el encargado" on public.vacations;
create policy "vacaciones: las ve el encargado"
  on public.vacations for select
  using (public.is_encargado(business_id));


-- ---------------------------------------------------------------------
--  4. Las dos funciones de lectura que exigían ser gestor
-- ---------------------------------------------------------------------
--  Se reescriben enteras porque en Postgres no se puede parchear solo la
--  guarda. El cuerpo es idéntico al que había; lo único que cambia es la
--  línea del permiso.

create or replace function public.jornada_hoy(p_business_id uuid)
returns table(worker_id uuid, name text, dentro boolean,
              desde timestamp with time zone, seg_hoy numeric, tramos jsonb)
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_tz text; v_hoy date;
begin
  -- Antes: is_manager. El encargado necesita ver quién está trabajando.
  if not public.puede_supervisar(p_business_id) then
    raise exception 'Sin acceso';
  end if;

  select coalesce(nullif(config->'fichaje'->>'tz',''), 'Atlantic/Canary')
    into v_tz from public.businesses where id = p_business_id;
  v_hoy := (now() at time zone v_tz)::date;

  return query
  with ult as (
    select distinct on (te.worker_id) te.worker_id, te.tipo, te.momento
      from public.time_entries te
     where te.business_id = p_business_id
     order by te.worker_id, te.momento desc
  ),
  pares as (
    select te.worker_id, te.tipo, te.momento,
           lead(te.momento) over (partition by te.worker_id order by te.momento) as sig,
           lead(te.tipo)    over (partition by te.worker_id order by te.momento) as sig_tipo
      from public.time_entries te
     where te.business_id = p_business_id
  ),
  sesiones as (
    select p.worker_id,
           extract(epoch from (
             coalesce(case when p.sig_tipo = 'salida' then p.sig end, now()) - p.momento
           )) as seg
      from pares p
     where p.tipo = 'entrada'
       and (p.momento at time zone v_tz)::date = v_hoy
  )
  select w.id, w.name,
         coalesce(u.tipo = 'entrada', false),
         case when u.tipo = 'entrada' then u.momento end,
         coalesce((select sum(s.seg) from sesiones s where s.worker_id = w.id), 0)::numeric,
         public.turno_previsto(p_business_id, w.id, v_hoy)
    from public.workers w
    left join ult u on u.worker_id = w.id
   where w.business_id = p_business_id and w.active = true
   order by w.sort_order, w.name;
end;
$function$;

revoke execute on function public.jornada_hoy(uuid) from public, anon;
grant  execute on function public.jornada_hoy(uuid) to authenticated;


create or replace function public.registro_arbol(
  p_worker_id uuid,
  p_desde     date,
  p_hasta     date
)
returns table (dia date, tramos jsonb, items jsonb)
language plpgsql
stable security definer
set search_path to 'public'
as $function$
declare v_biz uuid;
begin
  select w.business_id into v_biz from public.workers w where w.id = p_worker_id;
  if v_biz is null then raise exception 'Trabajador no válido'; end if;

  -- El propio trabajador, un gestor, o ahora también un encargado
  if not (
    exists (select 1 from public.workers w
             where w.id = p_worker_id and w.profile_id = auth.uid())
    or public.puede_supervisar(v_biz)
  ) then
    raise exception 'Sin acceso';
  end if;

  return query
  with base as (
    select te.id       as te_id,
           te.tipo     as te_tipo,
           te.momento  as te_momento,
           te.estimado as te_estimado,
           te.origen   as te_origen,
           te.nota     as te_nota,
           public.dia_laboral(v_biz, p_worker_id, te.momento) as d
      from public.time_entries te
     where te.worker_id = p_worker_id
       and te.momento >= (p_desde - 1)::timestamp
       and te.momento <  (p_hasta + 2)::timestamp
  ),
  agrupado as (
    select b.d,
           jsonb_agg(
             jsonb_build_object(
               'id',       b.te_id,
               'tipo',     b.te_tipo,
               'momento',  b.te_momento,
               'estimado', b.te_estimado,
               'origen',   b.te_origen,
               'nota',     b.te_nota
             ) order by b.te_momento
           ) as lista
      from base b
     where b.d between p_desde and p_hasta
     group by b.d
  )
  select a.d,
         public.turno_previsto(v_biz, p_worker_id, a.d),
         a.lista
    from agrupado a
   order by a.d;
end;
$function$;

revoke execute on function public.registro_arbol(uuid, date, date) from public, anon;
grant  execute on function public.registro_arbol(uuid, date, date) to authenticated;


-- ---------------------------------------------------------------------
--  5. Qué cargo tiene cada uno, para pintarlo en Equipo
-- ---------------------------------------------------------------------
--  Va por RPC y no por un select a memberships desde el cliente porque
--  ese select es justo la trampa que ya mordió una vez: la política deja
--  al gestor ver las membresías de TODO su negocio, así que sin filtrar
--  por profile_id devuelve una fila por empleado.

create or replace function public.equipo_cargos(p_business_id uuid)
returns table (worker_id uuid, cargo text, tiene_cuenta boolean)
language plpgsql
stable security definer
set search_path to 'public'
as $function$
begin
  if not public.is_manager(p_business_id) then
    raise exception 'Sin acceso';
  end if;

  return query
    select w.id,
           coalesce(m.role, 'employee'),
           (w.profile_id is not null)
      from public.workers w
      left join public.memberships m
        on m.profile_id = w.profile_id
       and m.business_id = p_business_id
     where w.business_id = p_business_id;
end;
$function$;

revoke execute on function public.equipo_cargos(uuid) from public, anon;
grant  execute on function public.equipo_cargos(uuid) to authenticated;


-- ---------------------------------------------------------------------
--  6. Cambiar el cargo
-- ---------------------------------------------------------------------
--  Tres cerrojos, y los tres importan:
--
--   · Solo el gestor.
--   · No puedes cambiarte el cargo a ti mismo. Sin esto, un gestor se
--     degrada a encargado y deja el negocio sin nadie que pueda tocar
--     nada: no habría forma de volver atrás desde la app.
--   · Nunca se queda el negocio sin gestores. Redundante con lo anterior,
--     pero es la clase de cosa que no conviene dejar solo a un cerrojo.
--
--  Y el trabajador necesita cuenta: el cargo vive en memberships, que
--  cuelga de un perfil. Quien ficha sin app no tiene ninguna.

create or replace function public.cambiar_cargo(p_worker_id uuid, p_cargo text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_biz uuid; v_perfil uuid; v_nombre text; v_actual text; v_gestores int;
begin
  if p_cargo not in ('manager', 'encargado', 'employee') then
    return jsonb_build_object('ok', false, 'error', 'Cargo no válido.');
  end if;

  select w.business_id, w.profile_id, w.name
    into v_biz, v_perfil, v_nombre
    from public.workers w where w.id = p_worker_id;
  if v_biz is null then
    return jsonb_build_object('ok', false, 'error', 'Ese trabajador ya no existe.');
  end if;

  if not public.is_manager(v_biz) then
    raise exception 'Sin acceso';
  end if;

  if v_perfil is null then
    return jsonb_build_object('ok', false, 'sin_cuenta', true,
      'error', v_nombre || ' todavía no tiene cuenta en la app. Genérale un '
            || 'código de acceso desde 🔑 Acceso y, cuando se registre, podrás '
            || 'darle un cargo.');
  end if;

  if v_perfil = auth.uid() then
    return jsonb_build_object('ok', false,
      'error', 'No puedes cambiarte el cargo a ti mismo. Si te quitas el de '
            || 'gestor te quedas sin poder administrar el negocio.');
  end if;

  select m.role into v_actual from public.memberships m
   where m.business_id = v_biz and m.profile_id = v_perfil;
  if v_actual is null then
    return jsonb_build_object('ok', false,
      'error', v_nombre || ' no pertenece a este negocio.');
  end if;

  if v_actual = 'manager' and p_cargo <> 'manager' then
    select count(*) into v_gestores from public.memberships m
     where m.business_id = v_biz and m.role = 'manager';
    if v_gestores <= 1 then
      return jsonb_build_object('ok', false,
        'error', 'Es el único gestor del negocio. Nombra antes a otro gestor.');
    end if;
  end if;

  update public.memberships
     set role = p_cargo
   where business_id = v_biz and profile_id = v_perfil;

  return jsonb_build_object('ok', true, 'nombre', v_nombre,
                            'antes', v_actual, 'ahora', p_cargo);
end;
$function$;

revoke execute on function public.cambiar_cargo(uuid, text) from public, anon;
grant  execute on function public.cambiar_cargo(uuid, text) to authenticated;


-- =====================================================================
--  COMPROBAR
-- =====================================================================
--  1. El cargo se acepta:
-- select public.cambiar_cargo('<worker_id>', 'encargado');
--
--  2. No puedes degradarte a ti mismo (debe devolver ok:false):
-- select public.cambiar_cargo('<tu_propio_worker_id>', 'employee');
--
--  3. Entrando como el encargado, esto tiene que FUNCIONAR:
-- select * from public.jornada_hoy('<business_id>');
--
--  4. Y esto tiene que FALLAR con "Sin acceso" (NIF y NSS):
-- select * from public.equipo_datos_legales('<business_id>');
--
--  5. Y esto no debe devolver ninguna fila (no escribe):
-- update public.workers set name = 'X' where business_id = '<business_id>';
-- =====================================================================
