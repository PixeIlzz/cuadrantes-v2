// Vistas del empleado: cuadrante publicado (solo lectura) y "mis turnos". v9
import { toast } from './toast.js';
import { ctx } from '../auth.js';
import {
  semanasVisibles, asignacionesDe, plantilla, misAsignaciones, misVacaciones,
} from '../data/empleado.js';
import { etiquetaSemana, sumarDias, fmtCorto, lunesDe } from '../data/semanas.js';

const ALL_ID = 'ALL';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g,
  (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const roleCls = (i) => ['role-cam','role-par','role-coc'][i % 3];

let semanas = [];
let idx = 0;
let equipo = [];
let resaltado = null;      // worker_id resaltado en la vista general
let cargado = false;

export function initEmpleado() {
  $('emp-prev').addEventListener('click', () => mover(1));    // hacia atrás en el tiempo
  $('emp-next').addEventListener('click', () => mover(-1));
}

async function cargarBase() {
  if (cargado) return;
  if (!ctx.business) throw new Error('La sesión no se cargó del todo. Cierra sesión y vuelve a entrar.');
  equipo = await plantilla();
  semanas = await semanasVisibles();
  // Arrancar en la semana actual; si no está visible, en la más cercana.
  idx = indiceSemanaActual();
  resaltado = ctx.workerId || null;
  cargado = true;
}

/* Índice de la semana que contiene hoy; si no existe, la más cercana.
   'semanas' viene en orden descendente (la más nueva primero). */
function indiceSemanaActual() {
  if (!semanas.length) return 0;
  const hoyLunes = lunesDe(new Date());
  // Coincidencia exacta con la semana de hoy
  const exacta = semanas.findIndex((s) => s.start_date === hoyLunes);
  if (exacta >= 0) return exacta;
  // Si no, la de menor distancia en días a hoy
  let mejor = 0, mejorDist = Infinity;
  for (let i = 0; i < semanas.length; i++) {
    const d = Math.abs(new Date(semanas[i].start_date) - new Date(hoyLunes));
    if (d < mejorDist) { mejorDist = d; mejor = i; }
  }
  return mejor;
}

function mover(paso) {
  const nuevo = idx + paso;
  if (nuevo < 0 || nuevo >= semanas.length) return;
  idx = nuevo;
  pintarSemana();
}

/* ---------- Vista general del cuadrante ---------- */
export async function abrirEmpCuadrante() {
  const cont = $('emp-grid');
  cont.innerHTML = '<span class="empty-note">Cargando…</span>';
  try {
    cargado = false;                 // siempre datos frescos al entrar
    await cargarBase();
    if (semanas.length === 0) {
      $('emp-week-label').textContent = '';
      $('emp-prev').disabled = true;
      $('emp-next').disabled = true;
      cont.innerHTML = '<span class="empty-note">Todavía no hay ningún cuadrante publicado. '
        + 'Cuando tu responsable publique uno, aparecerá aquí.</span>';
      return;
    }
    await pintarSemana();
  } catch (err) {
    cont.innerHTML = '';
    toast(err.message);
  }
}

/* Columnas del día `iso` dentro de una semana: la de día y, si existe, la de
   noche. Vacío si la fecha no cae en la semana. */
function columnasDe(sem, iso) {
  if (sem.start_date > iso || sumarDias(sem.start_date, 6) < iso) return [];
  const DAYS = (sem.config_snapshot || {}).days || [];
  const n = Math.round((new Date(iso) - new Date(sem.start_date)) / 86400000);
  const base = DAYS.filter((d) => !d.night)[n];
  if (!base) return [];
  return DAYS.filter((d) => d.id === base.id || d.id === base.id + 'N');
}

/* Resaltar a una persona solo cambia clases: no repinta, así que la rejilla
   no se mueve ni parpadea. */
function aplicarResaltado() {
  for (const chip of $('emp-grid').querySelectorAll('.chip-selec')) {
    const id = chip.dataset.wid;
    chip.classList.toggle('hl', !!resaltado && id === resaltado);
    chip.classList.toggle('atenuado', !!resaltado && id !== resaltado && id !== ALL_ID);
    if (id !== ALL_ID) chip.setAttribute('aria-pressed', String(resaltado === id));
  }
}

/* Deja a la vista la columna de hoy; si la semana no la tiene, el principio. */
function irAHoy() {
  const cont = $('emp-grid');
  const caja = cont.parentElement;
  const col = cont.querySelector('.day-col.es-hoy');
  caja.scrollLeft = col
    ? caja.scrollLeft + col.getBoundingClientRect().left - caja.getBoundingClientRect().left
    : 0;
}

let pintado = 0;   // descarta respuestas de una semana que ya se ha dejado atrás

async function pintarSemana() {
  const s = semanas[idx];
  const cont = $('emp-grid');
  const vez = ++pintado;
  $('emp-week-label').textContent = etiquetaSemana(s.start_date);
  $('emp-prev').disabled = (idx >= semanas.length - 1);
  $('emp-next').disabled = (idx <= 0);
  cont.innerHTML = '<span class="empty-note">Cargando…</span>';

  const cfg = s.config_snapshot || {};
  const DAYS = cfg.days || [];
  const ROLES = cfg.roles || [];
  const notas = s.notes || {};
  const cerrados = s.closed_days || [];
  const deHoy = columnasDe(s, isoDe(new Date())).map((d) => d.id);

  const filas = await asignacionesDe(s.id);
  if (vez !== pintado) return;
  const cells = {};
  for (const a of filas) {
    const k = a.day_id + '|' + a.position_id;
    (cells[k] ||= []).push(a.is_all ? ALL_ID : a.worker_id);
  }
  const nombre = (id) => (equipo.find((w) => w.id === id) || {}).name || '?';
  const dayHasAll = (d) => ROLES.some((r) => (cells[d + '|' + r.id] || []).includes(ALL_ID));

  cont.innerHTML = '';
  if (DAYS.length === 0) {
    cont.innerHTML = '<span class="empty-note">Este cuadrante no tiene columnas. Avisa a tu responsable.</span>';
    return;
  }
  for (const d of DAYS) {
    const col = document.createElement('div');
    col.className = 'day-col' + (d.night ? ' night' : '') + (deHoy.includes(d.id) ? ' es-hoy' : '');
    const nm = document.createElement('div');
    nm.className = 'day-name';
    nm.textContent = d.label;
    col.appendChild(nm);

    if (d.desde && d.hasta) {
      const hor = document.createElement('div');
      hor.className = 'day-horario';
      hor.textContent = d.desde + ' – ' + d.hasta;
      col.appendChild(hor);
    }

    if (cerrados.includes(d.id)) {
      col.classList.add('closed-day');
      const block = document.createElement('div');
      block.className = 'all-day';
      block.innerHTML = '<div class="chip closed-chip all-day-chip solo-lectura"><span>CERRADO</span></div>';
      col.appendChild(block);
    } else if (dayHasAll(d.id)) {
      const block = document.createElement('div');
      block.className = 'all-day';
      block.innerHTML = '<div class="chip all-chip all-day-chip"><span>TODOS</span></div>';
      col.appendChild(block);
    } else {
      ROLES.forEach((r, ri) => {
        const lista = cells[d.id + '|' + r.id] || [];
        const block = document.createElement('div');
        block.className = 'role-block ' + roleCls(ri);
        block.innerHTML = '<div class="role-head"><span>' + esc(r.label) + '</span></div>';
        const zone = document.createElement('div');
        zone.className = 'drop-zone';
        if (lista.length === 0) {
          const vac = document.createElement('span');
          vac.className = 'zone-vacio';
          vac.textContent = '—';
          zone.appendChild(vac);
        }
        for (const id of lista) {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'chip chip-selec'
            + (id === ALL_ID ? ' all-chip' : '')
            + (ctx.workerId === id ? ' yo' : '');
          chip.dataset.wid = id;
          chip.textContent = id === ALL_ID ? 'TODOS' : nombre(id);
          if (id !== ALL_ID) {
            chip.addEventListener('click', () => {
              resaltado = (resaltado === id) ? null : id;
              aplicarResaltado();
            });
          }
          zone.appendChild(chip);
        }
        block.appendChild(zone);
        col.appendChild(block);
      });
    }

    if (notas[d.id]) {
      const n = document.createElement('div');
      n.className = 'day-note-ro';
      n.textContent = notas[d.id];
      col.appendChild(n);
    }
    cont.appendChild(col);
  }
  aplicarResaltado();
  irAHoy();
}

/* =====================================================================
   Pantalla "Hoy" del empleado
   ===================================================================== */

const SIN_FICHA = 'Tu cuenta todavía no está enlazada a una ficha de trabajador. Habla con tu responsable.';

export async function abrirEmpHoy() {
  const cont = $('emp-hoy');
  cont.innerHTML = '<span class="empty-note">Cargando…</span>';
  try {
    cargado = false;
    await cargarBase();
    const hoy = isoDe(new Date());

    /* Las asignaciones se piden una sola vez y sirven a la tarjeta de hoy
       (próximo turno) y a la lista de abajo. Si fallan, lo de hoy se pinta
       igual y la lista dice qué pasó. */
    let fallo = null;
    const [vacs, filas] = await Promise.all([
      misVacaciones(),
      misAsignaciones().catch((err) => { fallo = err; return null; }),
    ]);
    const porFecha = filas ? turnosPorFecha(filas, hoy) : null;
    const vacHoy = vacs.find((v) => v.start_date <= hoy && v.end_date >= hoy);
    const jornada = await tarjetaHoyTurnos(hoy, vacHoy, porFecha, vacs);

    cont.innerHTML = '';
    // Cabecera con la fecha
    const cab = document.createElement('div');
    cab.className = 'eh-cab';
    cab.innerHTML = '<div class="hoy-fecha"></div><div class="eh-saludo"></div>';
    cab.querySelector('.hoy-fecha').textContent = new Date(hoy + 'T12:00:00')
      .toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
    const yo = equipo.find((w) => w.id === ctx.workerId);
    cab.querySelector('.eh-saludo').textContent = yo ? 'Hola, ' + yo.name : '';
    cont.append(cab, jornada);

    pintarProximos(porFecha, vacs, fallo);
  } catch (err) {
    cont.innerHTML = '';
    cont.appendChild(nota('No se pudo cargar tu jornada: ' + err.message));
    $('emp-proximos').innerHTML = '';
    toast(err.message);
  }
}

/* Mi jornada de hoy: tarjeta destacada si hay turno; si no, por qué no lo hay
   y cuándo es el siguiente. Debajo, las notas del día. */
async function tarjetaHoyTurnos(hoy, vacHoy, porFecha, vacs) {
  const caja = document.createElement('div');
  caja.className = 'eh-jornada';

  // Buscar la semana visible que contiene hoy
  const sem = semanas.find((s) => s.start_date <= hoy && sumarDias(s.start_date, 6) >= hoy);
  const columnas = sem ? columnasDe(sem, hoy) : [];
  const cerrados = (sem && sem.closed_days) || [];
  const cerradas = columnas.filter((c) => cerrados.includes(c.id));
  const todoCerrado = columnas.length > 0 && cerradas.length === columnas.length;

  // De vacaciones: no se muestran turnos, aunque haya un TODOS ese día
  const mios = [];
  if (!vacHoy && columnas.length) {
    const ROLES = (sem.config_snapshot || {}).roles || [];
    const filas = await asignacionesDe(sem.id);
    for (const col of columnas) {
      for (const a of filas) {
        if (a.day_id !== col.id || !(a.is_all || a.worker_id === ctx.workerId)) continue;
        const r = ROLES.find((x) => x.id === a.position_id);
        mios.push({
          col: col.label,
          horario: horarioDe(col),
          puesto: a.is_all ? 'TODOS' : (r ? r.label : ''),
        });
      }
    }
  }

  const card = document.createElement('div');
  caja.appendChild(card);
  const linea = (clase, texto) => {
    const el = document.createElement('div');
    el.className = clase;
    el.textContent = texto;
    card.appendChild(el);
    return el;
  };

  if (mios.length) {
    card.className = 'eh-turno';
    linea('eh-et', 'Hoy trabajas');
    for (const t of mios) {
      const b = linea('eh-bloque' + (t.horario ? '' : ' sin-hora'), '');
      for (const [clase, texto] of [['eh-hora', t.horario], ['eh-det', unir(t.col, t.puesto)]]) {
        if (!texto) continue;
        const el = document.createElement('div');
        el.className = clase;
        el.textContent = texto;
        b.appendChild(el);
      }
    }
  } else {
    card.className = 'eh-libre' + (vacHoy ? ' vac' : '');
    if (vacHoy) {
      linea('eh-tit', '🏖 Estás de vacaciones');
      linea('eh-sub', 'Hasta el ' + fmtCorto(vacHoy.end_date)
        + (vacHoy.note ? ' · ' + vacHoy.note : ''));
    } else if (!sem) {
      linea('eh-tit', 'El cuadrante de esta semana todavía no está publicado.');
      linea('eh-sub', 'Cuando tu responsable lo publique, tus turnos saldrán aquí.');
    } else if (!columnas.length) {
      linea('eh-tit', 'Hoy no es un día del cuadrante.');
    } else if (todoCerrado) {
      linea('eh-tit', 'Hoy está cerrado.');
    } else {
      linea('eh-tit', 'Hoy no trabajas');
      if (!ctx.workerId) linea('eh-sub', SIN_FICHA);
    }
    if (porFecha && ctx.workerId) pintarSiguiente(card, hoy, porFecha, vacs);
  }

  // Cerrado solo en parte (la noche, por ejemplo): se dice cuál, en su propia línea
  if (!vacHoy && !todoCerrado) {
    for (const c of cerradas) linea('eh-cerrado', c.label + ': cerrado.');
  }

  // Notas del día que escribió el gestor
  const notas = (sem && sem.notes) || {};
  const textos = vacHoy ? []
    : columnas.map((c) => notas[c.id]).filter((t) => t && String(t).trim());
  if (textos.length) {
    const nt = document.createElement('div');
    nt.className = 'emp-notas';
    const h2 = document.createElement('div');
    h2.className = 'emp-notas-tit';
    h2.textContent = 'Notas del día';
    nt.appendChild(h2);
    for (const t of textos) {
      const el = document.createElement('div');
      el.className = 'emp-nota';
      el.textContent = t;
      nt.appendChild(el);
    }
    caja.appendChild(nt);
  }
  return caja;
}

/* "Tu próximo turno: …" — el primer día posterior a hoy sin vacaciones. */
function pintarSiguiente(card, hoy, porFecha, vacs) {
  const iso = Object.keys(porFecha).sort()
    .find((f) => f > hoy && !vacs.some((v) => v.start_date <= f && v.end_date >= f));
  const el = document.createElement('div');
  el.className = 'eh-prox';
  card.appendChild(el);
  if (!iso) {
    el.textContent = 'No tienes más turnos en los cuadrantes publicados.';
    return;
  }
  const d = new Date(iso + 'T12:00:00');
  const dia = d.toLocaleDateString('es-ES', { weekday: 'long' }) + ' ' + d.getDate()
    + (iso.slice(0, 7) === hoy.slice(0, 7) ? ''
      : ' de ' + d.toLocaleDateString('es-ES', { month: 'long' }));
  const et = document.createElement('span');
  et.className = 'eh-prox-et';
  et.textContent = 'Tu próximo turno: ';
  el.appendChild(et);
  const cuando = (iso === sumarDias(hoy, 1) ? 'mañana, ' : '') + dia;
  porFecha[iso].forEach((t, i) => {
    const s = document.createElement('b');
    s.textContent = unir(i === 0 ? cuando : '', t.horario || t.col, t.puesto);
    el.appendChild(s);
  });
}

function nota(txt) {
  const s = document.createElement('span');
  s.className = 'empty-note';
  s.textContent = txt;
  return s;
}

const unir = (...partes) => partes.filter(Boolean).join(' · ');
const horarioDe = (col) => (col.desde && col.hasta) ? col.desde + ' – ' + col.hasta : '';

/* Mis asignaciones de hoy en adelante, por fecha real y en orden de columna.
   Las columnas cerradas no cuentan: la consulta de asignaciones no trae los
   cerrados, así que salen de las semanas ya cargadas. */
function turnosPorFecha(filas, hoy) {
  const porFecha = {};
  for (const a of filas) {
    const sem = a.weeks;
    if (!sem) continue;
    const visible = semanas.find((s) => s.start_date === sem.start_date);
    if (visible && (visible.closed_days || []).includes(a.day_id)) continue;
    const cfg = sem.config_snapshot || {};
    const DAYS = cfg.days || [];
    const ROLES = cfg.roles || [];
    const base = DAYS.filter((d) => !d.night);
    const n = base.findIndex((b) => b.id === a.day_id.replace(/N$/, ''));
    if (n < 0) continue;
    const iso = sumarDias(sem.start_date, n);
    if (iso < hoy) continue;                      // solo de hoy en adelante
    const orden = DAYS.findIndex((d) => d.id === a.day_id);
    const dia = DAYS[orden];
    const rol = ROLES.find((r) => r.id === a.position_id);
    (porFecha[iso] ||= []).push({
      orden,
      col: dia ? dia.label : '',
      horario: dia ? horarioDe(dia) : '',
      puesto: a.is_all ? 'TODOS' : (rol ? rol.label : ''),
      todos: a.is_all,
    });
  }
  for (const lista of Object.values(porFecha)) lista.sort((a, b) => a.orden - b.orden);
  return porFecha;
}

/* Un día con sus turnos, cada uno en su línea. Lo usan "Próximos turnos" y
   "Mis turnos". */
function filaDia(iso, turnos, hoy, enVacaciones = false) {
  const d = new Date(iso + 'T12:00:00');
  const fila = document.createElement('div');
  fila.className = 'prox-fila' + (iso === hoy ? ' prox-hoy' : '');

  const caja = document.createElement('div');
  caja.className = 'prox-fecha';
  caja.innerHTML = '<span class="prox-num"></span><span class="prox-dow"></span>';
  caja.querySelector('.prox-num').textContent = d.getDate();
  caja.querySelector('.prox-dow').textContent =
    d.toLocaleDateString('es-ES', { weekday: 'short' }).replace('.', '');

  const info = document.createElement('div');
  info.className = 'prox-info';
  if (iso === hoy) {
    const h = document.createElement('span');
    h.className = 'prox-etiqueta';
    h.textContent = 'HOY';
    info.appendChild(h);
  }
  if (enVacaciones) {
    // De vacaciones: no se muestran los turnos de ese día, solo el aviso
    const v = document.createElement('div');
    v.className = 'prox-aviso';
    v.textContent = '🏖 Estás de vacaciones ese día';
    info.appendChild(v);
  } else {
    for (const t of turnos) {
      const l = document.createElement('div');
      l.className = 'prox-linea' + (t.todos ? ' todos' : '');
      l.innerHTML = '<span class="prox-col"></span><span class="prox-puesto"></span>'
        + '<span class="prox-hor"></span>';
      l.querySelector('.prox-col').textContent = t.col;
      l.querySelector('.prox-puesto').textContent = t.puesto;
      l.querySelector('.prox-hor').textContent = t.horario;
      info.appendChild(l);
    }
  }

  fila.append(caja, info);
  return fila;
}

/* ---------- Próximos turnos (pantalla Hoy) ---------- */
function pintarProximos(porFecha, vacs, fallo) {
  const cont = $('emp-proximos');
  cont.innerHTML = '';
  if (!porFecha) {
    cont.appendChild(nota('No se pudo cargar esta parte: ' + (fallo ? fallo.message : '')));
    return;
  }
  if (!ctx.workerId) {
    cont.appendChild(nota(SIN_FICHA));
    return;
  }
  const hoy = isoDe(new Date());
  const fechas = Object.keys(porFecha).sort().slice(0, 7);
  if (fechas.length === 0) {
    cont.appendChild(nota('No tienes turnos próximos en los cuadrantes publicados. '
      + 'Saldrán aquí cuando tu responsable publique el siguiente.'));
    return;
  }
  for (const iso of fechas) {
    const enVac = vacs.some((v) => v.start_date <= iso && v.end_date >= iso);
    cont.appendChild(filaDia(iso, porFecha[iso], hoy, enVac));
  }
}

/* ---------- Mis vacaciones ---------- */
export async function pintarMisVacaciones() {
  const cont = $('emp-vacaciones');
  if (!cont) return;
  cont.innerHTML = '<span class="empty-note">Cargando…</span>';
  try {
    const hoy = isoDe(new Date());
    const vacs = await misVacaciones();
    cont.innerHTML = '';
    if (vacs.length === 0) {
      cont.innerHTML = '<span class="empty-note">No tienes periodos de vacaciones registrados. Puedes pedirlos desde Solicitudes.</span>';
      return;
    }
    const futuras = vacs.filter((v) => v.end_date >= hoy);
    const pasadas = vacs.filter((v) => v.end_date < hoy).reverse();

    const bloque = (titulo, lista, apagado) => {
      if (lista.length === 0) return;
      const h = document.createElement('div');
      h.className = 'vac-grupo-tit';
      h.textContent = titulo;
      cont.appendChild(h);
      for (const v of lista) {
        const dias = Math.round(
          (new Date(v.end_date) - new Date(v.start_date)) / 86400000) + 1;
        const enCurso = v.start_date <= hoy && v.end_date >= hoy;
        const el = document.createElement('div');
        el.className = 'vac-item' + (apagado ? ' apagada' : '') + (enCurso ? ' en-curso' : '');
        el.innerHTML =
          '<div class="vac-item-fechas"></div>' +
          '<div class="vac-item-dias"></div>' +
          (v.note ? '<div class="vac-item-nota"></div>' : '') +
          (enCurso ? '<span class="vac-item-chip">EN CURSO</span>' : '');
        el.querySelector('.vac-item-fechas').textContent =
          'Del ' + fmtCorto(v.start_date) + ' al ' + fmtCorto(v.end_date);
        el.querySelector('.vac-item-dias').textContent =
          dias + (dias === 1 ? ' día' : ' días');
        if (v.note) el.querySelector('.vac-item-nota').textContent = v.note;
        cont.appendChild(el);
      }
    };
    bloque('Próximas y en curso', futuras, false);
    bloque('Anteriores', pasadas, true);
  } catch (err) {
    cont.innerHTML = '';
    toast(err.message);
  }
}

/* =====================================================================
   Calendario mensual de "Mis turnos"
   ===================================================================== */

const MESES_LARGO = ['enero','febrero','marzo','abril','mayo','junio',
                     'julio','agosto','septiembre','octubre','noviembre','diciembre'];
let mesVisible = null;      // {a: 2026, m: 7}  (m = 1..12)
let diasConTurno = {};      // iso -> [{color, label}]
let diasVacaciones = {};    // iso -> nota

const isoDe = (d) => {
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
};
const colorPuesto = (i) => ['var(--cam)','var(--par)','var(--coc)'][i % 3];

async function cargarCalendario() {
  diasConTurno = {}; diasVacaciones = {};

  // Turnos: cada asignación se traduce a la fecha real de su día
  for (const a of await misAsignaciones()) {
    const sem = a.weeks;
    if (!sem) continue;
    const cfg = sem.config_snapshot || {};
    const DAYS = cfg.days || [];
    const ROLES = cfg.roles || [];
    const base = DAYS.filter((d) => !d.night);
    const idx = base.findIndex((b) => b.id === a.day_id.replace(/N$/, ''));
    if (idx < 0) continue;
    const iso = sumarDias(sem.start_date, idx);
    const ri = ROLES.findIndex((r) => r.id === a.position_id);
    const rol = ROLES[ri];
    // Marcamos si este turno es nocturno para detectar 'día + noche' en la misma fecha
    const esNoche = /N$/.test(a.day_id);
    (diasConTurno[iso] ||= []).push({
      noche: esNoche,
      label: rol ? rol.label : '',
    });
  }

  // Vacaciones: se pintan aunque no haya cuadrante publicado
  for (const v of await misVacaciones()) {
    let d = new Date(v.start_date + 'T12:00:00');
    const fin = new Date(v.end_date + 'T12:00:00');
    while (d <= fin) {
      diasVacaciones[isoDe(d)] = v.note || '';
      d.setDate(d.getDate() + 1);
    }
  }
}

function pintarCalendario() {
  const cont = $('emp-calendario');
  if (!cont) return;
  if (!mesVisible) {
    const h = new Date();
    mesVisible = { a: h.getFullYear(), m: h.getMonth() + 1 };
  }
  const { a, m } = mesVisible;
  cont.innerHTML = '';

  // Cabecera con navegación
  const cab = document.createElement('div');
  cab.className = 'cal-cab';
  const bPrev = document.createElement('button');
  bPrev.type = 'button'; bPrev.className = 'btn small'; bPrev.textContent = '‹';
  bPrev.addEventListener('click', () => {
    mesVisible = (m === 1) ? { a: a - 1, m: 12 } : { a, m: m - 1 };
    pintarCalendario();
  });
  const tit = document.createElement('span');
  tit.className = 'cal-titulo';
  tit.textContent = MESES_LARGO[m - 1] + ' ' + a;
  const bNext = document.createElement('button');
  bNext.type = 'button'; bNext.className = 'btn small'; bNext.textContent = '›';
  bNext.addEventListener('click', () => {
    mesVisible = (m === 12) ? { a: a + 1, m: 1 } : { a, m: m + 1 };
    pintarCalendario();
  });
  const bHoy = document.createElement('button');
  bHoy.type = 'button'; bHoy.className = 'btn small'; bHoy.textContent = 'Hoy';
  bHoy.addEventListener('click', () => {
    const h = new Date();
    mesVisible = { a: h.getFullYear(), m: h.getMonth() + 1 };
    pintarCalendario();
  });
  cab.append(bPrev, tit, bNext, bHoy);
  cont.appendChild(cab);

  // Rejilla
  const rej = document.createElement('div');
  rej.className = 'cal-rejilla';
  for (const d of ['L','M','X','J','V','S','D']) {
    const c = document.createElement('div');
    c.className = 'cal-dow';
    c.textContent = d;
    rej.appendChild(c);
  }

  const primero = new Date(a, m - 1, 1);
  const hueco = (primero.getDay() + 6) % 7;      // lunes primero
  const diasMes = new Date(a, m, 0).getDate();
  const hoy = isoDe(new Date());

  for (let i = 0; i < hueco; i++) {
    const c = document.createElement('div');
    c.className = 'cal-dia cal-fuera';
    rej.appendChild(c);
  }

  for (let dia = 1; dia <= diasMes; dia++) {
    const iso = a + '-' + String(m).padStart(2, '0') + '-' + String(dia).padStart(2, '0');
    const turnos = diasConTurno[iso] || [];
    const vac = Object.prototype.hasOwnProperty.call(diasVacaciones, iso);

    const c = document.createElement('div');
    c.className = 'cal-dia'
      + (iso === hoy ? ' cal-hoy' : '')
      + (vac ? ' cal-vac' : '')
      + (turnos.length ? ' cal-con-turno' : '');

    const num = document.createElement('span');
    num.className = 'cal-num';
    num.textContent = dia;
    c.appendChild(num);

    if (vac) {
      const s = document.createElement('span');
      s.className = 'cal-playa';
      s.textContent = '🏖';
      c.appendChild(s);
    } else if (turnos.length) {
      const puntos = document.createElement('span');
      puntos.className = 'cal-puntos';
      // Un solo punto por día: naranja si trabaja día Y noche, azul en el resto
      const hayDia = turnos.some((t) => !t.noche);
      const hayNoche = turnos.some((t) => t.noche);
      const completo = hayDia && hayNoche;
      const p = document.createElement('i');
      p.style.background = completo ? 'var(--par)' : 'var(--accent)';
      puntos.appendChild(p);
      c.appendChild(puntos);
    }

    const partes = [];
    if (vac) partes.push('Vacaciones' + (diasVacaciones[iso] ? ': ' + diasVacaciones[iso] : ''));
    for (const t of turnos) partes.push(t.label);
    if (partes.length) c.title = partes.join(' · ');

    rej.appendChild(c);
  }
  cont.appendChild(rej);

  const ley = document.createElement('div');
  ley.className = 'cal-leyenda';
  ley.innerHTML = '<span class="cl cl-turno">Trabajo</span>'
    + '<span class="cl cl-completo">Día y noche</span>'
    + '<span class="cl cl-vac">Vacaciones</span>'
    + '<span class="cl cl-hoy">Hoy</span>';
  cont.appendChild(ley);
}

/* ---------- Mis turnos ---------- */
export async function abrirMisTurnos() {
  const cont = $('mis-turnos');
  cont.innerHTML = '<span class="empty-note">Cargando…</span>';
  try {
    cargado = false;
    await cargarBase();
    if (!ctx.workerId) {
      cont.innerHTML = '';
      cont.appendChild(nota(SIN_FICHA));
      return;
    }
    cont.innerHTML = '';
    await cargarCalendario();
    pintarCalendario();
    pintarMisVacaciones();

    if (semanas.length === 0) {
      const aviso = document.createElement('div');
      aviso.className = 'panel';
      aviso.appendChild(nota('Todavía no hay ningún cuadrante publicado. '
        + 'Cuando tu responsable publique uno, tus turnos saldrán aquí.'));
      cont.appendChild(aviso);
      return;
    }

    // Vacaciones: un turno "TODOS" no aplica si ese día estás de vacaciones
    let misVacs = [];
    try { misVacs = await misVacaciones(); } catch (_) {}
    const deVacaciones = (iso) => misVacs.some((v) => v.start_date <= iso && v.end_date >= iso);
    const hoy = isoDe(new Date());

    /* La semana en curso y las siguientes que ya estén visibles, en orden:
       así hoy sale arriba. Si todas han terminado, las más recientes. */
    const vigentes = semanas.filter((s) => sumarDias(s.start_date, 6) >= hoy).reverse();
    for (const s of (vigentes.length ? vigentes : semanas).slice(0, 4)) {
      const cfg = s.config_snapshot || {};
      const DAYS = cfg.days || [];
      const ROLES = cfg.roles || [];
      const base = DAYS.filter((x) => !x.night);
      const filas = await asignacionesDe(s.id);

      const porFecha = {};
      let total = 0;
      for (const a of filas) {
        const esMio = a.is_all || a.worker_id === ctx.workerId;
        if (!esMio) continue;
        const orden = DAYS.findIndex((x) => x.id === a.day_id);
        const n = base.findIndex((x) => x.id === a.day_id.replace(/N$/, ''));
        if (orden < 0 || n < 0) continue;
        const fecha = sumarDias(s.start_date, n);
        if (deVacaciones(fecha)) continue;   // ese día no trabaja
        const r = ROLES.find((x) => x.id === a.position_id);
        (porFecha[fecha] ||= []).push({
          orden,
          col: DAYS[orden].label,
          horario: horarioDe(DAYS[orden]),
          puesto: a.is_all ? 'TODOS' : (r ? r.label : ''),
          todos: a.is_all,
        });
        total++;
      }

      const bloque = document.createElement('div');
      bloque.className = 'panel';
      const h = document.createElement('h2');
      h.textContent = etiquetaSemana(s.start_date);
      if (s.start_date <= hoy && sumarDias(s.start_date, 6) >= hoy) {
        const et = document.createElement('span');
        et.className = 'semana-actual';
        et.textContent = 'Esta semana';
        h.appendChild(et);
      }
      bloque.appendChild(h);

      if (total === 0) {
        bloque.appendChild(nota('No tienes turnos esta semana.'));
      } else {
        for (const fecha of Object.keys(porFecha).sort()) {
          porFecha[fecha].sort((a, b) => a.orden - b.orden);
          bloque.appendChild(filaDia(fecha, porFecha[fecha], hoy));
        }
        const tot = document.createElement('div');
        tot.className = 'turno-total';
        tot.textContent = total + (total === 1 ? ' turno' : ' turnos');
        bloque.appendChild(tot);
      }
      cont.appendChild(bloque);
    }
  } catch (err) {
    cont.innerHTML = '';
    toast(err.message);
  }
}
