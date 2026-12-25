// Panel de hoy: lo que el gestor necesita ver de un vistazo al abrir la app.
import { toast } from './toast.js';
import { ctx } from '../auth.js';
import { listarEquipo } from '../data/equipo.js';
import { jornadaHoy, diaDe } from '../data/fichaje.js';
import { contarPendientes } from '../data/solicitudes.js';
import { pendientesDeHoy } from './tareas.js';
import { marcarHecha, desmarcar, tocaHoy, listarTareas } from '../data/tareas.js';
import { completadas } from '../data/tareas.js';
import {
  lunesDe, sumarDias, etiquetaSemana, buscarSemana, cargarAsignaciones,
  esVisible, estadoBase, ETIQUETA_ESTADO,
} from '../data/semanas.js';

const ALL_ID = 'ALL';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g,
  (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

let alIrA = null;   // callback para saltar a otra pestaña

export function initHoy(navegar) { alIrA = navegar; }

const hoyIso = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
};

/* destino: al encargado este panel se le pinta DENTRO de su "Hoy" de
   empleado, debajo de sus turnos, para que tenga una sola pestaña Hoy y
   no dos. Cuando va empotrado se salta la cabecera con la fecha —arriba
   ya hay una— y en su lugar va un título que separa lo suyo del equipo. */
export async function abrirHoy(destino = null) {
  const empotrado = !!destino;
  const cont = destino || $('panel-hoy');
  if (!cont) return;
  // Empotrado, el título va desde el primer momento: también si luego falla
  const titulo = () => {
    if (!empotrado) return;
    const sep = document.createElement('h2');
    sep.className = 'hoy-sep';
    sep.textContent = 'El equipo hoy';
    cont.prepend(sep);
  };
  cont.innerHTML = '<span class="empty-note">Cargando…</span>';
  titulo();
  try {
    const hoy = hoyIso();
    const lunes = lunesDe(new Date());
    /* El encargado no resuelve solicitudes ni tiene esa pestaña, y
       contarPendientes() lee `requests`, que es de gestor: llamarla desde
       su sesión tumbaría el Promise.all entero y dejaría el panel vacío. */
    const [equipo, semana, pendientes] = await Promise.all([
      listarEquipo(),
      buscarSemana(lunes),
      ctx.supervision ? Promise.resolve(0) : contarPendientes(),
    ]);

    cont.innerHTML = '';
    if (empotrado) titulo();
    else cont.appendChild(cabecera(hoy, semana, lunes));

    /* Primero lo que pide acción; debajo, en dos columnas en pantallas
       anchas, quién trabaja y el resto. */
    const zona = (clase, padre) => {
      const z = document.createElement('div');
      z.className = clase;
      padre.appendChild(z);
      return z;
    };
    const accion = zona('hoy-accion', cont);
    const rejilla = zona('hoy-rejilla', cont);
    const principal = zona('hoy-principal', rejilla);
    const lateral = zona('hoy-lateral', rejilla);

    /* Cada tarjeta por separado. Antes iban sueltas bajo un solo try: si
       una fallaba —una consulta que ese rol no puede hacer, por ejemplo—
       el catch vaciaba el panel ENTERO y no quedaba ni rastro de por qué.
       Así cae solo la que falla y dice qué pasó. */
    const añadir = async (donde, fn) => {
      try {
        const el = await fn();
        if (el) (typeof donde === 'function' ? donde(el) : donde).appendChild(el);
      } catch (err) {
        const p = panel(null);
        p.appendChild(vacio('No se pudo cargar esta parte: ' + err.message));
        (typeof donde === 'function' ? lateral : donde).appendChild(p);
      }
    };

    // El fichaje se consulta una vez: alimenta la alerta y el resumen
    const jornada = ctx.fichajeActivo ? jornadaHoy().catch(() => []) : Promise.resolve([]);

    if (pendientes > 0) accion.appendChild(tarjetaSolicitudes(pendientes));
    await añadir(accion, async () => tarjetaSinCerrar(await jornada));
    // Sin fallos no pide nada: la confirmación se va al final
    if (semana) {
      await añadir((el) => (el.dataset.ok ? lateral : accion), () => tarjetaMinimos(semana));
    }
    const minimosOk = lateral.firstElementChild;
    await añadir(principal, () => tarjetaTurnosHoy(hoy, lunes, semana, equipo));
    await añadir(principal, async () => tarjetaFichaje(await jornada));
    await añadir(lateral, () => tarjetaTareas());
    await añadir(lateral, () => tarjetaVacaciones(hoy, equipo));
    await añadir(lateral, () => tarjetaProximasVacaciones(hoy, equipo));
    if (minimosOk) lateral.appendChild(minimosOk);
  } catch (err) {
    /* Aquí solo se llega si falla la carga común (equipo o semana). Se
       deja escrito en el panel y no solo en un toast, que se va solo y
       deja la pantalla en blanco sin explicación. */
    cont.innerHTML = '';
    titulo();
    const p = panel(null);
    p.appendChild(vacio('No se pudo cargar: ' + err.message + '. Vuelve a abrir la pestaña para reintentarlo.'));
    cont.appendChild(p);
    toast(err.message);
  }
}

function panel(titulo) {
  const p = document.createElement('div');
  p.className = 'panel';
  if (titulo) {
    const h = document.createElement('h2');
    h.textContent = titulo;
    p.appendChild(h);
  }
  return p;
}

function cabecera(hoy, semana, lunes) {
  const p = panel(null);
  p.className = 'panel panel-hoy-cab';
  const f = new Date(hoy + 'T12:00:00');
  const t = document.createElement('div');
  t.className = 'hoy-fecha';
  t.textContent = f.toLocaleDateString('es-ES',
    { weekday: 'long', day: 'numeric', month: 'long' });
  const sub = document.createElement('div');
  sub.className = 'hoy-sub';
  if (!semana) {
    sub.textContent = 'La semana en curso (' + etiquetaSemana(lunes) + ') todavía no existe.';
  } else {
    sub.textContent = etiquetaSemana(lunes) + ' · ' + ETIQUETA_ESTADO[estadoBase(semana)]
      + (esVisible(semana) ? ' · la ve el equipo' : ' · el equipo no la ve');
  }
  p.append(t, sub);
  return p;
}

/* Fichaje de hoy. jornada_hoy() dice quién está dentro; dentro "desde" un
   día que no es hoy = jornada que nadie cerró. */
function repartoFichaje(estado) {
  const hoy = diaDe(new Date());
  const dentro = estado.filter((w) => w.dentro);
  const colgadas = dentro.filter((w) => w.desde && diaDe(w.desde) !== hoy);
  return { colgadas, trabajando: dentro.filter((w) => !colgadas.includes(w)) };
}

/* Lo que de verdad importa: una entrada sin su salida estropea el registro
   que se entrega a inspección, y hasta ahora solo se veía si el gestor
   entraba al árbol del registro y se fijaba. */
function tarjetaSinCerrar(estado) {
  const { colgadas } = repartoFichaje(estado);
  if (!colgadas.length) return null;
  const av = document.createElement('button');
  av.type = 'button';
  av.className = 'hoy-alerta hoy-alerta-mal';
  av.innerHTML = '<span class="hoy-alerta-num">' + colgadas.length + '</span>'
    + '<span class="hoy-alerta-txt">' + (colgadas.length === 1
        ? 'jornada sin cerrar de un día anterior'
        : 'jornadas sin cerrar de días anteriores')
    + ': ' + esc(colgadas.map((w) => w.name).join(', ')) + '</span>'
    + '<span class="hoy-alerta-ir">Corregir →</span>';
  av.addEventListener('click', () => alIrA && alIrA('fichaje'));
  return av;
}

function tarjetaFichaje(estado) {
  if (!estado.length) return null;
  const { trabajando } = repartoFichaje(estado);
  const segHoy = estado.reduce((s, w) => s + (Number(w.seg_hoy) || 0), 0);

  const p = panel('Fichaje de hoy');

  const fila = document.createElement('div');
  fila.className = 'hoy-fich-cifras';
  fila.innerHTML =
    '<div><b>' + trabajando.length + '</b><span>trabajando</span></div>'
    + '<div><b>' + hms(segHoy) + '</b><span>fichadas hoy</span></div>';
  p.appendChild(fila);

  if (trabajando.length) {
    const n = document.createElement('div');
    n.className = 'hoy-fich-nombres';
    n.textContent = trabajando.map((w) => w.name).join(', ');
    p.appendChild(n);
  }
  return p;
}

function hms(seg) {
  const t = Math.max(0, Math.floor(Number(seg) || 0));
  const p = (n) => String(n).padStart(2, '0');
  return p(Math.floor(t / 3600)) + ':' + p(Math.floor((t % 3600) / 60));
}

function tarjetaSolicitudes(n) {
  const p = panel(null);
  p.className = 'panel panel-alerta';
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'hoy-alerta';
  b.innerHTML = '<span class="hoy-alerta-num">' + n + '</span>'
    + '<span class="hoy-alerta-txt">' + (n === 1 ? 'solicitud pendiente' : 'solicitudes pendientes') + '</span>'
    + '<span class="hoy-alerta-ir">Ver →</span>';
  b.addEventListener('click', () => alIrA && alIrA('solicitudes'));
  p.appendChild(b);
  return p;
}

async function tarjetaTurnosHoy(hoy, lunes, semana, equipo) {
  const p = panel('Hoy trabajan');
  if (!semana) {
    p.appendChild(vacio(ctx.supervision
      ? 'Todavía no hay cuadrante para esta semana.'
      : 'No hay cuadrante para esta semana. Créalo en la pestaña Cuadrante.'));
    return p;
  }
  const cfg = semana.config_snapshot || {};
  const DAYS = cfg.days || [];
  const ROLES = cfg.roles || [];

  // Columnas que corresponden a hoy (día y, si existe, noche)
  const base = DAYS.filter((d) => !d.night);
  const idx = Math.round((new Date(hoy) - new Date(lunes)) / 86400000);
  const hoyBase = base[idx];
  if (!hoyBase) {
    p.appendChild(vacio('Hoy no es un día del cuadrante.'));
    return p;
  }
  const columnas = DAYS.filter((d) => d.id === hoyBase.id || d.id === hoyBase.id + 'N');

  const filas = await cargarAsignaciones(semana.id);
  const nombre = (id) => (equipo.find((w) => w.id === id) || {}).name || '?';

  let algo = false;
  for (const col of columnas) {
    const bloque = document.createElement('div');
    bloque.className = 'hoy-col';
    const h = document.createElement('div');
    h.className = 'hoy-col-nom';
    h.textContent = col.label;
    if (col.desde && col.hasta) {
      const hor = document.createElement('span');
      hor.className = 'hoy-col-hor';
      hor.textContent = col.desde + ' – ' + col.hasta;
      h.appendChild(hor);
    }
    bloque.appendChild(h);

    const delDia = filas.filter((a) => a.day_id === col.id);
    if ((semana.closed_days || []).includes(col.id)) {
      const chip = document.createElement('span');
      chip.className = 'persona-chip persona-cerrado';
      chip.textContent = 'CERRADO';
      bloque.appendChild(chip);
      algo = true;
    } else if (delDia.some((a) => a.is_all)) {
      const chip = document.createElement('span');
      chip.className = 'persona-chip persona-todos';
      chip.textContent = 'TODOS';
      bloque.appendChild(chip);
      algo = true;
    } else if (delDia.length === 0) {
      bloque.appendChild(vacio('Nadie asignado.'));
    } else {
      for (const r of ROLES) {
        const gente = delDia.filter((a) => a.position_id === r.id);
        if (gente.length === 0) continue;
        const fila = document.createElement('div');
        fila.className = 'hoy-rol';
        const et = document.createElement('span');
        et.className = 'hoy-rol-nom';
        et.textContent = r.label;
        const caja = document.createElement('span');
        caja.className = 'hoy-rol-gente';
        for (const a of gente) {
          const ficha = document.createElement('span');
          ficha.className = 'persona-chip rol-' + (ROLES.indexOf(r) % 3);
          ficha.textContent = nombre(a.worker_id);
          caja.appendChild(ficha);
        }
        fila.append(et, caja);
        bloque.appendChild(fila);
        algo = true;
      }
    }
    p.appendChild(bloque);
  }
  if (!algo && columnas.length) p.appendChild(vacio('Nadie asignado hoy.'));
  return p;
}

function tarjetaVacaciones(hoy, equipo) {
  const p = panel('De vacaciones hoy');
  const deVacas = equipo.filter((w) =>
    (w.vacs || []).some((v) => v.start_date <= hoy && v.end_date >= hoy));
  if (deVacas.length === 0) {
    p.appendChild(vacio('Nadie está de vacaciones hoy.'));
    return p;
  }
  const lista = document.createElement('div');
  lista.className = 'hoy-vacas';
  for (const w of deVacas) {
    const v = w.vacs.find((x) => x.start_date <= hoy && x.end_date >= hoy);
    const el = document.createElement('div');
    el.className = 'hoy-vac';
    el.innerHTML = '<span>🏖 <b>' + esc(w.name) + '</b></span>'
      + '<span class="hoy-vac-hasta">hasta el ' + v.end_date.split('-').reverse().slice(0, 2).join('/') + '</span>'
      + (v.note ? '<span class="hoy-vac-nota">' + esc(v.note) + '</span>' : '');
    lista.appendChild(el);
  }
  p.appendChild(lista);
  return p;
}

/* Avisos de vacaciones que empiezan en los próximos 14 días */
function tarjetaProximasVacaciones(hoy, equipo) {
  const p = panel('Vacaciones próximas (2 semanas)');
  const limite = sumarDias(hoy, 14);
  const proximas = [];
  for (const w of equipo) {
    for (const v of (w.vacs || [])) {
      if (v.start_date > hoy && v.start_date <= limite) {
        proximas.push({ nombre: w.name, ...v });
      }
    }
  }
  proximas.sort((a, b) => a.start_date.localeCompare(b.start_date));

  if (proximas.length === 0) {
    p.appendChild(vacio('Nadie empieza vacaciones en las próximas dos semanas.'));
    return p;
  }
  const lista = document.createElement('div');
  lista.className = 'hoy-vacas';
  for (const v of proximas) {
    const dias = Math.round((new Date(v.start_date) - new Date(hoy)) / 86400000);
    const el = document.createElement('div');
    el.className = 'hoy-vac hoy-vac-prox';
    el.innerHTML = '<span>🏖 <b>' + esc(v.nombre) + '</b></span>'
      + '<span class="hoy-vac-hasta">'
      + (dias === 1 ? 'mañana' : 'en ' + dias + ' días')
      + ' · del ' + v.start_date.split('-').reverse().slice(0, 2).join('/')
      + ' al ' + v.end_date.split('-').reverse().slice(0, 2).join('/') + '</span>'
      + (v.note ? '<span class="hoy-vac-nota">' + esc(v.note) + '</span>' : '');
    lista.appendChild(el);
  }
  p.appendChild(lista);
  return p;
}

/* Checklist del día, marcable desde aquí mismo */
async function tarjetaTareas() {
  const p = panel('Tareas de hoy');
  const cont = document.createElement('div');
  cont.className = 'hoy-tareas';
  p.appendChild(cont);

  async function pintar() {
    cont.innerHTML = '<span class="empty-note">Cargando…</span>';
    try {
      const iso = hoyIso();
      const lista = (await listarTareas(true)).filter((t) => tocaHoy(t, iso));
      const hechas = new Set((await completadas(iso, iso)).map((c) => c.task_id));

      cont.innerHTML = '';
      if (lista.length === 0) {
        cont.appendChild(vacio('No hay tareas para hoy. Puedes añadirlas en Tareas.'));
        cont.appendChild(irATareas());
        return;
      }
      const pend = lista.filter((t) => !hechas.has(t.id)).length;
      const res = document.createElement('div');
      res.className = 'hoy-tareas-res';
      res.textContent = pend === 0
        ? 'Todas hechas por hoy ✓'
        : pend + (pend === 1 ? ' pendiente' : ' pendientes') + ' de ' + lista.length;
      cont.appendChild(res);

      for (const t of lista) {
        const hecha = hechas.has(t.id);
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'tarea-chip' + (hecha ? ' hecha' : '');
        chip.innerHTML = '<span class="tarea-chip-caja">' + (hecha ? '✓' : '') + '</span>'
          + '<span class="tarea-chip-txt"></span>';
        chip.querySelector('.tarea-chip-txt').textContent = t.title;
        chip.title = hecha ? 'Marcar como pendiente' : 'Marcar como hecha';
        chip.addEventListener('click', async () => {
          chip.disabled = true;
          try {
            if (hecha) await desmarcar(t.id, iso);
            else await marcarHecha(t.id, iso);
            await pintar();
          } catch (err) { toast(err.message); chip.disabled = false; }
        });
        cont.appendChild(chip);
      }

      cont.appendChild(irATareas());
    } catch (err) {
      cont.innerHTML = '';
      cont.appendChild(vacio('No se pudieron cargar las tareas.'));
    }
  }

  await pintar();
  return p;
}

function irATareas() {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'btn small';
  b.textContent = 'Ir a Tareas';
  b.addEventListener('click', () => alIrA && alIrA('tareas'));
  return b;
}

async function tarjetaMinimos(semana) {
  const p = panel('Puestos por debajo del mínimo');
  const cfg = semana.config_snapshot || {};
  const DAYS = cfg.days || [];
  const ROLES = cfg.roles || [];
  const filas = await cargarAsignaciones(semana.id);

  const cuenta = {};
  for (const a of filas) cuenta[a.day_id + '|' + a.position_id] =
    (cuenta[a.day_id + '|' + a.position_id] || 0) + 1;
  const conTodos = new Set(filas.filter((a) => a.is_all).map((a) => a.day_id));

  const fallos = [];
  for (const d of DAYS) {
    if ((semana.closed_days || []).includes(d.id)) continue;   // cerrado: no hay mínimos
    if (conTodos.has(d.id)) continue;
    for (const r of ROLES) {
      const n = cuenta[d.id + '|' + r.id] || 0;
      if (n < r.min) fallos.push({ dia: d.label, rol: r.label, n, min: r.min });
    }
  }
  if (fallos.length === 0) {
    p.dataset.ok = '1';
    p.appendChild(vacio('Todos los puestos cubiertos esta semana. ✓'));
    return p;
  }
  /* Resumen corto —tres columnas, dos puestos de cada una—: el detalle está
     en el cuadrante y aquí no debe tapar quién trabaja hoy */
  const porDia = new Map();
  for (const f of fallos) {
    if (!porDia.has(f.dia)) porDia.set(f.dia, []);
    porDia.get(f.dia).push(f.rol + ' ' + f.n + '/' + f.min);
  }
  const lista = document.createElement('div');
  lista.className = 'hoy-min-list';
  for (const [dia, puestos] of [...porDia].slice(0, 3)) {
    const el = document.createElement('div');
    el.className = 'hoy-min';
    el.innerHTML = '<span class="hoy-min-dia">' + esc(dia) + '</span>'
      + '<span class="hoy-min-num">' + esc(puestos.slice(0, 2).join(' · '))
      + (puestos.length > 2 ? ' · y ' + (puestos.length - 2) + ' más' : '') + '</span>';
    lista.appendChild(el);
  }
  if (porDia.size > 3) {
    lista.appendChild(vacio('Y ' + (porDia.size - 3) + (porDia.size === 4 ? ' columna más' : ' columnas más') + ' por cubrir.'));
  }
  p.appendChild(lista);
  /* El encargado no tiene el cuadrante del gestor: se le manda al de
     empleado, que es el mismo publicado pero de solo lectura. */
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'btn small';
  b.textContent = ctx.supervision ? 'Ver el cuadrante' : 'Ir al cuadrante';
  b.addEventListener('click', () =>
    alIrA && alIrA(ctx.supervision ? 'emp-cuadrante' : 'cuadrante'));
  p.appendChild(b);
  return p;
}

function vacio(txt) {
  const s = document.createElement('span');
  s.className = 'empty-note';
  s.textContent = txt;
  return s;
}
