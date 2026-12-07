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

1. Separa las **restricciones de diseño** (Hospeda decidió que eso no se hace
   por chat, y hay un motivo) de las **capacidades que faltan** (todavía no hay
   tool o campo). Para cada caso conocido decide: agregar la capacidad, o
   explicar + deep link.
2. Para las restricciones de diseño, crea un **catálogo en código**: acción,
   motivo y destino del panel por vertical. El asistente lo consulta con una
   tool nueva y siempre contesta con las tres cosas que pidió el owner: que es a
   propósito, por qué, y el link a la sección exacta del editor (nunca la home
   de la cuenta). Un test valida que cada destino resuelve a una página real.

Agrupa HOS-2909 (precios de los planes), HOS-2910 (nivel de precio de un
local), HOS-2911 (promociones activas) y HOS-2912 (fotos y disponibilidad de una
ficha).

## 2. Problema

### 2.1 De dónde salen las negativas hoy

Se revisó el prompt y las tools en `origin/staging` `a9f09ff80f`:

- **El prompt no tiene ninguna lista de restricciones.**
  `packages/ai-core/src/engine/whatsapp-assistant-prompt.ts` define el rol y
  las reglas (alcance, datos sólo de tools, escrituras con botón, datos no
  confiables). La regla relevante es «Never give a phone number, e-mail,
  address or link that no tool returned» (`WHATSAPP_ASSISTANT_RULES`). No hay
  una sola línea sobre qué hacer cuando falta una capacidad.
- **Las negativas del smoke las improvisa el modelo** cuando no encuentra tool o
  campo:
  - nombre: `update_listing_basic` no acepta `name`
    (`apps/api/src/mcp/tools/listing/update-listing-basic.ts:1-40`: alojamiento
    `summary`, `description`, `phone`, `website`, `amenityIds`, `featureIds`;
    local/experiencia `description`, `openingHours`, `contactInfo`,
    `amenityIds`, `featureIds`);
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
  lo muestra (`apps/api/src/lib/mcp/bind-tool.ts:188-199`). Pero el adaptador de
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
  usuario.

## 3. Objetivos

- G-1: Cada negativa por diseño dice (a) que es una decisión de Hospeda, (b) el
  motivo, (c) un link a la sección exacta del panel para hacerlo.
- G-2: Las restricciones de diseño viven en un catálogo en código, tipado contra
  `PortalDestination`; un test valida que cada entrada arma una URL para cada
  vertical que declara.
- G-3: El modelo nunca arma un link a mano: lo recibe de una tool.
- G-4: Los fallos de tools existentes que ya traen `action` lo pasan al modelo
  en WhatsApp.
- G-5: Para HOS-2909 a HOS-2912, la spec decide «agregar la capacidad» o
  «explicar + link» y lo deja escrito (§6.6), con las decisiones dudosas como
  preguntas al owner (§12).
- G-6: Una capacidad que **falta** (no por diseño) no se presenta como decisión
  de Hospeda: se dice que todavía no está disponible por WhatsApp, con el link.

## 4. Fuera de alcance

- NG-1: El canal MCP (Claude, ChatGPT). El catálogo queda en `apps/api/src/mcp/tools/`
  para que MCP lo pueda usar después, pero esta spec sólo lo cablea en WhatsApp.
  Motivo: los clientes MCP muestran otra UI y tienen sus propias pruebas.
- NG-2: Fotos por WhatsApp (subir imágenes). Es HOS-2923 o un issue aparte; acá
  sólo figura como restricción explicada.
- NG-3: Cambiar qué es editable por el dueño en el panel. Si el panel no deja
  algo, el catálogo no lo promete.
- NG-4: Traducir textos a en/pt: el motivo y la etiqueta salen en español, como
  el resto del bot y como `PORTAL_DESTINATION_LABELS`.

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

| # | Pedido típico | Por qué no hay tool | Clasificación propuesta |
|---|---|---|---|
| S-6 | Subir o cambiar fotos | WhatsApp sólo lee texto; las fotos pasan por moderación | Diseño (hoy) |
| S-7 | Pagar, cambiar de plan, cancelar | Ningún pago ni baja se hace por chat | Diseño |
| S-8 | Editar el calendario de un alojamiento | No hay tool; muchas fechas, fácil equivocarse por chat | Falta capacidad |
| S-9 | Responder una reseña | `list_reviews` lee; no hay tool para responder | Falta capacidad |
| S-10 | Crear o editar una promoción | No hay tool | Falta capacidad |
| S-11 | Cambiar ubicación o dirección | Afecta el mapa y la verificación | Diseño |
| S-12 | Borrar o archivar una ficha | Irreversible; `set_listing_publication` sólo publica o despublica | Diseño |
| S-13 | Cambiar traducciones | Pasan por `PUT …/translations`, par por par | Falta capacidad |
| S-14 | Cambiar el email o la contraseña de la cuenta | Seguridad de la cuenta | Diseño |

### 5.3 Mapa de destinos (todos existen en `@repo/portal-routes`)

| Acción | Alojamiento | Local (`venue`) | Experiencia |
|---|---|---|---|
| Nombre | `listingEditor` + `basicInfo` → `/es/mi-cuenta/propiedades/<id>/editar/datos/` | `basicInfo` → `/es/mi-cuenta/comercio/venue/<id>/editar/datos/` | `basicInfo` → `/es/mi-cuenta/comercio/experience/<id>/editar/datos/` |
| Precio | `capacityPricing` → `…/editar/capacidad-precio/` | `price` → `…/editar/precio/` | `price` → `…/editar/precio/` |
| Fotos | `photos` → `…/editar/fotos/` | `media` → `…/editar/fotos/` | `media` → `…/editar/fotos/` |
| Disponibilidad | `calendar` → `…/editar/calendario/` | `openingHours` → `…/editar/horarios/` | `openingHours` → `…/editar/horarios/` |
| Ubicación | `location` → `…/editar/ubicacion/` | `location` | `meetingPoint` → `…/editar/punto-de-encuentro/` |
| Traducciones | `translations` → `…/editar/traducciones/` | `translations` | `translations` |
| Promociones | `page: promotions` → `/es/mi-cuenta/promociones/` | `promotions` → `…/editar/promociones/` | — (no hay sección) |
| Reseñas | `page: receivedReviews` → `/es/mi-cuenta/resenas-recibidas/` | — | — |
| Planes y precios | `plans` → `/es/planes/anfitriones/` | `/es/planes/comer-y-salir/` | `/es/planes/experiencias/` |
| Suscripción | `subscription` → `/es/mi-cuenta/suscripcion/` | ídem | ídem |
| Cuenta | `page: accountEditProfile` / `accountChangePassword` | ídem | ídem |

Sin una ficha identificada (el usuario tiene varias y no dijo cuál), el
destino cae a la lista (`ownerListings`), como ya hace `get_help`.

## 6. Diseño propuesto

### 6.1 Decisiones del owner registradas

| Fecha | Decisión |
|---|---|
| 2026-12-07 | Siempre que una acción esté restringida por Hospeda, el asistente aclara que es a propósito, dice por qué, y da un link al lugar exacto del panel (la sección del editor, no la home de la cuenta). |
| 2026-12-07 | Diferenciar restricciones de diseño de capacidades que faltan: las issues relacionadas pueden resolverse agregando la capacidad. |

### 6.2 Catálogo de restricciones

Archivo nuevo `apps/api/src/mcp/tools/restrictions/restriction-catalog.ts`
(datos + tipos, sin runtime de la API, como `portal-routes.ts`):

```ts
export const RESTRICTION_KINDS = ['by_design', 'not_yet_available'] as const;

export interface RestrictionEntry {
    readonly id: RestrictionId;            // 'rename_listing', 'upload_photos', …
    readonly kind: (typeof RESTRICTION_KINDS)[number];
    /** Spanish, one or two short sentences: why it is not done by chat. */
    readonly reason: string;
    /** Per vertical: the editor section or page that does it. */
    readonly destination: {
        readonly [V in ListingVertical]?: RestrictionTarget;
    } | RestrictionTarget;                 // one page for every vertical
}

type RestrictionTarget =
    | { readonly kind: 'editorSection'; readonly section: PortalEditorTarget }
    | { readonly kind: 'destination'; readonly destination: NonListingDestination };
```

- `section` está tipado contra `EDITOR_SECTION_SLUGS[V]` de esa vertical: una
  sección que la vertical no tiene no compila.
- `reason` es el texto que el modelo parafrasea; nunca un link.
- Entradas iniciales: S-1, S-6, S-7, S-11, S-12, S-14 como `by_design`; S-8,
  S-9, S-10, S-13 y lo que §6.6 deje como «explicar» como `not_yet_available`.
- Motivos propuestos (el owner los ajusta en la revisión del PR):
  - S-1 nombre: «El nombre de una ficha publicada define su dirección web. Si
    cambia, se rompen los links que ya circulan y los buscadores la pierden, por
    eso lo hacés vos desde el editor, donde ves el efecto antes de guardar.»
    (base técnica: `slug` fuera del PATCH del dueño y renombre publicado con
    opt-in, HOS-166 OQ-3 y HOS-784, `packages/schemas/src/entities/venue/venue.crud.schema.ts:160-166`).
  - S-7 pagos: «Por seguridad, ningún pago, cambio de plan ni baja se hace por
    chat.»
  - S-6 fotos: «Las fotos pasan por moderación y por un recorte que tenés que
    ver; por chat no te lo puedo mostrar.»

### 6.3 Tool nueva: `explain_restriction`

- Lectura, `READ_OWN`, sin recurso propio (como `get_help`).
- Entrada: `{ restrictionId, vertical?, listingId? }`. `restrictionId` es un
  `z.enum` de los ids del catálogo, así que el modelo no puede pedir uno que no
  existe.
- Salida:
  `{ kind, decidedByHospeda: kind === 'by_design', reason, action: { url, label } }`.
- El link se arma en el ejecutor con `buildPortalUrl`, como en
  `refusal-action.ts`. Con `listingId`, la tool verifica propiedad leyendo las
  fichas del usuario (las mismas que `list_my_listings`); si no es suya o no
  existe, cae al destino sin id (`ownerListings`), por la regla de no confirmar
  ids (HOS-2335 AC-C4).
- Descripción de la tool: lista los ids con una frase cada uno, para que el
  modelo elija.

### 6.4 Arreglo del adaptador: el link de un fallo llega al modelo

`toErrorData` (`apps/api/src/whatsapp/agent/tool-adapter.ts`) pasa a devolver
también `actionUrl` y `actionLabel` cuando `failure.action` existe, y
`helpTopicId` cuando existe. `AgentToolError` suma esos campos opcionales.
Ningún link nuevo se inventa: sólo se deja de tirar el que ya se armaba.

### 6.5 Reglas del prompt

En `WHATSAPP_ASSISTANT_RULES` (la mitad que sobrevive a una edición del admin,
`prompt-resolver.ts`), una regla nueva:

> When you cannot do what the owner asked, never answer only «no puedo». If a
> tool error carries `actionUrl`, give the reason from its message and that
> link. Otherwise call `explain_restriction` with the closest id and answer
> with: that it is a deliberate Hospeda decision (only when `decidedByHospeda`
> is true; otherwise that it is not available on WhatsApp yet), the reason in
> your own short words, and the link it returned. If no id fits, call
> `get_help`.

La regla «Never give a … link that no tool returned» queda como está: ahora
siempre hay una tool que lo devuelve.

### 6.6 Decisión por issue agrupado

| Issue | Pedido | Decisión propuesta | Motivo | Ambiguo |
|---|---|---|---|---|
| HOS-2909 | Precios de los planes | **Agregar capacidad**: tool `get_plan_prices({ vertical })` que lee el catálogo público con `readSellableCatalog` (`apps/api/src/routes/plan-catalog/public/read-sellable-catalog.ts`, ya compartido con el catálogo de integraciones de HOS-2780), y siempre devuelve el link a `/es/planes/<vertical>/`. | Los precios son públicos y ya hay un lector compartido; leer de la base no choca con G7. | Sí: P-1 |
| HOS-2910 | Nivel de precio de un local | **Agregar capacidad** para `venue.priceRange` en `update_listing_basic` (enum cerrado, pasa por la vista previa con Enviar/Cancelar). Precio de alojamiento (`capacityPricing`) y de experiencia: **explicar + link**. | `priceRange` es un enum de 4 valores (`PriceRangeEnum`: `BUDGET`, `MID`, `HIGH`, `PREMIUM`), sin ambigüedad; el precio de alojamiento tiene capacidad, temporadas y moneda, mal para chat. | Sí: P-2 |
| HOS-2911 | Promociones activas | **Explicar + link** en esta spec (`not_yet_available`): alojamiento → `/es/mi-cuenta/promociones/`, local → sección `promociones` del editor. La lectura queda como follow-up. | Hay dos modelos distintos (`owner-promotion` para alojamiento y las promociones del editor de locales) y se confunden con las promociones de billing; una tool de lectura merece su propio diseño. | Sí: P-3 |
| HOS-2912 | Fotos y disponibilidad al revisar una ficha | **Agregar capacidad** (lectura): `get_listing` suma `photos: { count, hasMain }` y, en alojamiento, `calendar: { hasAvailabilityLoaded }`; y `publishReadiness` desde `evaluateListingPublishCompleteness` (`apps/api/src/services/listing-publication/listing-publish-completeness.ts:32`), el mismo medidor que el panel. | Es lectura, sin riesgo; sin eso el asistente no puede contestar «¿mi ficha está completa?», que es de las preguntas más naturales. | No |

Si el owner elige «explicar + link» en alguna, la entrada pasa al catálogo como
`not_yet_available` y el issue se cierra con esta spec. Si elige «agregar», el
issue se cierra con el PR de la capacidad (puede ser un PR aparte de esta spec,
sin palabra mágica en los intermedios).

## 7. Historias de usuario

- H-1: Como dueño, cuando el asistente no puede hacer algo, quiero saber si es a
  propósito o una falla, para no insistir en vano.
- H-2: Como dueño, quiero saber por qué no se puede por WhatsApp, para entender
  la regla.
- H-3: Como dueño, quiero un link que me lleve directo a la sección donde lo
  hago, para no buscar en el panel.
- H-4: Como dueño de un local, quiero cambiar el nivel de precio por WhatsApp
  (HOS-2910).
- H-5: Como dueño, quiero saber si mi ficha está completa, con fotos y
  disponibilidad incluidas (HOS-2912).
- H-6: Como dueño, quiero saber cuánto salen los planes (HOS-2909).

## 8. Criterios de aceptación

### Catálogo

- AC-1: Dado el catálogo, cuando corre su test, entonces cada entrada arma con
  `buildPortalUrl` una URL para cada vertical que declara, y la URL empieza con
  `HOSPEDA_SITE_URL` + `/es/mi-cuenta/` o `/es/planes/`.
- AC-2: Dada una entrada con `section: 'calendar'` para `venue`, cuando corre
  `pnpm typecheck` en `apps/api`, entonces falla (el local no tiene esa sección).
- AC-3: Dado el catálogo, cuando corre el test, entonces ninguna entrada con un
  destino de editor apunta a `accountHome` (la home no cuenta como «lugar
  exacto»).
- AC-4: Dado `scripts/check-portal-routes.ts`, cuando corre en CI, entonces sigue
  verde (no se agregan rutas sin página).

### Tool y adaptador

- AC-5: Dado `explain_restriction({ restrictionId: 'rename_listing', vertical: 'venue', listingId: <suyo> })`,
  cuando corre, entonces devuelve `decidedByHospeda: true`, el motivo y la URL
  `/es/mi-cuenta/comercio/venue/<id>/editar/datos/`.
- AC-6: Dado un `listingId` ajeno o inexistente, cuando corre, entonces la URL es
  la de la lista (`/es/mi-cuenta/comercio/`), nunca una con ese id.
- AC-7: Dado un `restrictionId` que no está en el catálogo, cuando el modelo lo
  pide, entonces la validación lo rechaza como dato (no lanza).
- AC-8: Dado un fallo de tool con `failure.action`, cuando pasa por
  `toErrorData`, entonces el modelo recibe `actionUrl` y `actionLabel`.

### Conversación (tests del handler con proveedor stub)

- AC-9: Dado «cambiale el nombre a mi local» y un stub que llama a
  `explain_restriction`, cuando responde, entonces el texto final contiene el
  link de la sección `datos` del local.
- AC-10: Dada la suite de evaluación del prompt (si existe para WhatsApp; si no,
  un test del texto de `WHATSAPP_ASSISTANT_RULES`), cuando corre, entonces la
  regla nueva está en la mitad de reglas, no en la editable.

### Capacidades (según §6.6)

- AC-11 (HOS-2910): Dado «poné el local en moderado», cuando el modelo llama a
  `update_listing_basic` con `priceRange`, entonces se arma la vista previa con
  el valor y sólo se guarda al tocar Enviar.
- AC-12 (HOS-2912): Dada una ficha con 0 fotos, cuando corre `get_listing`,
  entonces devuelve `photos.count: 0`, `photos.hasMain: false` y
  `publishReadiness` con la sección `photos`/`media` como faltante.
- AC-13 (HOS-2909): Dado `get_plan_prices({ vertical: 'venue' })`, cuando corre,
  entonces devuelve los planes vendibles con sus precios en centavos y la URL
  `/es/planes/comer-y-salir/`; ningún precio sale de una constante de código.
- AC-14 (HOS-2911, si queda «explicar»): Dado «¿tengo promociones activas?»,
  cuando responde, entonces da el link a `/es/mi-cuenta/promociones/`
  (alojamiento) o a la sección `promociones` del editor (local), y dice que
  todavía no está disponible por WhatsApp (no que es una decisión de Hospeda).

## 9. Riesgos

- R-1: **El modelo no llama a la tool** y sigue diciendo «no puedo». Mitigación:
  la regla va en la mitad que sobrevive al editor del admin, y la descripción de
  la tool lista los casos. Medirlo en el smoke con los cinco pedidos de §5.1.
- R-2: **Elige el id equivocado.** El costo es un link a una sección vecina;
  menor que hoy (ningún link).
- R-3: **Presentar una falta como decisión.** El campo `kind` lo evita; el test
  del catálogo exige `kind` en cada entrada.
- R-4: **Crecimiento del catálogo sin dueño.** Cada capacidad nueva que se
  agregue debería sacar su entrada; un test cruza ids del catálogo con nombres
  de campos de las tools para avisar de entradas obsoletas (por ejemplo, si
  `update_listing_basic` acepta `name`, `rename_listing` no puede seguir).
- R-5: **Precios de planes con promos** (HOS-2909): el catálogo vendible no
  incluye descuentos de un código promocional. La tool lo dice en su
  respuesta («precio de lista; si tenés un código, se aplica en el pago»).

## 10. Plan de smoke (staging)

Con un usuario de prueba con un alojamiento y un local:

1. «cambiale el nombre al local» → motivo + link a `…/venue/<id>/editar/datos/`.
2. «cuánto sale el plan más caro» → precio (si P-1 = A) + link a planes.
3. «poné el local en moderado» → vista previa con Enviar (si P-2 = A).
4. «tengo promociones activas?» → «todavía no» + link correcto por vertical.
5. «¿mi ficha está completa?» → menciona fotos y disponibilidad.
6. «pasame a Premium» → decisión de Hospeda + link a suscripción.

## 11. Notas de implementación

- Fase 1: arreglo de `toErrorData` (independiente, PR chico).
- Fase 2: catálogo + `explain_restriction` + regla del prompt.
- Fase 3: capacidades elegidas (HOS-2912, HOS-2910, HOS-2909), cada una con sus
  tests de tool y, para escrituras, de vista previa (`write-preview-builders.ts`).
- Las tools nuevas se registran en `apps/api/src/mcp/tools/registry.ts`. Revisar
  los guards que congelan la lista de tools o sus descripciones antes de abrir
  el PR (`pnpm check:guards`).

## 12. Decisiones pendientes del owner

- **P-1 · Precios de los planes (HOS-2909).**
  - A (**recomendada**): agregar la lectura del catálogo público (precio de
    lista por ciclo) y siempre el link a los planes de la vertical. Son datos
    públicos, ya hay un lector compartido, y es lo que la gente pregunta.
  - B: sólo explicar + link a `/es/planes/<vertical>/`. Más simple; el usuario
    tiene que abrir la página para un dato que el bot podría decirle.
- **P-2 · Nivel de precio (HOS-2910).**
  - A (**recomendada**): agregar `priceRange` del local a `update_listing_basic`
    (con vista previa); precio de alojamiento y experiencia, explicar + link.
  - B: todo explicar + link a la sección de precio de cada vertical.
  - C: agregar también el precio de alojamiento (capacidad, temporadas): riesgo
    alto de error por chat.
- **P-3 · Promociones (HOS-2911).**
  - A (**recomendada**): explicar + link en esta spec, como «todavía no
    disponible»; la lectura va en un issue aparte con su propio diseño (dos
    modelos de promociones distintos).
  - B: agregar ya una tool de lectura `list_my_promotions` que cubra
    alojamiento y locales.
- **P-4 · Dónde viven las restricciones.**
  - A (**recomendada**): catálogo en código + tool `explain_restriction`.
    Determinista, tipado contra las secciones de cada vertical, testeable.
  - B: artículos de ayuda en `@repo/help` servidos por `get_help`. Reusa el
    catálogo existente, pero la búsqueda por palabras clave puede no encontrar
    el artículo y el formato no separa «decisión» de «todavía no».
- **P-5 · Motivos.** ¿Aprobás los motivos de §6.2 (nombre, pagos, fotos) como
  base, con el resto escritos en el mismo tono y revisados en el PR?
  - A (**recomendada**): sí, revisión en el PR.
  - B: el owner escribe cada motivo antes de implementar.

## 13. Linear

Seguimiento canónico: HOS-2922. Agrupa HOS-2909, HOS-2910, HOS-2911 y HOS-2912
(cada uno se cierra según §6.6). Relacionados: HOS-2326 / HOS-2335 (links de
negativa en MCP), HOS-2185 (asistente de WhatsApp). Evidencia:
`.smoke/hos-2783-trial-wa.RESUME.md`, pasos 9, 15, 35, 40 y 42.
