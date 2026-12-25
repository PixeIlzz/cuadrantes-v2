-- =====================================================================
--  060 · Turnos cerrados en el cuadrante
-- =====================================================================
--  Hay días (el viernes noche, por ejemplo) en que el local no abre. Sin
--  forma de decirlo, la columna quedaba vacía: parecía un cuadrante a
--  medio hacer, saltaba el aviso de mínimos y el fichaje daba por
--  prevista una jornada con el horario general del negocio.
--
--  "Cerrado" es una propiedad de la COLUMNA, no una asignación: va en
--  weeks.closed_days con los id de columna ('vie', 'vieN'...).
--
--  Regla: una columna cerrada nunca tiene asignaciones. Si chocaran,
--  gana la asignación, para no perder turnos.
--
--  ORDEN DE DESPLIEGUE: ejecutar esto ANTES de subir la v102. La app
--  nueva pide la columna closed_days y sin ella no carga el cuadrante.
--  La app anterior sigue funcionando con esta migración ya puesta.
--
--  Requiere la 56.
-- =====================================================================


-- ---------------------------------------------------------------------
--  1. La columna
-- ---------------------------------------------------------------------

alter table public.weeks
  add column if not exists closed_days text[] not null default '{}';


-- ---------------------------------------------------------------------
--  2. Guardar la semana
-- ---------------------------------------------------------------------
--  Cambia la firma, así que hay que borrar la de tres argumentos: si no,
--  quedarían dos y la llamada sería ambigua.
--
--  p_closed lleva default para que un navegador con la versión anterior en
--  caché siga guardando: null significa "deja los cerrados como estaban".

drop function if exists public.save_week(uuid, jsonb, jsonb);

create or replace function public.save_week(
  p_week_id uuid, p_cells jsonb, p_notes jsonb, p_closed text[] default null)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_biz uuid;
begin
  select business_id into v_biz from public.weeks where id = p_week_id;
  if v_biz is null then
    raise exception 'Semana no encontrada';
  end if;
  if not public.is_manager(v_biz) then
    raise exception 'Sin permiso para editar esta semana';
  end if;

  delete from public.assignments where week_id = p_week_id;

  insert into public.assignments (week_id, day_id, position_id, worker_id, is_all, sort_order)
  select p_week_id,
         x->>'day',
         x->>'role',
         nullif(x->>'worker','')::uuid,
         coalesce((x->>'all')::boolean, false),
         coalesce((x->>'ord')::int, 0)
    from jsonb_array_elements(coalesce(p_cells, '[]'::jsonb)) as x;

  -- Va después de insertar: una columna con gente no puede quedar cerrada
  update public.weeks as wk
     set notes = coalesce(p_notes, '{}'::jsonb),
         closed_days = coalesce((
           select array_agg(distinct c.d)
             from unnest(coalesce(p_closed, wk.closed_days)) as c(d)
            where c.d is not null
              and not exists (
                select 1 from public.assignments a
                 where a.week_id = p_week_id and a.day_id = c.d)
         ), '{}'::text[]),
         updated_at = now()
   where wk.id = p_week_id;
end;
$function$;

revoke execute on function public.save_week(uuid, jsonb, jsonb, text[]) from public, anon;
grant  execute on function public.save_week(uuid, jsonb, jsonb, text[]) to authenticated;


-- ---------------------------------------------------------------------
--  3. Copiar una semana copia también los cerrados
-- ---------------------------------------------------------------------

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
         closed_days = (select wk.closed_days from public.weeks wk where wk.id = p_from),
         updated_at = now()
   where id = p_to;
end;
$function$;

revoke execute on function public.copy_week(uuid, uuid) from public, anon;
grant  execute on function public.copy_week(uuid, uuid) to authenticated;


-- ---------------------------------------------------------------------
--  4. Un día cerrado no es jornada prevista
-- ---------------------------------------------------------------------
--  Sigue siendo interna (ver migración 41): no se expone al cliente.

CREATE OR REPLACE FUNCTION public.turno_previsto(p_business_id uuid, p_worker_id uuid, p_dia date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_cfg jsonb; v_dias jsonb; v_semana record; v_idx int;
  v_tramos jsonb := '[]'::jsonb; v_col jsonb; v_id text;
  v_base_id text;
  DIAS constant text[] := array['lun','mar','mie','jue','vie','sab','dom'];
begin
  -- De vacaciones ese día: no hay turno previsto, punto.
  if exists (
    select 1 from public.vacations v
     where v.worker_id = p_worker_id
       and p_dia between v.start_date and v.end_date
  ) then
    return '[]'::jsonb;
  end if;

  select config into v_cfg from public.businesses where id = p_business_id;
  v_dias := coalesce(v_cfg->'days', '[]'::jsonb);

  select w.id, w.start_date, coalesce(w.config_snapshot->'days', v_dias) as days,
         w.closed_days
    into v_semana
    from public.weeks w
   where w.business_id = p_business_id
     and w.status = 'published'
     and p_dia between w.start_date and (w.start_date + 6)
   order by w.start_date desc limit 1;

  if found then
    v_idx := (p_dia - v_semana.start_date);

    for v_col in
      select d
        from jsonb_array_elements(v_semana.days) d
       where exists (
         select 1 from public.assignments a
          where a.week_id = v_semana.id
            and a.day_id = (d->>'id')
            and (a.worker_id = p_worker_id or a.is_all = true)
       )
    loop
      v_id := v_col->>'id';
      if v_idx = (
        select ord - 1 from (
          select row_number() over () as ord, dd->>'id' as did
            from jsonb_array_elements(v_semana.days) dd
           where coalesce((dd->>'night')::boolean, false) = false
        ) base where base.did = regexp_replace(v_id, 'N$', '')
      ) then
        if coalesce(v_col->>'desde','') <> '' and coalesce(v_col->>'hasta','') <> '' then
          v_tramos := v_tramos || jsonb_build_array(
            jsonb_build_object('desde', v_col->>'desde', 'hasta', v_col->>'hasta'));
        end if;
      end if;
    end loop;

    /* Día cerrado: sin esto caería al horario general del negocio y
       contaría como jornada prevista. Solo si están cerradas TODAS las
       columnas del día; con una sola de las dos, todo sigue como antes. */
    if jsonb_array_length(v_tramos) = 0 then
      select base.did into v_base_id
        from (
          select t.dd->>'id' as did,
                 row_number() over (order by t.ord) - 1 as pos
            from jsonb_array_elements(v_semana.days) with ordinality as t(dd, ord)
           where coalesce((t.dd->>'night')::boolean, false) = false
        ) base
       where base.pos = v_idx;

      if v_base_id = any(v_semana.closed_days)
         and not exists (
           select 1 from jsonb_array_elements(v_semana.days) as n(dd)
            where n.dd->>'id' = v_base_id || 'N'
              and not ((n.dd->>'id') = any(v_semana.closed_days))
         ) then
        return '[]'::jsonb;
      end if;
    end if;
  end if;

  if jsonb_array_length(v_tramos) = 0 then
    v_tramos := coalesce(
      v_cfg->'fichaje'->'horarios'->DIAS[extract(isodow from p_dia)::int],
      '[]'::jsonb);
  end if;

  return v_tramos;
end;
$function$;

revoke execute on function public.turno_previsto(uuid, uuid, date) from public, anon, authenticated;


-- ---------------------------------------------------------------------
--  5. La exportación y el respaldo se llevan los cerrados
-- ---------------------------------------------------------------------
--  admin_exportar_negocio() no se toca: desde la 50 es solo un envoltorio
--  que llama a esta.

create or replace function public.exportar_negocio_datos(p_business_id uuid)
returns jsonb
language plpgsql
stable security definer
set search_path to 'public'
as $function$
declare v jsonb;
begin
  select jsonb_build_object(
    'exportado_en', now(),
    'version', 1,
    'negocio', (select to_jsonb(b) from public.businesses b where b.id = p_business_id),
    'cuentas', (select coalesce(jsonb_agg(jsonb_build_object(
                  'email', u.email, 'rol', m.role, 'alta', m.created_at)), '[]'::jsonb)
                  from public.memberships m
                  join auth.users u on u.id = m.profile_id
                 where m.business_id = p_business_id),
    'equipo', (select coalesce(jsonb_agg(jsonb_build_object(
                 'id', w.id, 'nombre', w.name, 'nombre_legal', w.full_name,
                 'nif', w.nif, 'nss', w.nss, 'turnos_semana', w.weekly_shifts,
                 'activo', w.active, 'orden', w.sort_order, 'alta', w.created_at)
                 order by w.sort_order), '[]'::jsonb)
                 from public.workers w where w.business_id = p_business_id),
    'semanas', (select coalesce(jsonb_agg(jsonb_build_object(
                  'inicio', wk.start_date, 'estado', wk.status,
                  'publicada', wk.publish_at, 'visibilidad', wk.visibility,
                  'notas', wk.notes, 'cerrados', wk.closed_days, 'config', wk.config_snapshot,
                  'asignaciones', (select coalesce(jsonb_agg(jsonb_build_object(
                      'dia', a.day_id, 'puesto', a.position_id,
                      'worker_id', a.worker_id, 'todos', a.is_all,
                      'orden', a.sort_order)), '[]'::jsonb)
                      from public.assignments a where a.week_id = wk.id))
                  order by wk.start_date), '[]'::jsonb)
                  from public.weeks wk where wk.business_id = p_business_id),
    'vacaciones', (select coalesce(jsonb_agg(to_jsonb(v2) order by v2.start_date), '[]'::jsonb)
                     from public.vacations v2 where v2.business_id = p_business_id),
    'solicitudes', (select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at), '[]'::jsonb)
                      from public.requests r where r.business_id = p_business_id),
    'avisos', (select coalesce(jsonb_agg(to_jsonb(an) order by an.created_at), '[]'::jsonb)
                 from public.announcements an where an.business_id = p_business_id),
    'tareas', (select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at), '[]'::jsonb)
                 from public.tasks t where t.business_id = p_business_id),
    -- Sin device_token: es la credencial de la tablet
    'kioscos', (select coalesce(jsonb_agg(jsonb_build_object(
                  'nombre', k.nombre, 'activo', k.activo,
                  'ips_permitidas', k.ips_permitidas, 'alta', k.created_at)), '[]'::jsonb)
                  from public.kioscos k where k.business_id = p_business_id),
    'fichajes', (select coalesce(jsonb_agg(to_jsonb(te) order by te.momento), '[]'::jsonb)
                   from public.time_entries te where te.business_id = p_business_id),
    'auditoria', (select coalesce(jsonb_agg(to_jsonb(ta) order by ta.momento), '[]'::jsonb)
                    from public.time_entry_audit ta where ta.business_id = p_business_id),
    'soporte', (select coalesce(jsonb_agg(jsonb_build_object(
                  'motivo', s.motivo, 'inicio', s.started_at,
                  'fin', coalesce(s.ended_at, s.expires_at)) order by s.started_at), '[]'::jsonb)
                  from public.soporte_sesiones s where s.business_id = p_business_id)
  ) into v;
  return v;
end;
$function$;

revoke execute on function public.exportar_negocio_datos(uuid) from public, anon, authenticated;


notify pgrst, 'reload schema';


-- =====================================================================
--  COMPROBAR
-- =====================================================================
--  1. Solo queda un save_week, el de cuatro argumentos:
-- select p.oid::regprocedure from pg_proc p where p.proname = 'save_week';
--
--  2. Permisos (authenticated: true en save_week y copy_week, false en
--     turno_previsto y exportar_negocio_datos; anon siempre false):
-- select f, has_function_privilege('anon', f, 'execute') as anon,
--        has_function_privilege('authenticated', f, 'execute') as auth
--   from unnest(array[
--     'public.save_week(uuid,jsonb,jsonb,text[])',
--     'public.copy_week(uuid,uuid)',
--     'public.turno_previsto(uuid,uuid,date)',
--     'public.exportar_negocio_datos(uuid)']) as f;
--
--  3. Después de cerrar una columna desde la app:
-- select start_date, closed_days from public.weeks
--  where closed_days <> '{}' order by start_date desc;
--
--  4. Que ninguna columna cerrada tiene gente (no debe devolver filas):
-- select wk.start_date, a.day_id
--   from public.weeks wk join public.assignments a on a.week_id = wk.id
--  where a.day_id = any(wk.closed_days);
--
--  5. Turno previsto de un día cerrado entero, en semana publicada (debe
--     dar []):
-- select public.turno_previsto('<business_id>', '<worker_id>', '<fecha>');
-- =====================================================================
