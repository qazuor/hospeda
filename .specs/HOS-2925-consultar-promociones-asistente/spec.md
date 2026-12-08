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
- G-6: Cada respuesta que no es lista vacía lleva un link a Promociones (alojamiento)
  o a la sección `promotions` del editor (local).

## 4. Fuera de alcance

- NG-1: Crear, editar, pausar, reactivar o borrar promociones por chat (HOS-2922 S-10).
- NG-2: Promociones de experiencia (no existen) y cualquier otra vertical.
- NG-3: Las ofertas que **ve el turista** (`/mi-cuenta/ofertas-exclusivas`, endpoint
  `exclusive-deals`). La tool es del dueño.
- NG-4: Estadísticas de uso de una promoción (canjes por día, vistas).
- NG-5: Traducir los textos a en/pt. La tool devuelve datos; el modelo contesta en
  el idioma del usuario. Las etiquetas fijas salen en español, como el resto de las tools.
- NG-6: Cambiar el catálogo de restricciones de HOS-2922. Sólo se borra su entrada
  `read_promotions` (§9).

## 5. Diseño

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
| `vertical` | `accommodation` \| `venue` (opcional) | `experience` se rechaza con un motivo claro (§5.5). |
| `listingId` | uuid (opcional) | Requiere `vertical`. Pasa por `readOwnListingRow`: ajena o inexistente da el no-encontrado uniforme. |
| `status` | `active` \| `scheduled` \| `paused` \| `draft` \| `ended` \| `all`; por defecto `active` | Ver §5.2. |
| `page`, `pageSize` | enteros; por defecto 1 y 10; tope `MCP_LIST_MAX_PAGE_SIZE` | Mismo contrato que `list_reviews`. |

Salida:

```ts
interface PromotionSummary {
    id: string;
    vertical: 'accommodation' | 'venue';
    /** Que ficha: una sola, o todos los alojamientos del dueño. */
    appliesTo:
        | { kind: 'listing'; id: string; name: string }
        | { kind: 'all_accommodations' };
    title: string;
    description: string | null;          // excerpt
    benefit:
        | { type: 'percentage'; value: number }     // 1 a 100
        | { type: 'fixed'; value: number }          // centavos
        | { type: 'free_night' }                    // sólo alojamiento
        | { type: 'special_offer'; text: string };  // sólo local
    minNights: number | null;           // sólo alojamiento
    validFrom: string;                  // ISO 8601
    validUntil: string | null;
    window: { weekdays: number[]; startTime: string; endTime: string } | null; // sólo local
    audience: 'all' | 'vip';            // plus / vip
    status: 'active' | 'scheduled' | 'paused' | 'draft' | 'ended';
    pausedByPlan: boolean;              // vip_paused_at no es nulo
    redemptions: { used: number; max: number | null } | null; // sólo alojamiento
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

La tool **no** toca la base: reutiliza los servicios que ya aplican permiso y
propiedad.

- Alojamiento: `OwnerPromotionService.list` con `ownerId = actor.id` **y**
  `entityType = accommodation` (como `list.ts:74`). Con `listingId`, se queda con las
  de esa ficha más las de «todos los alojamientos» (`appliesTo.kind =
  'all_accommodations'`). Es la misma unión que arma `findActiveForAccommodation`
  (`ownerPromotion.model.ts:251-270`): `accommodationTargetCondition` (`:21`, lee
  `entity_id` y la columna vieja `accommodation_id`, mientras dure la lectura dual
  de HOS-2270) más `ownerWideAccommodationCondition`. Como la tool parte de las
  filas del dueño que ya devolvió el servicio, resuelve el destino en memoria con
  `entityId ?? accommodationId` y no escribe SQL propio.
- Local: `VenuePromotionService.list({ actor, venueId })` por cada local propio (o
  el pedido).
- El alcance sin `listingId` sale de `readMyListings` (las fichas de
  `list_my_listings`) y marca `incomplete` si el dueño tiene más de las que caben.

Trampa conocida a no repetir: el encabezado del schema avisa que leer por
`accommodation_id IS NULL` confunde una promoción de local con una de «todos los
alojamientos» (`owner_promotion.dbschema.ts:37-38`). Siempre se filtra por
`entityType` primero. `findActiveByOwnerId` (`ownerPromotion.model.ts:192`) no filtra
por tipo y devuelve las dos; si se usa, se reparte por `entityType` después.

### 5.4 Links

Se arman con `buildPortalUrl`, nunca a mano (regla G-3 de HOS-2922, §5.1 y §6.3):

- Alojamiento (o sin vertical): destino `promotions` (`/es/mi-cuenta/promociones/`).
- Local: sección `promotions` del editor de ese local
  (`/es/mi-cuenta/comercio/venue/<id>/editar/promociones/`).
- Con `pausedByPlan`: el link a la suscripción o a los planes, para que el dueño
  recupere `vip_only_promotions` (destino `subscription` o `plans`).
- Lista vacía: link a Promociones (sirve para crear la primera). Si el id no es
  del dueño, el no-encontrado **no** lleva link con ese id (regla de HOS-2335 AC-C4,
  `refusal-action.ts`); cae a la lista de fichas.

### 5.5 Refusals

| Caso | Respuesta |
|---|---|
| `vertical: experience` | Validación con motivo `NO_PROMOTIONS_FOR_VERTICAL`: «Las experiencias no tienen promociones.» Sin link de sección. |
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
crear ni editar por acá y el link que devuelve lleva al panel. Experiencia no tiene
promociones.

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
- AC-2: Dada una promoción de «todos mis alojamientos» (`entity_id` nulo), cuando
  llama sin filtro, entonces sale con `appliesTo.kind: all_accommodations`; y cuando
  llama con `listingId` de una de sus fichas, también sale.
- AC-3: Dado un dueño con promociones de alojamiento y de local, cuando llama sin
  filtro, entonces cada una sale con su `vertical` y ninguna de local aparece como
  «todos los alojamientos».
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
- AC-11: Dado `vertical: experience`, entonces el motivo es `NO_PROMOTIONS_FOR_VERTICAL`.
- AC-12: Dada una promoción borrada (`deleted_at`), entonces nunca aparece.
- AC-13: Dado un dueño con un solo tipo de promociones, entonces no aparece ninguna
  del otro tipo.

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

## 8. Riesgos

- R-1: **Decir «activa» y que el turista no la vea.** Es el error más probable.
  Mitigación: §2.4, la descripción de la tool y un test de texto sobre ella.
- R-2: **Confundir local con «todos los alojamientos»** al leer por
  `accommodation_id`. Mitigación: filtrar siempre por `entityType` y el AC-3.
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
- **Registro:** los guards de §5.6 deben pasar con la tool nueva.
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

- Un solo PR. Orden: helper de estado y tests, tool, registro y guards, etiqueta
  i18n (es/en/pt), artículo de ayuda, borrado de `read_promotions` de HOS-2922.
- Si HOS-2922 todavía no mergeó cuando esto se implemente, el borrado de la entrada
  del catálogo y su regla del prompt viajan en el PR de HOS-2922 y esta spec sólo
  agrega el AC-17.
- Sin migraciones, sin variables de entorno, sin dependencias nuevas.

## 12. Decisiones pendientes del owner

Ninguna bloquea el arranque. Se confirman en la revisión de este PR.

### D-1. Nombre y forma de la tool

1. **`list_promotions` con filtro `status` (por defecto `active`)** (recomendada).
   - Pros: una sola tool contesta «¿activas?», «¿pausadas?» y «¿programadas?»;
     `countsByStatus` evita llamadas extra; mismo molde que `list_reviews`.
   - Contras: más superficie (cinco estados) que un «activas» a secas.
   - Impacto: ninguno sobre código existente.
2. **`list_active_promotions`, sólo las activas.**
   - Pros: lo mínimo del pedido; descripción corta.
   - Contras: «¿por qué mi promo no se ve?» queda sin respuesta (pausada por plan);
     habría que sumar otra tool después.
   - Impacto: nuevo trabajo apenas se pida lo siguiente.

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

### D-4. Lectura de las promociones de alojamiento «de todas las fichas»

1. **Incluirlas siempre, marcadas `all_accommodations`** (recomendada).
   - Pros: es lo que el dueño configuró y lo que rige sobre cada alojamiento.
   - Contras: aparece repetida bajo cada ficha si el cliente las agrupa por ficha.
   - Impacto: ninguno.
2. **Mostrarlas sólo sin `listingId`.**
   - Pros: sin repetición.
   - Contras: «¿qué promos tiene mi cabaña X?» omitiría una que sí la afecta.
   - Impacto: respuesta incompleta.

## 13. Linear

Seguimiento canónico: HOS-2925. Origen: HOS-2922 (S-4, P-3) y HOS-2911.
Relacionados: HOS-2589 y HOS-2590 (promociones gratis y VIP), HOS-2270 (promociones
de local), HOS-2335 (tools de la fase C).
