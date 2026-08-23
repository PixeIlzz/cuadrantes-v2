-- =====================================================================
--  057 · El NIF y el NSS de los dados de baja
-- =====================================================================
--  equipo_datos_legales() llevaba `and w.active`, así que a quien estaba
--  de baja no le devolvía NIF ni nº de Seguridad Social. Como esas dos
--  columnas no se pueden leer directamente desde el cliente (migración
--  42 las cerró y dejó esta RPC como única vía), el PDF y el CSV de esa
--  persona salían con los dos campos EN BLANCO.
--
--  Es decir: el dato estaba guardado, pero el documento legal que hay
--  obligación de poder entregar salía incompleto justo para quien ya no
--  trabaja allí — que es de quien más probablemente te lo pidan.
--
--  El filtro no protegía nada: la función ya comprueba is_manager, y un
--  gestor puede ver los datos legales de su propia gente esté de alta o
--  de baja. Venía de antes de que la baja blanda existiera de verdad.
--
--  Requiere la 42.
-- =====================================================================

create or replace function public.equipo_datos_legales(p_business_id uuid)
returns table (worker_id uuid, nif text, nss text)
language plpgsql
stable security definer
set search_path to 'public'
as $function$
begin
  if not public.is_manager(p_business_id) then
    raise exception 'Sin acceso';
  end if;

  -- Sin filtrar por active: el registro de jornada de una baja se conserva
  -- cuatro años y su PDF necesita estos dos campos.
  return query
    select w.id, w.nif, w.nss
      from public.workers w
     where w.business_id = p_business_id;
end;
$function$;

revoke execute on function public.equipo_datos_legales(uuid) from public, anon;
grant  execute on function public.equipo_datos_legales(uuid) to authenticated;


-- =====================================================================
--  COMPROBAR
-- =====================================================================
--  Tiene que devolver también los de baja (compara los dos números):
-- select count(*) from public.equipo_datos_legales('<business_id>');
-- select count(*) from public.workers where business_id = '<business_id>';
--
--  Y en la app: Registro de jornada → Bajas → Ver registro → PDF.
--  El bloque del trabajador debe traer NIF y Nº S.S. rellenos.
-- =====================================================================
