// Pestaña Cuadrante: editor portado de la v1, guardando en Supabase. v7
import { toast } from './toast.js';
import { listarEquipo } from '../data/equipo.js';
import {
  lunesDe, sumarDias, fmtCorto, etiquetaSemana,
  obtenerOCrearSemana, cargarAsignaciones, guardarSemana,
  programarSemana, copiarSemana,
  listarSemanas, fmtMomento, localAIso, ETIQUETA_ESTADO,
  estadoBase, esVisible, modoVisibilidad, iconoOjo, textoVisibilidad,
  setVisibilidad, semanaTerminada, avisarCambioSemana,
} from '../data/semanas.js';
import { confirmar, elegirOpcion } from './confirmar.js';
import { abrirMenu } from './menu.js';
import { descargarPNG, compartirPNG, imprimir } from './exportar.js';
import { ctx } from '../auth.js';

const ALL_ID = 'ALL';
// Marca de la tarjeta CERRADO: se selecciona como TODOS, pero no es una asignación
const CLOSED_ID = 'CLOSED';
const $ = (id) => document.getElementById(id);

/* ---------- Estado del editor ---------- */
let semana = null;        // fila de weeks
let cells = {};           // 'dia|puesto' -> [workerId | 'ALL']
let notas = {};           // {dia: 'texto'}
let cerrados = new Set(); // ids de columna cerrados (nunca tienen gente)
let equipo = [];          // trabajadores con vacaciones
let selectedId = null;
let DAYS = [];            // del config_snapshot de la semana
let ROLES = [];
let saveTimer = null;
let cargando = false;

/* ---------- Utilidades (portadas de la v1) ---------- */
const esc = (s) => String(s).replace(/[&<>"']/g,
  (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const roleCls = (i) => ['role-cam','role-par','role-coc'][i % 3];
const cellKey = (d, r) => d + '|' + r;
function cellList(d, r) {
  const k = cellKey(d, r);
  if (!cells[k]) cells[k] = [];
  return cells[k];
}
const workerById = (id) => equipo.find((w) => w.id === id);
function dayHasAll(dayId) {
  return ROLES.some((r) => cellList(dayId, r.id).includes(ALL_ID));
}
const dayClosed = (id) => cerrados.has(id);
const AVISO_CERRADO = 'Ese turno está cerrado. Quita el CERRADO para asignar gente.';
function clearDay(dayId) {
  for (const r of ROLES) cells[cellKey(dayId, r.id)] = [];
}
function usedShifts(workerId) {
  let n = 0;
  for (const k in cells) n += cells[k].filter((id) => id === workerId).length;
  for (const d of DAYS) if (dayHasAll(d.id)) n++;
  return n;
}
function dateForDay(dayId) {
  if (!semana) return null;
  const base = DAYS.filter((d) => !d.night);
  const idx = base.findIndex((b) => b.id === dayId.replace(/N$/, ''));
  if (idx < 0) return null;
  return sumarDias(semana.start_date, idx);
}
function onVacation(w, iso) {
  return !!iso && (w.vacs || []).some((v) => v.start_date <= iso && v.end_date >= iso);
}
function vacInWeek(w) {
  if (!semana) return null;
  const fin = sumarDias(semana.start_date, 6);
  return (w.vacs || []).find((v) => v.start_date <= fin && v.end_date >= semana.start_date) || null;
}

/* ---------- Guardado (con debounce e indicador) ---------- */
function setSync(modo) {
  const el = $('sync-status');
  el.className = modo;
  el.textContent =
    modo === 'saving' ? 'Guardando…' :
    modo === 'ok'     ? 'Guardado ✓' :
    modo === 'err'    ? '⚠ Error al guardar' : '';
}
function scheduleSave() {
  if (!semana) return;
  setSync('saving');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(guardarPendiente, 700);
}
/* Guarda lo que hay en el editor. La semana se captura al empezar: durante
   el await se puede haber cambiado a otra. Devuelve false si no se guardó. */
async function guardarPendiente() {
  clearTimeout(saveTimer);
  saveTimer = null;
  const s = semana;
  try {
    await guardarSemana(s.id, filasParaGuardar(), notas, [...cerrados]);
    setSync('ok');
    // Si la semana ya la ve el equipo, marcar cambio sin avisar (persistente)
    if (esVisible(s)) {
      marcarPendiente(s.id, true);
      refrescarBannerCambios();
    }
    return true;
  } catch (err) {
    setSync('err');
    toast(err.message);
    return false;
  }
}
/* Semanas con cambios sin avisar (por id). Se persiste para sobrevivir recargas. */
const CLAVE_PEND = 'staffpoint-cambios-pendientes';
function leerPendientes() {
  try { return new Set(JSON.parse(localStorage.getItem(CLAVE_PEND) || '[]')); }
  catch (_) { return new Set(); }
}
function guardarPendientes(set) {
  try { localStorage.setItem(CLAVE_PEND, JSON.stringify([...set])); } catch (_) {}
}
function marcarPendiente(weekId, pendiente) {
  const set = leerPendientes();
  if (pendiente) set.add(weekId); else set.delete(weekId);
  guardarPendientes(set);
  actualizarAvisoPestana();
}

/* Muestra el banner según si ESTA semana tiene cambios pendientes */
function refrescarBannerCambios() {
  const b = $('banner-cambios');
  if (!b) return;
  const pendiente = semana && leerPendientes().has(semana.id);
  b.hidden = !pendiente;
}

/* Símbolo de peligro en la pestaña Cuadrante si hay CUALQUIER semana pendiente */
export function actualizarAvisoPestana() {
  const hay = leerPendientes().size > 0;
  const tab = document.querySelector('.tab-btn[data-tab="cuadrante"]');
  if (tab) tab.classList.toggle('tab-alerta', hay);
}

async function accionAvisarCambios() {
  const btn = $('btn-avisar-cambios');
  if (!semana) return;
  btn.disabled = true; btn.textContent = 'Avisando…';
  try {
    const n = await avisarCambioSemana(semana.id);
    marcarPendiente(semana.id, false);
    refrescarBannerCambios();
    toast('Aviso enviado a ' + n + (n === 1 ? ' persona.' : ' personas.'));
  } catch (err) {
    toast(err.message);
  } finally {
    btn.disabled = false; btn.textContent = '📢 Avisar al equipo';
  }
}

function filasParaGuardar() {
  const filas = [];
  for (const k in cells) {
    const [day, role] = k.split('|');
    cells[k].forEach((id, i) => {
      filas.push({
        day, role,
        worker: id === ALL_ID ? null : id,
        all: id === ALL_ID,
        ord: i,
      });
    });
  }
  return filas;
}

/* ---------- Carga de una semana ---------- */
async function cargar(startIso) {
  if (cargando) return;
  cargando = true;
  /* Lo pendiente se guarda ANTES de tocar el estado. Si el temporizador
     saltara a media carga, escribiría el editor a medio cambiar sobre otra
     semana. Si falla, no se cambia de semana y lo editado sigue en pantalla. */
  if (saveTimer !== null && !(await guardarPendiente())) {
    cargando = false;
    return;
  }
  setSync('');
  $('grid').innerHTML = '<span class="empty-note">Cargando semana…</span>';
  try {
    /* Con las bajas incluidas: una semana ya publicada puede tener colocado
       a alguien que después se fue, y sin su ficha el cuadrante lo pintaba
       como "?". Se resuelve el nombre, pero no sale en la tira lateral: no
       se le puede asignar nada nuevo (ver renderStrip). */
    equipo = await listarEquipo({ incluirBajas: true });
    /* Semana y asignaciones se piden enteras antes de tocar el estado, para
       que este cambie de golpe, sin ningún await por medio. */
    const nueva = await obtenerOCrearSemana(startIso);
    const asignaciones = await cargarAsignaciones(nueva.id);
    // Una edición hecha mientras tanto es de la semana anterior: se guarda ya
    while (saveTimer !== null) {
      if (await guardarPendiente()) continue;
      cargando = false;
      renderStrip(); renderGrid();
      return;
    }
    semana = nueva;

    const cfg = semana.config_snapshot || {};
    DAYS = cfg.days || [];
    ROLES = cfg.roles || [];
    notas = {};
    const crudas = (semana.notes && typeof semana.notes === 'object') ? semana.notes : {};
    for (const k in crudas) {
      const v = crudas[k];
      if (v !== null && v !== undefined && String(v).trim() !== '') notas[k] = String(v);
    }

    cerrados = new Set(semana.closed_days || []);

    cells = {};
    for (const a of asignaciones) {
      cellList(a.day_id, a.position_id).push(a.is_all ? ALL_ID : a.worker_id);
    }

    selectedId = null;
    pintarSelector();
    renderStrip();
    refrescarBannerCambios();
    actualizarAvisoPestana();
    renderGrid();
    desplazarAHoy();
    pintarTiraSemanas();
  } catch (err) {
    toast(err.message);
    $('grid').innerHTML = '<span class="empty-note">' + esc(err.message) + '</span>';
  }
  cargando = false;
}

const DIAS = ['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];

/* La regla de publicación del negocio aplicada a la semana en edición. La
   fecha que vale la calcula el servidor; esto solo sirve para explicarla. */
function reglaPorDefecto() {
  const pub = ctx.business.config.publish || {};
  const wd = Number(pub.weekday ?? 0);
  const hora = String(pub.time || '18:00').slice(0, 5);
  const [y, m, d] = semana.start_date.split('-').map(Number);
  const dia = sumarDias(semana.start_date, -((new Date(y, m - 1, d).getDay() - wd + 7) % 7));
  // 'sv-SE' da 'aaaa-mm-dd hh:mm', comparable como texto, en la zona del negocio
  const ahora = new Date()
    .toLocaleString('sv-SE', { timeZone: pub.tz || 'Atlantic/Canary' }).slice(0, 16);
  return {
    nombre: DIAS[wd] + ' a las ' + hora,
    cuando: 'el ' + DIAS[wd] + ' ' + fmtCorto(dia) + ' a las ' + hora,
    futura: dia + ' ' + hora > ahora,
  };
}

function pintarSelector() {
  $('wk-date').value = semana.start_date;
  const etiqueta = etiquetaSemana(semana.start_date);
  $('wk-label').textContent = etiqueta;
  $('wk-titulo').setAttribute('aria-label', etiqueta + '. Elegir otra semana');
  $('wk-hoy').hidden = semana.start_date === lunesDe(new Date());
  const base    = estadoBase(semana);
  const visible = esVisible(semana);
  const modo    = modoVisibilidad(semana);

  // Etiqueta del ciclo de vida (no la pisa la visibilidad)
  const st = $('wk-status');
  st.textContent = ETIQUETA_ESTADO[base];
  st.className = 'status-chip est-' + base;

  // Indicador de visibilidad, independiente
  const ojo = $('wk-ojo');
  ojo.innerHTML = iconoOjo(visible) + '<span>' + textoVisibilidad(semana) + '</span>';
  ojo.className = 'ojo ' + (visible ? 'ojo-on' : 'ojo-off')
    + (modo !== 'auto' ? ' ojo-manual' : '');
  ojo.title = modo === 'auto'
    ? 'Visibilidad automática según la fecha programada'
    : 'Visibilidad fijada a mano. «Volver a automático» la devuelve a su comportamiento normal.';

  const tz = (ctx.business.config.publish || {}).tz;
  const fecha = semana.publish_at ? fmtMomento(semana.publish_at, tz) : '';
  const propia = semana.publish_at_manual ? ' (fecha propia)' : '';

  let txt;
  if (modo === 'hidden') {
    txt = 'Oculta a mano: no se verá aunque llegue su fecha.';
  } else if (modo === 'shown') {
    txt = 'Mostrada a mano, al margen de su fecha.';
  } else if (base === 'archivada') {
    txt = 'La semana ya terminó: solo la ves tú.';
  } else if (base === 'scheduled') {
    txt = 'Se publica el ' + fecha + propia + '.';
  } else if (base === 'publicada') {
    txt = 'Publicada el ' + fecha + propia + '.';
  } else {
    txt = 'Sin programar. Por defecto: ' + reglaPorDefecto().nombre + '.';
  }
  $('wk-publish-info').textContent = txt;

  const bp = $('btn-publicar');
  bp.textContent = visible ? 'Publicación' : 'Publicar';
  bp.classList.toggle('primary', !visible);
}

/* ---------- Tira de trabajadores ---------- */
/* Para lo que no es un <button> pero se pulsa: Enter y Espacio valen como clic */
function comoBoton(el, clave, etiqueta = '') {
  el.setAttribute('role', 'button');
  el.tabIndex = 0;
  el.dataset.foco = clave;
  if (etiqueta) el.setAttribute('aria-label', etiqueta);
  el.addEventListener('keydown', (e) => {
    if (e.target !== el || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    /* Si la tecla siguiera subiendo, el diálogo que abra este mismo clic la
       recibiría como un «Sí». */
    e.stopPropagation();
    if (!e.repeat) el.click();
  });
}

/* Repintar destruye los nodos: se apunta dónde estaban el foco y el
   desplazamiento para dejarlos como estaban. */
function conservar(caja, desplaza, pintar) {
  const x = desplaza.scrollLeft;
  const foco = caja.contains(document.activeElement)
    ? document.activeElement.dataset.foco : null;
  pintar();
  desplaza.scrollLeft = x;
  if (!foco) return;
  const el = [...caja.querySelectorAll('[data-foco]')].find((n) => n.dataset.foco === foco);
  if (el) el.focus({ preventScroll: true });
}

function renderStrip() {
  const strip = $('worker-strip');
  conservar(strip, strip, () => pintarTrabajadores(strip));
}

function tarjeta(id, clases, html) {
  const card = document.createElement('div');
  card.className = 'worker-card' + clases + (selectedId === id ? ' selected' : '');
  card.innerHTML = html;
  card.draggable = true;
  card.addEventListener('click', () => toggleSelect(id));
  card.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', id));
  comoBoton(card, id);
  card.setAttribute('aria-pressed', selectedId === id ? 'true' : 'false');
  return card;
}

function pintarTrabajadores(strip) {
  strip.innerHTML = '';

  strip.appendChild(tarjeta(ALL_ID, ' all-card',
    '<div class="w-name">TODOS</div><div class="w-hours">Sin límite</div>'));
  strip.appendChild(tarjeta(CLOSED_ID, ' closed-card',
    '<div class="w-name">CERRADO</div><div class="w-hours">No se abre</div>'));

  // Solo gente de alta: a quien está de baja no se le asignan turnos nuevos
  for (const w of equipo.filter((x) => x.active !== false)) {
    const used = usedShifts(w.id);
    const vac = vacInWeek(w);
    const pct = Math.min(100, Math.round(used / w.weekly_shifts * 100));
    const textoVac = vac
      ? fmtCorto(vac.start_date) + ' – ' + fmtCorto(vac.end_date)
        + (vac.note ? ' · ' + vac.note : '')
      : '';
    const card = tarjeta(w.id,
      (used > w.weekly_shifts ? ' over' : used === w.weekly_shifts ? ' full' : '')
        + (vac ? ' vac' : ''),
      '<div class="w-name">' + esc(w.name) + '</div>' +
      '<div class="w-hours">' + used + ' / ' + w.weekly_shifts + ' turnos' + (used > w.weekly_shifts ? ' ⚠' : '') + '</div>' +
      (vac ? '<div class="w-vac">🏖 ' + esc(textoVac) + '</div>' : '') +
      '<div class="w-bar"><i style="width:' + pct + '%"></i></div>');
    card.title = w.name + (vac ? ' · vacaciones ' + textoVac : '');
    strip.appendChild(card);
  }
}

function toggleSelect(id) {
  selectedId = (selectedId === id) ? null : id;
  renderStrip(); renderGrid();
}

/* ---------- Grid ---------- */
function renderGrid() {
  const grid = $('grid');
  conservar(grid, grid.parentElement, () => pintarColumnas(grid));
}

/* Al cargar una semana: a la columna de hoy, o al principio si no la tiene */
function desplazarAHoy() {
  const caja = $('grid').parentElement;
  caja.scrollLeft = 0;
  const col = $('grid').querySelector('.day-col.hoy');
  if (col) {
    caja.scrollLeft = col.getBoundingClientRect().left - caja.getBoundingClientRect().left;
  }
}

function pintarColumnas(grid) {
  grid.innerHTML = '';
  const hoy = hoyIso();
  const hayHoy = !!semana && semana.start_date <= hoy && hoy <= sumarDias(semana.start_date, 6);
  for (const d of DAYS) {
    const col = document.createElement('div');
    col.className = 'day-col' + (d.night ? ' night' : '');
    const selW = (selectedId && selectedId !== ALL_ID) ? workerById(selectedId) : null;
    const selVacDay = selW ? onVacation(selW, dateForDay(d.id)) : false;
    if (selVacDay) col.classList.add('vac-day');

    const name = document.createElement('div');
    name.className = 'day-name';
    name.textContent = d.label + (selVacDay ? ' 🏖' : '');
    if (hayHoy && dateForDay(d.id) === hoy) {
      col.classList.add('hoy');
      const marca = document.createElement('span');
      marca.className = 'solo-lector';
      marca.textContent = ' (hoy)';
      name.appendChild(marca);
    }
    col.appendChild(name);
    const dia = d.label.toLowerCase();

    // Horario aproximado del turno (se configura en Ajustes → Días y columnas)
    if (d.desde && d.hasta) {
      const hor = document.createElement('div');
      hor.className = 'day-horario';
      hor.textContent = d.desde + ' – ' + d.hasta;
      col.appendChild(hor);
    }

    const makeNote = () => {
      const nd = document.createElement('div');
      nd.className = 'day-note';
      const ta = document.createElement('textarea');
      ta.placeholder = 'Nota…';
      ta.setAttribute('aria-label', 'Nota del ' + dia);
      ta.dataset.foco = 'nota|' + d.id;
      const valor = notas ? notas[d.id] : null;
      ta.value = (valor === null || valor === undefined) ? '' : String(valor);
      ta.maxLength = 200;
      ta.addEventListener('change', () => {
        const v = ta.value.trim();
        if (v) notas[d.id] = v; else delete notas[d.id];
        scheduleSave();
      });
      nd.appendChild(ta);
      return nd;
    };

    if (dayClosed(d.id)) {
      col.classList.add('closed-day');
      const block = document.createElement('div');
      block.className = 'all-day';
      const chip = document.createElement('div');
      chip.className = 'chip closed-chip all-day-chip';
      chip.title = 'Quitar el cerrado';
      chip.innerHTML = '<span>CERRADO</span><span class="x">✕</span>';
      comoBoton(chip, 'col|' + d.id, 'Quitar el cerrado del ' + dia);
      chip.addEventListener('click', (ev) => {
        ev.stopPropagation();
        cerrados.delete(d.id);
        renderStrip(); renderGrid(); scheduleSave();
      });
      block.appendChild(chip);
      block.addEventListener('click', () => {
        if (selectedId && selectedId !== CLOSED_ID) toast(AVISO_CERRADO);
      });
      block.addEventListener('dragover', (e) => e.preventDefault());
      block.addEventListener('drop', (e) => {
        e.preventDefault();
        if (e.dataTransfer.getData('text/plain') !== CLOSED_ID) toast(AVISO_CERRADO);
      });
      col.appendChild(block);
      col.appendChild(makeNote());
      grid.appendChild(col);
      continue;
    }

    if (dayHasAll(d.id)) {
      const block = document.createElement('div');
      block.className = 'all-day';
      const chip = document.createElement('div');
      chip.className = 'chip all-chip all-day-chip';
      chip.innerHTML = '<span>TODOS</span><span class="x">✕</span>';
      comoBoton(chip, 'col|' + d.id, selectedId === CLOSED_ID
        ? 'Marcar como cerrado el ' + dia
        : 'Quitar a TODOS del ' + dia);
      chip.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (selectedId === CLOSED_ID) { cerrarColumna(d.id); return; }
        clearDay(d.id);
        renderStrip(); renderGrid(); scheduleSave();
      });
      block.appendChild(chip);
      block.addEventListener('click', () => {
        if (selectedId === CLOSED_ID) cerrarColumna(d.id);
        else if (selectedId && selectedId !== ALL_ID)
          toast('Ese día está cubierto por TODOS. Quítalo para asignar por puestos.');
      });
      block.addEventListener('dragover', (e) => e.preventDefault());
      block.addEventListener('drop', (e) => {
        e.preventDefault();
        if (e.dataTransfer.getData('text/plain') === CLOSED_ID) { cerrarColumna(d.id); return; }
        toast('Ese día está cubierto por TODOS. Quítalo para asignar por puestos.');
      });
      col.appendChild(block);
      col.appendChild(makeNote());
      grid.appendChild(col);
      continue;
    }

    ROLES.forEach((r, ri) => {
      const block = document.createElement('div');
      block.className = 'role-block ' + roleCls(ri);
      const list = cellList(d.id, r.id);
      const ok = list.length >= r.min;
      const head = document.createElement('div');
      head.className = 'role-head';
      head.innerHTML = '<span>' + esc(r.label) + '</span>' +
        '<span class="count' + (ok ? ' ok' : '') + '">' + list.length + '/' + r.min + '</span>';
      block.appendChild(head);

      const zone = document.createElement('div');
      zone.className = 'drop-zone' + (selectedId ? ' armed' : '');
      /* Con alguien elegido la celda entera es el botón (tocar un nombre hace
         lo mismo que tocar el hueco); sin nadie, el botón es cada nombre. */
      if (selectedId) {
        const quien = selectedId === ALL_ID ? 'a TODOS'
          : selectedId === CLOSED_ID ? null
          : 'a ' + ((workerById(selectedId) || {}).name || '');
        comoBoton(zone, 'zona|' + d.id + '|' + r.id, quien
          ? 'Poner ' + quien + ' en ' + r.label + ', ' + dia
            + (list.length ? '. Ahora: ' + list.map((id) =>
              id === ALL_ID ? 'TODOS' : (workerById(id) || {}).name || '?').join(', ') : '')
          : 'Marcar como cerrado el ' + dia);
      }

      list.forEach((id, idx) => {
        const isAll = id === ALL_ID;
        const w = isAll ? null : workerById(id);
        const chipVac = !isAll && w ? onVacation(w, dateForDay(d.id)) : false;
        const chip = document.createElement('div');
        chip.className = 'chip' + (isAll ? ' all-chip' : '')
          + (selectedId === id ? ' hl' : '') + (chipVac ? ' chip-vac' : '');
        chip.innerHTML = '<span>' + (chipVac ? '🏖 ' : '')
          + (isAll ? 'TODOS' : esc(w ? w.name : '?')) + '</span><span class="x">✕</span>';
        chip.title = isAll ? 'TODOS' : (w ? w.name : '?');
        if (!selectedId) {
          comoBoton(chip, 'chip|' + d.id + '|' + r.id + '|' + id,
            'Quitar a ' + (isAll ? 'TODOS' : w ? w.name : '?') + ' de ' + r.label + ', ' + dia);
        }
        chip.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (selectedId) assign(d.id, r.id, selectedId);
          else removeAssignment(d.id, r.id, idx);
        });
        if (!isAll) {
          chip.draggable = true;
          chip.addEventListener('dragstart', (ev) => {
            ev.stopPropagation();
            ev.dataTransfer.setData('text/plain', 'move|' + d.id + '|' + r.id + '|' + idx + '|' + id);
          });
        }
        zone.appendChild(chip);
      });

      zone.addEventListener('click', () => {
        if (selectedId) assign(d.id, r.id, selectedId);
      });
      zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('drag-over'); });
      zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
      zone.addEventListener('drop', (e) => {
        e.preventDefault();
        zone.classList.remove('drag-over');
        const data = e.dataTransfer.getData('text/plain');
        if (!data) return;
        if (data.startsWith('move|')) {
          const [, fromDay, fromRole, fromIdx, wid] = data.split('|');
          if (fromDay === d.id && fromRole === r.id) return;
          // Antes del splice: si no, la persona saldría de su sitio y no entraría en ninguno
          if (dayClosed(d.id)) { toast(AVISO_CERRADO); return; }
          if (dayHasAll(d.id)) { toast('Ese día está cubierto por TODOS. Quítalo para asignar por puestos.'); return; }
          if (fromDay !== d.id) {
            for (const ro of ROLES) {
              if (cellList(d.id, ro.id).includes(wid)) {
                const w = workerById(wid);
                toast((w ? w.name : '') + ' ya está el ' + d.label.toLowerCase() + ' en ' + ro.label.toLowerCase());
                return;
              }
            }
          }
          cellList(fromDay, fromRole).splice(parseInt(fromIdx, 10), 1);
          assign(d.id, r.id, wid);
        } else {
          assign(d.id, r.id, data);
        }
      });

      block.appendChild(zone);
      col.appendChild(block);
    });

    col.appendChild(makeNote());
    grid.appendChild(col);
  }
}

/* ---------- Colocación ---------- */
function assign(dayId, roleId, id) {
  if (dayClosed(dayId)) {
    if (id !== CLOSED_ID) toast(AVISO_CERRADO);
    return;
  }
  if (id === CLOSED_ID) { cerrarColumna(dayId); return; }
  if (dayHasAll(dayId)) {
    toast('Ese día está cubierto por TODOS. Quítalo para asignar por puestos.');
    return;
  }
  if (id === ALL_ID) {
    clearDay(dayId);
    cellList(dayId, ROLES[0].id).push(ALL_ID);
    renderStrip(); renderGrid(); scheduleSave();
    return;
  }
  const w = workerById(id);
  if (!w) return;
  for (const r of ROLES) {
    if (cellList(dayId, r.id).includes(id)) {
      const day = DAYS.find((x) => x.id === dayId);
      toast(w.name + ' ya está el ' + day.label.toLowerCase() + ' en ' + r.label.toLowerCase());
      return;
    }
  }
  const dayIso = dateForDay(dayId);
  let vacWarn = false;
  if (onVacation(w, dayIso)) {
    const day = DAYS.find((x) => x.id === dayId);
    toast('Ojo: ' + w.name + ' está de vacaciones el ' + day.label.toLowerCase() + ' (' + fmtCorto(dayIso) + ')');
    vacWarn = true;
  }
  cellList(dayId, roleId).push(id);
  if (!vacWarn && usedShifts(w.id) > w.weekly_shifts) toast(w.name + ' tiene turnos de más esta semana');
  renderStrip(); renderGrid(); scheduleSave();
}

/* Marca la columna como cerrada. Si tiene gente se pregunta antes, porque
   se quita: una columna cerrada nunca guarda asignaciones. */
async function cerrarColumna(dayId) {
  if (dayClosed(dayId)) return;
  /* Todas las celdas de la columna, no solo las de los puestos actuales: una
     asignación huérfana haría que el servidor descartara el cerrado. */
  const claves = () => Object.keys(cells).filter((k) => k.startsWith(dayId + '|'));
  const gente = claves().flatMap((k) => cells[k]);
  if (gente.length) {
    const weekId = semana.id;
    const day = DAYS.find((x) => x.id === dayId);
    const ok = await confirmar(
      day.label + (gente.includes(ALL_ID)
        ? ' tiene puesto a TODOS. Al marcarlo como cerrado se quita. ¿Continuar?'
        : ' tiene ' + gente.length
          + (gente.length === 1 ? ' persona puesta' : ' personas puestas')
          + '. Al marcarlo como cerrado se quitan. ¿Continuar?'),
      { textoOk: 'Cerrar turno' });
    if (!ok || semana.id !== weekId) return;
  }
  for (const k of claves()) delete cells[k];
  cerrados.add(dayId);
  renderStrip(); renderGrid(); scheduleSave();
}

function removeAssignment(dayId, roleId, index) {
  cellList(dayId, roleId).splice(index, 1);
  renderStrip(); renderGrid(); scheduleSave();
}

/* ---------- Tira de semanas con estado ---------- */
const hoyIso = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
};

async function pintarTiraSemanas() {
  const box = $('week-strip');
  if (!box) return;
  try {
    const existentes = await listarSemanas();
    const porFecha = {};
    for (const w of existentes) porFecha[w.start_date] = w;

    // Ventana: 4 semanas atrás y 8 adelante desde hoy, más todas las que existan
    const base = lunesDe(new Date());
    const fechas = new Set();
    for (let i = -4; i <= 8; i++) fechas.add(sumarDias(base, i * 7));
    for (const w of existentes) fechas.add(w.start_date);
    if (semana) fechas.add(semana.start_date);

    const lista = [...fechas].sort();

    box.innerHTML = '';
    for (const iso of lista) {
      const w = porFecha[iso];
      const base = w ? estadoBase(w) : 'nueva';
      const visible = w ? esVisible(w) : false;
      const modo = w ? modoVisibilidad(w) : 'auto';

      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'wk-chip est-' + base
        + (modo !== 'auto' ? ' wk-manual' : '')
        + (semana && iso === semana.start_date ? ' wk-actual' : '');
      b.innerHTML = '<span class="wk-chip-top">'
        + (w ? iconoOjo(visible) : '')
        + '<span class="wk-chip-fecha"></span></span>'
        + '<span class="wk-chip-estado"></span>';
      b.querySelector('.wk-chip-fecha').textContent = fmtCorto(iso);
      b.querySelector('.wk-chip-estado').textContent =
        base === 'nueva' ? 'Sin crear' : ETIQUETA_ESTADO[base];
      b.classList.add(visible ? 'chip-visible' : 'chip-oculta');
      b.title = etiquetaSemana(iso) + (w ? ' · ' + textoVisibilidad(w) : ' · sin crear');
      if (semana && iso === semana.start_date) b.setAttribute('aria-current', 'true');
      b.addEventListener('click', () => cargar(iso));
      box.appendChild(b);
    }
    const activa = box.querySelector('.wk-actual');
    // Solo en horizontal: scrollIntoView movería también la página
    if (activa) {
      const a = activa.getBoundingClientRect(), c = box.getBoundingClientRect();
      box.scrollLeft += a.left - c.left - (c.width - a.width) / 2;
    }
  } catch (err) {
    console.warn('Tira de semanas:', err.message);
  }
}

/* ---------- Vaciar semana ---------- */
async function accionVaciar() {
  const ok = await confirmar(
    'Se borrarán todos los turnos, notas y días cerrados de ' + etiquetaSemana(semana.start_date)
    + '. La semana seguirá existiendo, pero vacía. ¿Continuar?',
    { textoOk: 'Vaciar semana', peligro: true });
  if (!ok) return;
  try {
    cells = {}; notas = {}; cerrados = new Set();
    await guardarYa();
    renderStrip(); renderGrid();
    toast('Semana vaciada');
  } catch (err) { toast(err.message); }
}

/* ---------- Exportar ---------- */
function datosParaExportar() {
  return {
    negocio: ctx.business.name,
    startDate: semana.start_date,
    DAYS, ROLES, cells, notas, cerrados,
    nombre: (id) => { const w = workerById(id); return w ? w.name : '?'; },
    vacDe: (id, iso) => { const w = workerById(id); return w ? onVacation(w, iso) : false; },
  };
}

async function accionCompartir() {
  const d = datosParaExportar();
  const compartido = await compartirPNG(d);
  if (!compartido) descargarPNG(d);   // si no hay compartir nativo, se descarga
}

/* ---------- Publicación ---------- */

/* Devuelve la lista de incumplimientos de mínimos, como el chequeo de la v1 */
function fallosDeMinimos() {
  const fallos = [];
  for (const d of DAYS) {
    if (dayClosed(d.id)) continue;              // cerrado: no hay mínimos
    if (dayHasAll(d.id)) continue;              // día completo: no aplica
    for (const r of ROLES) {
      const n = cellList(d.id, r.id).length;
      if (n < r.min) fallos.push(`${d.label}: ${r.label} ${n}/${r.min}`);
    }
  }
  return fallos;
}

async function confirmarMinimos(accion) {
  const fallos = fallosDeMinimos();
  if (fallos.length === 0) return true;
  const lista = fallos.slice(0, 6).join(' · ')
    + (fallos.length > 6 ? ` y ${fallos.length - 6} más` : '');
  return confirmar(
    `No se llega al mínimo en ${fallos.length} puesto(s):\n${lista}\n\n¿${accion} igualmente?`,
    { textoOk: accion, peligro: true }
  );
}

async function guardarYa() {
  clearTimeout(saveTimer);
  saveTimer = null;
  await guardarSemana(semana.id, filasParaGuardar(), notas, [...cerrados]);
  setSync('ok');
}

async function cambiarVisibilidad(modo, mensaje, textoOk, peligro = false) {
  const ok = await confirmar(mensaje, { textoOk, peligro });
  if (!ok) return;
  try {
    await guardarYa();
    await setVisibilidad(semana.id, modo);
    semana.visibility = modo;
    pintarSelector();
    pintarTiraSemanas();
    toast(modo === 'hidden' ? 'Oculta para el equipo'
        : modo === 'shown' ? 'Ya la ve el equipo'
        : 'Vuelve al comportamiento automático');
  } catch (err) { toast(err.message); }
}

async function accionMostrar() {
  const fallos = fallosDeMinimos();
  if (fallos.length && !(await confirmarMinimos('Mostrar'))) return;
  cambiarVisibilidad('shown',
    'La semana será visible para el equipo ahora mismo. La fecha programada se conserva.',
    'Mostrar');
}

async function accionOcultar() {
  cambiarVisibilidad('hidden',
    'Dejará de verse por el equipo. El contenido y la fecha programada se conservan; '
    + 'puedes volver a mostrarla cuando quieras.',
    'Ocultar', true);
}

async function accionAuto() {
  cambiarVisibilidad('auto',
    'Volverá al comportamiento automático: se mostrará al llegar su fecha y se archivará '
    + 'cuando la semana termine.',
    'Automático');
}

/* Con la visibilidad fijada a mano, guardar solo la fecha no cambiaría nada:
   manda lo manual. Se explica el efecto real antes de volver a automático. */
async function confirmarSalirDeManual({ cuando, futura }) {
  const modo = modoVisibilidad(semana);
  if (modo === 'auto') return true;
  let msg;
  if (semanaTerminada(semana.start_date)) {
    msg = 'Esta semana está ' + (modo === 'hidden' ? 'oculta' : 'mostrada') + ' a mano y ya terminó. '
      + 'Si sigues, se guarda la fecha y vuelve a automático: quedará archivada y el equipo no la verá.';
  } else if (modo === 'hidden') {
    msg = 'Esta semana está oculta a mano: guardar solo la fecha no la publicaría. '
      + 'Si sigues, vuelve a automático y el equipo la verá '
      + (futura ? 'cuando llegue la fecha: ' + cuando + '.' : 'ahora mismo, porque esa fecha ya pasó.');
  } else if (futura) {
    msg = 'Ahora la ve el equipo porque la mostraste a mano. Si sigues, vuelve a automático y '
      + 'dejará de verla hasta la fecha: ' + cuando + '.';
  } else {
    msg = 'Esta semana está mostrada a mano. Si sigues, vuelve a automático; el equipo la seguirá '
      + 'viendo, porque esa fecha ya pasó.';
  }
  return confirmar(msg, { textoOk: 'Programar' });
}

/* manualIso null = regla por defecto */
async function programar(manualIso, aviso) {
  const salirDeManual = modoVisibilidad(semana) !== 'auto';
  try {
    await guardarYa();
    const at = await programarSemana(semana.id, manualIso);
    semana.publish_at = at;
    semana.publish_at_manual = manualIso !== null;
    semana.status = new Date(at) <= new Date() ? 'published' : 'scheduled';
    if (salirDeManual) {
      await setVisibilidad(semana.id, 'auto');
      semana.visibility = 'auto';
    }
    toast(aviso(at));
  } catch (err) { toast(err.message); }
  pintarSelector();
  pintarTiraSemanas();
}

async function accionProgramar() {
  if (!(await confirmarMinimos('Programar'))) return;
  if (!(await confirmarSalirDeManual(reglaPorDefecto()))) return;
  const tz = (ctx.business.config.publish || {}).tz;
  await programar(null, (at) => 'Se publicará el ' + fmtMomento(at, tz));
}

/* Diálogo de fecha y hora. Resuelve con el valor del campo, o null si cancela. */
function pedirFecha(valorInicial) {
  return new Promise((resolve) => {
    const bg = document.createElement('div');
    bg.className = 'modal-bg';
    const caja = document.createElement('form');
    caja.className = 'modal modal-form';
    caja.innerHTML =
      '<label class="modal-campo"><span class="modal-et">Fecha y hora de publicación de esta semana</span>'
      + '<input type="datetime-local" class="modal-input" required></label>'
      + '<div class="row"><button type="button" class="btn">Cancelar</button>'
      + '<button type="submit" class="btn primary">Guardar</button></div>';
    const inp = caja.querySelector('input');
    inp.value = valorInicial;

    function cerrar(v) {
      document.removeEventListener('keydown', porTeclado);
      bg.remove();
      resolve(v);
    }
    function porTeclado(e) { if (e.key === 'Escape') cerrar(null); }
    caja.addEventListener('submit', (e) => { e.preventDefault(); cerrar(inp.value); });
    caja.querySelector('button[type=button]').addEventListener('click', () => cerrar(null));
    bg.addEventListener('click', (e) => { if (e.target === bg) cerrar(null); });
    document.addEventListener('keydown', porTeclado);

    bg.appendChild(caja);
    document.body.appendChild(bg);
    inp.focus();
  });
}

async function accionFechaManual() {
  let inicial = '';
  if (semana.publish_at) {
    const d = new Date(semana.publish_at);
    const p = (n) => String(n).padStart(2, '0');
    inicial = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  const valor = await pedirFecha(inicial);
  if (valor === null) return;
  if (!valor) { toast('Elige fecha y hora'); return; }
  if (!(await confirmarMinimos('Programar'))) return;
  const iso = localAIso(valor);
  const tz = (ctx.business.config.publish || {}).tz;
  if (!(await confirmarSalirDeManual(
    { cuando: fmtMomento(iso, tz), futura: new Date(iso) > new Date() }))) return;
  await programar(iso, () => 'Publicación fijada para esta semana');
}

/* ---------- Menús y leyenda ---------- */
function menuPublicacion() {
  if (!semana) return;
  const visible = esVisible(semana);
  const modo = modoVisibilidad(semana);
  const items = [];
  if (!visible) {
    items.push({ texto: 'Publicar ahora',
      nota: 'El equipo la ve desde este momento.', alElegir: accionMostrar });
  }
  items.push({ texto: 'Publicar el ' + reglaPorDefecto().nombre,
    nota: 'La regla por defecto: se verá sola al llegar ese momento.', alElegir: accionProgramar });
  items.push({ texto: 'Elegir fecha y hora…',
    nota: 'Solo para esta semana.', alElegir: accionFechaManual });
  if (visible) {
    items.push({ texto: 'Ocultar al equipo',
      nota: 'Deja de verla. No se borra nada.', alElegir: accionOcultar });
  }
  if (modo !== 'auto') {
    items.push({ texto: 'Volver a automático',
      nota: 'Vuelve a mandar la fecha programada.', alElegir: accionAuto });
  }
  abrirMenu($('btn-publicar'), items, { titulo: 'Publicación' });
}

function menuAcciones() {
  if (!semana) return;
  abrirMenu($('btn-acciones'), [
    { texto: 'Copiar de otra semana…', alElegir: accionCopiarDe },
    { texto: 'Vaciar semana', peligro: true, alElegir: accionVaciar },
    'separador',
    { texto: 'Descargar imagen (PNG)', alElegir: () => descargarPNG(datosParaExportar()) },
    { texto: 'Compartir', nota: 'WhatsApp u otras apps.', alElegir: accionCompartir },
    { texto: 'Imprimir', alElegir: () => imprimir(datosParaExportar()) },
    'separador',
    { texto: 'Qué significan los colores', alElegir: mostrarLeyenda },
  ]);
}

function mostrarLeyenda() {
  const ancla = $('btn-acciones');
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  const caja = document.createElement('div');
  caja.className = 'modal modal-leyenda';
  caja.setAttribute('role', 'dialog');
  caja.setAttribute('aria-modal', 'true');
  caja.setAttribute('aria-label', 'Qué significan los colores');
  const lista = (titulo, filas) => '<h3>' + titulo + '</h3><ul>' + filas.map(([cls, txt]) =>
    '<li><i class="ley ' + cls + '" aria-hidden="true"></i>' + txt + '</li>').join('') + '</ul>';
  caja.innerHTML =
    lista('Semanas', [
      ['est-draft', 'Borrador: sin fecha de publicación'],
      ['est-scheduled', 'Programada: se publicará sola'],
      ['est-publicada', 'Publicada'],
      ['est-archivada', 'Archivada: ya terminó'],
      ['est-nueva', 'Sin crear'],
    ]) +
    '<p>El ojo indica si la ve el equipo; tachado, no la ve. Un borde interior marca '
    + 'que la visibilidad se fijó a mano.</p>' +
    lista('Trabajadores', [
      ['ley-over', 'Tiene turnos de más'],
      ['ley-full', 'En gris: turnos completos'],
      ['ley-vac', 'Vacaciones esta semana (🏖)'],
    ]) +
    '<div class="row"><button type="button" class="btn primary">Entendido</button></div>';
  const ok = caja.querySelector('button');

  function cerrar() {
    document.removeEventListener('keydown', porTeclado);
    bg.remove();
    ancla.focus({ preventScroll: true });
  }
  function porTeclado(e) { if (e.key === 'Escape') cerrar(); }
  ok.addEventListener('click', cerrar);
  bg.addEventListener('click', (e) => { if (e.target === bg) cerrar(); });
  document.addEventListener('keydown', porTeclado);

  bg.appendChild(caja);
  document.body.appendChild(bg);
  ok.focus();
}

async function accionCopiarDe() {
  try {
    const todas = (await listarSemanas()).filter((w) => w.id !== semana.id);
    if (todas.length === 0) { toast('No hay otras semanas para copiar'); return; }
    const elegida = await elegirOpcion('Copiar el contenido de…', todas.slice(0, 20).map((w) => ({
      valor: w.id,
      etiqueta: etiquetaSemana(w.start_date),
      nota: w.status === 'draft' ? 'Borrador'
          : w.status === 'scheduled' ? 'Programada' : 'Publicada',
    })));
    if (!elegida) return;
    const ok = await confirmar(
      'Se reemplazará todo el contenido de la semana en edición. ¿Continuar?',
      { textoOk: 'Copiar', peligro: true });
    if (!ok) return;
    // Lo pendiente de guardar se descarta: si saltara ahora, pisaría lo copiado
    const habiaPendiente = saveTimer !== null;
    clearTimeout(saveTimer);
    saveTimer = null;
    try {
      await copiarSemana(elegida, semana.id);
    } catch (err) {
      if (habiaPendiente) scheduleSave();   // no se copió: lo editado sí se guarda
      throw err;
    }
    // Y lo tocado mientras se copiaba, igual
    clearTimeout(saveTimer);
    saveTimer = null;
    await cargar(semana.start_date);
    toast('Semana copiada');
  } catch (err) { toast(err.message); }
}

/* ---------- API pública de la pestaña ---------- */
export function initCuadrante() {
  $('wk-prev').addEventListener('click', () => cargar(sumarDias(semana.start_date, -7)));
  $('wk-next').addEventListener('click', () => cargar(sumarDias(semana.start_date, 7)));
  $('wk-hoy').addEventListener('click', () => cargar(lunesDe(new Date())));
  $('wk-titulo').addEventListener('click', () => {
    const inp = $('wk-date');
    try { inp.showPicker(); }
    catch (_) { inp.focus(); inp.click(); }
  });
  $('wk-date').addEventListener('change', () => {
    const v = $('wk-date').value;
    if (!v) return;
    const [y, m, d] = v.split('-').map(Number);
    cargar(lunesDe(new Date(y, m - 1, d)));
  });
  $('btn-publicar').addEventListener('click', menuPublicacion);
  $('btn-acciones').addEventListener('click', menuAcciones);
  $('btn-avisar-cambios').addEventListener('click', accionAvisarCambios);
}

/* En fila: «Editar» desde «Todas las semanas» llama dos veces seguidas (al
   cambiar de pestaña y con la semana elegida) y cargar() descarta la segunda
   si la primera sigue en marcha. */
let cola = Promise.resolve();
export function abrirCuadrante(startIso = null) {
  cola = cola
    .then(() => cargar(startIso || (semana ? semana.start_date : lunesDe(new Date()))))
    .catch((err) => toast(err.message));
  return cola;
}
