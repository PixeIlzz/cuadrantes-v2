// Menú "⋯" de acciones: desplegable junto al botón en escritorio y hoja
// inferior en el móvil. Solo puede haber uno abierto.

let cerrarActual = null;
const movil = () => window.matchMedia('(max-width:759.98px)').matches;

/* items: [{texto, nota?, icono?, peligro?, deshabilitado?, alElegir}] o 'separador'.
   icono es un texto corto o un nodo (un SVG, por ejemplo). */
export function abrirMenu(ancla, items, { titulo } = {}) {
  if (cerrarActual) cerrarActual(false);

  const capa = document.createElement('div');
  capa.className = 'menu-capa';
  const menu = document.createElement('div');
  menu.className = 'menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label',
    titulo || (ancla && ancla.getAttribute('aria-label')) || 'Acciones');

  if (titulo) {
    const t = document.createElement('div');
    t.className = 'menu-tit';
    t.setAttribute('role', 'presentation');
    t.textContent = titulo;
    menu.appendChild(t);
  }

  for (const it of items) {
    if (it === 'separador') {
      const sep = document.createElement('div');
      sep.className = 'menu-sep';
      sep.setAttribute('role', 'separator');
      menu.appendChild(sep);
      continue;
    }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'menu-item' + (it.peligro ? ' peligro' : '');
    b.setAttribute('role', 'menuitem');
    b.tabIndex = -1;
    b.disabled = !!it.deshabilitado;

    if (it.icono) {
      const ico = document.createElement('span');
      ico.className = 'menu-ico';
      ico.setAttribute('aria-hidden', 'true');
      if (it.icono instanceof Node) ico.appendChild(it.icono.cloneNode(true));
      else ico.textContent = it.icono;
      b.appendChild(ico);
    }
    const txt = document.createElement('span');
    txt.className = 'menu-txt';
    txt.textContent = it.texto;
    if (it.nota) {
      const nota = document.createElement('span');
      nota.className = 'menu-nota';
      nota.textContent = it.nota;
      txt.appendChild(nota);
    }
    b.appendChild(txt);

    b.addEventListener('click', () => {
      cerrar(true);
      /* Síncrono y dentro del clic: compartir y descargar exigen que la
         llamada salga del gesto del usuario. */
      if (it.alElegir) it.alElegir();
    });
    menu.appendChild(b);
  }

  capa.appendChild(menu);
  document.body.appendChild(capa);
  if (ancla) ancla.setAttribute('aria-expanded', 'true');

  function colocar() {
    if (movil() || !ancla) {
      menu.style.top = menu.style.left = '';
      return;
    }
    const margen = 8;
    const r = ancla.getBoundingClientRect();
    const ancho = menu.offsetWidth, alto = menu.offsetHeight;
    const vw = document.documentElement.clientWidth, vh = window.innerHeight;
    let top = r.bottom + 4;
    // Si no cabe debajo, encima; y si tampoco, pegado al borde
    if (top + alto > vh - margen) top = r.top - alto - 4;
    top = Math.max(margen, Math.min(top, vh - alto - margen));
    const left = Math.max(margen, Math.min(r.right - ancho, vw - ancho - margen));
    menu.style.top = top + 'px';
    menu.style.left = left + 'px';
  }

  function porTeclado(e) {
    const activos = [...menu.querySelectorAll('.menu-item:not(:disabled)')];
    const i = activos.indexOf(document.activeElement);
    const ir = (n) => {
      if (activos.length) activos[(n + activos.length) % activos.length].focus();
    };
    if (e.key === 'Escape' || e.key === 'Tab') {
      // Que no llegue a un diálogo que haya debajo
      e.preventDefault(); e.stopPropagation(); cerrar(true);
    } else if (e.key === 'ArrowDown') { e.preventDefault(); ir(i + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); ir(i < 0 ? -1 : i - 1); }
    else if (e.key === 'Home') { e.preventDefault(); ir(0); }
    else if (e.key === 'End') { e.preventDefault(); ir(-1); }
  }

  function cerrar(devolverFoco) {
    document.removeEventListener('keydown', porTeclado, true);
    window.removeEventListener('resize', colocar);
    window.removeEventListener('scroll', colocar, true);
    capa.remove();
    cerrarActual = null;
    if (!ancla) return;
    ancla.setAttribute('aria-expanded', 'false');
    if (devolverFoco && ancla.isConnected) ancla.focus({ preventScroll: true });
  }
  cerrarActual = cerrar;

  capa.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.target === capa) cerrar(true);
  });
  document.addEventListener('keydown', porTeclado, true);
  window.addEventListener('resize', colocar);
  window.addEventListener('scroll', colocar, true);

  colocar();
  const primero = menu.querySelector('.menu-item:not(:disabled)');
  if (primero) primero.focus({ preventScroll: true });
}

export function botonMenu(etiquetaAccesible, obtenerItems) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn small btn-mas-acc';
  b.textContent = '⋯';
  b.setAttribute('aria-label', etiquetaAccesible);
  b.setAttribute('aria-haspopup', 'menu');
  b.setAttribute('aria-expanded', 'false');
  b.addEventListener('click', (e) => {
    e.stopPropagation();   // suele ir dentro de una tarjeta que también se pulsa
    abrirMenu(b, obtenerItems());
  });
  return b;
}
