-- =====================================================================
--  056 · La baja saca de los cuadrantes que aún no han empezado
-- =====================================================================
--  La 055 dejó de borrar al trabajador, pero la baja se quedó a medias:
--  seguía colocado en las semanas ya montadas, y copiar una semana lo
--  reintroducía. Es decir, se podía seguir contando con alguien que ya
--  no trabaja aquí.
--
--  QUÉ SE TOCA Y QUÉ NO
--
--  Las semanas que YA EMPEZARON no se tocan: son el registro de lo que
--  se planificó y hay que poder mirarlo tal cual fue. Las que aún no han
--  empezado son plan, no historia, así que de ahí sí se le quita.
--
--  El corte es start_date >= hoy EN LA ZONA DEL NEGOCIO. Con la fecha del
--  servidor en UTC, entre las 00:00 y la 01:00 en Canarias se estaría
--  usando la de ayer y se borraría la semana en curso.
--
--  Requiere la 55.
-- =====================================================================


-- ---------------------------------------------------------------------
--  1. Dar de baja: una sola operación, no tres viajes desde el cliente
-- ---------------------------------------------------------------------
--  Va en SECURITY DEFINER y no como tres updates sueltos para que la baja
--  y el vaciado de cuadrantes no puedan quedarse a medias: o pasa todo o
--  no pasa nada.

create or replace function public.baja_trabajador(p_worker_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_biz uuid; v_tz text; v_hoy date;
  v_nombre text; v_semanas int; v_turnos int;
begin
  select w.business_id, w.name into v_biz, v_nombre
    from public.workers w where w.id = p_worker_id;
  if v_biz is null then
    return jsonb_build_object('ok', false, 'error', 'Ese trabajador ya no existe.');
  end if;

  if not public.is_manager(v_biz) then
    raise exception 'Sin acceso';
  end if;

  select coalesce(nullif(b.config->'fichaje'->>'tz',''), 'Atlantic/Canary')
    into v_tz from public.businesses b where b.id = v_biz;
  v_hoy := (now() at time zone v_tz)::date;

  update public.workers set active = false where id = p_worker_id;

  -- Cuántas semanas futuras le quedaban, para poder decírselo al gestor
  select count(distinct wk.id), count(*)
    into v_semanas, v_turnos
    from public.assignments a
    join public.weeks wk on wk.id = a.week_id
   where a.worker_id = p_worker_id
     and wk.business_id = v_biz
     and wk.start_date >= v_hoy;

  delete from public.assignments a
   using public.weeks wk
   where a.week_id = wk.id
     and a.worker_id = p_worker_id
     and wk.business_id = v_biz
     and wk.start_date >= v_hoy;

  return jsonb_build_object('ok', true, 'nombre', v_nombre,
                            'semanas', coalesce(v_semanas, 0),
                            'turnos', coalesce(v_turnos, 0));
end;
$function$;

revoke execute on function public.baja_trabajador(uuid) from public, anon;
grant  execute on function public.baja_trabajador(uuid) to authenticated;


-- ---------------------------------------------------------------------
--  2. Cuántos turnos futuros tiene, para avisar ANTES de dar de baja
-- ---------------------------------------------------------------------
--  El diálogo tiene que poder decir "y se le quitarán 4 turnos de 2
--  semanas" antes de que el gestor acepte, no después.

create or replace function public.worker_turnos_futuros(p_worker_id uuid)
returns jsonb
language plpgsql
stable security definer
set search_path to 'public'
as $function$
declare v_biz uuid; v_tz text; v_hoy date; v_semanas int; v_turnos int;
begin
  select w.business_id into v_biz from public.workers w where w.id = p_worker_id;
  if v_biz is null then
    return jsonb_build_object('ok', false, 'error', 'Ese trabajador ya no existe.');
  end if;

  if not public.is_manager(v_biz) then
    raise exception 'Sin acceso';
  end if;

  select coalesce(nullif(b.config->'fichaje'->>'tz',''), 'Atlantic/Canary')
    into v_tz from public.businesses b where b.id = v_biz;
  v_hoy := (now() at time zone v_tz)::date;

  select count(distinct wk.id), count(*)
    into v_semanas, v_turnos
    from public.assignments a
    join public.weeks wk on wk.id = a.week_id
   where a.worker_id = p_worker_id
     and wk.business_id = v_biz
     and wk.start_date >= v_hoy;

  return jsonb_build_object('ok', true,
                            'semanas', coalesce(v_semanas, 0),
                            'turnos', coalesce(v_turnos, 0));
end;
$function$;

revoke execute on function public.worker_turnos_futuros(uuid) from public, anon;
grant  execute on function public.worker_turnos_futuros(uuid) to authenticated;


-- ---------------------------------------------------------------------
--  3. Copiar una semana ya no arrastra a los que están de baja
-- ---------------------------------------------------------------------
--  Era la puerta por la que volvían: copias la semana pasada sobre la que
--  viene y quien se fue reaparece colocado.

create or replace function public.copy_week(p_from uuid, p_to uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_biz_from uuid; v_biz_to uuid;
begin
  select business_id into v_biz_from from public.weeks where id = p_from;
  select business_id into v_biz_to   from public.weeks where id = p_to;
  if v_biz_from is null or v_biz_to is null then raise exception 'Semana no encontrada'; end if;
  if v_biz_from <> v_biz_to then raise exception 'Semanas de negocios distintos'; end if;
  if not public.is_manager(v_biz_to) then raise exception 'Sin permiso'; end if;

  delete from public.assignments where week_id = p_to;

  -- is_all (TODOS) no lleva worker_id: esas filas se copian siempre
  insert into public.assignments (week_id, day_id, position_id, worker_id, is_all, sort_order)
  select p_to, a.day_id, a.position_id, a.worker_id, a.is_all, a.sort_order
    from public.assignments a
    left join public.workers w on w.id = a.worker_id
   where a.week_id = p_from
     and (a.worker_id is null or w.active = true);

  update public.weeks
     set notes = (select notes from public.weeks where id = p_from),
         updated_at = now()
   where id = p_to;
end;
$function$;

revoke execute on function public.copy_week(uuid, uuid) from public, anon;
grant  execute on function public.copy_week(uuid, uuid) to authenticated;


-- =====================================================================
--  COMPROBAR
-- =====================================================================
--  1. Turnos futuros de alguien antes de darle de baja:
-- select public.worker_turnos_futuros('<worker_id>');
--
--  2. Darle de baja y ver cuántos le quitó:
-- select public.baja_trabajador('<worker_id>');
--
--  3. Que las semanas YA EMPEZADAS lo conservan (debe devolver filas):
-- select wk.start_date, count(*)
--   from public.assignments a join public.weeks wk on wk.id = a.week_id
--  where a.worker_id = '<worker_id>' group by wk.start_date order by 1;
--
--  4. Que copiar no lo reintroduce: copia una semana vieja donde estuviera
--     sobre una futura y comprueba que no aparece.
-- =====================================================================
