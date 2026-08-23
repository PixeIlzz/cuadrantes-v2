-- =====================================================================
--  055 · El registro de jornada no se borra por accidente
-- =====================================================================
--  PROBLEMA QUE ARREGLA
--
--  La ✕ de la pestaña Equipo hacía un DELETE duro sobre workers, y
--  time_entries.worker_id tiene ON DELETE CASCADE. Es decir: dar de baja
--  a quien se va del bar destruía su registro de jornada entero, que hay
--  obligación de conservar CUATRO AÑOS y entregar a inspección.
--
--  Y el diálogo de confirmación solo avisaba de que desaparecería de los
--  cuadrantes. Nadie que pulsara ahí podía saber lo que estaba borrando.
--
--  Lo mismo por otra puerta: time_entries.profile_id apuntaba a profiles
--  con ON DELETE CASCADE, y profiles a auth.users igual. Borrar la cuenta
--  de alguien se llevaba sus fichajes por delante.
--
--  CÓMO SE ARREGLA
--
--  1. La baja pasa a ser workers.active = false (ya existía la columna y
--     listarEquipo() ya la filtraba: la baja blanda estaba a medio hacer).
--  2. Un trigger impide el DELETE de un trabajador que tenga fichajes.
--     La protección va AQUÍ y no solo en la interfaz: así no la puede
--     saltar ni un camino nuevo del código ni un descuido en el SQL Editor.
--  3. profile_id pasa a ON DELETE SET NULL. El vínculo legal del fichaje
--     es worker_id; profile_id solo dice con qué cuenta se fichó, y perder
--     ese dato no invalida el registro.
--
--  QUÉ SIGUE PUDIENDO BORRAR
--
--  Eliminar una empresa entera desde la consola, que ya pide el nombre a
--  mano y una segunda confirmación si hay fichajes (migración 48), y
--  borrar las demos (migración 53). Esas dos vías se eximen a propósito
--  con una marca de transacción: si no, el trigger las rompería.
--
--  Requiere la 48 y la 53.
-- =====================================================================


-- ---------------------------------------------------------------------
--  1. El trigger que protege el registro
-- ---------------------------------------------------------------------
--  Se exime cuando la transacción lleva la marca app.borrado_empresa, que
--  solo ponen admin_eliminar_negocio() y admin_borrar_demos(). Se pone con
--  is_local = true, así que muere con la transacción y no puede quedarse
--  encendida para la siguiente.

create or replace function public.trg_proteger_registro_jornada()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_n bigint;
begin
  -- Borrado de empresa o de demo: va por su propio camino, con sus avisos
  if coalesce(current_setting('app.borrado_empresa', true), '') = 'on' then
    return OLD;
  end if;

  select count(*) into v_n
    from public.time_entries te where te.worker_id = OLD.id;

  if v_n > 0 then
    raise exception using
      errcode = 'restrict_violation',
      message = 'No se puede eliminar a ' || OLD.name || ': tiene ' || v_n
             || ' fichajes.',
      hint    = 'Es registro de jornada y hay que conservarlo cuatro años. '
             || 'Dale de baja en vez de eliminarlo: deja de aparecer en '
             || 'cuadrantes y fichaje, pero su registro se conserva.';
  end if;

  return OLD;
end;
$function$;

revoke execute on function public.trg_proteger_registro_jornada() from public, anon, authenticated;

drop trigger if exists proteger_registro_jornada on public.workers;
create trigger proteger_registro_jornada
  before delete on public.workers
  for each row execute function public.trg_proteger_registro_jornada();


-- ---------------------------------------------------------------------
--  2. Borrar una cuenta ya no borra sus fichajes
-- ---------------------------------------------------------------------
--  De CASCADE a SET NULL. El fichaje se queda con su worker_id, que es lo
--  que lo ata a una persona en el PDF legal.

alter table public.time_entries
  drop constraint if exists time_entries_profile_id_fkey;

alter table public.time_entries
  add constraint time_entries_profile_id_fkey
  foreign key (profile_id) references public.profiles(id) on delete set null;


-- ---------------------------------------------------------------------
--  3. Eximir los dos borrados legítimos
-- ---------------------------------------------------------------------
--  Se reescriben enteras porque hay que meterles el set_config. El resto
--  del cuerpo es idéntico al de las migraciones 48 y 53.

create or replace function public.admin_eliminar_negocio(
  p_business_id uuid, p_confirmacion text, p_forzar boolean default false
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_nombre text; v_fichajes bigint;
begin
  if not coalesce((select p.es_admin from public.profiles p where p.id = auth.uid()), false) then
    raise exception 'Sin acceso';
  end if;

  select b.name into v_nombre from public.businesses b where b.id = p_business_id;
  if v_nombre is null then
    return jsonb_build_object('ok', false, 'error', 'Esa empresa ya no existe.');
  end if;

  if coalesce(trim(p_confirmacion), '') <> v_nombre then
    return jsonb_build_object('ok', false,
      'error', 'El nombre no coincide. Escribe exactamente: ' || v_nombre);
  end if;

  select count(*) into v_fichajes
    from public.time_entries t where t.business_id = p_business_id;

  if v_fichajes > 0 and not p_forzar then
    return jsonb_build_object('ok', false, 'fichajes', v_fichajes,
      'error', 'Esta empresa tiene ' || v_fichajes || ' fichajes. Son registro de '
            || 'jornada y hay que conservarlo cuatro años. Archívala en vez de '
            || 'borrarla, o confirma que quieres destruirlos.');
  end if;

  -- Aquí sí: el aviso ya se ha dado y el nombre se ha escrito a mano
  perform set_config('app.borrado_empresa', 'on', true);

  delete from public.businesses where id = p_business_id;

  return jsonb_build_object('ok', true, 'nombre', v_nombre, 'fichajes', v_fichajes);
end;
$function$;

revoke execute on function public.admin_eliminar_negocio(uuid, text, boolean) from public, anon;
grant  execute on function public.admin_eliminar_negocio(uuid, text, boolean) to authenticated;


create or replace function public.admin_borrar_demos()
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_n int; v_nombres text[];
begin
  if not coalesce((select p.es_admin from public.profiles p where p.id = auth.uid()), false) then
    raise exception 'Sin acceso';
  end if;

  select array_agg(b.name) into v_nombres
    from public.businesses b
   where coalesce((b.config->>'demo')::boolean, false);

  -- Son datos inventados: no hay registro de jornada real que conservar
  perform set_config('app.borrado_empresa', 'on', true);

  with borradas as (
    delete from public.businesses b
     where coalesce((b.config->>'demo')::boolean, false)
    returning 1
  )
  select count(*)::int into v_n from borradas;

  return jsonb_build_object('ok', true, 'borradas', v_n,
                            'nombres', coalesce(to_jsonb(v_nombres), '[]'::jsonb));
end;
$function$;

revoke execute on function public.admin_borrar_demos() from public, anon;
grant  execute on function public.admin_borrar_demos() to authenticated;


-- ---------------------------------------------------------------------
--  4. Cuántos fichajes tiene un trabajador, para poder avisar bien
-- ---------------------------------------------------------------------
--  No se puede contar desde el cliente: la RLS de time_entries está
--  condicionada a fichaje_activo(negocio) or soy_probador(), así que un
--  negocio con el fichaje apagado leería CERO y la interfaz ofrecería un
--  borrado que en realidad destruye años de registro. Por eso va en una
--  función SECURITY DEFINER, que cuenta al margen de ese interruptor.

create or replace function public.worker_registro_resumen(p_worker_id uuid)
returns jsonb
language plpgsql
stable security definer
set search_path to 'public'
as $function$
declare v_biz uuid; v_n bigint; v_primero timestamptz; v_ultimo timestamptz;
begin
  select w.business_id into v_biz from public.workers w where w.id = p_worker_id;
  if v_biz is null then
    return jsonb_build_object('ok', false, 'error', 'Ese trabajador ya no existe.');
  end if;

  if not public.is_manager(v_biz) then
    raise exception 'Sin acceso';
  end if;

  select count(*), min(te.momento), max(te.momento)
    into v_n, v_primero, v_ultimo
    from public.time_entries te where te.worker_id = p_worker_id;

  return jsonb_build_object('ok', true, 'fichajes', v_n,
                            'primero', v_primero, 'ultimo', v_ultimo);
end;
$function$;

revoke execute on function public.worker_registro_resumen(uuid) from public, anon;
grant  execute on function public.worker_registro_resumen(uuid) to authenticated;


-- =====================================================================
--  COMPROBAR
-- =====================================================================
--  1. El trigger está puesto:
-- select tgname from pg_trigger where tgrelid = 'public.workers'::regclass
--    and not tgisinternal;
--
--  2. Un trabajador con fichajes NO se puede borrar (debe dar error):
-- begin;
--   delete from public.workers where id = (
--     select te.worker_id from public.time_entries te limit 1);
-- rollback;
--
--  3. Uno sin fichajes sí (crea uno de prueba y bórralo):
-- begin;
--   insert into public.workers (business_id, name, weekly_shifts, sort_order)
--     values ((select id from public.businesses limit 1), 'ZZ prueba', 5, 99);
--   delete from public.workers where name = 'ZZ prueba';
-- rollback;
--
--  4. La clave ajena quedó en SET NULL:
-- select confdeltype from pg_constraint
--  where conname = 'time_entries_profile_id_fkey';   -- 'n' = set null
-- =====================================================================
