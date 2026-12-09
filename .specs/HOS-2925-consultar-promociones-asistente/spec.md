---
title: "Assistant: read the active promotions of the owner's listings (MCP and WhatsApp)"
linear: HOS-2925
statusSource: linear
created: 2026-12-08
type: feature
smoke:
  - staging
smokeLabels:
  - status-needs-smoke-staging
areas:
  - api
related:
  - HOS-2922
  - HOS-2911
  - HOS-2589
  - HOS-2270
---

# Consultar las promociones del dueño desde el asistente

## 1. Resumen

Hoy el asistente no puede contestar «¿tengo promociones activas?». En el smoke de
HOS-2783 dijo que no podía consultarlo. El owner decidió (2026-12-07, spec
HOS-2922, S-4 y P-3) que mientras tanto el asistente lo explique y mande el link
a Promociones, y que la lectura venga en una issue aparte. Esta es esa issue.

Esta spec agrega **una tool de solo lectura**, `list_promotions`, al registro de
tools que usan los dos canales:

- MCP (Claude, ChatGPT), que registra `MCP_TOOL_DEFINITIONS`
  (`apps/api/src/mcp/tools/registry.ts`).
- El asistente de WhatsApp, que importa esa misma lista y arma sus tools a partir
  de ella (`apps/api/src/whatsapp/agent/tool-adapter.ts:32` y `:230`).

No hay escritura. Crear, editar, pausar o borrar una promoción sigue siendo del
panel (HOS-2922, S-10, `edit_promotion`).

## 2. Qué se verificó contra el código (origin/staging, 2026-12-08)

### 2.1 Qué verticales tienen promociones

El pedido original decía «hoy sólo local». El código dice **alojamiento y local**:

- La tabla `owner_promotions` apunta a su ficha con `entity_type` + `entity_id`
  (`packages/db/src/schemas/owner-promotion/owner_promotion.dbschema.ts:48`, `:60`).
  El enum sólo tiene dos valores, `accommodation` y `venue`
  (`packages/schemas/src/enums/owner-promotion-entity-type.enum.ts`).
- **Experiencia no tiene promociones**: no hay valor de enum, ni ruta, ni sección.
  `PORTAL_DESTINATION` sólo tiene la sección `promotions` para el local
  (`packages/portal-routes/src/portal-routes.ts:291`) y la página
  `mi-cuenta/promociones` para alojamiento (`:108`).
- Alojamiento tiene dos formas: una promoción de **una** ficha
  (`entity_id` con valor) y una promoción de **todas** las fichas del dueño
  (`entity_id` nulo, D-4 de SPEC-285; encabezado del schema, líneas 22 a 33; el filtro SQL es `ownerWideAccommodationCondition`
  en `packages/db/src/models/owner-promotion/ownerPromotion.model.ts`). Un
  local siempre apunta a un id (CHECK `owner_promotions_venue_requires_entity_check`).

#### Las formas que hoy son de una vertical (y por qué importan)

El modelo tiene tres rincones que son de una sola vertical. La tool no puede copiarlos:

1. **«Todas mis fichas» sólo existe en alojamiento.** Es `entity_type = accommodation`
   con `entity_id` nulo (`ownerWideAccommodationCondition`, `ownerPromotion.model.ts:35`).
   El encabezado del enum lo dice: de local no hay «todos los locales»
   (`owner-promotion-entity-type.enum.ts`, comentario del enum).
2. **Dos puertas de lectura distintas.** Alojamiento lee por
   `OwnerPromotionService.list` y local por `VenuePromotionService.list`
   (`ownerPromotion.venue.ts:260`). La puerta del local agrega control de ficha y un
   contador de cuota; la tool no necesita ni una ni lo otro (§5.3).
3. **Tipos de beneficio por vertical.** `free_night` y `minNights` son de alojamiento;
   `special_offer` y la ventana semanal son de local
   (`owner-promotion-discount-type.enum.ts:5-17`; `ACCOMMODATION_PROMOTION_DISCOUNT_TYPES`
   y `VENUE_PROMOTION_DISCOUNT_TYPES` en el mismo archivo, `:24` y `:34`). Eso es una
   regla de **escritura**. Leer no la necesita: el tipo viaja en cada fila.

Además, hoy **no existe** un mapa entre `OwnerPromotionEntityTypeEnum` y `VerticalEnum`
(se buscó en `packages/schemas`, `packages/service-core` y `apps/api`). Los dos enums
comparten valores (`'accommodation'`, `'venue'`) por casualidad de nombre, no por contrato.
La spec lo crea (§5.0).

### 2.2 Cómo se lee hoy (las dos puertas del dueño)

| Vertical | Puerta HTTP | Lectura en el servicio |
|---|---|---|
| Alojamiento | `GET /api/v1/protected/owner-promotions` (`apps/api/src/routes/owner-promotion/protected/list.ts:45`, filtra `entityType: ACCOMMODATION` en `:74`) | `OwnerPromotionService.list(actor, { where: { ownerId, entityType } })` |
| Local | `GET /api/v1/protected/venues/{id}/promotions` (`apps/api/src/routes/venue/protected/listPromotions.ts:45`) | `VenuePromotionService.list({ actor, venueId })` (`packages/service-core/src/services/owner-promotion/ownerPromotion.venue.ts:260`): permiso `checkCanList`, ficha propia (si no, `NOT_FOUND`) y devuelve **todos los estados** |

Las dos piden `OWNER_PROMOTION_VIEW_OWN`. `HOST` lo tiene y `VENUE_OWNER` lo recibió
con la data-migration `0185-hos-2270-venue-owner-promotion-permissions.ts:20-27`.
La puerta del local no exige `create_promotions` para leer: «reading what the owner
already loaded is never a paid capability» (`listPromotions.ts:51`). La tool
hereda esa regla.

### 2.3 Qué significa «activa»

El modelo ya define «activa» igual en todos lados: `lifecycleState = ACTIVE`, no
borrada, `validFrom <= ahora` y `validUntil` nulo o `>= ahora`
(`packages/db/src/models/owner-promotion/ownerPromotion.model.ts:146-170` para
alojamiento y `ownerPromotion.venue.model.ts:115-125` para local). Dos matices:

- Un local puede tener una **ventana semanal** (días y horario,
  `windowWeekdays/Start/End`). La promoción es «activa» todo el período, pero sólo
  rige en esa ventana. La tool tiene que decirlo.
- El cron `archive-expired-promotions` archiva una vez por hora las vencidas
  (`apps/api/src/cron/jobs/archive-expired-promotions.job.ts:4-9`). Entre el
  vencimiento y la corrida, una fila puede estar `ACTIVE` con `validUntil` pasado.
  La tool la cuenta como vencida, no como activa.

### 2.4 Qué NO significa «activa» (free / VIP, HOS-2589 y HOS-2590)

Que una promoción esté activa **no** quiere decir que todos los turistas la vean:

- Cada promoción tiene `tourist_audience`: `plus` («Para todos») o `vip` («Solo
  VIP») (`owner_promotion.dbschema.ts:80`).
- Un turista VIP ve todas. Un turista gratis o un visitante ve hasta
  `max_free_visible_promotions` promociones «Para todos» por página, elegidas al
  azar, y el resto queda bloqueado (`packages/service-core/src/services/owner-promotion/ownerPromotion.quota-resolver.ts:1-14`).
  El texto que ya ve el dueño al elegir audiencia lo dice así
  (`packages/i18n/src/locales/es/host.json:1016-1019`).
- «Solo VIP» necesita la entitlement `vip_only_promotions` del dueño. Si el plan
  la pierde, el cron `vip-only-promotions-pause` la **pausa** (`ACTIVE` a
  `INACTIVE`) y estampa `vip_paused_at` (`apps/api/src/cron/jobs/vip-only-promotions-pause.job.ts:1-12`).
  El panel lee ese sello para avisar. La tool también.

La lectura del dueño no aplica ese filtro de visibilidad (HOS-2589: «Admin and
owner reads are unchanged»). El dueño ve todo lo suyo. La tool lo respeta y además
**no promete visibilidad**: dice la audiencia y deja que la descripción de la tool
le indique al modelo que «activa» es «publicada», no «vista por todos».

### 2.5 Cómo se lee «el mismo patrón» en las tools

`list_reviews` ya resuelve el mismo problema para otro recurso
(`apps/api/src/mcp/tools/review/list-reviews.ts:311`): alcance por fichas propias
(`readMyListings`), filtro por `vertical` + `listingId` con la puerta
`readOwnListingRow` (`apps/api/src/mcp/tools/listing/get-listing.ts:303`), paginado
con tope (`MCP_LIST_MAX_PAGE_SIZE = 20`) y presupuesto de respuesta
(`response-budget.ts:12-18`, `excerptText` en `:46`). La tool nueva copia esa forma.

## 3. Objetivos

- G-1: El asistente contesta «¿tengo promociones activas?» con las promociones
  reales, por MCP y por WhatsApp, con la misma tool.
- G-2: Sólo lectura. Cero efectos.
- G-3: Sólo ve lo propio. Una ficha ajena o inexistente es «no encontrada».
- G-4: Distingue activa, programada, pausada, borrador y vencida, y dice cuando
  una pausa fue por el plan.
- G-5: No promete visibilidad: informa la audiencia (`plus` o `vip`).
- G-6: Cada respuesta que no es lista vacía lleva un link a donde el dueño administra
  esa promoción (§5.4).
- G-7: **La tool no sabe de verticales.** Cualquier vertical que hoy o mañana tenga
  promociones queda cubierta sin tocar la tool (§5.0). Un test lo exige (AC-18, AC-19).

## 4. Fuera de alcance

- NG-1: Crear, editar, pausar, reactivar o borrar promociones por chat (HOS-2922 S-10).
- NG-2: Crear promociones para una vertical que hoy no las tiene (experiencia). La
  tool la cubre sola el día que el modelo las tenga (§5.0); no se agrega nada ahora.
- NG-3: Las ofertas que **ve el turista** (`/mi-cuenta/ofertas-exclusivas`, endpoint
  `exclusive-deals`). La tool es del dueño.
- NG-4: Estadísticas de uso de una promoción (canjes por día, vistas).
- NG-5: Traducir los textos a en/pt. La tool devuelve datos; el modelo contesta en
  el idioma del usuario. Las etiquetas fijas salen en español, como el resto de las tools.
- NG-6: Cambiar el catálogo de restricciones de HOS-2922. Sólo se borra su entrada
  `read_promotions` (§9).

## 5. Diseño

### 5.0 Diseño sin verticales: un registro de alcances

**Decisión del owner (2026-12-08).** La tool no contiene lógica por vertical. No hay
un `if (vertical === 'venue')` ni un `switch` sobre `accommodation` o `venue` en ella.
Todo lo que cambia entre verticales sale de **un registro único**, tipado, junto al
enum que ya define qué verticales tienen promociones.

```ts
// packages/schemas/src/enums/owner-promotion-entity-type.enum.ts (junto al enum)
export const OWNER_PROMOTION_SCOPES = {
    [OwnerPromotionEntityTypeEnum.ACCOMMODATION]: {
        vertical: VerticalEnum.ACCOMMODATION,
        ownerWide: true,   // admite entity_id nulo = «todas las fichas del dueño»
        manage: { kind: 'account_page' }            // PORTAL_DESTINATION.promotions
    },
    [OwnerPromotionEntityTypeEnum.VENUE]: {
        vertical: VerticalEnum.VENUE,
        ownerWide: false,  // entity_id obligatorio
        manage: { kind: 'editor_section', sectionId: 'promotions' }
    }
} as const satisfies Record<OwnerPromotionEntityTypeEnum, OwnerPromotionScope>;
```

Cómo funciona y por qué:

- `satisfies Record<OwnerPromotionEntityTypeEnum, …>` hace el registro **exhaustivo**:
  un valor nuevo del enum sin su fila rompe el typecheck. Es el mismo recurso que ya
  usa `EDITOR_SECTION_SLUGS` (`portal-routes.ts:262-266`, «a section added to the
  catalog stops the typecheck»).
- Las verticales que acepta la tool salen de ese registro, no de una lista a mano:
  `Object.values(OWNER_PROMOTION_SCOPES).map(s => s.vertical)`. El campo `vertical`
  del input es un `z.enum` armado con esa lista. `experience` no está, así que se
  rechaza sin código especial (§5.5).
- `ownerWide` reemplaza la trampa de §2.1. Una fila es «de todas las fichas» cuando
  `entity_id` es nulo **y** su scope tiene `ownerWide: true`. La tool nunca pregunta
  «¿es alojamiento?». En la salida, `appliesTo` es `{ kind: 'listing', … }` o
  `{ kind: 'all_listings', vertical }`: «todas las fichas del dueño **en esa vertical**».
- `manage` dice adónde manda el link (§5.4). Alojamiento no tiene sección `promotions`
  en el editor (`EDITOR_SECTION_SLUGS.accommodation`, `portal-routes.ts:267-279`, no
  la lista) y local sí (`:291`), por eso el dato va en el registro y no se deduce con un `if`.
- La propiedad de la ficha pasa por `readOwnListingRow`, que ya despacha por
  vertical (`get-listing.ts:303`), y los nombres por `readMyListings`. La tool sólo
  les pasa la vertical que el registro le dio.
- Los campos que sólo tienen sentido en una vertical (`minNights`, `window`,
  `redemptions`) salen **de la fila**: son `null` cuando la fila no los tiene. La tool
  no mira la vertical para decidir si los muestra.

**Qué hace falta para sumar una vertical nueva con promociones** (ejemplo, experiencia):

1. Un valor en `OwnerPromotionEntityTypeEnum` y en el enum de Postgres
   `owner_promotion_entity_type_enum` (migración estructural).
2. Soporte en el modelo y el servicio de escritura (target, tipos de beneficio permitidos,
   su CHECK si lo necesita). Eso ya es trabajo de la spec de esa vertical.
3. **Una fila** en `OWNER_PROMOTION_SCOPES`; el typecheck la exige.
4. Nada en `list_promotions`, ni en el adaptador de WhatsApp, ni en el registro de tools.

El `satisfies` cubre el punto 3. Los puntos 1 y 2 son del modelo, no de la tool. El
nombre de la vertical también tiene que estar en `LISTING_TOOL_VERTICALS`
(`listing-services.ts:55-59`, ya incluye experiencia) para que `readOwnListingRow` y
`readMyListings` la sirvan; si no, un test del registro falla (AC-18).

### 5.1 La tool

Archivo nuevo `apps/api/src/mcp/tools/promotion/list-promotions.ts`, registrado en
`registry.ts` junto a `listReviewsTool`. Se define con `defineTool`
(`tool-definition.ts`), `isWrite: false`, `emailUnverifiedOperation: 'READ_OWN'`
(un dueño sin email verificado también puede leer lo suyo, igual que `list_reviews`).

`requiredPermissions: [PermissionEnum.OWNER_PROMOTION_VIEW_OWN]`: así la tool no se
publica a una cuenta que no puede tener promociones (por ejemplo, un dueño sólo de
experiencias) y `tools/list` y WhatsApp la ocultan con `isToolVisibleTo`. El handler
vuelve a pedir el permiso. La tabla fijada de
`apps/api/test/mcp/tools/required-permissions.registry.test.ts` suma la fila.

Entrada (un objeto plano, `.strict()`, como `ListReviewsInputSchema`):

| Campo | Tipo | Notas |
|---|---|---|
| `vertical` | opcional; enum derivado de `OWNER_PROMOTION_SCOPES` (hoy `accommodation` y `venue`) | Una vertical sin promociones (hoy `experience`) se rechaza con un motivo claro (§5.5). |
| `listingId` | uuid (opcional) | Requiere `vertical`. Pasa por `readOwnListingRow`: ajena o inexistente da el no-encontrado uniforme. |
| `status` | `active` \| `scheduled` \| `paused` \| `draft` \| `ended` \| `all`; por defecto `active` | Ver §5.2. |
| `page`, `pageSize` | enteros; por defecto 1 y 10; tope `MCP_LIST_MAX_PAGE_SIZE` | Mismo contrato que `list_reviews`. |

Salida:

```ts
interface PromotionSummary {
    id: string;
    /** Una de las verticales del registro (§5.0). */
    vertical: PromotionVertical;
    /** Que ficha: una sola, o todas las del dueño en esa vertical. */
    appliesTo:
        | { kind: 'listing'; id: string; name: string }
        | { kind: 'all_listings' };
    title: string;
    description: string | null;          // excerpt
    benefit:
        | { type: 'percentage'; value: number }     // 1 a 100
        | { type: 'fixed'; value: number }          // centavos
        | { type: 'free_night' }
        | { type: 'special_offer'; text: string };
    // El tipo sale de `discountType` de la fila; la tool no mira la vertical.
    minNights: number | null;           // null si la fila no lo tiene
    validFrom: string;                  // ISO 8601
    validUntil: string | null;
    window: { weekdays: number[]; startTime: string; endTime: string } | null; // null si la fila no tiene ventana
    audience: 'all' | 'vip';            // plus / vip
    status: 'active' | 'scheduled' | 'paused' | 'draft' | 'ended';
    pausedByPlan: boolean;              // vip_paused_at no es nulo
    redemptions: { used: number; max: number | null } | null; // null si la fila no lleva cupo
}

interface ListPromotionsResult {
    items: PromotionSummary[];
    total: number; page: number; pageSize: number; hasMore: boolean;
    countsByStatus: Record<PromotionSummary['status'], number>;
    incomplete?: true;                  // igual que list_reviews
    action: { url: string; label: string } | null; // §5.4
}
```

El valor de `fixed` es entero en centavos (regla de dinero del repo). El modelo lo
formatea; la descripción de la tool lo dice.

### 5.2 Estado derivado

El estado se calcula en un solo helper puro, con el reloj inyectado (patrón de
`packages/test-clock`), a partir de `lifecycleState`, `validFrom`, `validUntil`:

| Resultado | Condición |
|---|---|
| `active` | `ACTIVE`, ya empezó y no venció |
| `scheduled` | `ACTIVE` pero `validFrom` es futuro |
| `ended` | `ARCHIVED`, o `ACTIVE` con `validUntil` pasado (cron pendiente) |
| `paused` | `INACTIVE` |
| `draft` | `DRAFT` |

Las borradas (`deleted_at`) no aparecen nunca. `redemptions` no cambia el estado: el
modelo hoy no trata «cupo agotado» como inactiva y esta spec no lo inventa.

### 5.3 Cómo lee

La tool **no** toca la base ni arma SQL: reutiliza el servicio que ya aplica permiso.

- **Una sola lectura para todas las verticales:**
  `OwnerPromotionService.list(actor, { where: { ownerId: actor.id } })`, sin `entityType`.
  `ownerId` sale de la sesión, nunca del input (igual que `list.ts:72-74`, que sí fija
  `entityType` por política de esa puerta: «a venue's are listed by the venue»). Esa
  restricción es de la ruta de alojamiento, no del servicio. Un test de integración
  lo confirma (AC-13). Se descartan las borradas (`deletedAt`).
- Cada fila se clasifica con `OWNER_PROMOTION_SCOPES[row.entityType]` (§5.0). Una fila
  cuyo `entityType` no está en el registro no se muestra y se loguea.
- El destino de la fila es `row.entityId ?? row.accommodationId`. La segunda columna es
  la vieja de la lectura dual de HOS-2270 (`owner_promotion.dbschema.ts:56-63`) y se
  borra en el release N+1: **ese `??` es el único lugar** que la nombra, para que
  quitarla sea un cambio de una línea. Si el destino es nulo y `scope.ownerWide`,
  es `all_listings`; si es nulo y no, la fila es inválida y se descarta con log.
- Con `listingId`: se queda con las filas cuyo destino es esa ficha **más** las
  `all_listings` de su vertical. Es la misma unión de `findActiveForAccommodation`
  (`ownerPromotion.model.ts`, usa `accommodationTargetCondition` y
  `ownerWideAccommodationCondition`), pero resuelta en memoria sobre filas ya
  autorizadas.
- Los nombres de las fichas salen de `readMyListings` (la fuente de `list_my_listings`),
  por clave `vertical:id`, como en `list-reviews.ts:243-247`. Si el dueño tiene más
  fichas de las que caben, se marca `incomplete`.
- El estado, el filtro `status`, `countsByStatus` y la paginación se calculan en memoria
  sobre las filas del dueño (§5.2). El tope `max_active_promotions`
  (`promotion-access.ts:24`) sólo limita las activas; las vencidas y borradores se
  acumulan. Por eso la lectura tiene un tope de filas y, si lo toca, marca `incomplete`.

La trampa que avisa el schema (`owner_promotion.dbschema.ts:37-38`: leer por
`accommodation_id IS NULL` confunde un local con «todas las fichas») no aplica porque
la tool nunca filtra por esa columna: decide con `entityType` y el registro.

### 5.4 Links

Se arman con `buildPortalUrl`, nunca a mano (regla G-3 de HOS-2922, §5.1 y §6.3). El
destino sale de `scope.manage` del registro (§5.0), no de un `if` por vertical:

- `account_page`: la página Promociones (`/es/mi-cuenta/promociones/`, hoy alojamiento).
- `editor_section`: la sección del editor de esa ficha
  (`/es/mi-cuenta/comercio/venue/<id>/editar/promociones/`, hoy local).
- Sin filtro de vertical y con varias verticales en el resultado, el link es el de la
  primera vertical del resultado con promociones. Una respuesta sin promociones lleva el
  de Promociones de cuenta.
- Con `pausedByPlan`: el link a la suscripción o a los planes, para que el dueño
  recupere `vip_only_promotions` (destino `subscription` o `plans`).
- Lista vacía: link a Promociones (sirve para crear la primera). Si el id no es
  del dueño, el no-encontrado **no** lleva link con ese id (regla de HOS-2335 AC-C4,
  `refusal-action.ts`); cae a la lista de fichas.

### 5.5 Refusals

| Caso | Respuesta |
|---|---|
| `vertical` que no está en el registro (hoy `experience`) | Validación con motivo `NO_PROMOTIONS_FOR_VERTICAL`: «Esa vertical no tiene promociones.» El mensaje nombra la vertical pedida, sin texto por vertical. Sin link de sección. Cuando la vertical entre al registro, deja de rechazarse sin tocar nada. |
| `listingId` ajeno o inexistente | No encontrado uniforme (igual que `get_listing`). |
| Sin `OWNER_PROMOTION_VIEW_OWN` | La tool no está visible; si se llama igual, igual que una desconocida. |

### 5.6 Los dos canales

- **MCP.** Lo único que hace falta es registrar la tool. Los guards del registro
  (`tool-names-registry.guard.test.ts`, `annotations.registry.test.ts`,
  `required-permissions.registry.test.ts`, `activity-labels.registry.test.ts`,
  `audit-details.registry.test.ts`, `cross-user-not-found.sweep.test.ts`) fuerzan
  nombre, anotaciones (`readOnlyHint` sale de `isWrite`), permiso, etiqueta de
  actividad en `account.aiAssistants.activity.tools.list_promotions` (es/en/pt) y el
  barrido de «cruce de usuario».
- **WhatsApp.** No hay código nuevo en el canal: `buildAgentTools`
  (`tool-adapter.ts:226-245`) arma una tool de lectura por cada definición del
  registro visible para el actor. La tool sale en el menú del modelo sola. La
  salida **no** va con `untrustedOutput`: son textos que escribió el propio dueño,
  no un tercero. Lo moderado por el servicio al crearlos sigue valiendo.
  La respuesta tiene que caber en un mensaje de WhatsApp: el presupuesto es
  `MCP_RESULT_MAX_CHARS` y la descripción excerptada baja por los mismos pasos que
  `list_reviews` (`LIST_REVIEWS_TEXT_EXCERPT_STEPS`).
- **Ayuda.** `packages/help/content/es/common/` suma `covers: ["tool:list_promotions"]`
  en el artículo de promociones (el universo de cobertura lo arma
  `scripts/help-coverage-universe.ts`).

### 5.7 Descripción de la tool (modelo)

Debe decir, en inglés como el resto: lista las promociones del dueño; por defecto
sólo las activas; «activa» significa publicada y vigente, **no** que cada turista la
vea (un turista gratis ve una selección de las «Para todos» y las «Solo VIP» le salen
bloqueadas); `audience: vip` es «Solo VIP»; un local puede regir sólo en una ventana
semanal; `pausedByPlan` significa que el plan dejó de incluir «Solo VIP»; no se puede
crear ni editar por acá y el link que devuelve lleva al panel. La lista de verticales
con promociones se arma desde el registro; no se nombra ninguna a mano en el texto.

## 6. Historias de usuario

- H-1: Como dueño, quiero preguntar «¿tengo promociones activas?» por WhatsApp y
  recibir las reales.
- H-2: Como dueño de un local, quiero saber si mi promoción rige hoy o sólo en un
  horario.
- H-3: Como dueño, quiero saber por qué una promoción mía dejó de verse (pausada por
  el plan) y adónde ir a arreglarlo.
- H-4: Como dueño que usa Claude, quiero lo mismo desde MCP.

## 7. Criterios de aceptación

### Lectura

- AC-1: Dado un dueño con una promoción de alojamiento vigente, cuando llama a
  `list_promotions`, entonces la recibe con `status: active`, `appliesTo.kind:
  listing` y el nombre de la ficha.
- AC-2: Dada una promoción de «todas mis fichas» de una vertical (`entity_id` nulo y
  `ownerWide`), cuando llama sin filtro, entonces sale con `appliesTo.kind:
  all_listings` y su `vertical`; y cuando llama con `listingId` de una ficha de esa
  vertical, también sale. Con `listingId` de otra vertical, no.
- AC-3: Dado un dueño con promociones de alojamiento y de local, cuando llama sin
  filtro, entonces cada una sale con su `vertical` y ninguna de local aparece como
  `all_listings`.
- AC-4: Dada una promoción de local con ventana (lunes y martes de 18:00 a 22:00),
  cuando se lista, entonces `window` trae esos datos.
- AC-5: Dado `status` omitido, cuando hay una activa, una pausada y una vencida,
  entonces `items` sólo trae la activa y `countsByStatus` cuenta las tres.
- AC-6: Dada una fila `ACTIVE` con `validUntil` de ayer (el cron no corrió), cuando
  se lista, entonces su estado es `ended`, no `active`.
- AC-7: Dada una fila `ACTIVE` con `validFrom` de mañana, entonces es `scheduled`.
- AC-8: Dada una «Solo VIP» pausada por el cron (`vip_paused_at` con valor), cuando
  se lista con `status: paused`, entonces `pausedByPlan: true` y la respuesta trae el
  link a la suscripción.
- AC-9: Dadas más promociones que `pageSize`, entonces `hasMore` y `total` son
  correctos y ninguna pasa el presupuesto de respuesta.

### Propiedad y refusals

- AC-10: Dado un `listingId` de otro dueño o inexistente, entonces la respuesta es el
  no-encontrado uniforme, sin link con ese id, y no hay diferencia observable entre
  los dos casos (el barrido `cross-user-not-found` lo cubre).
- AC-11: Dada una vertical fuera del registro (hoy `experience`), entonces el motivo es
  `NO_PROMOTIONS_FOR_VERTICAL` y el mensaje nombra esa vertical.
- AC-12: Dada una promoción borrada (`deleted_at`), entonces nunca aparece.
- AC-13: Dado un dueño con un solo tipo de promociones, entonces no aparece ninguna
  del otro tipo. Y `list` sin `entityType` devuelve las filas de local (test de
  integración que confirma §5.3).

### Canales

- AC-14: Dado el registro, cuando se pide `tools/list` a un actor con
  `OWNER_PROMOTION_VIEW_OWN`, entonces `list_promotions` está, con `readOnlyHint:
  true`; y a un actor sin el permiso, no está.
- AC-15: Dado el agente de WhatsApp con proveedor de IA simulado que llama a
  `list_promotions`, cuando responde, entonces el resultado llega al modelo sin
  confirmación ni botones (es lectura) y la respuesta final contiene el link.
- AC-16: Dado el guard de `check-help-coverage`, cuando corre, entonces
  `tool:list_promotions` está cubierta.
- AC-17: Dado el catálogo de HOS-2922 ya mergeado, cuando se mergea esta spec,
  entonces la entrada `read_promotions` ya no existe y un test lo exige.

### Sin lógica por vertical

- AC-18: Dado un valor de enum **ficticio** agregado en el test al registro (por
  ejemplo `OwnerPromotionEntityTypeEnum.EXPERIENCE` con `ownerWide: false` y una
  fila sembrada), cuando se llama a `list_promotions` con esa vertical, entonces la
  fila sale, con su link, sin ningún cambio en la tool. Un test del registro exige
  además que cada `scope.vertical` esté en `LISTING_TOOL_VERTICALS`.
- AC-19: **Guard estático** (`list-promotions.vertical-agnostic.guard.test.ts`): falla
  si los archivos de la tool (`apps/api/src/mcp/tools/promotion/**`) contienen una
  referencia a un miembro de `VerticalEnum` u `OwnerPromotionEntityTypeEnum`
  (`.ACCOMMODATION`, `.VENUE`, `.EXPERIENCE`), un literal `'accommodation'`, `'venue'` o
  `'experience'`, o un `switch`/`if` sobre `vertical` o `entityType`. La única lectura
  permitida es la del registro (`OWNER_PROMOTION_SCOPES[...]`). Hay que revisar qué ve
  y qué no ve (acá no ve alias ni strings armados en tiempo de ejecución) y listarlo en
  el encabezado, como hacen los otros guards del repo.

## 8. Riesgos

- R-1: **Decir «activa» y que el turista no la vea.** Es el error más probable.
  Mitigación: §2.4, la descripción de la tool y un test de texto sobre ella.
- R-2: **Confundir local con «todas las fichas»** al leer por `accommodation_id`.
  Mitigación: la tool decide con `entityType` y el registro, nunca con esa columna; AC-3.
- R-6: **Que una vertical nueva rompa la tool en silencio.** Mitigación: el registro
  es exhaustivo por tipo (§5.0) y AC-18 y AC-19.
- R-3: **Mensaje demasiado largo en WhatsApp** con muchas promociones. Mitigación:
  pageSize 10 por defecto, excerpt de descripción, presupuesto de 24 000 caracteres.
- R-4: **Dos fuentes de «activa».** El panel y la tool podrían discrepar. Mitigación:
  un helper único (§5.2) y un test que lo cruza con `findActiveByAccommodationId`
  sobre los mismos datos.
- R-5: **Entrada de catálogo huérfana.** Si no se borra `read_promotions`, el
  asistente seguiría diciendo «todavía no se puede». Mitigación: AC-17.

## 9. Plan de pruebas

- **Unitarias** del helper de estado (reloj inyectado: activa, programada, vencida
  con el cron pendiente, pausada, borrador, borde exacto de `validUntil`).
- **Tool** (`apps/api/test/mcp/tools/promotion/list-promotions.test.ts`, con los
  servicios simulados como en `review/list-reviews.test.ts`): AC-1 a AC-13.
- **Registro de alcances:** exhaustividad por typecheck, `scope.vertical` dentro de
  `LISTING_TOOL_VERTICALS`, y el caso ficticio de AC-18.
- **Guard** de AC-19.
- **Registro de tools:** los guards de §5.6 deben pasar con la tool nueva.
- **WhatsApp:** test del adaptador con `definitions` que incluye la tool y un
  proveedor simulado (AC-15), igual que `reply-inquiry.whatsapp.test.ts` para escritura.
- **Integración** con base real: una promoción por tipo y estado, el dueño A no ve
  las del dueño B, `entity_id` nulo.
- **Guards del repo:** `pnpm check:guards` (ya hay guards que congelan la lista de
  tools y sus descripciones).

## 10. Plan de smoke (staging)

Con un usuario de prueba con un alojamiento y un local, ambos con plan:

1. Por WhatsApp: «¿tengo promociones activas?» sin ninguna cargada. Dice que no y
   manda el link a Promociones.
2. Crear una del local desde el panel («Para todos», con ventana de fin de semana).
   Repreguntar: la lista con su ventana.
3. Crear una de alojamiento para todas las fichas. Repreguntar: aparece como «todos
   tus alojamientos».
4. Pausar una desde el panel. «¿Y las pausadas?»: sale pausada.
5. Desde Claude (MCP): el mismo resultado que en WhatsApp.
6. Con un usuario sólo de experiencias: la tool no está; el asistente explica que
   no hay promociones para experiencias.

## 11. Notas de implementación

- Un solo PR. Orden: registro de alcances (`@repo/schemas`) y test de exhaustividad,
  helper de estado y tests, tool, registro y guards, etiqueta
  i18n (es/en/pt), artículo de ayuda, borrado de `read_promotions` de HOS-2922.
- Si HOS-2922 todavía no mergeó cuando esto se implemente, el borrado de la entrada
  del catálogo y su regla del prompt viajan en el PR de HOS-2922 y esta spec sólo
  agrega el AC-17.
- Sin migraciones, sin variables de entorno, sin dependencias nuevas.

## 12. Decisiones

### 12.1 Decisiones tomadas (owner, 2026-12-08, también en un comentario de HOS-2925)

- **T-1 (era D-1). Nombre y forma de la tool.** `list_promotions` con filtro `status`,
  `active` por defecto, más `countsByStatus`. Una sola tool contesta «¿activas?»,
  «¿pausadas?» y «¿programadas?». Descartada `list_active_promotions` (no responde
  «¿por qué mi promo no se ve?»).
- **T-2 (era D-4). «De todas las fichas».** Se generaliza «todos los alojamientos» a
  «todas las fichas del dueño en esa vertical» (`appliesTo.kind: all_listings`, §5.0).
  Se incluyen siempre, también al filtrar por `listingId` de una ficha de esa vertical.
- **T-3. Diseño sin verticales.** La tool no tiene lógica por vertical. Las verticales
  que soporta salen del registro `OWNER_PROMOTION_SCOPES` (§5.0), exhaustivo por
  typecheck. Una vertical futura con promociones queda cubierta con un valor de enum,
  su soporte en el modelo y una fila del registro. Lo exigen AC-18 y AC-19.

- **T-4 (era D-2, owner 2026-12-09). Audiencia «Solo VIP».** Opción 1: la tool informa
  `audience` y su descripción avisa que «activa» no es «visible para todos».
- **T-5 (era D-3, owner 2026-12-09). Permiso.** Opción 1:
  `requiredPermissions: [OWNER_PROMOTION_VIEW_OWN]`.

### 12.2 Decisiones pendientes del owner

Ninguna. D-2 y D-3 quedaron resueltas (T-4 y T-5). Se conservan abajo como registro.

### D-2. Qué hace la tool con la audiencia «Solo VIP»

1. **Informar `audience` y avisar en la descripción que «activa» no es «visible para
   todos»** (recomendada).
   - Pros: es verdad, no inventa una visibilidad que depende del turista; el dueño
     entiende la diferencia.
   - Contras: el modelo tiene que explicar un matiz.
   - Impacto: ninguno.
2. **No mostrar la audiencia.**
   - Pros: respuesta más corta.
   - Contras: el dueño puede creer que todos los turistas ven la promoción;
     contradice lo que el panel ya le explica.
   - Impacto: ninguno, pero deja un malentendido.

### D-3. Permiso de visibilidad de la tool

1. **`requiredPermissions: [OWNER_PROMOTION_VIEW_OWN]`** (recomendada).
   - Pros: la tool sólo aparece a quien puede tener promociones; coincide con las dos
     puertas HTTP.
   - Contras: una cuenta nueva sin ese permiso no la ve hasta tenerlo.
   - Impacto: una fila nueva en la tabla fijada del test de permisos.
2. **Sin permiso declarado, con la propiedad como única regla** (como
   `list_reviews`).
   - Pros: no depende de la matriz de roles.
   - Contras: el dueño de experiencias vería una tool que siempre contesta vacío.
   - Impacto: una excepción más para documentar en el test de permisos.

## 13. Linear

Seguimiento canónico: HOS-2925. Origen: HOS-2922 (S-4, P-3) y HOS-2911.
Relacionados: HOS-2589 y HOS-2590 (promociones gratis y VIP), HOS-2270 (promociones
de local), HOS-2335 (tools de la fase C).
