# StaffPoint v2 — Estado del proyecto

> Documento vivo. Se carga automáticamente en cada sesión de Claude Code.
> **Actualizar al cerrar cada tanda de trabajo**: versiones, migración SQL, módulos
> tocados y la lista de pendientes.

**Última actualización:** 2026-12-27 · v106 · migración SQL 60

---

## 1. Qué es

PWA multi-tenant de **gestión de turnos y fichaje para hostelería**.

Desarrollo en solitario (Fran, dueño del Asadero Las Brasas, Gran Canaria): la misma
persona despliega, prueba y da soporte.

**La app está en producción y en uso real por la plantilla.** Consecuencia directa
sobre cómo se trabaja:

- Toda función nueva nace detrás del flag `soy_probador()` y solo se abre al resto
  cuando está validada en uso real.
- Ningún cambio puede romper lo que ya funciona. Ante la duda, se aísla.

---

## 2. Stack

| Capa | Tecnología |
|---|---|
| Frontend | JavaScript vanilla, módulos ES nativos. **Sin framework ni build.** |
| Backend | Supabase (Frankfurt): Postgres + RLS, Edge Functions, Realtime, pg_cron, pgcrypto |
| Hosting | GitHub Pages (repo `cuadrantes-v2`) → `staffpoint.app` vía Cloudflare/Porkbun |
| Email | Resend |
| Push | Edge Function propia con VAPID |
| PWA | Service worker red-primero, con `VERSION` en `sw.js` |

---

## 3. Estructura

```
index.html          Toda la interfaz (secciones ocultas por pestaña)
app.css             Estilos — ver aviso de la CAPA FINAL más abajo
sw.js               Service worker. VERSION + lista de archivos cacheados
manifest.json       Instalación PWA
icon-*.png          Iconos

js/app.js           Arranque, enrutado por pestañas, wiring general
js/auth.js          Sesión y ctx (business, role, workerId, esProbador)
js/supabase.js      Cliente Supabase
js/pwa.js           Registro del SW, aviso de versión nueva, versionSW()
js/version.js       APP_VERSION — fuente única de la versión

js/data/*.js        Acceso a datos — una función por operación
js/ui/*.js          Interfaz por módulo

js/vendor/          Librerías de terceros alojadas aquí, NO por CDN.
                    Ver su README: supabase-js va en UMD por <script> porque su
                    build ESM se trae seis paquetes más de internet.

edge/enviar-push/   Edge Function de push (VAPID)
edge/respaldo/      Edge Function de respaldo semanal a GitHub privado
sql/                Migraciones numeradas. Ver aviso abajo: las 1–32 NO
                    están aquí, solo viven en Supabase.
```

### Regla de separación (estricta)

- `js/data/` **no toca el DOM**.
- `js/ui/` **no hace consultas directas** a Supabase: llama a `data/`.

### Módulos actuales

`data/`: `avisos`, `empleado`, `equipo`, `fichaje`, `invitaciones`, `kiosco`,
`migracion`, `notificaciones`, `semanas`, `solicitudes`, `tareas`

`ui/`: `ajustes`, `ajustes-empleado`, `avisos`, `confirmar`, `consola`, `correccion`,
`cuadrante`, `empleado`, `equipo`, `exportar`, `fichaje`, `hoy`, `kiosco`, `menu`,
`mi-registro`, `migracion`, `navegacion`, `notificaciones`, `onboarding`, `privacidad`, `programadas`, `push`,
`push-bienvenida`, `registro-arbol`, `solicitudes`, `tareas`, `tema`, `toast`, `version`

### Varios negocios por cuenta (v89-v90)
`memberships` siempre fue de muchos a muchos, pero el arranque cogía
`mem[0].business_id` — la primera fila que devolviera Postgres, sin orden
garantizado. Ahora hay selector en la cabecera (oculto si solo hay uno), el
elegido se recuerda en `sessionStorage`, y se da de alta otro desde
**Ajustes → Otro negocio**, que reutiliza la pantalla del alta con su código.

**Al consultar `memberships` hay que filtrar SIEMPRE por `profile_id`.** La
política deja a un gestor ver las de todo su negocio, así que un
`select role, business_id` sin filtro devuelve una fila por empleado. Eso
llenaba el selector de duplicados y, peor, podía hacer que el `find` del
arranque cogiera la membresía de un empleado y metiera al gestor en su propio
negocio con rol `employee`.

### Guías de bienvenida (v89)
Salen solas la primera vez y se pueden releer desde Ajustes. La del gestor se
apunta en `businesses.config.onboarding` —es del negocio, no de la persona— y
la del empleado en `profiles.onboarding` (migración 51), **no en el navegador**,
para no repetírsela al cambiar de móvil.

Son guías, no asistentes que rellenan datos: cada paso explica y lleva a la
pantalla donde ya se hace. Reimplementar aquí los editores de puestos, días y
equipo habría duplicado código que se desincroniza. La excepción son razón
social y CIF, que se piden en el paso 2 porque si no se piden al principio no
se rellenan nunca y el PDF legal sale incompleto.

### Cuatro niveles de permiso

- `profiles.es_admin` — **dueño de la plataforma**. Emite códigos de alta, ve
  todas las empresas y las suspende. **No le da acceso a los datos de nadie.**
- `memberships.role = 'manager'` — dueño de **un** negocio.
- `memberships.role = 'encargado'` — supervisa en solo lectura (migración 58),
  salvo tareas y tablón, que sí puede escribir (migración 59).
- `memberships.role = 'employee'` — trabajador de un negocio.

### El encargado (v98 · migración 58)

Un trabajador normal —ficha, tiene su registro, sus turnos y sus solicitudes—
que además ve el estado del equipo y sus fichajes, **sin poder tocar nada**.
Se le pone desde el desplegable de cada ficha en Equipo, con un aviso que
enumera qué gana y qué pierde antes de aplicarlo.

**`is_manager()` NO se toca.** Es la pieza de la que cuelgan 15 políticas, casi
todas de escritura: si el encargado entrara por ahí tendría permiso para
modificar cuadrantes, equipo, ajustes y fichajes. Se añade `is_encargado()` y
se ensanchan **solo las políticas de SELECT** que necesita, como políticas
nuevas PERMISSIVE que se suman a las que ya había — ninguna existente se
modifica. `puede_supervisar()` = manager o encargado, y solo la usan
`jornada_hoy()` y `registro_arbol()`, que antes exigían ser gestor.

**No ve NIF ni NSS**: `equipo_datos_legales()` sigue exigiendo `is_manager`, así
que tampoco puede sacar el PDF ni el CSV legales (`exportar: !ctx.supervision`
en el detalle de fichaje). Son datos personales de sus compañeros que no
necesita para supervisar.

**Los cuadrantes publicados los ve por la vista de empleado**, que ya era de
solo lectura y ya pintaba la rejilla completa de todo el equipo. Por eso el
encargado NO recibe el cuadrante del gestor: habría que desactivarle el
arrastrar y soltar, el autoguardado y la publicación, y ahí es donde más fácil
se escapa un control sin bloquear.

**Qué pestañas gana** (marcadas `.solo-supervision` en el HTML): **Tareas y
avisos** y **Fichaje**. El panel del equipo no es una pestaña aparte: se le
añade dentro de su propio «Hoy» — ver abajo.

### El encargado organiza el día (v99 · migración 59)

Deja de ser solo lectura en dos sitios, a petición expresa: puede **poner
tareas** y **publicar en el tablón**. La línea está en que una tarea o un aviso
mal puestos se borran sin rastro, mientras que un cuadrante mal publicado
descoloca a la plantilla y un fichaje corregido toca un registro legal.

- **El tablón se mudó de Ajustes a la pestaña de Tareas** (v99). Estaba dentro
  de un bloque de Ajustes, y Ajustes no se le puede dar al encargado. Además es
  su sitio natural: es organización del día, no un ajuste del negocio. La
  pestaña pasa a llamarse «Tareas y avisos» y `abrirAvisos()` se engancha ahí
  en vez de en `ajustes`.
- **`contarPendientes()` se salta para el encargado.** Lee `requests`, que es
  de gestor; llamarla desde su sesión tumbaba el `Promise.all` de `abrirHoy()`
  entero y le dejaba el panel vacío. Es el patrón a vigilar: una sola consulta
  de gestor colada en una pantalla compartida se lleva la pantalla por delante.
- El botón «Ir al cuadrante» de la tarjeta de mínimos le lleva a
  `emp-cuadrante`, que es el mismo cuadrante publicado en solo lectura.
- **Los módulos son los mismos del gestor**, no una copia en modo lectura. Lo
  que no puede hacer se lo corta la RLS; las pantallas que no le tocan
  sencillamente no las tiene.

### Un solo «Hoy» para el encargado (v100)

La v99 le dio la pestaña `hoy` del gestor **además** de su `emp-hoy`, así que
le salían **dos pestañas llamadas Hoy**. Se juntan en una:

- `tab-hoy` vuelve a ser `.solo-gestor`. El encargado usa `emp-hoy`, que es el
  suyo —su turno, sus vacaciones, sus próximos turnos— y **debajo** se le
  añade el panel del equipo dentro de `#emp-hoy-equipo`.
- `abrirHoy(destino)` acepta un contenedor. Cuando va empotrado **se salta la
  cabecera con la fecha** (arriba ya hay una) y pinta en su lugar un título
  «El equipo hoy» que separa lo suyo de lo del equipo.
- La composición se hace en `app.js` (`cambiarPestana`), que es la capa de
  cableado, y no importando `hoy.js` desde `empleado.js`.
- El orden del HTML es el del gestor. Al encargado se le **recoloca la barra
  entera** en el arranque (`ORDEN` en `app.js`): Hoy · Tareas y avisos ·
  Fichaje · Mis turnos · Mi registro · Cuadrantes · Solicitudes · Ajustes.
  Primero lo del día, después lo personal. Desde la v103 ese orden vive en
  `ui/navegacion.js`.

**Una tarjeta que falla ya no se lleva el panel entero** (v101). Las tarjetas
de `abrirHoy()` se añadían sueltas bajo un único `try`: si una fallaba —una
consulta que ese rol no puede hacer, por ejemplo— el `catch` vaciaba el panel
y solo quedaba un toast que se va solo. Ahora cada una va por su `añadir()`,
cae sola y escribe el motivo en su sitio. Es el patrón a seguir en cualquier
pantalla que comparta código entre roles: lo que falla tiene que decirlo,
no desaparecer.

⚠ **La pestaña Fichaje sigue condicionada a `ctx.fichajeActivo`** (lleva
`.solo-probador`), así que en un negocio con el registro de jornada apagado el
encargado no la ve — y como el gestor sí la ve por ser probador, parece que el
cargo «no hace nada». El aviso del desplegable lo dice ahora explícitamente.
Hoy y Tareas NO llevan esa clase, así que esas sí las ve siempre.

**Tres cerrojos en `cambiar_cargo()`**: solo el gestor; no puedes cambiarte el
cargo a ti mismo —si no, un gestor se degrada y deja el negocio sin nadie que
pueda administrarlo, sin vuelta atrás desde la app—; y nunca se queda el
negocio sin gestores. Además el trabajador necesita cuenta: el cargo vive en
`memberships`, que cuelga de un perfil, y quien ficha sin app no tiene ninguno.

### Consola de plataforma (v81)
El admin **no entra en la app de gestor**: aterriza en `#vista-admin`, una
pantalla propia con las empresas, sus fichas y los códigos de alta. Nada de
cuadrante ni fichaje, que no son asunto suyo. Desde ahí entra en su propio
negocio o en el de un cliente, y eso marca `sessionStorage` y recarga.

**Soporte con caducidad y registro** (migración 47). Ser admin no te hace gestor
de nada: lo que da acceso es una sesión abierta en `soporte_sesiones`, con
motivo, caducidad (5–240 min) y aviso automático al gestor del cliente. La
excepción vive en `is_manager()`/`is_member()` como `or soporte_activo(biz)`.
Mientras dura, una franja roja fija recuerda en qué cuenta estás. El gestor del
negocio puede ver quién ha entrado: tiene política de SELECT sobre esa tabla.

**Negocio de demostración** (migraciones 52 y 53): botón en la consola que crea
una empresa ficticia con equipo, cuadrante publicado, solicitudes y fichajes de
los últimos días, marcada con `config.demo = true`. Para enseñar la app a un
cliente sin abrirle los datos reales de la plantilla, que son de gente que no ha
dado permiso para ser el escaparate. **Crear una demo borra antes las
anteriores** para que no se acumulen, y hay botón aparte para borrarlas todas;
`admin_borrar_demos()` solo toca las que llevan `config.demo`, así que no puede
llevarse una empresa real por delante.

**Un admin siempre puede volver a su consola** desde cualquier negocio, esté en
soporte o no (`controlesAdmin()` en app.js, junto a Cerrar sesión). Antes solo
había salida en modo soporte, así que entrar en la demo o en el propio negocio
era un callejón sin más escapatoria que cerrar sesión.

`admin_negocio_detalle()` devuelve lo operativo —cuentas, equipo, kioscos,
actividad— y **deliberadamente no devuelve NIF, NSS ni pin_hash**: para
diagnosticar no hacen falta y son datos de gente que no es cliente tuya.

**Tres estados de empresa** (migración 48), sobre el `activo` que ya existía
para no volver a tocar `is_manager()`:
`activo` · `suspendida` (impago, temporal, vuelve al reactivar) ·
`archivada` (el cliente se fue; datos conservados, fuera de la lista).
Eliminar existe pero pide el nombre exacto escrito a mano y, **si hay
fichajes, una segunda confirmación**: borrarlos destruye un registro de
jornada que hay obligación de conservar cuatro años. `time_entry_audit` no
tiene clave ajena, así que su rastro sobrevive al borrado.

**Reinicio de PIN** (migración 48): `resetear_pin()` lo **borra** en vez de
fijar uno nuevo, para que no lo conozca nadie más; el trabajador elige otro
desde su app y recibe aviso. Antes no existía y quien olvidaba el PIN se
quedaba sin poder fichar.

---

## 4. Modelo de datos (Supabase)

| Tabla | Contenido |
|---|---|
| `businesses` | Negocio. `config` (jsonb): `roles` (puestos), `days` (columnas del cuadrante: `id`, `label`, `night`, y opcionalmente `desde`/`hasta`), `fichaje` (margen, avisos, tz), `legal` (razón social, CIF) |
| `workers` | Trabajadores. `profile_id` puede ser null (gente que ficha sin app). `pin_hash`, `active`, `sort_order`. **Dos nombres:** `name` es el corto del cuadrante ("Fran") y `full_name` el legal del contrato, que es el que sale en el PDF y el CSV. Más `nif` y `nss` (nº Seguridad Social) |
| `weeks` + `assignments` | Cuadrante. Las semanas publicadas congelan `config_snapshot`. Asignaciones = día × puesto → trabajador, con `is_all` para turnos de toda la plantilla |
| `vacations` | Periodos de vacaciones por trabajador |
| `time_entries` | Fichajes: `tipo` (entrada/salida), `momento` (lo pone el servidor), `origen` (empleado/auto/gestor/kiosco), `estimado`, `ip`, `kiosco_id` |
| `time_entry_audit` | Auditoría automática por trigger de todo cambio en fichajes |
| `kioscos` | Tablets emparejadas: `device_token`, `ips_permitidas` |
| `notifications` + `notification_prefs` | Avisos. Insertar una notificación dispara el push por trigger |

Migraciones SQL numeradas secuencialmente.

> **El esquema ya está versionado** (2026-08-18). `sql/000_baseline/` contiene el
> estado real volcado de Supabase —tablas, restricciones, funciones, triggers, RLS
> y cron—, y levanta el esquema desde cero en un proyecto nuevo. Encima se aplica
> `sql/033…` en adelante. Dos salvedades anotadas en su README: el trigger sobre
> `auth.users` no se pudo volcar (el volcado cubría solo `public`) y los permisos
> de las funciones están reconstruidos, no volcados.
>
> El historial con los comentarios de diseño originales, rescatado de los snippets
> del SQL Editor, está en `sql/historico/`. **Es historial, no estado actual: no
> ejecutarlo.**

**`id` sin cualificar en funciones `RETURNS TABLE`.** Si la función declara una
columna de salida `id`, cualquier `id` sin alias dentro del cuerpo es ambiguo y la
función aborta entera (error 42702), incluso en la primera sentencia y antes de
comprobar permisos. Pasó en `fichajes_por_jornada` (migración 33): parecía un problema
de rol porque otras pantallas seguían funcionando. **Cualificar siempre con alias de
tabla dentro de estas funciones.**

---

## 5. Módulos completados

### Cuadrante
Rejilla días × puestos con arrastrar y soltar. Puestos y columnas configurables,
columnas nocturnas. Publicación con programación horaria y visibilidad manual.
Snapshot de config por semana. Exportación a PNG e impresión. Tablón de avisos.
Tareas diarias.

### Equipo
Alta/baja de trabajadores, turnos por semana, vacaciones, invitaciones por código,
NIF por diálogo modal. **La baja no borra** (`active = false`) y las bajas viven
en su propio bloque plegado, desde donde se reactivan — ver «Conservación del
registro de jornada» en el apartado 7.

### Empleado
Su cuadrante, "hoy", mis turnos, próximos turnos, solicitudes (cambios, vacaciones),
notificaciones push configurables.

### Alta de negocios (v79)
Desde la pantalla de acceso: «¿Vas a dar de alta tu negocio?» → cuenta de
responsable → nombre del negocio **y código de alta** → dentro como gestor,
llamando a `create_business()`. Esa función existía desde la migración 1 pero
**no la llamaba nadie**: dar de alta un cliente exigía entrar al SQL Editor.
Quien inicia sesión y no tiene negocio ya no ve un error sin salida, sino esa
misma pantalla, con un atajo para canjear un código si en realidad era empleado.

**Los códigos de alta los emites tú** (migración 45), uno por cliente vendido:
`select public.crear_codigo_alta('Bar Manolo, Telde', 90);`. Sin código no se
puede crear un negocio, así que la app no se llena de altas que no has vendido.
Requiere `profiles.es_admin`, que es el dueño **de la plataforma** — un concepto
nuevo, distinto de `manager`, que es el dueño de un negocio. Un admin puede
crear negocios sin código.

### Fichaje — el módulo más reciente, completo (en beta tras flag)

- **Kiosco sin GPS.** Una tablet del local se empareja mostrando un QR que el gestor
  escanea desde la app (cámara in-app con jsQR). Guarda un `device_token`; sin él no
  se puede fichar. Opcionalmente se restringe por IP. El empleado toca su nombre en
  una rejilla y mete su PIN (bcrypt, bloqueo de 5 min tras 5 fallos). La Edge Function
  `fichar-kiosco` (Verify JWT **desactivado**) valida token + PIN + IP y llama a la RPC.
- **Estado en vivo.** Contadores HH:MM:SS; verde si está trabajando, rojo si fichó
  tarde o excede horas. En kiosco, lista del gestor, detalle del empleado y vista del
  empleado.
- **Realtime** sobre `time_entries`: al fichar en el kiosco, las vistas se actualizan
  solas.
- **Horario por turno.** Cada columna del cuadrante lleva su horario (botón 🕒 en
  Ajustes → Días y columnas). `turno_previsto(negocio, worker, día)` resuelve el turno
  real de cada persona desde el cuadrante publicado, con respaldo al horario general
  del negocio. **Las vacaciones anulan el turno.**
- **Registro en árbol.** Año → Mes → Semana → Día, desplegable. Cada nivel muestra
  horas totales, saldo (vs. previsto) y retraso acumulado. Gestor: botones PDF y CSV
  en cada nivel. Empleado: solo visual.
  Se carga con **una sola petición**: `registro_arbol()` (migración 38) devuelve,
  por día laboral, sus fichajes y su turno previsto ya resuelto. Antes lanzaba una
  RPC `turno_previsto` por cada día con fichajes. Las horas, el saldo y el retraso
  se siguen calculando en el navegador a propósito: son las cifras del PDF legal y
  no interesa tener dos implementaciones que puedan divergir.
- **Exportación legal.** PDF imprimible y CSV con razón social, CIF, nombre legal,
  NIF, nº de Seguridad Social, entradas/salidas y totales. El PDF lleva bloques de
  empresa y trabajador, tabla agrupada por día (un `<tbody>` por día para que no se
  parta entre páginas) y espacio de firmas. La hoja de estilo está en `CSS_PDF`,
  dentro de `ui/registro-arbol.js`.
- **Avisos push.** Recordatorio de entrada no fichada (solo a quien tiene turno ese
  día y no está de vacaciones) y de salida no fichada. Umbrales configurables en
  horas/minutos/segundos. Cron cada 5 min.
- **Jornada nocturna.** `dia_laboral()` atribuye los fichajes de madrugada al día
  anterior si ese día tenía turno que cruza medianoche (viernes 20:00 → sábado 01:00
  cuenta como viernes).
- **Cierre automático con tope duro** (migraciones 40 y 54). Cierra con el fin
  del turno de esa persona, pero **`cierre_max_h` es un tope, no solo un
  respaldo**: aunque el turno acabe mucho más tarde que la entrada, una jornada
  cerrada sola nunca registra más horas que ese máximo (12 por defecto). Sin eso,
  quien fichaba a las 08:00 en un día con turno de noche hasta la 01:00 se
  llevaba diecisiete horas. La `nota` del fichaje deja escrito **por qué** tiene
  esa hora —fin de turno, sin turno, o limitado al tope— y esa nota sale en el
  PDF, en el CSV y al pasar por encima en el árbol.
- **Correcciones propuestas por el empleado** (migración 35). El trabajador propone
  desde *Mi registro* y el gestor aprueba o deniega en Solicitudes.
  - Cuatro acciones: cambiar la hora de un fichaje, añadir el que falta, borrar uno
    que sobra, o registrar la jornada entera de un día en el que no fichó nada.
  - **Dos puertas, un diálogo** (`ui/correccion.js`): botón por día en el árbol, y
    botón general "Falta un día entero" —porque el árbol se construye a partir de los
    fichajes y un día sin ninguno sencillamente no aparece.
  - Viaja por `requests` con `type='timefix'`, más `entry_id` y `fix` (jsonb).
  - **Siempre activas, al margen de `solicitudes_activas`.** Ese interruptor apaga
    vacaciones y cambios de turno, que son una comodidad; corregir el propio registro
    de jornada es un derecho del trabajador y no puede depender de una preferencia
    del gestor. Por eso van por RPC propia y no por `crearSolicitud`.
  - Ojo: hay un trigger `trg_bloquear_solicitud()` sobre `requests` que rechaza
    inserciones con el interruptor apagado. **Un trigger salta aunque la función sea
    `SECURITY DEFINER`**, así que la RPC no lo esquivaba; la migración 37 lo exime
    para `type = 'timefix'`. Si algún día se añaden más tipos exentos, es ahí.
  - **`solicitudes_activas` es asimétrico** (v71). Al apagarlo, al **empleado** se le
    oculta la pestaña Solicitudes entera —así no puede enviar vacaciones ni cambios—,
    pero al **gestor** le queda siempre visible: le siguen llegando correcciones de
    fichaje y sin la pestaña tendría una cola invisible de peticiones que está obligado
    a atender. Con un aviso que se lo explica.
  - Como el empleado puede quedarse sin esa pestaña, **el estado de sus correcciones
    vive en «Mi registro»** (panel «Mis correcciones»): pendientes con botón de retirar,
    y las 10 últimas resueltas con la respuesta del gestor. Esa pantalla no depende del
    interruptor.
  - Ese panel es **plegable y nace cerrado** (v95). Era una lista plana que solo
    crecía y acababa empujando el registro fuera de la pantalla. Lo que importa
    —cuántas hay pendientes— se lee en la cabecera sin abrirlo, y por eso se pudo
    subir el historial de 3 a 10. El estado abierto/cerrado se recuerda entre
    repintados, que si no se cerraba solo al retirar una corrección.
  - **Aisladas en `resolve_timefix`**: `resolve_request` (vacaciones) no se toca.
  - Trazabilidad: al aprobar, el fichaje se escribe con `origen: 'gestor'` **y**
    `time_entries.request_id` apuntando a la solicitud, así `time_entry_audit` recoge
    por trigger quién pidió el cambio y por qué, sin tocar el trigger.
  - La hora viaja como texto `'YYYY-MM-DDTHH:MM'` y la interpreta el servidor en la
    zona del negocio. Nunca se manda un instante calculado en el navegador.
  - **Avisos** (migración 36): al proponer se notifica a los gestores con el tipo
    `request_new`; al resolver, al trabajador con `request_resolved`. El aviso del
    empleado enlaza a `emp-fichaje` (Mi registro), **no** a `emp-solicitudes`, porque
    esa pestaña puede estar oculta. Los dos `insert` van dentro de un `begin/exception`
    que se traga el error: un fallo de notificación no puede tumbar una corrección ya
    guardada.

---

## 6. Decisiones y aprendizajes (no repetir errores)

**Zona horaria.** Todo cálculo de fechas se hace **en el servidor**, en la zona
del negocio (`config.fichaje.tz`). Comparar cadenas en UTC provocó un bug real de
medianoche. En el cliente, la zona sale de `zonaNegocio()`
([data/fichaje.js](js/data/fichaje.js)) — nunca de una constante — y en el kiosco,
que está deslogueado, la manda `kiosco_estado()`. `Atlantic/Canary` solo se usa
como respaldo cuando el negocio no la tiene configurada.

**Emparejar entradas y salidas NO se hace día a día** (v84). Un turno que cruza
medianoche tiene la entrada en un día y la salida en otro; emparejando dentro de
cada día, la entrada quedaba abierta y se le sumaba el tiempo **hasta ahora**.
En el primer PDF real eso pintó **264:13:00 en un solo día** —once jornadas— y
contaminó el total del periodo. Se recorre la lista entera en orden y el tiempo
se imputa al día en que **empezó** la jornada. Una entrada sin cerrar de un día
pasado vale 0 y se marca «sin salida»; solo la de hoy cuenta en vivo. El
emparejamiento se calcula **una vez** en `pintarArbolRegistro` y lo reutilizan
el PDF y el CSV: si lo recalcularan sobre el trozo exportado, un turno nocturno
volvería a quedar partido.

**`toISOString()` nunca para sacar "hoy".** Devuelve UTC, así que entre las 00:00
y la 01:00 (horario de verano canario) da la fecha de ayer. Volvió a morder en
v73: el árbol del registro pedía el rango `hasta = hoy.toISOString()` y los
fichajes de esa madrugada se caían fuera —desaparecía la semana entera—. Para una
fecha del calendario, `diaDe()` de [data/fichaje.js](js/data/fichaje.js), que
resuelve en la zona del negocio. `toISOString()` solo vale para instantes
completos que van a la base de datos. Los dos casos que quedaban en avisos
([data/avisos.js](js/data/avisos.js) y [ui/avisos.js](js/ui/avisos.js)) ya usan
`isoDe()`.

**RPC de Postgres.** Devolver los errores **como datos JSONB**, nunca con
`raise exception`: la excepción revierte la transacción y se pierden efectos que
deben persistir, como el contador de intentos de PIN.

**`ON DELETE CASCADE` bajo un botón de la interfaz.** Un `delete` de una fila
que parece inocente —un trabajador— puede arrastrar en cascada datos de
conservación obligatoria. Pasó con `workers` → `time_entries` y estuvo así
meses: el botón existía, el aviso hablaba de otra cosa y nadie lo habría notado
hasta que hiciera falta el registro. **Antes de poner un borrado en la
interfaz, mirar qué cuelga de esa fila con `ON DELETE CASCADE`.** Y si hay algo
que hay que conservar, la protección va en la base de datos (trigger), no en el
diálogo de confirmación: la interfaz se puede rodear.

**Un `count()` desde el cliente no es de fiar si la RLS lo filtra.** Contar
`time_entries` para decidir si se puede borrar algo daba CERO cuando el negocio
tenía el fichaje apagado, porque la política lo condiciona a
`fichaje_activo(negocio) or soy_probador()`. Cero por falta de permiso y cero
porque no hay nada son indistinguibles desde fuera. Para decisiones
destructivas, contar en una función `SECURITY DEFINER`.

**«permission denied for table workers» = petición sin sesión** (v105). Si la
sesión se pierde con la app abierta, supabase-js manda las peticiones con la
clave pública y Postgres contesta como a un anónimo: parece un fallo de permisos
y no lo es. `js/supabase.js` corta esas peticiones: si la sesión sigue guardada
fue la red y se pide reintentar; si no, se vuelve al acceso con el motivo. Y
«Cerrar sesión» usa `scope: 'local'`: por defecto supabase-js cerraba la sesión
en **todos** los dispositivos de esa cuenta.

**Cambiar el tipo de retorno de una función** exige `DROP FUNCTION` antes;
`CREATE OR REPLACE` falla.

**Toda función nueva nace abierta a internet.** Postgres concede EXECUTE a
`public` por defecto, y encima Supabase deja unos DEFAULT PRIVILEGES que la
conceden también a `anon` y `authenticated`. Como aquí casi todo es
`SECURITY DEFINER`, una función sin `revoke` explícito es una puerta abierta con
permisos de propietario. Pasó con todo el esquema hasta la migración 41. **Regla:
toda migración que cree una función termina con su `revoke` y su `grant`.** Y si
una función interna necesita exponerse al cliente, no se le mete el control
dentro —la llaman otras funciones sin `auth.uid()`, como el cron o el kiosco—:
se le pone un envoltorio delante, como `mi_turno_previsto()` sobre
`turno_previsto()`.

**Tramos que cruzan medianoche.** `hasta - desde` da negativo: hay que sumar 1440
minutos.

**CSS.** `app.css` termina en una **CAPA FINAL autoritativa de layout**. No añadir
capas nuevas encima — hay que **editar esa capa**. Acumular bloques al final ya
provocó que reglas se pisaran y componentes enteros se vieran rotos.

**La muesca del iPhone solo existe en el iPhone.** `env(safe-area-inset-top)`
vale 0 en el ordenador y en muchos Android, así que lo que dependa de ella
parece correcto y se rompe allí: en la v103 una sombra de ese alto tapó la tira
de semanas (arreglado en la v106 con `.tapa-muesca`). Al tocar algo fijo arriba,
probarlo simulando el margen: `Emulation.setSafeAreaInsetsOverride` por CDP.

**Despliegue en GitHub.** Arrastrar y soltar **no reemplaza subcarpetas**: hay que
borrar `js/` entera y subir la nueva, o quedan archivos viejos mezclados (causa
habitual de errores de "export no encontrado").

**Versión única.** `APP_VERSION` en `js/version.js` y `VERSION` en `sw.js` son **el
mismo número** y se suben **juntos**. Se pintan en la cabecera (chip junto al nombre
del negocio) y al pie de ambos Ajustes. Si divergen, el pie avisa: significa que el
navegador sirve código cacheado. `pwa.js → versionSW()` pregunta la versión al SW por
`MessageChannel`; `sw.js` responde al mensaje `'VERSION'`.

**Checklist de despliegue:**
1. Subir el número en **`js/version.js`** y en **`sw.js`** (el mismo).
2. Añadir a `sw.js` los archivos JS nuevos.
3. Borrar `js/` en GitHub y subir la carpeta completa.

**Fiscalidad.** El registro de jornada es obligatorio en España: conservación 4 años
y entrega a inspección. Hay pendiente una reforma que exigirá formato digital con
inmutabilidad y trazabilidad — de ahí `time_entry_audit`.

---

## 7. Estado actual

| Elemento | Versión |
|---|---|
| App (`js/version.js` → `APP_VERSION`) | v106 |
| Service worker (`sw.js` → `VERSION`) | v106 |
| Migración SQL | 60 (**todas ejecutadas**) |
| Baseline del esquema | `sql/000_baseline/` (volcado 2026-08-18) |

El fichaje se abre con `fichaje_activo(negocio) OR soy_probador()` desde la
migración 44 (el `OR` es la transición; ver pendiente 2).

### Dónde nos quedamos (2026-12-25)

La v102 está en producción y la 060, ejecutada. La v103 es el rediseño visual:
**solo interfaz**, sin SQL, sin cambios en `js/data/` ni en cómo se guarda nada.

Por comprobar:

- **Limpiar los fichajes de prueba** antes de dar el registro por bueno (ver
  pendiente 1).
- **Que el respaldo semanal está vivo** (migración 50): que el job de `pg_cron`
  corrió el último domingo y que el repositorio privado tiene su archivo. Es la
  única copia que cubre los cuatro años y nunca se ha verificado.
- **El alta de negocio de punta a punta** con un email de prueba. Es el recorrido
  que hará cada cliente nuevo y nunca se ha ejecutado.
- Qué hizo el cierre automático (`where origen = 'auto'`).

### Rediseño de la interfaz (v103)

- **Navegación** (`ui/navegacion.js`). Un solo DOM: los `.tab-btn[data-tab]` de
  siempre. En escritorio van en la cabecera; por debajo de 760px son una barra
  inferior con los 4 primeros visibles del rol y «Más» para el resto. El orden de
  cada rol está en ese archivo (sustituye al `ORDEN` de `app.js`).
- **«Programadas» ya no tiene pestaña**: es «Todas las semanas» dentro de
  Cuadrante. La clave `programar` sigue viva porque hay avisos que enlazan ahí.
- **Cerrar sesión** está en «Más» y al final de Ajustes (clase `js-salir`).
- **Menú «⋯»** (`ui/menu.js`): `abrirMenu()` y `botonMenu()`. Lo secundario o
  peligroso va ahí, no en botones siempre a la vista.
- **Publicar es un solo botón** con menú: ahora, regla por defecto, fecha propia,
  ocultar, automático. Poner fecha con la visibilidad fijada a mano no hacía nada
  visible; ahora se avisa y se vuelve a automático.
- **Fichaje distingue** vacaciones, libre y con turno, en vez de «Sin fichar» para
  todos.
- **Hoy del encargado**: «El equipo hoy» va justo después de su jornada. Antes
  empezaba fuera de la pantalla y parecía que no estaba.
- **Mis turnos** enseña la semana en curso y las siguientes, en orden.
- Mínimos: letra de 12px, 40px de alto táctil en móvil y contraste AA en los dos
  temas. Para rellenos con texto blanco, `--accent-fondo` y `--bad-fondo`, no
  `--accent`.

- **Avisos del tablón (v104)**: completos solo en «Hoy». En las demás pestañas, una
  cinta de una línea (`#cinta-avisos`) que se desplaza y lleva a «Hoy» al tocarla.
  Todo en `ui/avisos.js`; `situarAvisos()` la muestra u oculta al cambiar de pestaña.
  Con «reducir movimiento» activado en el dispositivo se queda quieta.

**Mezcla de versiones al publicar.** GitHub Pages sirve con `max-age=600`, así que
un navegador podía juntar el HTML nuevo con JS viejo de su caché. Desde la v103 el
service worker revalida siempre (`cache: 'no-cache'`), y `index.html` lleva un
guion que refresca la caché una vez al venir de una versión anterior. Se puede
quitar cuando nadie use ya una anterior a la v103.

### Turnos cerrados en el cuadrante (v102 · migración 60)

Tarjeta **CERRADO** junto a TODOS: marca una columna —el viernes noche, por
ejemplo— como que no se abre. Antes quedaba vacía, que se lee como un cuadrante a
medio hacer y además hacía saltar el aviso de mínimos.

- **Es propiedad de la columna, no una asignación**: va en `weeks.closed_days`
  (ids de columna), no en `assignments`. Una columna cerrada nunca tiene gente; si
  chocaran al guardar, gana la asignación para no perder turnos.
- Si la columna tiene gente, se pregunta antes de quitarla.
- Lo pintan el cuadrante del gestor, el del empleado, los dos «Hoy», el PNG y la
  impresión. Copiar una semana copia sus cerrados, y van en las copias de seguridad.
- **`turno_previsto()` devuelve `[]` si están cerradas TODAS las columnas del
  día.** Sin eso caía al horario general del negocio y contaba como jornada
  prevista, con su saldo negativo en el registro.
- `save_week` cambió de firma: `p_closed` lleva default `null` («deja los cerrados
  como estaban») para que un navegador con la versión anterior siga guardando.

**Cambiar rápido de semana borraba la otra** (arreglado en la v102). El guardado
del cuadrante espera 700 ms. Si se cambiaba de semana en ese hueco, el temporizador
saltaba con la semana nueva ya puesta y las celdas todavía vacías, y guardaba
**cero turnos** encima. Ahora `cargar()` guarda lo pendiente antes de cambiar, y el
estado del editor se sustituye de golpe, sin ningún `await` por medio.

### Conservación del registro de jornada (v95 · migración 55)

La ✕ de la pestaña Equipo hacía un `DELETE` sobre `workers`, y
`time_entries.worker_id` tiene `ON DELETE CASCADE`: **dar de baja a quien se iba
del bar destruía su registro de jornada entero**, el que hay obligación de
conservar cuatro años. El diálogo solo avisaba de que desaparecería de los
cuadrantes, así que nadie que pulsara ahí podía saber lo que estaba borrando.
Y `workers.active` existía y `listarEquipo()` ya lo filtraba: la baja blanda
estaba a medio construir y sin nada que la activara.

Cómo queda:

- **La baja es `active = false`**, no un borrado. Deja de salir en cuadrantes
  nuevos, fichaje y "hoy"; su registro se conserva.
- **Un trigger impide el `DELETE` de un trabajador con fichajes.** La protección
  va en la base de datos y no solo en la interfaz, para que no la pueda saltar
  ni un camino nuevo del código ni un descuido en el SQL Editor.
- Borrar de verdad solo se ofrece si tiene **cero** fichajes (alta equivocada).
- `time_entries.profile_id` pasa de `CASCADE` a **`SET NULL`**: borrar una cuenta
  ya no se lleva sus fichajes. El vínculo legal es `worker_id`.
- Eliminar una empresa y borrar las demos **siguen pudiendo**: se eximen con la
  marca de transacción `app.borrado_empresa`, que solo ponen esas dos funciones.
  El borrado de empresa ya tenía sus dos confirmaciones (migración 48).
- **Dos sitios nuevos con las bajas**, ambos plegados: Equipo (reactivar) y
  Registro de jornada (abrir su registro y exportar PDF/CSV). El segundo no es
  opcional: sin él, el PDF de quien se fue quedaba inalcanzable, porque al
  registro se llegaba solo clicando la tarjeta de "hoy".
- El cuadrante carga el equipo **con las bajas** para resolver nombres en semanas
  ya publicadas —antes habría pintado `?`—, pero la tira lateral las filtra, así
  que no se les asignan turnos nuevos.

**`worker_registro_resumen()` es RPC y no un `count()` desde el cliente** a
propósito: la RLS de `time_entries` está condicionada a
`fichaje_activo(negocio) or soy_probador()`, así que un negocio con el fichaje
apagado leería CERO y la interfaz ofrecería un borrado que destruye años de
registro.

### La baja saca de los cuadrantes (v96 · migración 56)

La 055 dejó la baja a medias: marcaba `active = false`, pero el trabajador
**seguía colocado en las semanas ya montadas y volvía al copiar una semana**.
Es decir, se podía seguir contando con alguien que ya no trabaja allí.

El backend nunca fue el problema: `kiosco_estado`, `kiosco_workers`,
`fichar_kiosco`, `fichar`, `jornada_hoy` y el cron de avisos ya filtraban
`active = true`. El hueco estaba entero en el cuadrante.

- **`copy_week` ya no arrastra a los de baja.** Era la puerta por la que
  volvían: copias la semana pasada sobre la que viene y reaparece colocado.
  Las filas `is_all` (TODOS) no llevan `worker_id` y se copian siempre.
- **`baja_trabajador()`** hace las dos cosas a la vez —marcar la baja y vaciar
  sus turnos— para que no puedan quedarse a medias. Devuelve cuántos turnos y
  semanas quitó, y eso se dice en el aviso y en el toast.
- **Solo se tocan las semanas que aún no han empezado.** Las ya empezadas son
  el registro de lo que se planificó y se conservan tal cual. El corte es
  `start_date >= hoy` **en la zona del negocio**: con la fecha del servidor en
  UTC, entre las 00:00 y la 01:00 en Canarias se borraría la semana en curso.
- **El diálogo lo dice antes de aceptar**, no después: `worker_turnos_futuros()`
  se consulta al pulsar la ✕ para poder escribir «y se le quitarán los 4 que ya
  tenía puestos en 2 semanas próximas».
- `plantilla()` (vista del empleado) pasa a traer **también las bajas**. Tenía
  el mismo fallo que ya se arregló en el cuadrante del gestor: pintaba `?` en
  el sitio de quien se fue, en semanas pasadas donde sí había trabajado. Solo
  se usa para poner nombre a asignaciones, nunca como lista de asignables.

### Datos legales de las bajas (v97 · migración 57)

La baja **no toca ninguna columna**: NIF, NSS y nombre legal siguen guardados
intactos. Pero `equipo_datos_legales()` llevaba `and w.active`, y como la
migración 42 cerró esas dos columnas al cliente y dejó esa RPC como **única
vía de lectura**, el PDF y el CSV de un dado de baja salían con **NIF y Nº S.S.
en blanco**. El dato estaba, pero el documento legal salía incompleto justo
para quien ya no trabaja allí — que es de quien más probablemente te lo pidan.

El filtro no protegía nada: la función ya comprueba `is_manager`, y un gestor
puede ver los datos legales de su propia gente esté de alta o de baja. Venía de
antes de que la baja blanda existiera de verdad.

Además, la fila de Bajas en Equipo lleva ahora su botón de **Datos**: lo normal
es descubrir que a alguien le faltaba el NIF cuando ya se ha ido y hace falta
su PDF. Sin eso habría que reactivarlo, rellenarlo y volver a darle de baja.

> En v68 se unificaron las dos versiones (la app iba por v67 y el SW por v50) en un
> único número visible en pantalla. Antes la versión de app no constaba en ningún
> archivo del repo.

---

## 8. Pendiente

1. **Exportación legal: validada** (2026-08-19). A la primera salió mal —los
   turnos que cruzan medianoche se emparejaban dentro de cada día y una entrada
   sin salida sumaba el tiempo hasta *ahora*: 264 h en un solo día—. Arreglado
   en la v84 y **verificado con los datos reales**: el 8 de agosto pasó de
   264:13:00 a 17:12:54 y el periodo de 281:34:56 a 34:40:32. Cabecera legal
   (razón social, CIF, nombre, NIF, NSS) correcta desde el principio.
   La v85 añade el vocabulario del documento: «Jornada en curso» para la de hoy,
   «Jornada sin salida registrada» para un día pasado incompleto, y
   «Entrada del día anterior» en la salida que cierra un turno nocturno — sin
   eso, en el día de la salida aparecía un fichaje sin entrada que lo explicara.
   Queda **limpiar los fichajes de prueba** de segundos antes de dar el registro
   por bueno.
2. **Sacar el fichaje de beta** — el mecanismo ya está (migración 44 + v78): la
   puerta pasó de `soy_probador()` —marca global de la cuenta— a un ajuste **del
   negocio**, `config.fichaje.activo`, con su interruptor en Ajustes → Registro
   de jornada. Durante la transición la condición es
   `fichaje_activo(negocio) OR soy_probador()`, así que ejecutar la 44 **no abre
   el fichaje a nadie nuevo**. Solo falta encender el interruptor, y eso va
   **después de validar el PDF** (punto 1). Cuando ya no quede ningún probador,
   se puede quitar el `OR` y borrar `profiles.es_probador`.
3. **Resto de la revisión de seguridad (2026-08-19)** — lo que no arreglan la 42
   ni la 43:
   - **Backups.** Precios comprobados el 2026-08-19: el plan gratuito **no
     guarda ninguna copia**; Pro son 25 $/mes con 7 días; el PITR es un añadido
     de 100 $/mes por cada 7 días. **El PITR no resuelve lo nuestro**: la
     obligación es conservar el registro de jornada *cuatro años*, y ni el más
     caro pasa de 28 días. Son dos problemas distintos.
     - *Archivo a largo plazo* → resuelto gratis (migración 50): `pg_cron`
       semanal → Edge Function `respaldo` → repositorio **privado** de GitHub,
       un archivo por fecha. Más el botón **Exportar** de la consola
       ([049](sql/049_exportar_negocio.sql)), que además se dispara solo antes
       de eliminar una empresa y aborta el borrado si falla.
     - *Recuperación ante desastre* → **sigue sin cubrir `auth.users`**: las
       cuentas y contraseñas no salen en el volcado. Perder el proyecto
       significaría restaurar datos y que todos restablezcan su contraseña.
       Eso solo lo arregla el plan Pro, y merece la pena en cuanto haya dos o
       tres clientes de pago.
   - **Sin separación desarrollo/producción.** Cada migración se ejecuta directa
     contra los datos reales de la plantilla. Guion listo en
     [sql/tools/instalar_desde_cero.md](sql/tools/instalar_desde_cero.md), que
     vale también como manual de recuperación ante desastre. Ejecutarlo es
     además **la única forma de comprobar que `sql/000_baseline/` funciona**:
     se construyó de un volcado y nunca se ha corrido contra un Postgres vacío.
   - **Sin rate limiting.** `redeem_invite` acepta intentos ilimitados (códigos de
     6 caracteres sobre alfabeto de 28 = 481M, no trivial pero tampoco infinito) e
     `invite_owner` filtra un nombre por código válido. El kiosco sí está
     protegido: 5 intentos y bloqueo de 5 minutos.
4. **Limpieza** — eliminar el respaldo de "horario general del negocio" cuando todas
   las semanas publicadas lleven horas por columna. Y retirar
   `fichajes_por_jornada()`, que desde la migración 38 ya no la usa nadie.
5. **Comandero** (futuro, arquitectura ya diseñada) — comandas desde el móvil del
   camarero, pantallas de cocina por estación (parrilla, cocina) y vista de caja no
   fiscal. Se mantiene como **herramienta interna**, emitiendo los tickets por el TPV
   existente, para no entrar en las obligaciones de VeriFactu (enero 2027 sociedades,
   julio 2027 autónomos).
6. **Comercial** — piloto gratuito con un negocio vecino antes de invertir en la
   migración multicliente.

---

## 9. Cómo trabajar en este repo

- Soluciones **limpias, escalables y mantenibles**. No parches.
- Decir claramente si algo está mal planteado y **proponer alternativa**.
- Avisar de riesgos de **arquitectura, rendimiento o multi-tenancy antes** de
  implementar, no a mitad.
- Directo, sin relleno.
- Al entregar código: decir **exactamente qué cambiar, qué borrar y qué añadir**, y
  **comprobar que las funciones importadas existen realmente** en su módulo de origen.
- Respetar la separación `data/` ↔ `ui/`.
- Mantener este archivo actualizado.
