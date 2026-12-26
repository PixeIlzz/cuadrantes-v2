// Cliente de Supabase. Único punto donde viven las claves. v8
//
// supabase-js NO se importa: se carga con una etiqueta <script> desde
// js/vendor/ y deja el global window.supabase. Es a propósito — su versión
// ESM son 6 KB de fachada que se traen seis subpaquetes más del CDN, así que
// no se puede alojar. El paquete UMD sí viene entero. Ver js/vendor/README.md.
//
// Las etiquetas <script> clásicas se ejecutan durante el análisis del HTML y
// los módulos quedan diferidos al final, así que aquí el global ya existe.
const { createClient } = window.supabase;

const SUPABASE_URL = 'https://vheebrkmgptruprxiaxu.supabase.co';
const SUPABASE_KEY = 'sb_publishable_-rBNkb2CA-xaUSpN7HBNzg_jTTLWG3Q';

/* ---------- Sesión perdida con la app abierta ----------
   Si la sesión no se puede renovar, supabase-js no avisa: manda las
   peticiones con la clave pública, como anónimo. El gestor seguía viendo su
   cuadrante, pero cada consulta moría con "permission denied for table
   workers". Aquí se para la petición antes de que salga. Quien nunca tuvo
   sesión (kiosco, pantalla de acceso) sigue pidiendo como anónimo. */
const ANONIMO = 'Bearer ' + SUPABASE_KEY;
const CLAVE_SESION = 'sb-' + new URL(SUPABASE_URL).hostname.split('.')[0] + '-auth-token';
let conSesion = false;
let avisarPerdida = null;

export function alPerderSesion(callback) { avisarPerdida = callback; }

function sesionPerdida() {
  if (!avisarPerdida) return;
  const avisar = avisarPerdida;
  avisarPerdida = null;               // una sola vez, aunque fallen varias a la vez
  avisar();
}

async function pedir(url, opciones) {
  const anonima = conSesion
    && String(url).startsWith(SUPABASE_URL + '/rest/')
    && new Headers(opciones && opciones.headers).get('Authorization') === ANONIMO;
  if (!anonima) return fetch(url, opciones);

  // Si sigue guardada, lo que falló fue la red al renovarla: basta reintentar
  let guardada = false;
  try { guardada = localStorage.getItem(CLAVE_SESION) !== null; } catch (_) {}
  if (!guardada) sesionPerdida();
  const message = guardada
    ? 'No se pudo renovar tu sesión. Comprueba la conexión y vuelve a intentarlo.'
    : 'Tu sesión ha caducado. Vuelve a entrar.';
  return new Response(JSON.stringify({ message }), {
    status: 401, headers: { 'Content-Type': 'application/json' },
  });
}

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    lock: async (_name, _timeout, fn) => await fn(),
  },
  global: { fetch: pedir },
});

sb.auth.onAuthStateChange((evento, sesion) => {
  if (sesion) conSesion = true;
  else if (evento === 'SIGNED_OUT' && conSesion) sesionPerdida();
});
