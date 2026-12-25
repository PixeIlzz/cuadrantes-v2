// Barra de navegación. Un solo juego de botones para escritorio y móvil: se
// reutilizan los .tab-btn[data-tab] de index.html (otros módulos los buscan
// por selector y les ponen hidden, avisos y contadores), aquí solo se
// reordenan y se reparten entre la barra y la hoja "Más".

/* El orden de cada cargo. En móvil, los 4 primeros VISIBLES van en la barra
   inferior y el resto dentro de "Más". */
const ORDEN = {
  manager: ['hoy', 'cuadrante', 'equipo', 'fichaje', 'tareas', 'solicitudes', 'ajustes'],
  // Este orden lo pidió el dueño: primero lo del día, después lo personal
  encargado: ['emp-hoy', 'tareas', 'fichaje', 'emp-turnos', 'emp-fichaje',
    'emp-cuadrante', 'emp-solicitudes', 'emp-ajustes'],
  employee: ['emp-hoy', 'emp-turnos', 'emp-cuadrante', 'emp-fichaje',
    'emp-solicitudes', 'emp-ajustes'],
};

const PRINCIPALES = 4;
const DE_FICHAJE = ['fichaje', 'emp-fichaje'];
/* Se oculta y se muestra después, según el interruptor de solicitudes: si
   fuera principal, la barra se quedaría con un hueco. */
const NUNCA_PRINCIPAL = ['emp-solicitudes'];

/* Iconos de trazo, en un lienzo de 24×24 */
const ICONOS = {
  hoy: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
  cuadrante: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M9 10v11M15 10v11"/>',
  equipo: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6"/><path d="M16 4.8a3.5 3.5 0 010 6.4M18 14.5c2.1.8 3.5 2.8 3.5 5.5"/>',
  fichaje: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  tareas: '<rect x="4" y="4" width="16" height="17" rx="2"/><path d="M9 3h6v3H9zM8 13l3 3 5-6"/>',
  solicitudes: '<path d="M4 5h16v14H4z"/><path d="M4 13h5l1.5 2h3L15 13h5"/>',
  ajustes: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  'emp-turnos': '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M8 15h4"/>',
  mas: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  salir: '<path d="M10 4H5v16h5M15 8l4 4-4 4M19 12H9"/>',
};
ICONOS['emp-hoy'] = ICONOS.hoy;
ICONOS['emp-fichaje'] = ICONOS.fichaje;
ICONOS['emp-cuadrante'] = ICONOS.cuadrante;
ICONOS['emp-solicitudes'] = ICONOS.solicitudes;
ICONOS['emp-ajustes'] = ICONOS.ajustes;

function icono(nombre) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'tab-ico');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.innerHTML = ICONOS[nombre] || '';   // constantes de arriba, nunca datos
  return svg;
}

function textoBoton(texto, sobra = '') {
  const s = document.createElement('span');
  s.className = 'tab-txt';
  s.textContent = texto;
  if (sobra) {
    const extra = document.createElement('span');
    extra.className = 'solo-ancho';   // en el móvil no cabe
    extra.textContent = sobra;
    s.appendChild(extra);
  }
  return s;
}

/* Pone icono y envuelve el texto, sin tocar el contador que lleve dentro */
function vestir(boton) {
  if (boton.querySelector('.tab-ico')) return;
  const suelto = [...boton.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
  if (suelto) {
    const texto = suelto.textContent.trim();
    const largo = ' y avisos';
    boton.replaceChild(texto.endsWith(largo)
      ? textoBoton(texto.slice(0, -largo.length), largo)
      : textoBoton(texto), suelto);
  }
  boton.prepend(icono(boton.dataset.tab));
}

export function montarNavegacion(rol, { fichajeActivo } = {}) {
  const barra = document.querySelector('nav.tabs');
  if (!barra || barra.querySelector('.tabs-mas')) return;

  const orden = ORDEN[rol] || ORDEN.employee;
  const botones = [...barra.querySelectorAll('.tab-btn[data-tab]')];

  const mas = document.createElement('button');
  mas.type = 'button';
  mas.id = 'btn-mas';
  mas.className = 'tab-btn btn-mas';
  mas.setAttribute('aria-expanded', 'false');
  mas.setAttribute('aria-controls', 'tabs-mas');
  mas.append(icono('mas'), textoBoton('Más'));

  const hoja = document.createElement('div');
  hoja.id = 'tabs-mas';
  hoja.className = 'tabs-mas';

  const fondo = document.createElement('div');
  fondo.className = 'tabs-fondo';
  fondo.setAttribute('aria-hidden', 'true');

  const principales = [];
  for (const tab of orden) {
    const b = botones.find((x) => x.dataset.tab === tab);
    if (!b) continue;
    if (principales.length < PRINCIPALES && !b.hidden
        && !NUNCA_PRINCIPAL.includes(tab)
        && (fichajeActivo || !DE_FICHAJE.includes(tab))) {
      principales.push(b);
    }
  }

  botones.forEach((b) => {
    vestir(b);
    /* En escritorio la hoja es display:contents y todos son hermanos: el
       orden lo pone CSS, aunque el reparto del móvil sea otro. */
    const i = orden.indexOf(b.dataset.tab);
    b.style.order = i < 0 ? orden.length : i;
  });
  mas.style.order = orden.length;

  for (const tab of orden) {
    const b = botones.find((x) => x.dataset.tab === tab);
    if (b && !principales.includes(b)) hoja.appendChild(b);
  }
  // Los de otros cargos están ocultos; se apartan para que no estorben
  botones.filter((b) => !orden.includes(b.dataset.tab)).forEach((b) => hoja.appendChild(b));

  const salir = document.createElement('button');
  salir.type = 'button';
  salir.className = 'tab-btn js-salir';
  salir.style.order = orden.length + 1;
  salir.append(icono('salir'), textoBoton('Cerrar sesión'));
  hoja.appendChild(salir);

  barra.append(...principales, mas, fondo, hoja);

  const abierta = () => barra.classList.contains('abierta');
  const poner = (si) => {
    barra.classList.toggle('abierta', si);
    mas.setAttribute('aria-expanded', si ? 'true' : 'false');
  };

  mas.addEventListener('click', () => {
    poner(!abierta());
    if (abierta()) {
      const primero = hoja.querySelector('.tab-btn:not([hidden])');
      if (primero) primero.focus();
    }
  });
  // Al elegir cualquier cosa (o tocar el fondo) la hoja se cierra
  barra.addEventListener('click', (e) => {
    if (e.target === fondo || e.target.closest('.tab-btn[data-tab], .js-salir')) poner(false);
  });
  // Fuera de la barra (la campana, la cabecera…)
  document.addEventListener('click', (e) => {
    if (abierta() && !barra.contains(e.target)) poner(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && abierta()) { poner(false); mas.focus(); }
  });
  window.matchMedia('(min-width:760px)').addEventListener('change', (e) => {
    if (e.matches) poner(false);
  });
}
