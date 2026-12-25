// Pestaña Semanas: registro completo agrupado por año y mes. v15
import { toast } from './toast.js';
import { confirmar } from './confirmar.js';
import { botonMenu } from './menu.js';
import { ctx } from '../auth.js';
import {
  listarSemanas, etiquetaSemana, fmtMomento, localAIso,
  programarSemana, borrarSemana, setVisibilidad,
  estadoBase, esVisible, modoVisibilidad, iconoOjo, textoVisibilidad,
  ETIQUETA_ESTADO, contarSemanasRango, borrarSemanasRango,
} from '../data/semanas.js';

const $ = (id) => document.getElementById(id);
const MESES = ['enero','febrero','marzo','abril','mayo','junio',
               'julio','agosto','septiembre','octubre','noviembre','diciembre'];
let alEditar = null;
// Años que se han plegado o desplegado a mano: se respeta al repintar
const abiertos = new Map();

export function initProgramadas(onEditar) { alEditar = onEditar; }

export async function abrirProgramadas() {
  const cont = $('lista-semanas');
  cont.innerHTML = '<span class="empty-note">Cargando…</span>';
  try {
    pintar(await listarSemanas());
  } catch (err) {
    cont.innerHTML = '';
    toast(err.message);
  }
}

function contador(n) {
  const s = document.createElement('span');
  s.className = 'grupo-num';
  s.textContent = n + (n === 1 ? ' semana' : ' semanas');
  return s;
}

function pintar(semanas) {
  const cont = $('lista-semanas');
  cont.innerHTML = '';
  if (semanas.length === 0) {
    cont.innerHTML = '<span class="empty-note">Todavía no hay semanas. Crea una desde la pestaña Cuadrante.</span>';
    return;
  }

  // Agrupar: año → mes → semanas (ya vienen ordenadas de más nueva a más antigua)
  const porAño = {};
  for (const w of semanas) {
    const [y, m] = w.start_date.split('-').map(Number);
    ((porAño[y] ||= {})[m] ||= []).push(w);
  }

  for (const año of Object.keys(porAño).sort((a, b) => b - a)) {
    const bloqueAño = document.createElement('div');
    bloqueAño.className = 'grupo-año';

    const cabAño = document.createElement('div');
    cabAño.className = 'grupo-cab grupo-cab-año';
    const tAño = document.createElement('h3');
    const bAño = document.createElement('button');
    bAño.type = 'button';
    bAño.className = 'grupo-plegar';
    bAño.textContent = año;
    tAño.appendChild(bAño);
    const nAño = Object.values(porAño[año]).reduce((n, arr) => n + arr.length, 0);
    cabAño.append(tAño, contador(nAño),
      botonMenu('Acciones del año ' + año, () => [{
        texto: 'Borrar todo ' + año, peligro: true,
        alElegir: () => borrarRango(`${año}-01-01`, `${año}-12-31`, 'todo el año ' + año),
      }]));

    const cuerpo = document.createElement('div');
    const abierto = abiertos.has(año)
      ? abiertos.get(año) : Number(año) >= new Date().getFullYear();
    cuerpo.hidden = !abierto;
    bAño.setAttribute('aria-expanded', String(abierto));
    bAño.addEventListener('click', () => {
      cuerpo.hidden = !cuerpo.hidden;
      abiertos.set(año, !cuerpo.hidden);
      bAño.setAttribute('aria-expanded', String(!cuerpo.hidden));
    });
    bloqueAño.append(cabAño, cuerpo);

    for (const mes of Object.keys(porAño[año]).sort((a, b) => b - a)) {
      const lista = porAño[año][mes];
      const cabMes = document.createElement('div');
      cabMes.className = 'grupo-cab grupo-cab-mes';
      const tMes = document.createElement('h4');
      tMes.textContent = MESES[mes - 1];
      const ultimo = new Date(año, mes, 0).getDate();
      const menuMes = botonMenu('Acciones de ' + MESES[mes - 1] + ' de ' + año, () => [{
        texto: 'Borrar mes', peligro: true,
        alElegir: () => borrarRango(`${año}-${String(mes).padStart(2,'0')}-01`,
                                    `${año}-${String(mes).padStart(2,'0')}-${ultimo}`,
                                    MESES[mes - 1] + ' de ' + año),
      }]);
      cabMes.append(tMes, contador(lista.length), menuMes);
      cuerpo.appendChild(cabMes);

      const tarjetas = document.createElement('div');
      tarjetas.className = 'week-cards';
      for (const w of lista) tarjetas.appendChild(fila(w));
      cuerpo.appendChild(tarjetas);
    }
    cont.appendChild(bloqueAño);
  }
}

function fila(w) {
  const tz = (ctx.business.config.publish || {}).tz;
  const base = estadoBase(w);
  const visible = esVisible(w);
  const modo = modoVisibilidad(w);

  const f = document.createElement('div');
  f.className = 'week-row';

  const t = document.createElement('div');
  t.className = 'week-title';
  t.textContent = etiquetaSemana(w.start_date);

  // Dos indicadores separados: chip (estado) y ojo (visibilidad)
  const marcas = document.createElement('div');
  marcas.className = 'week-marcas';

  const chip = document.createElement('span');
  chip.className = 'status-chip est-' + base;
  chip.textContent = ETIQUETA_ESTADO[base];

  const ojo = document.createElement('span');
  ojo.className = 'ojo ' + (visible ? 'ojo-on' : 'ojo-off')
    + (modo !== 'auto' ? ' ojo-manual' : '');
  ojo.innerHTML = iconoOjo(visible) + '<span>' + textoVisibilidad(w) + '</span>';

  marcas.append(chip, ojo);

  const sub = document.createElement('div');
  sub.className = 'week-sub';
  sub.textContent = !w.publish_at ? 'Sin fecha de publicación'
    : (base === 'scheduled' ? 'Se publica el ' : 'Fecha de publicación: ')
      + fmtMomento(w.publish_at, tz)
      + (w.publish_at_manual ? ' · fecha propia' : '');

  const acciones = document.createElement('div');
  acciones.className = 'week-actions';

  const bEd = document.createElement('button');
  bEd.type = 'button'; bEd.className = 'btn small'; bEd.textContent = 'Editar';
  bEd.setAttribute('aria-label', 'Editar ' + etiquetaSemana(w.start_date));
  bEd.addEventListener('click', () => alEditar && alEditar(w.start_date));

  acciones.append(bEd, botonMenu('Más acciones de ' + etiquetaSemana(w.start_date),
    () => menuSemana(w, f)));
  f.append(t, marcas, sub, acciones);
  return f;
}

function menuSemana(w, f) {
  const visible = esVisible(w);
  const items = [{
    texto: visible ? 'Ocultar al equipo' : 'Mostrar al equipo',
    alElegir: () => cambiarVisible(w, visible),
  }];
  if (modoVisibilidad(w) !== 'auto') {
    items.push({ texto: 'Volver a automático', alElegir: () => volverAuto(w) });
  }
  items.push({ texto: 'Cambiar fecha', alElegir: () => abrirFecha(w, f) });
  if (w.publish_at_manual) {
    items.push({ texto: 'Fecha por defecto', alElegir: () => fechaPorDefecto(w) });
  }
  items.push('separador',
    { texto: 'Eliminar semana', peligro: true, alElegir: () => eliminar(w) });
  return items;
}

async function cambiarVisible(w, visible) {
  const ok = await confirmar(
    visible
      ? 'Dejará de verse por el equipo. El contenido y la fecha programada se conservan.'
      : 'Será visible para el equipo ahora mismo. La fecha programada se conserva.',
    { textoOk: visible ? 'Ocultar' : 'Mostrar', peligro: visible });
  if (!ok) return;
  try { await setVisibilidad(w.id, visible ? 'hidden' : 'shown'); abrirProgramadas(); }
  catch (err) { toast(err.message); }
}

async function volverAuto(w) {
  try { await setVisibilidad(w.id, 'auto'); toast('Comportamiento automático'); abrirProgramadas(); }
  catch (err) { toast(err.message); }
}

async function fechaPorDefecto(w) {
  try { await programarSemana(w.id, null); toast('Vuelve a la regla por defecto'); abrirProgramadas(); }
  catch (err) { toast(err.message); }
}

async function eliminar(w) {
  const ok = await confirmar(
    'Se eliminará ' + etiquetaSemana(w.start_date) + ' y todo su contenido. Esto no se puede deshacer.',
    { textoOk: 'Eliminar', peligro: true });
  if (!ok) return;
  try { await borrarSemana(w.id); toast('Semana eliminada'); abrirProgramadas(); }
  catch (err) { toast(err.message); }
}

function abrirFecha(w, fila) {
  const previo = fila.querySelector('.week-fecha');
  if (previo) { previo.remove(); return; }
  const caja = document.createElement('div');
  caja.className = 'week-fecha';
  const inp = document.createElement('input');
  inp.type = 'datetime-local';
  inp.setAttribute('aria-label', 'Fecha y hora de publicación');
  if (w.publish_at) {
    const d = new Date(w.publish_at);
    const p = (n) => String(n).padStart(2, '0');
    inp.value = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'btn small primary'; b.textContent = 'Guardar';
  b.addEventListener('click', async () => {
    if (!inp.value) { toast('Elige fecha y hora'); return; }
    try {
      await programarSemana(w.id, localAIso(inp.value));
      // Con visibilidad manual la fecha se guarda, pero no manda
      const modo = modoVisibilidad(w);
      toast(modo === 'auto' ? 'Fecha de publicación actualizada'
        : 'Fecha guardada, pero sigue ' + (modo === 'hidden' ? 'oculta' : 'visible') + ' a mano');
      abrirProgramadas();
    } catch (err) { toast(err.message); }
  });
  caja.append(inp, b);
  fila.appendChild(caja);
  inp.focus();
}

/* Borrado masivo con doble confirmación */
async function borrarRango(desde, hasta, descripcion) {
  try {
    const n = await contarSemanasRango(desde, hasta);
    if (n === 0) { toast('No hay semanas en ese periodo'); return; }

    const uno = await confirmar(
      'Se van a eliminar ' + n + (n === 1 ? ' semana' : ' semanas') + ' de ' + descripcion
      + ', con todos sus turnos y notas. Esto no se puede deshacer.',
      { textoOk: 'Continuar', peligro: true });
    if (!uno) return;

    const dos = await confirmar(
      '¿Seguro del todo? Se borrarán ' + n + (n === 1 ? ' semana' : ' semanas') + ' de forma definitiva.',
      { textoOk: 'Sí, eliminar', textoNo: 'No, cancelar', peligro: true });
    if (!dos) return;

    const borradas = await borrarSemanasRango(desde, hasta);
    toast(borradas + (borradas === 1 ? ' semana eliminada' : ' semanas eliminadas'));
    abrirProgramadas();
  } catch (err) { toast(err.message); }
}
