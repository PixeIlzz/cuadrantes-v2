// Acceso a datos del equipo (workers + vacations). Sin interfaz aquí.
import { sb } from '../supabase.js';
import { ctx } from '../auth.js';

/* Por defecto solo la gente de alta: es lo que quieren cuadrante, fichaje
   y "hoy". Con { incluirBajas: true } vienen también los dados de baja,
   que la pestaña Equipo necesita para poder reactivarlos y para llegar a
   su registro de jornada, que se conserva. */
export async function listarEquipo({ incluirBajas = false, conCargos = false } = {}) {
  const biz = ctx.business.id;

  let q = sb
    .from('workers')
    .select('id, name, weekly_shifts, sort_order, full_name, active')
    .eq('business_id', biz);
  if (!incluirBajas) q = q.eq('active', true);

  const { data: workers, error: e1 } = await q
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });
  if (e1) throw new Error('Equipo: ' + e1.message);

  /* NIF y nº de Seguridad Social van aparte: desde la migración 42 esas
     columnas están cerradas al cliente, porque la RLS es por fila y no
     limitaba columnas —cualquier empleado podía leerlas, y también el
     pin_hash—. La RPC comprueba is_manager, así que al empleado le llega
     un error que aquí se ignora y se queda sin esos campos. */
  const legales = {};
  const { data: dl } = await sb.rpc('equipo_datos_legales', { p_business_id: biz });
  for (const d of (dl || [])) legales[d.worker_id] = d;

  const { data: vacs, error: e2 } = await sb
    .from('vacations')
    .select('id, worker_id, start_date, end_date, note, source')
    .eq('business_id', biz)
    .order('start_date', { ascending: true });
  if (e2) throw new Error('Vacaciones: ' + e2.message);

  const porTrabajador = {};
  for (const v of vacs || []) {
    (porTrabajador[v.worker_id] ||= []).push(v);
  }
  /* Solo lo pide la pestaña Equipo: cuadrante, fichaje y "hoy" no usan el
     cargo y no tienen por qué pagar otra petición. */
  let cargos = {};
  if (conCargos) {
    try { cargos = await cargosEquipo(); } catch (_) { cargos = {}; }
  }

  return (workers || []).map((w) => ({
    ...w,
    nif: (legales[w.id] || {}).nif || null,
    nss: (legales[w.id] || {}).nss || null,
    cargo: (cargos[w.id] || {}).cargo || 'employee',
    tieneCuenta: (cargos[w.id] || {}).tiene_cuenta === true,
    vacs: porTrabajador[w.id] || [],
  }));
}

export async function crearTrabajador(name, weeklyShifts, sortOrder) {
  const { data, error } = await sb
    .from('workers')
    .insert({
      business_id: ctx.business.id,
      name,
      weekly_shifts: weeklyShifts,
      sort_order: sortOrder,
    })
    .select('id, name, weekly_shifts, sort_order')
    .single();
  if (error) throw new Error('No se pudo crear: ' + error.message);
  return { ...data, vacs: [] };
}

export async function actualizarTrabajador(id, campos) {
  const { error } = await sb.from('workers').update(campos).eq('id', id);
  if (error) throw new Error('No se pudo guardar: ' + error.message);
}

/* Reinicia el PIN del kiosco: lo BORRA para que el trabajador ponga otro.
   No se fija uno nuevo desde fuera, así nadie más llega a conocerlo.
   Levanta también el bloqueo por intentos fallidos (migración 48). */
export async function resetearPin(workerId) {
  const { error } = await sb.rpc('resetear_pin', { p_worker_id: workerId });
  if (error) throw new Error('No se pudo reiniciar el PIN: ' + error.message);
}

/* Cuántos fichajes tiene, y desde cuándo. Va por RPC y no por un count()
   desde aquí a propósito: la RLS de time_entries está condicionada al
   interruptor del fichaje, así que un negocio con el fichaje apagado
   leería CERO y creeríamos que no hay nada que conservar (migración 55). */
export async function resumenRegistro(workerId) {
  const { data, error } = await sb.rpc('worker_registro_resumen', { p_worker_id: workerId });
  if (error) throw new Error('No se pudo comprobar el registro: ' + error.message);
  if (data && data.ok === false) throw new Error(data.error || 'No se pudo comprobar el registro.');
  return data || { fichajes: 0 };
}

/* Cargo de cada trabajador (migración 58). Por RPC y no con un select a
   memberships desde aquí: esa tabla deja al gestor ver las membresías de
   todo el negocio, así que sin filtrar por profile_id devuelve una fila
   por empleado — la trampa que ya mordió una vez en el arranque. */
export async function cargosEquipo() {
  const { data, error } = await sb.rpc('equipo_cargos', { p_business_id: ctx.business.id });
  if (error) throw new Error('Cargos: ' + error.message);
  const porWorker = {};
  for (const c of (data || [])) porWorker[c.worker_id] = c;
  return porWorker;
}

export async function cambiarCargo(workerId, cargo) {
  const { data, error } = await sb.rpc('cambiar_cargo', {
    p_worker_id: workerId, p_cargo: cargo,
  });
  if (error) throw new Error('No se pudo cambiar el cargo: ' + error.message);
  if (data && data.ok === false) throw new Error(data.error || 'No se pudo cambiar el cargo.');
  return data;
}

/* Turnos que le quedan en semanas que aún no han empezado. Para poder
   avisar en el diálogo ANTES de dar de baja, no después. */
export async function turnosFuturos(workerId) {
  const { data, error } = await sb.rpc('worker_turnos_futuros', { p_worker_id: workerId });
  if (error) throw new Error('No se pudieron comprobar los turnos: ' + error.message);
  if (data && data.ok === false) throw new Error(data.error || 'No se pudieron comprobar los turnos.');
  return data || { semanas: 0, turnos: 0 };
}

/* La baja NO borra: deja de salir en cuadrantes, fichaje y "hoy", pero su
   registro de jornada se conserva —hay obligación de guardarlo cuatro
   años— y se sigue pudiendo exportar desde Registro de jornada.

   Va por RPC (migración 56) porque además de marcar active=false hay que
   sacarlo de las semanas que todavía no han empezado, y las dos cosas
   tienen que pasar juntas o no pasar. Las semanas ya empezadas no se
   tocan: son el registro de lo que se planificó. */
export async function darDeBajaTrabajador(id) {
  const { data, error } = await sb.rpc('baja_trabajador', { p_worker_id: id });
  if (error) throw new Error('No se pudo dar de baja: ' + error.message);
  if (data && data.ok === false) throw new Error(data.error || 'No se pudo dar de baja.');
  return data || { semanas: 0, turnos: 0 };
}

export async function reactivarTrabajador(id) {
  const { error } = await sb.from('workers').update({ active: true }).eq('id', id);
  if (error) throw new Error('No se pudo reactivar: ' + error.message);
}

/* Borrado de verdad. Solo para un alta equivocada: si tiene fichajes, el
   trigger de la migración 55 lo rechaza y aquí se traduce el error. */
export async function borrarTrabajador(id) {
  const { error } = await sb.from('workers').delete().eq('id', id);
  if (error) {
    if (/fichajes/i.test(error.message)) throw new Error(error.message);
    throw new Error('No se pudo eliminar: ' + error.message);
  }
}

export async function crearVacacion(workerId, desde, hasta, nota = null) {
  const { data, error } = await sb
    .from('vacations')
    .insert({
      business_id: ctx.business.id,
      worker_id: workerId,
      start_date: desde,
      end_date: hasta,
      note: nota,
      source: 'manager',
    })
    .select('id, worker_id, start_date, end_date, note, source')
    .single();
  if (error) throw new Error('No se pudo guardar el periodo: ' + error.message);
  return data;
}

export async function actualizarVacacion(id, campos) {
  const { error } = await sb.from('vacations').update(campos).eq('id', id);
  if (error) throw new Error('No se pudo guardar el periodo: ' + error.message);
}

export async function borrarVacacion(id) {
  const { error } = await sb.from('vacations').delete().eq('id', id);
  if (error) throw new Error('No se pudo quitar el periodo: ' + error.message);
}
