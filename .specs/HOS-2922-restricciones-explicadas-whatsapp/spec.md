---
title: "WhatsApp assistant: every restriction is explained as a Hospeda decision, with a deep link to the exact panel section"
linear: HOS-2922
statusSource: linear
created: 2026-12-07
type: improvement
smoke:
  - staging
smokeLabels:
  - status-needs-smoke-staging
areas:
  - api
groups:
  - HOS-2909
  - HOS-2910
  - HOS-2911
  - HOS-2912
---

# Restricciones explicadas, con link al lugar exacto del panel

## 1. Resumen

Cuando el asistente de WhatsApp no puede hacer algo, hoy contesta de forma vaga
y sin salida: «No puedo cambiar el nombre desde este chat», «No puedo consultar
los precios desde acá». El usuario no sabe si es una falla, si el bot no
entendió o si es a propósito, y no sabe adónde ir.

Esta spec hace dos cosas:

1. Separa lo que Hospeda **decidió** que no se hace por chat (siempre, o por
   ahora) de lo que **todavía no está disponible** (falta una tool o un campo).
   Para cada caso conocido deja escrito qué se hace: agregar la capacidad, o
   explicar + deep link. Todas esas decisiones ya las tomó el owner (§6.1).
2. Crea un **catálogo en código** con la acción, el motivo aprobado y el destino
   del panel por vertical. El asistente lo consulta con una tool nueva y siempre
   contesta con las tres cosas que pidió el owner: que es a propósito, por qué,
   y el link a la sección exacta del editor (nunca la home de la cuenta). Un test
   valida que cada destino resuelve a una página real.

Agrupa HOS-2909 (precios de los planes), HOS-2910 (nivel de precio de un
local), HOS-2911 (promociones activas) y HOS-2912 (fotos y disponibilidad de una
ficha).

## 2. Problema

### 2.1 De dónde salen las negativas hoy

Se revisó el prompt y las tools en `origin/staging` (2026-12-07):

- **El prompt no tiene ninguna lista de restricciones.**
  `packages/ai-core/src/engine/whatsapp-assistant-prompt.ts` define el rol y
  las reglas (alcance, datos sólo de tools, escrituras con botón, datos no
  confiables). La regla relevante es «Never give a phone number, e-mail,
  address or link that no tool returned» (`WHATSAPP_ASSISTANT_RULES`). No hay
  una sola línea sobre qué hacer cuando falta una capacidad.
- **Las negativas del smoke las improvisa el modelo** cuando no encuentra tool o
  campo:
  - nombre: `update_listing_basic` no acepta `name`
    (`apps/api/src/mcp/tools/listing/update-listing-basic.ts`, encabezado:
    alojamiento `summary`, `description`, `phone`, `website`, `amenityIds`,
    `featureIds`; local/experiencia `description`, `openingHours`,
    `contactInfo`, `amenityIds`, `featureIds`);
  - nivel de precio: tampoco acepta `priceRange`;
  - promociones: no hay tool de promociones (`registry.ts`, 23 tools);
  - precios de los planes: `get_my_plan` devuelve el plan del usuario, no los
    precios del catálogo;
  - fotos y disponibilidad: `get_listing` no devuelve fotos ni calendario.
  Como ninguna tool devolvió un link, la regla del prompt le prohíbe darlo. El
  resultado es una negativa sin motivo y sin salida.
- **Las negativas que sí vienen de una tool pierden el link en WhatsApp.**
  HOS-2326/HOS-2335 ya resolvieron esto para MCP: un fallo de tool trae
  `failure.action` (`{ url, label }`, armado por
  `apps/api/src/mcp/tools/refusal-action.ts` desde un `PortalDestination`) y MCP
  lo muestra (`apps/api/src/lib/mcp/bind-tool.ts`). Pero el adaptador de
  WhatsApp lo descarta:

  ```ts
  // apps/api/src/whatsapp/agent/tool-adapter.ts
  function toErrorData(failure: ToolFailure): AgentToolError {
      return { status: 'error', code: failure.code, message: failure.message };
  }
  ```

  Ni `action` ni `helpTopicId` llegan al modelo. Es un bug, independiente de lo
  demás, y esta spec lo arregla (§6.4).

### 2.2 Lo que ya existe y se reusa

- `@repo/portal-routes` (`packages/portal-routes/src/portal-routes.ts`): el
  mapa de páginas del portal, con `EDITOR_SECTION_SLUGS` por vertical y el tipo
  `PortalDestination`. `buildPortalUrl` arma la URL desde `HOSPEDA_SITE_URL`.
  El guard `scripts/check-portal-routes.ts` falla si una plantilla deja de
  resolver a un archivo en `apps/web/src/pages/[lang]/`. **No hay que inventar
  rutas:** el catálogo nombra destinos, nunca URLs.
- `refusal-action.ts`: las reglas de un link de negativa (sin link en fallos
  transitorios; sin un id en una respuesta «no encontrado»). Se reusan.
- `get_help` (`apps/api/src/mcp/tools/help/get-help.ts`): el catálogo de ayuda
  de `@repo/help`, con links al editor que se completan con las fichas del
  usuario. Es el respaldo cuando ninguna entrada del catálogo aplica.

## 3. Objetivos

- G-1: Cada negativa decidida por Hospeda dice (a) que es una decisión de
  Hospeda, (b) el motivo aprobado, (c) un link a la sección exacta del panel.
- G-2: Las restricciones viven en un catálogo en código, tipado contra
  `EDITOR_SECTION_SLUGS` y `PortalDestination`; un test valida que cada entrada
  arma una URL para cada vertical que declara.
- G-3: El modelo nunca arma un link a mano: lo recibe de una tool.
- G-4: Los fallos de tools existentes que ya traen `action` lo pasan al modelo
  en WhatsApp.
- G-5: Para HOS-2909 a HOS-2912 queda escrito qué se hace (§6.5).
- G-6: Lo que todavía no está disponible no se presenta como decisión de
  Hospeda: se dice que todavía no se puede desde el chat, con el link.

## 4. Fuera de alcance

- NG-1: El canal MCP (Claude, ChatGPT). El catálogo queda en `apps/api/src/mcp/tools/`
  para que MCP lo pueda usar después, pero esta spec sólo lo cablea en WhatsApp.
- NG-2: Subir fotos por WhatsApp (S-6 queda como restricción explicada).
- NG-3: Cambiar qué es editable por el dueño en el panel.
- NG-4: Traducir motivos y etiquetas a en/pt: salen en español, como el resto
  del bot y como `PORTAL_DESTINATION_LABELS`.
- NG-5: Responder reseñas por WhatsApp (S-9) y leer promociones (S-4): van en
  issues aparte (§6.6). Acá sólo quedan explicadas con link.

## 5. Inventario: negativas y destinos

### 5.1 Restricciones observadas en el smoke

| # | Pedido | Respuesta hoy | Origen | Issue |
|---|---|---|---|---|
| S-1 | «cambiale el nombre al local» | «No puedo cambiar el nombre desde este chat» | Falta campo en `update_listing_basic` | (esta spec) |
| S-2 | «cuánto sale el plan más caro» | «No puedo consultar los precios desde acá» | No hay tool de catálogo | HOS-2909 |
| S-3 | «cambiame el precio a moderado» | «no tengo disponible un campo para fijar el nivel de precios» | Falta `priceRange` | HOS-2910 |
| S-4 | «tengo promociones activas?» | «No puedo consultar si tenés promociones activas» | No hay tool | HOS-2911 |
| S-5 | «¿mi ficha está completa?» | «No puedo confirmar si tiene fotos o disponibilidad» | `get_listing` no las trae | HOS-2912 |

### 5.2 Otras negativas previsibles (por la forma de las tools)

| # | Pedido típico |
|---|---|
| S-6 | Subir o cambiar fotos |
| S-7 | Pagar, cambiar de plan, cancelar |
| S-8 | Editar el calendario de un alojamiento |
| S-9 | Responder una reseña |
| S-10 | Crear o editar una promoción |
| S-11 | Cambiar ubicación o dirección |
| S-12 | Borrar o archivar una ficha |
| S-13 | Cambiar traducciones |
| S-14 | Cambiar el email o la contraseña de la cuenta |

La decisión de cada una está en §6.1 y su entrada de catálogo en §6.2.

### 5.3 Mapa de destinos (todos existen en `@repo/portal-routes`)

| Acción | Alojamiento | Local (`venue`) | Experiencia |
|---|---|---|---|
| Datos básicos (nombre) | `basicInfo` → `/es/mi-cuenta/propiedades/<id>/editar/datos/` | `basicInfo` → `/es/mi-cuenta/comercio/venue/<id>/editar/datos/` | `basicInfo` → `/es/mi-cuenta/comercio/experience/<id>/editar/datos/` |
| Precio | `capacityPricing` → `…/editar/capacidad-precio/` | `price` → `…/editar/precio/` | `price` → `…/editar/precio/` |
| Fotos | `photos` → `…/editar/fotos/` | `media` → `…/editar/fotos/` | `media` → `…/editar/fotos/` |
| Calendario / disponibilidad | `calendar` → `…/editar/calendario/` | `openingHours` → `…/editar/horarios/` | `openingHours` → `…/editar/horarios/` |
| Ubicación | `location` → `…/editar/ubicacion/` | `location` | `meetingPoint` → `…/editar/punto-de-encuentro/` |
| Traducciones | `translations` → `…/editar/traducciones/` | `translations` | `translations` |
| Promociones | `page: promotions` → `/es/mi-cuenta/promociones/` | `promotions` → `…/editar/promociones/` | — (no hay sección) |
| Reseñas | `page: receivedReviews` → `/es/mi-cuenta/resenas-recibidas/` | — | — |
| Mis fichas | `ownerListings` → `/es/mi-cuenta/propiedades/` | `ownerListings` → `/es/mi-cuenta/comercio/` | ídem local |
| Planes | `plans` → `/es/planes/anfitriones/` | `/es/planes/comer-y-salir/` | `/es/planes/experiencias/` |
| Suscripción | `subscription` → `/es/mi-cuenta/suscripcion/` | ídem | ídem |
| Seguridad de la cuenta | `page: accountChangePassword` → `/es/mi-cuenta/cambiar-contrasena/` | ídem | ídem |

Sin una ficha identificada (el usuario tiene varias y no dijo cuál), el destino
cae a la lista (`ownerListings`), como ya hace `get_help`. No hay una página
«Seguridad» en el portal: S-14 usa `accountChangePassword` (ver N-1 en §12).

## 6. Diseño propuesto

### 6.1 Decisiones del owner registradas

| Fecha | Decisión |
|---|---|
| 2026-12-07 | Siempre que una acción esté restringida por Hospeda, el asistente aclara que es a propósito, dice por qué, y da un link al lugar exacto del panel (la sección del editor, no la home de la cuenta). |
| 2026-12-07 | Diferenciar restricciones de diseño de capacidades que faltan: las issues relacionadas pueden resolverse agregando la capacidad. |
| 2026-12-07 (P-1, HOS-2909) | **Agregar capacidad**: tool de lectura del catálogo público de planes (`readSellablePlanCatalog`) y siempre el link a los planes de la vertical. |
| 2026-12-07 (P-2, HOS-2910) | **Agregar `priceRange` del local** a `update_listing_basic` (vista previa + botones). Alojamiento y experiencia: explicar + link a la sección de precios. |
| 2026-12-07 (P-3, HOS-2911) | **Explicar + link a Promociones** («todavía no disponible desde el chat»). La tool de lectura va en un **issue aparte (a crear)**. |
| 2026-12-07 (P-4) | **Catálogo en código** tipado contra `EDITOR_SECTION_SLUGS` + tool `explain_restriction`. |
| 2026-12-07 (P-5) | Motivos aprobados **uno por uno** (S-1 a S-14), con los textos de §6.2. |
| 2026-12-07 (S-9) | Responder una reseña: **agregar la capacidad** (vista previa + Enviar, pasa por moderación) en un **issue aparte (a crear)**; mientras tanto, explicar + link a Reseñas. |
| (sin cambio) HOS-2912 | **Agregar capacidad** (lectura): fotos, disponibilidad y completitud en `get_listing` (§6.5). |

Verificado para S-1: con la ficha publicada, cambiar el nombre **no** cambia el
`slug` (sólo se sincroniza mientras la ficha no está publicada; el renombre
publicado es opt-in, `refreshSlugFromName`, HOS-784), así que no hay URL rota.
El motivo no habla de URL ni de SEO.

### 6.2 Catálogo de restricciones

Archivo nuevo `apps/api/src/mcp/tools/restrictions/restriction-catalog.ts`
(datos + tipos, sin runtime de la API, como `portal-routes.ts`):

```ts
export const RESTRICTION_KINDS = [
    'always_off_chat',      // fuera del chat siempre (decisión de Hospeda)
    'off_chat_for_now',     // fuera del chat por ahora (decisión de Hospeda)
    'not_yet_available'     // falta la capacidad; hay un issue para agregarla
] as const;

export interface RestrictionEntry {
    readonly id: RestrictionId;
    readonly kind: (typeof RESTRICTION_KINDS)[number];
    /** Approved Spanish text, used verbatim as the reason. */
    readonly reason: string;
    /** Per vertical, or one target for every vertical. */
    readonly destination:
        | { readonly [V in ListingVertical]?: RestrictionTarget }
        | RestrictionTarget;
}

type RestrictionTarget =
    | { readonly kind: 'editorSection'; readonly section: PortalEditorTarget }
    | { readonly kind: 'destination'; readonly destination: NonListingDestination };
```

- `section` está tipado contra `EDITOR_SECTION_SLUGS[V]`: una sección que la
  vertical no tiene no compila.
- `reason` es el texto aprobado; el modelo lo usa tal cual o casi. Nunca lleva
  un link.
- `decidedByHospeda` = `kind !== 'not_yet_available'`.

Entradas iniciales (textos aprobados por el owner, 2026-12-07):

| Id | # | Tipo | Motivo (texto exacto) | Destino |
|---|---|---|---|---|
| `rename_listing` | S-1 | `always_off_chat` | «El nombre es cómo te encuentran tus clientes y Google; para evitar cambios por error, se cambia desde el panel.» | Datos básicos (`basicInfo`) |
| `change_photos` | S-6 | `off_chat_for_now` | «Las fotos pasan por una revisión antes de publicarse y se ordenan mejor desde el panel.» | Fotos (`photos` / `media`) |
| `payments_and_plan` | S-7 | `always_off_chat` | «Por seguridad, ningún pago, cambio de plan ni baja se hace por chat; lo hacés vos desde tu cuenta, donde ves el precio y confirmás.» | Mi suscripción (`subscription`); sin plan, los planes de la vertical (`plans`) |
| `edit_calendar` | S-8 | `off_chat_for_now` | «El calendario tiene muchas fechas y es fácil equivocarse por chat; se edita desde el panel, donde ves el mes completo.» | Calendario (`calendar`); local y experiencia, Horarios (`openingHours`) |
| `reply_review` | S-9 | `not_yet_available` | «Todavía no puedo responder reseñas desde el chat; por ahora las respondés desde el panel.» (texto propuesto; la capacidad llega en el issue aparte) | Reseñas (`receivedReviews`) |
| `edit_promotion` | S-10 | `off_chat_for_now` | «Las promociones tienen fechas, condiciones y descuentos que conviene ver juntos; se arman desde el panel.» | Promociones (`promotions` page / sección `promotions`) |
| `change_location` | S-11 | `always_off_chat` | «La ubicación define dónde aparecés en el mapa y en las búsquedas por zona; se ajusta desde el panel, donde ves el pin en el mapa.» | Ubicación (`location` / `meetingPoint`) |
| `delete_listing` | S-12 | `always_off_chat` | «Borrar o archivar una ficha no se puede deshacer fácilmente; para eso entrá al panel. Si solo querés pausarla, te la despublico desde acá.» | Mis fichas (`ownerListings`) |
| `edit_translations` | S-13 | `off_chat_for_now` | «Las traducciones se revisan mejor viendo el texto original al lado; se editan desde el panel.» | Traducciones (`translations`) |
| `account_security` | S-14 | `always_off_chat` | «Por la seguridad de tu cuenta, el email y la contraseña solo se cambian desde la web, con tu sesión iniciada.» | `accountChangePassword` (N-1) |
| `read_promotions` | S-4 | `not_yet_available` | «Todavía no puedo ver tus promociones desde el chat; las ves en el panel.» (texto propuesto) | Promociones |
| `edit_listing_price` | S-3 | `off_chat_for_now` | «El precio de un alojamiento o una experiencia tiene varias partes que conviene ver juntas; se carga desde el panel.» (texto propuesto) | `capacityPricing` / `price` (sólo alojamiento y experiencia) |

S-12 promete «te la despublico desde acá»: eso ya existe
(`set_listing_publication`, con vista previa y botones).

Las entradas con «texto propuesto» no tienen un texto del owner en la decisión
P-5 (S-3, S-4 y S-9 se resolvieron por capacidad o issue aparte); se revisan en
el PR.

### 6.3 Tool nueva: `explain_restriction`

- Lectura, `READ_OWN`, sin recurso propio (como `get_help`).
- Entrada: `{ restrictionId, vertical?, listingId? }`. `restrictionId` es un
  `z.enum` de los ids del catálogo, así que el modelo no puede pedir uno que no
  existe.
- Salida: `{ kind, decidedByHospeda, reason, action: { url, label } }`.
- El link se arma en el ejecutor con `buildPortalUrl`, como en
  `refusal-action.ts`. Con `listingId`, la tool verifica propiedad leyendo las
  fichas del usuario (las mismas que `list_my_listings`); si no es suya o no
  existe, cae al destino sin id (`ownerListings`), por la regla de no confirmar
  ids (HOS-2335 AC-C4).
- S-7: si el usuario no tiene suscripción en esa vertical, el destino es
  `plans` de la vertical en lugar de `subscription`.
- La descripción de la tool lista los ids con una frase cada uno.

### 6.4 Arreglo del adaptador: el link de un fallo llega al modelo

`toErrorData` (`apps/api/src/whatsapp/agent/tool-adapter.ts`) devuelve también
`actionUrl` y `actionLabel` cuando `failure.action` existe, y `helpTopicId`
cuando existe. `AgentToolError` suma esos campos opcionales. Ningún link nuevo
se inventa: sólo se deja de tirar el que ya se armaba.

### 6.5 Capacidades nuevas (HOS-2909, HOS-2910, HOS-2912)

- **HOS-2909, precios de los planes.** Tool de lectura `get_plan_prices({ vertical })`
  que usa `readSellablePlanCatalog`
  (`apps/api/src/routes/plan-catalog/public/read-sellable-catalog.ts`), el mismo
  lector del catálogo público. Devuelve los planes vendibles con su precio de
  lista por ciclo (centavos) y siempre la URL de `/es/planes/<vertical>/`. Aclara
  que es precio de lista: un código promocional se aplica en el pago. Leer de la
  base no choca con G7.
- **HOS-2910, nivel de precio del local.** `update_listing_basic` acepta
  `priceRange` sólo para `venue` (`PriceRangeEnum`: `BUDGET`, `MID`, `HIGH`,
  `PREMIUM`), con vista previa y botones Enviar/Cancelar
  (`write-preview-builders.ts`; la línea muestra la etiqueta en español). Para
  alojamiento y experiencia, `edit_listing_price` del catálogo.
- **HOS-2912, fotos y disponibilidad.** `get_listing` suma
  `photos: { count, hasMain }`, en alojamiento `calendar: { hasAvailabilityLoaded }`,
  y `publishReadiness` desde `evaluateListingPublishCompleteness`
  (`apps/api/src/services/listing-publication/listing-publish-completeness.ts`),
  el mismo medidor que el panel.

### 6.6 Issues aparte (a crear)

- **Responder reseñas por WhatsApp (S-9):** tool de escritura con vista previa y
  Enviar, que pasa por la moderación de respuestas. Issue aparte (a crear).
  Cuando se mergee, la entrada `reply_review` se borra del catálogo.
- **Leer promociones por WhatsApp (S-4, HOS-2911):** tool de lectura que cubra
  las promociones de alojamiento (`owner-promotion`) y las del editor de
  locales. Issue aparte (a crear). Cuando se mergee, `read_promotions` se borra.

HOS-2911 se cierra con esta spec (explicar + link); el issue nuevo lleva la
lectura.

### 6.7 Reglas del prompt

En `WHATSAPP_ASSISTANT_RULES` (la mitad que sobrevive a una edición del admin,
`prompt-resolver.ts`), una regla nueva:

> When you cannot do what the owner asked, never answer only «no puedo». If a
> tool error carries `actionUrl`, give the reason from its message and that
> link. Otherwise call `explain_restriction` with the closest id and answer
> with: that it is a deliberate Hospeda decision (only when `decidedByHospeda`
> is true; otherwise that it cannot be done from the chat yet), the `reason` it
> returned, and the link it returned. If no id fits, call `get_help`.

La regla «Never give a … link that no tool returned» queda como está: ahora
siempre hay una tool que lo devuelve.

## 7. Historias de usuario

- H-1: Como dueño, cuando el asistente no puede hacer algo, quiero saber si es a
  propósito o una falla, para no insistir en vano.
- H-2: Como dueño, quiero saber por qué no se puede por WhatsApp.
- H-3: Como dueño, quiero un link que me lleve directo a la sección donde lo
  hago.
- H-4: Como dueño de un local, quiero cambiar el nivel de precio por WhatsApp
  (HOS-2910).
- H-5: Como dueño, quiero saber si mi ficha está completa, con fotos y
  disponibilidad incluidas (HOS-2912).
- H-6: Como dueño, quiero saber cuánto salen los planes (HOS-2909).

## 8. Criterios de aceptación

### Catálogo

- AC-1: Dado el catálogo, cuando corre su test, entonces cada entrada arma con
  `buildPortalUrl` una URL para cada vertical que declara, que empieza con
  `HOSPEDA_SITE_URL` + `/es/mi-cuenta/` o `/es/planes/`.
- AC-2: Dada una entrada con `section: 'calendar'` para `venue`, cuando corre
  `pnpm typecheck` en `apps/api`, entonces falla.
- AC-3: Dado el catálogo, cuando corre el test, entonces ninguna entrada apunta a
  `accountHome`.
- AC-4: Dado el catálogo, cuando corre el test, entonces los motivos de S-1, S-6,
  S-7, S-8, S-10, S-11, S-12, S-13 y S-14 son exactamente los textos de §6.2
  (snapshot de texto).
- AC-5: Dado `scripts/check-portal-routes.ts`, cuando corre en CI, entonces sigue
  verde.

### Tool y adaptador

- AC-6: Dado `explain_restriction({ restrictionId: 'rename_listing', vertical: 'venue', listingId: <suyo> })`,
  cuando corre, entonces devuelve `decidedByHospeda: true`, el motivo de S-1 y la
  URL `/es/mi-cuenta/comercio/venue/<id>/editar/datos/`.
- AC-7: Dado un `listingId` ajeno o inexistente, cuando corre, entonces la URL es
  la de la lista (`/es/mi-cuenta/comercio/`), nunca una con ese id.
- AC-8: Dado `payments_and_plan` para un usuario sin suscripción en `venue`,
  cuando corre, entonces la URL es `/es/planes/comer-y-salir/`; con suscripción,
  `/es/mi-cuenta/suscripcion/`.
- AC-9: Dado `reply_review`, cuando corre, entonces `decidedByHospeda: false`.
- AC-10: Dado un `restrictionId` fuera del catálogo, cuando el modelo lo pide,
  entonces la validación lo rechaza como dato (no lanza).
- AC-11: Dado un fallo de tool con `failure.action`, cuando pasa por
  `toErrorData`, entonces el modelo recibe `actionUrl` y `actionLabel`.

### Conversación (tests del handler con proveedor stub)

- AC-12: Dado «cambiale el nombre a mi local» y un stub que llama a
  `explain_restriction`, cuando responde, entonces el texto final contiene el
  link de la sección `datos` del local.
- AC-13: Dado `WHATSAPP_ASSISTANT_RULES`, cuando corre su test, entonces la regla
  nueva está en la mitad de reglas, no en la editable.

### Capacidades

- AC-14 (HOS-2910): Dado «poné el local en moderado», cuando el modelo llama a
  `update_listing_basic` con `priceRange: 'MID'`, entonces se arma la vista
  previa y sólo se guarda al tocar Enviar; con `vertical: 'accommodation'`, el
  campo se rechaza.
- AC-15 (HOS-2912): Dada una ficha con 0 fotos, cuando corre `get_listing`,
  entonces devuelve `photos.count: 0`, `photos.hasMain: false` y
  `publishReadiness` con la sección de fotos como faltante.
- AC-16 (HOS-2909): Dado `get_plan_prices({ vertical: 'venue' })`, cuando corre,
  entonces devuelve los planes vendibles con precios en centavos leídos con
  `readSellablePlanCatalog` y la URL `/es/planes/comer-y-salir/`.
- AC-17 (HOS-2911): Dado «¿tengo promociones activas?», cuando responde,
  entonces dice que todavía no se puede desde el chat y da el link a
  `/es/mi-cuenta/promociones/` (alojamiento) o a la sección `promociones` del
  editor (local).

## 9. Riesgos

- R-1: **El modelo no llama a la tool** y sigue diciendo «no puedo». La regla va
  en la mitad que sobrevive al editor del admin; medirlo en el smoke.
- R-2: **Elige el id equivocado.** El costo es un link a una sección vecina.
- R-3: **Presentar una falta como decisión.** El `kind` lo evita; el test exige
  `kind` en cada entrada.
- R-4: **Entradas obsoletas.** Un test cruza el catálogo con los campos de las
  tools: si `update_listing_basic` acepta `name`, `rename_listing` no puede
  seguir; cuando lleguen los issues de §6.6, sus entradas se borran.
- R-5: **Precios con promos** (HOS-2909): la tool aclara que es precio de lista.

## 10. Plan de smoke (staging)

Con un usuario de prueba con un alojamiento y un local:

1. «cambiale el nombre al local» → motivo de S-1 + link a `…/venue/<id>/editar/datos/`.
2. «cuánto sale el plan más caro» → precio de lista + link a planes.
3. «poné el local en moderado» → vista previa con Enviar.
4. «tengo promociones activas?» → «todavía no» + link correcto por vertical.
5. «¿mi ficha está completa?» → menciona fotos y disponibilidad.
6. «pasame a Premium» → motivo de S-7 + link a suscripción o planes.
7. «borrá mi local» → motivo de S-12 y oferta de despublicarlo.

La evidencia original está en `.smoke/hos-2783-trial-wa.RESUME.md` (pasos 9, 15,
35, 40 y 42), un archivo **local** del clone principal (no está en git).

## 11. Notas de implementación

- Fase 1: arreglo de `toErrorData` (independiente, PR chico).
- Fase 2: catálogo + `explain_restriction` + regla del prompt.
- Fase 3: capacidades (HOS-2912, HOS-2910, HOS-2909), cada una con sus tests y,
  para escrituras, de vista previa.
- Las tools nuevas se registran en `apps/api/src/mcp/tools/registry.ts`. Revisar
  los guards que congelan la lista de tools o sus descripciones (`pnpm check:guards`).
- Crear los dos issues de §6.6 al empezar la implementación (no los crea esta
  spec).

## 12. Decisiones pendientes del owner

Ninguna bloqueante. P-1 a P-5 quedaron decididas el 2026-12-07 (§6.1). Un punto
menor para confirmar en la revisión del PR de implementación:

- **N-1 · Destino de S-14.** El portal no tiene una página «Seguridad». Se usa
  `accountChangePassword` (`/es/mi-cuenta/cambiar-contrasena/`); el email se
  cambia en `accountEditProfile` (`/es/mi-cuenta/editar/`). Propuesta: un solo
  link a cambiar contraseña, salvo que el pedido sea del email.

## 13. Linear

Seguimiento canónico: HOS-2922. Agrupa HOS-2909, HOS-2910, HOS-2911 y HOS-2912.
Issues aparte a crear: responder reseñas por WhatsApp (S-9) y leer promociones
por WhatsApp (S-4). Relacionados: HOS-2326 / HOS-2335 (links de negativa en
MCP), HOS-2185 (asistente de WhatsApp).
