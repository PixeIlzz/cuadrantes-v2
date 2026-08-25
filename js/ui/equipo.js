// Pestaña Equipo: interfaz calcada a la v1, datos contra Supabase.
import { toast } from './toast.js';
import {
  listarEquipo, crearTrabajador, actualizarTrabajador, borrarTrabajador,
  crearVacacion, actualizarVacacion, borrarVacacion, resetearPin,
  darDeBajaTrabajador, reactivarTrabajador, resumenRegistro, turnosFuturos,
  cambiarCargo,
} from '../data/equipo.js';
import { generarCodigo, codigoVivo } from '../data/invitaciones.js';
import { confirmar, pedirDatos } from './confirmar.js';
import { ctx } from '../auth.js';

/* Los tres cargos (migración 58). El valor es el de memberships.role. */
const CARGOS = {
  manager:   'Gestor',
  encargado: 'Encargado',
  employee:  'Empleado',
};

/* Qué cambia de verdad al mover a alguien de cargo. Se enseña ANTES de
   aplicarlo: dar permisos por error es de lo más difícil de detectar
   después, porque nada falla — simplemente alguien ve de más. */
function avisoCargo(nombre, cargo) {
  if (cargo === 'manager') {
    return 'Vas a hacer a ' + nombre + ' GESTOR del negocio.\n\n'
      + 'Podrá hacer exactamente lo mismo que tú: crear y publicar cuadrantes, '
      + 'dar de alta y de baja al equipo, corregir fichajes, ver el NIF y el nº de '
      + 'la Seguridad Social de todos, exportar los PDF legales y cambiar los '
      + 'ajustes del negocio.\n\n'
      + 'También podrá cambiarle el cargo a otros. Es el permiso más alto que '
      + 'hay: dáselo solo a quien lleve el negocio contigo.';
  }
  if (cargo === 'encargado') {
    /* Si el negocio tiene el fichaje apagado, la pantalla de fichajes no
       le aparecerá: está condicionada al mismo interruptor que al resto.
       Sin este aviso el cargo parece que "no hace nada". */
    const sinFichaje = !ctx.fichajeActivo;
    return 'Vas a hacer a ' + nombre + ' ENCARGADO.\n\n'
      + 'Sigue siendo un trabajador normal: ficha, tiene su registro, sus turnos '
      + 'y sus solicitudes igual que ahora.\n\n'
      + 'Además tendrá el panel de Hoy completo —quién trabaja, quién libra, quién '
      + 'está de vacaciones, cobertura de turnos— y podrá poner tareas y publicar '
      + 'avisos en el tablón.\n\n'
      + 'Y podrá VER, sin cambiar nada, las horas y el registro de fichajes de '
      + 'todo el equipo.\n\n'
      + 'NO podrá tocar cuadrantes, ni el equipo, ni los ajustes, ni corregir '
      + 'fichajes, ni resolver solicitudes. Tampoco verá el NIF ni el nº de la '
      + 'Seguridad Social de nadie, ni podrá exportar los PDF legales.'
      + (sinFichaje
          ? '\n\n⚠ Este negocio tiene el registro de jornada APAGADO, así que de '
            + 'momento no verá la pantalla de fichajes. El resto sí. Se enciende '
            + 'en Ajustes → Registro de jornada.'
          : '');
  }
  return 'Vas a dejar a ' + nombre + ' como EMPLEADO.\n\n'
    + 'Pierde el acceso al estado del equipo y a los fichajes de sus compañeros. '
    + 'Solo verá lo suyo: sus turnos, su registro y sus solicitudes.\n\n'
    + 'No se borra nada: sus fichajes y su historial siguen intactos.';
}

let equipo = [];      // caché en memoria de la última carga (solo de alta)
let bajas = [];       // dados de baja: su registro de jornada se conserva
let cargado = false;
let bajasAbierto = false;

const $ = (id) => document.getElementById(id);

export function initEquipo() {
  $('btn-add').addEventListener('click', alta);
  $('new-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') alta(); });
  $('new-hours').addEventListener('keydown', (e) => { if (e.key === 'Enter') alta(); });
}

/* Se llama cada vez que se abre la pestaña: recarga de la base de datos
   (así ves lo último aunque hayas editado desde otro dispositivo). */
export async function abrirEquipo() {
  const list = $('worker-list');
  if (!cargado) list.innerHTML = '<span class="empty-note">Cargando equipo…</span>';
  try {
    const todos = await listarEquipo({ incluirBajas: true, conCargos: true });
    equipo = todos.filter((w) => w.active !== false);
    bajas  = todos.filter((w) => w.active === false);
    cargado = true;
    render();
  } catch (err) {
    list.innerHTML = '';
    toast(err.message);
  }
}

async function alta() {
  const nameIn = $('new-name');
  const hoursIn = $('new-hours');
  const name = nameIn.value.trim();
  const shifts = parseInt(hoursIn.value, 10);
  if (!name) { toast('Escribe un nombre'); return; }
  if (!(shifts >= 1 && shifts <= 20)) { toast('Turnos entre 1 y 20'); return; }
  try {
    const nuevo = await crearTrabajador(name, shifts, equipo.length);
    equipo.push(nuevo);
    nameIn.value = ''; hoursIn.value = '';
    nameIn.focus();
    render();
  } catch (err) { toast(err.message); }
}

function render() {
  const list = $('worker-list');
  list.innerHTML = '';
  if (equipo.length === 0) {
    list.innerHTML = '<span class="empty-note">Sin trabajadores todavía. Añade el primero arriba.</span>';
  } else {
    for (const w of equipo) list.append(...filaTrabajador(w));
  }
  if (bajas.length > 0) list.appendChild(seccionBajas());
}

/* Bajas: plegado, porque es consulta ocasional y no puede estorbar a la
   lista de todos los días. Se conservan porque su registro de jornada hay
   que guardarlo cuatro años; se exporta desde Registro de jornada. */
function seccionBajas() {
  const caja = document.createElement('div');
  caja.className = 'bajas-caja';

  const cab = document.createElement('button');
  cab.type = 'button';
  cab.className = 'bajas-cab';
  const pintaCab = () => {
    cab.textContent = (bajasAbierto ? '▾ ' : '▸ ') + 'Bajas (' + bajas.length + ')';
    cab.setAttribute('aria-expanded', bajasAbierto ? 'true' : 'false');
  };
  pintaCab();

  const cuerpo = document.createElement('div');
  cuerpo.className = 'bajas-cuerpo';
  cuerpo.hidden = !bajasAbierto;

  const nota = document.createElement('div');
  nota.className = 'h-label';
  nota.textContent = 'No salen en cuadrantes ni en fichaje. Su registro de jornada '
                   + 'se conserva y se exporta desde Registro de jornada.';
  cuerpo.appendChild(nota);

  for (const w of bajas) cuerpo.appendChild(filaBaja(w));

  cab.addEventListener('click', () => {
    bajasAbierto = !bajasAbierto;
    cuerpo.hidden = !bajasAbierto;
    pintaCab();
  });

  caja.append(cab, cuerpo);
  return caja;
}

function filaBaja(w) {
  const row = document.createElement('div');
  row.className = 'baja-row';

  const nom = document.createElement('span');
  nom.className = 'baja-nombre';
  nom.textContent = w.name;
  if (w.full_name) nom.title = w.full_name;

  /* Datos personales también aquí: lo normal es descubrir que a alguien le
     faltaba el NIF cuando ya se ha ido y hace falta su PDF. Sin esto habría
     que reactivarlo, rellenarlo y volver a darle de baja. */
  const datosBtn = document.createElement('button');
  datosBtn.type = 'button';
  datosBtn.className = 'btn small';
  const pintaDatosBaja = () => {
    const completo = !!(w.full_name && w.nif);
    datosBtn.textContent = completo ? 'Datos ✓' : 'Datos';
    datosBtn.classList.toggle('ok', completo);
    datosBtn.title = completo
      ? (w.full_name + ' · ' + w.nif)
      : 'Faltan datos legales: el PDF de su registro saldría incompleto';
  };
  pintaDatosBaja();
  datosBtn.addEventListener('click', async () => {
    const r = await pedirDatos('Datos personales de ' + w.name, [
      {
        clave: 'full_name', etiqueta: 'Nombre y apellidos', valor: w.full_name || '',
        placeholder: 'María López García', maxLength: 80,
        nota: 'Como figura en el contrato. Es el nombre que sale en el PDF y el CSV.',
      },
      {
        clave: 'nif', etiqueta: 'NIF o NIE', valor: w.nif || '',
        placeholder: '00000000A', maxLength: 12, transformar: (x) => x.toUpperCase(),
      },
      {
        clave: 'nss', etiqueta: 'Nº Seguridad Social', valor: w.nss || '',
        placeholder: '281234567840', maxLength: 15,
        nota: 'Opcional. Número de afiliación del trabajador.',
      },
    ], { nota: 'Está de baja. Sus datos se conservan para poder emitir su registro de jornada.' });
    if (r === null) return;
    try {
      await actualizarTrabajador(w.id, {
        full_name: r.full_name || null, nif: r.nif || null, nss: r.nss || null,
      });
      w.full_name = r.full_name; w.nif = r.nif; w.nss = r.nss;
      pintaDatosBaja();
      toast('Datos guardados');
    } catch (err) { toast(err.message); }
  });

  const alta = document.createElement('button');
  alta.type = 'button';
  alta.className = 'btn small';
  alta.textContent = 'Reactivar';
  alta.addEventListener('click', async () => {
    try {
      await reactivarTrabajador(w.id);
      bajas = bajas.filter((x) => x.id !== w.id);
      equipo.push({ ...w, active: true });
      equipo.sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
      render();
      toast(w.name + ' vuelve a estar de alta');
    } catch (err) { toast(err.message); }
  });

  /* Eliminar del todo solo si no tiene ni un fichaje. Si tiene, el trigger
     de la migración 55 lo rechaza igualmente: esto solo evita ofrecer un
     botón que va a fallar. */
  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'del'; del.textContent = '✕';
  del.title = 'Eliminar definitivamente (solo si no tiene fichajes)';
  del.addEventListener('click', () => eliminarDelTodo(w));

  row.append(nom, datosBtn, alta, del);
  return row;
}

async function eliminarDelTodo(w) {
  let resumen;
  try { resumen = await resumenRegistro(w.id); }
  catch (err) { toast(err.message); return; }

  if (resumen.fichajes > 0) {
    await confirmar(
      w.name + ' tiene ' + resumen.fichajes + ' fichajes registrados' + periodo(resumen)
      + '. No se pueden eliminar: son registro de jornada y hay obligación de '
      + 'conservarlo cuatro años. Se queda de baja, que es lo correcto.',
      { textoOk: 'Entendido', soloAceptar: true });
    return;
  }

  const ok = await confirmar(
    w.name + ' no tiene ningún fichaje registrado, así que no hay nada que '
    + 'conservar. Se eliminará por completo, junto con sus vacaciones y su '
    + 'sitio en los cuadrantes. ¿Seguro?',
    { textoOk: 'Eliminar', peligro: true });
  if (!ok) return;

  try {
    await borrarTrabajador(w.id);
    bajas = bajas.filter((x) => x.id !== w.id);
    render();
    toast(w.name + ' eliminado');
  } catch (err) { toast(err.message); }
}

function periodo(r) {
  if (!r.primero) return '';
  const f = (s) => new Date(s).toLocaleDateString('es-ES');
  return r.ultimo && r.ultimo !== r.primero
    ? ' (del ' + f(r.primero) + ' al ' + f(r.ultimo) + ')'
    : ' (' + f(r.primero) + ')';
}

function filaTrabajador(w) {
  const row = document.createElement('div');
  row.className = 'worker-row';

  // Nombre editable en línea
  const nameIn = document.createElement('input');
  nameIn.type = 'text'; nameIn.value = w.name; nameIn.maxLength = 30;
  nameIn.title = 'Nombre corto: el que se ve en el cuadrante. El nombre legal va en Datos personales.';
  nameIn.addEventListener('change', async () => {
    const v = nameIn.value.trim();
    if (!v) { nameIn.value = w.name; return; }
    try { await actualizarTrabajador(w.id, { name: v }); w.name = v; }
    catch (err) { nameIn.value = w.name; toast(err.message); }
  });

  // Turnos semanales
  const hoursIn = document.createElement('input');
  hoursIn.type = 'number'; hoursIn.min = 1; hoursIn.max = 20; hoursIn.value = w.weekly_shifts;
  hoursIn.addEventListener('change', async () => {
    const v = parseInt(hoursIn.value, 10);
    if (!(v >= 1 && v <= 20)) { hoursIn.value = w.weekly_shifts; return; }
    try { await actualizarTrabajador(w.id, { weekly_shifts: v }); w.weekly_shifts = v; }
    catch (err) { hoursIn.value = w.weekly_shifts; toast(err.message); }
  });

  const lbl = document.createElement('span');
  lbl.className = 'h-label'; lbl.textContent = 'turnos/sem';

  // Datos personales (para el registro legal) — botón que abre un diálogo
  const datosBtn = document.createElement('button');
  datosBtn.type = 'button'; datosBtn.className = 'btn small';
  const pintaDatos = () => {
    const completo = !!(w.full_name && w.nif);
    datosBtn.textContent = completo ? 'Datos personales ✓' : 'Datos personales';
    datosBtn.classList.toggle('ok', completo);
    datosBtn.title = completo
      ? (w.full_name + ' · ' + w.nif)
      : 'Nombre completo y NIF: salen en el PDF y el CSV del registro de jornada';
  };
  pintaDatos();
  datosBtn.addEventListener('click', async () => {
    const r = await pedirDatos('Datos personales de ' + w.name, [
      {
        clave: 'full_name', etiqueta: 'Nombre y apellidos', valor: w.full_name || '',
        placeholder: 'María López García', maxLength: 80,
        nota: 'Como figura en el contrato. Es el nombre que sale en el PDF y el CSV.',
      },
      {
        clave: 'nif', etiqueta: 'NIF o NIE', valor: w.nif || '',
        placeholder: '00000000A', maxLength: 12, transformar: (x) => x.toUpperCase(),
      },
      {
        clave: 'nss', etiqueta: 'Nº Seguridad Social', valor: w.nss || '',
        placeholder: '281234567840', maxLength: 15,
        nota: 'Opcional. Número de afiliación del trabajador.',
      },
    ], { nota: 'El nombre del cuadrante (' + w.name + ') no cambia: sigue siendo el corto.' });
    if (r === null) return;
    try {
      await actualizarTrabajador(w.id, {
        full_name: r.full_name || null, nif: r.nif || null, nss: r.nss || null,
      });
      w.full_name = r.full_name; w.nif = r.nif; w.nss = r.nss;
      pintaDatos();
      toast('Datos guardados');
    } catch (err) { toast(err.message); }
  });

  // Cargo (migración 58). Ver avisoCargo() para qué implica cada uno.
  const cargoSel = document.createElement('select');
  cargoSel.className = 'cargo-sel';
  cargoSel.title = 'Qué puede hacer en la app';
  for (const [valor, etiqueta] of Object.entries(CARGOS)) {
    const o = document.createElement('option');
    o.value = valor; o.textContent = etiqueta;
    cargoSel.appendChild(o);
  }
  cargoSel.value = w.cargo || 'employee';
  cargoSel.addEventListener('change', async () => {
    const nuevo = cargoSel.value;
    const antes = w.cargo || 'employee';
    if (nuevo === antes) return;

    const ok = await confirmar(avisoCargo(w.name, nuevo), {
      textoOk: 'Cambiar a ' + CARGOS[nuevo],
      peligro: nuevo === 'manager',
    });
    if (!ok) { cargoSel.value = antes; return; }

    try {
      await cambiarCargo(w.id, nuevo);
      w.cargo = nuevo;
      toast(w.name + ' ahora es ' + CARGOS[nuevo].toLowerCase());
    } catch (err) {
      cargoSel.value = antes;
      // Los motivos de la RPC son explicativos: merecen diálogo, no toast
      await confirmar(err.message, { textoOk: 'Entendido', soloAceptar: true });
    }
  });

  // Botón vacaciones 🏖 con panel desplegable
  const vacBtn = document.createElement('button');
  vacBtn.type = 'button';
  vacBtn.className = 'btn small';
  vacBtn.textContent = '🏖 ' + w.vacs.length;
  vacBtn.title = 'Vacaciones';

  /* Dar de baja, NO borrar. Antes esta ✕ hacía un DELETE que se llevaba en
     cascada todos sus fichajes —registro de jornada de conservación
     obligatoria durante cuatro años— y el aviso solo hablaba de cuadrantes.
     Ahora, si tiene fichajes, la única salida es la baja; si no tiene
     ninguno (alta equivocada), se ofrece eliminarlo de verdad. */
  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'del'; del.textContent = '✕'; del.title = 'Dar de baja';
  del.addEventListener('click', async () => {
    let resumen = null;
    try { resumen = await resumenRegistro(w.id); }
    catch (_) { resumen = null; }          // sin dato, se asume que hay registro

    if (resumen && resumen.fichajes === 0) {
      const ok = await confirmar(
        w.name + ' no tiene ningún fichaje registrado, así que no hay registro de '
        + 'jornada que conservar. Se eliminará por completo y desaparecerá de todos '
        + 'los cuadrantes, incluidos los ya publicados. ¿Seguro?',
        { textoOk: 'Eliminar', peligro: true });
      if (!ok) return;
      try {
        await borrarTrabajador(w.id);
        equipo = equipo.filter((x) => x.id !== w.id);
        render();
        toast(w.name + ' eliminado');
      } catch (err) { toast(err.message); }
      return;
    }

    let fut = null;
    try { fut = await turnosFuturos(w.id); }
    catch (_) { fut = null; }

    const cuantos = resumen ? resumen.fichajes + ' fichajes' + periodo(resumen) : 'sus fichajes';
    const ok = await confirmar(
      'Se dará de baja a ' + w.name + '.\n\n'
      + 'Deja de aparecer en la tira del cuadrante, en el kiosco, en el fichaje y '
      + 'en la lista de hoy, así que no se le pueden asignar turnos nuevos'
      + (fut && fut.turnos > 0
          ? ', y se le quitarán los ' + fut.turnos + ' que ya tenía puestos en '
            + (fut.semanas === 1 ? 'la semana que viene' : fut.semanas + ' semanas próximas')
          : '')
      + '. Los cuadrantes de semanas ya empezadas no se tocan.\n\n'
      + 'Sus ' + cuantos + ' NO se borran: son registro de jornada y hay obligación '
      + 'de conservarlo cuatro años. Podrás consultarlo y exportarlo en Registro de '
      + 'jornada, y reactivarlo desde Bajas si vuelve. ¿Continuar?',
      { textoOk: 'Dar de baja', peligro: true });
    if (!ok) return;
    try {
      const r = await darDeBajaTrabajador(w.id);
      equipo = equipo.filter((x) => x.id !== w.id);
      bajas.push({ ...w, active: false });
      render();
      toast(w.name + ' dado de baja'
            + (r && r.turnos > 0 ? ' · ' + r.turnos + ' turnos futuros retirados' : ''));
    } catch (err) { toast(err.message); }
  });

  // Invitación: genera y muestra el código para que el empleado se registre
  const invBtn = document.createElement('button');
  invBtn.type = 'button';
  invBtn.className = 'btn small';
  invBtn.textContent = '🔑 Acceso';
  invBtn.title = 'Código de acceso para el empleado';
  invBtn.addEventListener('click', () => mostrarInvitacion(w, invPanel));

  /* Reiniciar el PIN del kiosco. Faltaba y dejaba tirado a quien lo
     olvidaba: solo lo podía poner el propio empleado. No se pone uno
     nuevo desde aquí —se borra el que había— para que nadie más lo
     conozca; el trabajador elige otro desde su app. */
  const pinBtn = document.createElement('button');
  pinBtn.type = 'button';
  pinBtn.className = 'btn small';
  pinBtn.textContent = '🔢 PIN';
  pinBtn.title = 'Reiniciar el PIN del kiosco';
  pinBtn.addEventListener('click', async () => {
    const ok = await confirmar(
      'Se borrará el PIN de ' + w.name + ' y se levantará cualquier bloqueo por '
      + 'intentos fallidos. Tendrá que elegir uno nuevo desde su app antes de '
      + 'poder fichar en el kiosco. ¿Reiniciar?',
      { textoOk: 'Reiniciar PIN', textoNo: 'Cancelar' });
    if (!ok) return;
    try {
      await resetearPin(w.id);
      toast('PIN reiniciado. ' + w.name + ' tiene que poner uno nuevo.');
    } catch (err) { toast(err.message); }
  });

  const acciones = document.createElement('div');
  acciones.className = 'worker-acc';
  acciones.append(hoursIn, lbl, cargoSel, datosBtn, vacBtn, invBtn, pinBtn, del);
  row.append(nameIn, acciones);

  // Panel de vacaciones
  const panel = document.createElement('div');
  panel.className = 'vac-panel';
  panel.hidden = true;

  const pintaPanel = () => {
    panel.innerHTML = '';
    if (w.vacs.length === 0) {
      const p = document.createElement('span');
      p.className = 'h-label'; p.textContent = 'Sin periodos de vacaciones.';
      panel.appendChild(p);
    }
    for (const vac of w.vacs) panel.appendChild(filaVacacion(w, vac, vacBtn, pintaPanel));
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'btn small';
    add.textContent = 'Añadir periodo';
    add.addEventListener('click', () => {
      // Fila local sin guardar: se inserta en la base de datos al tener ambas fechas
      w.vacs.push({ id: null, start_date: '', end_date: '' });
      pintaPanel();
    });
    panel.appendChild(add);
  };

  vacBtn.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    if (!panel.hidden) pintaPanel();
  });

  const invPanel = document.createElement('div');
  invPanel.className = 'inv-panel';
  invPanel.hidden = true;

  return [row, panel, invPanel];
}

/* Panel de código de invitación de un trabajador */
async function mostrarInvitacion(w, panel) {
  if (!panel.hidden) { panel.hidden = true; return; }
  panel.hidden = false;
  panel.innerHTML = '<span class="h-label">Comprobando…</span>';
  try {
    let inv = await codigoVivo(w.id);
    pintarInvitacion(w, panel, inv);
  } catch (err) {
    panel.innerHTML = '';
    toast(err.message);
  }
}

function pintarInvitacion(w, panel, inv) {
  panel.innerHTML = '';
  const txt = document.createElement('div');
  txt.className = 'inv-txt';

  if (inv) {
    txt.innerHTML = 'Código de acceso de <b></b>: <span class="inv-code"></span>';
    txt.querySelector('b').textContent = w.name;
    txt.querySelector('.inv-code').textContent = inv.code;
    const ayuda = document.createElement('div');
    ayuda.className = 'h-label';
    ayuda.textContent = 'Que se registre en la app con este código. Un solo uso.';
    panel.append(txt, ayuda);

    const copiar = document.createElement('button');
    copiar.type = 'button'; copiar.className = 'btn small';
    copiar.textContent = 'Copiar';
    copiar.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(inv.code); toast('Código copiado'); }
      catch (_) { toast('Copia el código a mano: ' + inv.code); }
    });
    const nuevo = document.createElement('button');
    nuevo.type = 'button'; nuevo.className = 'btn small';
    nuevo.textContent = 'Generar otro';
    nuevo.addEventListener('click', async () => {
      const ok = await confirmar('El código anterior dejará de servir. ¿Generar uno nuevo?',
        { textoOk: 'Generar' });
      if (!ok) return;
      try {
        const code = await generarCodigo(w.id);
        pintarInvitacion(w, panel, { code });
        toast('Código nuevo generado');
      } catch (err) { toast(err.message); }
    });
    const acciones = document.createElement('div');
    acciones.className = 'inv-acciones';
    acciones.append(copiar, nuevo);
    panel.appendChild(acciones);
  } else {
    txt.textContent = 'Este trabajador todavía no tiene código de acceso.';
    const gen = document.createElement('button');
    gen.type = 'button'; gen.className = 'btn small primary';
    gen.textContent = 'Generar código';
    gen.addEventListener('click', async () => {
      try {
        const code = await generarCodigo(w.id);
        pintarInvitacion(w, panel, { code });
        toast('Código generado');
      } catch (err) { toast(err.message); }
    });
    panel.append(txt, gen);
  }
}

function filaVacacion(w, vac, vacBtn, pintaPanel) {
  const vr = document.createElement('div');
  vr.className = 'vac-row';

  const fechas = document.createElement('div');
  fechas.className = 'vac-fechas';

  const from = document.createElement('input');
  from.type = 'date'; from.value = vac.start_date || '';
  const to = document.createElement('input');
  to.type = 'date'; to.value = vac.end_date || '';

  const guardarFechas = async () => {
    if (!from.value || !to.value) return;             // aún incompleto
    if (from.value > to.value) { toast('El inicio no puede ser posterior al fin'); return; }
    try {
      if (vac.id === null) {
        const creada = await crearVacacion(w.id, from.value, to.value, nota.value.trim() || null);
        vac.id = creada.id;
      } else {
        await actualizarVacacion(vac.id, { start_date: from.value, end_date: to.value });
      }
      vac.start_date = from.value; vac.end_date = to.value;
      vacBtn.textContent = '🏖 ' + w.vacs.filter((v) => v.id !== null).length;
    } catch (err) { toast(err.message); }
  };
  from.addEventListener('change', guardarFechas);
  to.addEventListener('change', guardarFechas);

  const rm = document.createElement('button');
  rm.type = 'button';
  rm.className = 'del'; rm.textContent = '✕'; rm.title = 'Quitar periodo';
  rm.addEventListener('click', async () => {
    if (vac.id !== null) {
      const ok = await confirmar(
        'Se quitará el periodo de vacaciones del ' + (vac.start_date || '?')
        + ' al ' + (vac.end_date || '?') + ' de ' + w.name + '. ¿Continuar?',
        { textoOk: 'Quitar', peligro: true });
      if (!ok) return;
    }
    try {
      if (vac.id !== null) await borrarVacacion(vac.id);
      w.vacs = w.vacs.filter((v) => v !== vac);
      vacBtn.textContent = '🏖 ' + w.vacs.filter((v) => v.id !== null).length;
      pintaPanel();
    } catch (err) { toast(err.message); }
  });

  fechas.append(document.createTextNode('Del '), from,
                document.createTextNode(' al '), to);

  // Etiqueta de origen: si vino de una solicitud aprobada del trabajador
  if (vac.source === 'request') {
    const et = document.createElement('span');
    et.className = 'vac-etiqueta';
    et.textContent = 'SOLICITUD';
    et.title = 'Periodo creado al aprobar una solicitud del trabajador';
    fechas.appendChild(et);
  }

  // Nota del periodo (motivo, aclaraciones…)
  const nota = document.createElement('input');
  nota.type = 'text';
  nota.className = 'vac-nota';
  nota.maxLength = 120;
  nota.placeholder = 'Nota: motivo, aclaraciones…';
  nota.value = vac.note || '';
  nota.addEventListener('change', async () => {
    const v = nota.value.trim() || null;
    if (vac.id === null) { vac.note = v; return; }   // se guardará al completar fechas
    try {
      await actualizarVacacion(vac.id, { note: v });
      vac.note = v;
    } catch (err) {
      nota.value = vac.note || '';
      toast(err.message);
    }
  });

  vr.append(fechas, nota, rm);
  return vr;
}
