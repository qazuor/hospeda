# 02. API y servicios

Patrón a copiar: las salidas de experiencias (`experience-departure.service.ts`, `apps/api/src/routes/experience/protected/departures.ts`) para rutas y servicio, y las FAQ de alojamiento para la parte de admin y vista previa. **No** copiar el guardado de documento entero del menú de locales: los calendarios necesitan ids de unidad estables.

## 1. Servicios

Todos en `packages/service-core/src/services/accommodation-unit/` (nuevo), salvo la publicación, que vive en `packages/verticals`.

| Servicio | Responsable de |
|---|---|
| `AccommodationUnitGroupService` | Crear, editar, ordenar y borrar grupos; comodidades del grupo |
| `AccommodationUnitService` | Agregar unidades, nombre, arreglo, borrar |
| `AccommodationCommonAreaService` | Áreas comunes |
| `AccommodationFamilyService` | Cambio de categoría en borrador |
| `recomputeUnitDerivedFields` | Derivados (`docs/01`, sección 7) |
| `packages/verticals/src/publication/unit-publication.ts` (nuevo) | Publicar, ocultar, guardar y restaurar unidades. Sin importar `@repo/db`: lee por puertos, como el resto del paquete |
| `AccommodationConversionService` | `docs/06` |

La única función que escribe `accommodation_unit.status` es la de `unit-publication.ts`. Un guard estático lo controla.

## 2. Rutas protegidas

Base: `/api/v1/protected/accommodations/:id`. Todas usan `createProtectedRoute`, verifican la propiedad de la fila (ajena responde 404) y declaran `actAs: 'ALLOW'` si escriben, igual que las salidas. El soporte entra por el mismo camino que hoy usa para editar una ficha.

Columna "Gate": operación de `resolveListingAccess` sobre la ficha madre. No hace falta sumar valores a `LISTING_OPERATIONS`.

| Método y ruta | Cuerpo | Respuesta | Gate |
|---|---|---|---|
| `PUT /family` | `{ family, type, unitNoun?, plannedUnitCount?, confirmDiscard? }` | Ficha | `EDIT` |
| `GET /units` | | `{ unitNoun, plannedUnitCount, groups[], usage }` | lectura propia |
| `PUT /unit-noun` | `{ unitNoun }` | `{ unitNoun }` | `EDIT` |
| `POST /unit-groups` | Datos del grupo, `unitCount` (1 a 50), `amenityIds` | Grupo con unidades | `EDIT` |
| `PATCH /unit-groups/:groupId` | Campos a cambiar, `version` | Grupo | `EDIT` |
| `DELETE /unit-groups/:groupId?occupancyToken=` | | `{ deleted }` | `EDIT` |
| `PUT /unit-groups/order` | `{ groupIds[] }`, todos los vivos | `{ groupIds }` | `EDIT` |
| `POST /unit-groups/:groupId/units` | `{ count }` (1 a 50) | Unidades nuevas | `EDIT` |
| `PATCH /units/:unitId` | `{ name?, outOfService? }` | Unidad | `EDIT` |
| `DELETE /units/:unitId?occupancyToken=&keepGroup=` | | `{ deleted }` | `EDIT` |
| `POST /units/visibility` | `{ publish: uuid[], hide: uuid[] }` | `{ groups[], usage }` | `EDIT` y tope de la categoría |
| `GET, POST /common-areas` | Datos del área | Lista o área | `EDIT` al escribir |
| `PATCH, DELETE /common-areas/:areaId` | | | `EDIT` |
| `POST /unit-groups/:groupId/media` | Igual que `addMedia` | Foto | `EDIT` y `max_photos_per_unit` |
| `PUT /unit-groups/:groupId/media/order` | `{ mediaIds[] }` | Orden | `EDIT` |
| `POST /units/occupancy/batch` | `{ unitIds[], from, to, action: 'block' \| 'free', note? }` | Filas | `CAN_USE_CALENDAR` |
| `GET /units/stats?days=30` | | Tabla por grupo | `view_unit_stats` |
| `POST /conversion-requests` | `{ sourceIds[], note? }` | Pedido | propiedad de todas |
| `GET /conversion` | | Pedido abierto o null | lectura propia |
| `POST /conversion/:conversionId/accept`, `/decline` | `{ planHash }` | Pedido | propiedad |

Calendarios por unidad, `docs/05` sección 2:

| Método y ruta | Equivale hoy a |
|---|---|
| `POST /units/:unitId/calendar-sync/connect-ical` | `calendarConnectIcal.ts` |
| `GET /units/:unitId/calendar-sync/google/connect` y el selector de calendarios | `calendarConnectGoogle.ts`, `calendarGoogleCalendars.ts`, `calendarGoogleSelectCalendar.ts` |
| `POST /units/:unitId/calendar-sync`, `GET /units/calendar-sync/status` | `calendarSync.ts`, `calendarSyncStatus.ts` (todas las unidades en una sola respuesta) |
| `DELETE /units/:unitId/calendar-sync/:provider?purgeFuture=` | `calendarDisconnect.ts` |
| `GET, POST, DELETE /units/:unitId/calendar-export` | `calendarExport.ts` |

La vuelta de Google (`calendarGoogleCallback.ts`) conserva su URL fija.

**Alta repetida.** `acquireOnboardingLockAndFindRecentDraftId` (`accommodation.onboarding-dedupe.ts`) devuelve el borrador de hace menos de 30 segundos con el mismo dueño, nombre, clase y destino. Se suman `family`, `unit_noun` y `planned_unit_count`, comparados con `IS NOT DISTINCT FROM`: sin eso, pedir un complejo podría devolver una ficha común.

**Orden de registro**: las rutas literales (`/units/visibility`, `/units/stats`, `/units/occupancy/batch`, `/units/calendar-sync/status`, `/unit-groups/order`) van antes que `/units/:unitId` y `/unit-groups/:groupId`.

**Confirmar un borrado con ocupación futura.** Un sí o no no alcanza: no dice qué fechas vio el dueño. El 409 `UNIT_HAS_FUTURE_OCCUPANCY` trae `occupancyToken`, un hash opaco de las ocupaciones futuras (unidad, fecha y origen) de la unidad, o de todas las del grupo. Para confirmar se manda ese valor. El servicio toma con `FOR UPDATE` las filas de las unidades, las mismas que toman la sincronización y el bloqueo a mano, recalcula el hash y borra solo si coincide. Si no, responde otro 409 con la lista y el token nuevos. No se guarda nada.

Rutas existentes que cambian:

| Ruta | Cambio en ficha múltiple |
|---|---|
| `createDraft`, `create` y `POST /api/v1/protected/host-onboarding/start` (la que usa el formulario, con `createForOnboarding`) | Aceptan `family`, `unitNoun`, `plannedUnitCount`. Sin capacidad ni precio |
| `patch`, `update` | Regla de derivados (sección 6). `family` no se acepta: tiene su ruta |
| `getById` | Suma `family`, `unitNoun`, `unitGroups`, `commonAreas` |
| `publish` | Cuerpo opcional `{ unitIds? }` (sección 7) |
| `addOccupancy`, `batchOccupancy`, `updateOccupancyEvent`, `calendar*` sin unidad | 422 `UNIT_REQUIRED` |
| `getOccupancy` protegida | Cada fila lleva `unitId`. Rango de hasta 62 días |
| `updateMedia`, `removeMedia`, `getMedia` | Funcionan por id de foto. `removeMedia` aplica AC-4.11. `getMedia` devuelve solo la galería general si no se pide otra cosa |
| `addMedia`, `updateMedia` | Aceptan `commonAreaId` de la misma ficha |

## 3. Rutas públicas y de admin

**Públicas.** `getBySlug.ts` (con `buildPublicAccommodationDetail`, que usa también la vista previa) agrega:

```ts
family: 'SINGLE' | 'COMPLEX' | 'HOTEL';
unitNoun: UnitNoun | null;
unitCount: number;            // operative units
unitGroups: Array<{
  id; name; description; saleMode; price; currency; capacity; bedrooms; bathrooms;
  bathroomKind; beds; areaM2; operativeCount; amenities; photos;
}>;
commonAreas: Array<{ id; kind; name; description; schedule; isPaidExtra; photos }>;
```

Los listados suman solo `family`, `unitNoun`, `unitCount` y hasta 3 `unitGroupSummaries` (`name`, `price`, `saleMode`), con una consulta por página y no por ficha.

El `pick` de `accommodation.access.schema.ts` es explícito: un campo que no se suma ahí desaparece de la respuesta sin error. `unitGroups` público no tiene unidades, nombres internos, notas, `planned_unit_count`, `STORED` ni cantidad total. El tope de fotos por grupo se aplica al proyectar, como hace `public-listing-projector.ts` con la galería.

`getOccupancy` pública: para una ficha múltiple, un día figura ocupado solo si lo están todas las operativas.

**Disponibilidad pública** (nueva): `GET /api/v1/public/accommodations/:id/unit-availability?checkIn=&checkOut=` responde `{ groups: [{ id, freeCount }] }`: unidades operativas libres **todo** el rango. Hasta 366 noches, 400 si la salida no es posterior. Ficha común o no publicada: 404. Sin ids de unidades ni fechas ocupadas. Comparte con la búsqueda la definición de "unidad libre". No se guarda en caché.

**Admin.** Mismas rutas bajo `/api/v1/admin/accommodations/:id/...`, con `createAdminRoute`.

| Acción | Permiso existente |
|---|---|
| Ver unidades y calendario | `ACCOMMODATION_VIEW_ALL`, `ACCOMMODATION_OCCUPANCY_VIEW` |
| Editar grupos, unidades y áreas | `ACCOMMODATION_UPDATE_ANY` |
| Fotos | `ACCOMMODATION_GALLERY_MANAGE` |
| Bloquear fechas | `ACCOMMODATION_OCCUPANCY_MANAGE` |
| Conversión | `ACCOMMODATION_CONVERT` (nuevo, `accommodation.convert`): preparar, enviar, aplicar, cancelar |

Se suma un permiso y no un rol. La semilla se lo da a los mismos roles que hoy tienen `LISTING_LOCATION_EXCEPTION_MANAGE`. El listado de admin acepta `family`, con `page` y `pageSize`.

## 4. Errores

Orden del contrato (`apps/api/docs/error-contract.md`): 401, 403 por permiso, 400 por forma, 404 por existencia o propiedad, reglas de negocio. Los códigos nuevos usan el motivo como `error.code` y se repiten en `error.reason`, que es lo único que llega en producción. Cada `details` público se suma a la lista permitida.

| HTTP | Código | Cuándo | `details` públicos |
|---|---|---|---|
| 400 | `VALIDATION_ERROR` | Forma inválida | campos |
| 403 | `LIMIT_REACHED` | Tope de unidades o de fotos | `limitKey`, `currentCount`, `maxAllowed` |
| 403 | `ENTITLEMENT_REQUIRED` | Falta `view_unit_stats` o la sincronización | clave |
| 409 | `STALE_VERSION` | `version` vieja | `currentVersion` |
| 409 | `UNIT_NAME_TAKEN` | Nombre repetido | `name` |
| 409 | `UNITS_WOULD_BE_DISCARDED` | Pasar a `SINGLE` con unidades y sin confirmar | `unitCount` |
| 409 | `FAMILY_LOCKED` | Cambiar categoría de una ficha que ya se publicó | |
| 409 | `FAMILY_INCOMPATIBLE_GROUPS` | Pasar a `COMPLEX` con dormis | `groupNames` |
| 409 | `LAST_OPERATIVE_UNIT` | Dejaría la ficha publicada sin unidades a la vista | |
| 409 | `PUBLISHED_UNIT_REQUIREMENT` | Quitar un dato obligatorio de un grupo publicado | `missing` |
| 409 | `LISTING_NOT_PUBLISHED` | Publicar una unidad de una ficha que no está publicada | `status` |
| 409 | `UNIT_HAS_FUTURE_OCCUPANCY` | Borrar unidad o grupo sin confirmar, o con un token viejo | `ranges` (hasta 20), `total`, `occupancyToken` |
| 409 | `ALREADY_EXISTS`, motivo `LAST_UNIT_OF_GROUP` | Borrar la última unidad de un grupo con `keepGroup=true`: quien borra no avisó que se va también el grupo | |
| 409 | `UNIT_DATES_TAKEN` | Bloquear a mano fechas ocupadas | `units` con fechas |
| 409 | `CALENDAR_ALREADY_CONNECTED` | Mismo calendario en otra unidad | `unitName`, `listingName` |
| 422 | `UNIT_INCOMPLETE` | Publicar una unidad sin sus datos | `units` con `missing` |
| 422 | `UNIT_REQUIRED` | Calendario de ficha múltiple sin unidad | |
| 422 | `DERIVED_FROM_UNITS` | Escribir un derivado con otro valor | `fields`, `editPath` |
| 422 | `UNIT_COUNT_EXCEEDED` | Más de 300 unidades o 50 grupos por ficha | `max` |
| 422 | `FAMILY_HAS_NO_UNITS` | Crear grupos en una ficha común | |
| 422 | `FAMILY_NOT_AVAILABLE` | Función apagada para esa cuenta | |
| 422 | `TYPE_NOT_ALLOWED_FOR_FAMILY` | Clase que no va con la categoría | `allowed` |
| 422 | `BED_SALE_REQUIRES_HOTEL` | Venta por cama fuera de un hotel | |
| 422 | `UNIT_CURRENCY_MISMATCH` | Grupo con otra moneda que los demás de la ficha | `currency` |
| 422 | `UNIT_PHOTO_CANNOT_BE_COVER` | Portada con foto de grupo | |
| 422 | `CALENDAR_SELF_IMPORT` | Importar nuestra propia exportación | |
| 422 | `UNIT_GROUP_NOT_IN_LISTING` | Consulta con un grupo ajeno | |

`KEEP_SELECTION_INVALID` y los `CONVERSION_*` están en `docs/03` y `docs/06`. Publicar una ficha incompleta conserva la respuesta actual (400 `VALIDATION_ERROR`, `Listing incomplete: ...`) con el requisito nuevo `readyUnit`; qué le falta a cada unidad lo da `GET /units`. La tabla nueva entra en `error-contract.md` en la misma hoja que agrega los códigos.

`LIMIT_REACHED` con `maxAllowed = 0` significa "tu plan no incluye esto"; la web muestra otro texto (AC-4.4).

## 5. Estados

### 5.1 Unidad

| De | A | Quién | Condición |
|---|---|---|---|
| `DRAFT` | `PUBLISHED` | Dueño, publicación | Lista, ficha publicada o publicándose, lugar en el tope |
| `PUBLISHED` | `DRAFT` | Dueño oculta | No es la última operativa |
| `PUBLISHED` | `STORED` | Cobertura | Sobra según el tope |
| `STORED` | `PUBLISHED` | Cobertura o dueño | Hay lugar |
| `STORED` | `DRAFT` | Dueño | Siempre. Deja de volver sola |

`out_of_service` es independiente del estado. "Última operativa" se evalúa sobre el resultado final del pedido, así se puede cambiar una por otra (AC-5.3).

### 5.2 Ficha

Sin estados nuevos. Lo que cambia para una ficha múltiple:

| Hecho | Ficha | Unidades |
|---|---|---|
| El dueño la publica | `PUBLISHED` | Las elegidas pasan a `PUBLISHED` |
| El dueño la despublica | `DRAFT` | No cambian y dejan de ocupar tope |
| Se queda sin cobertura | `UNPUBLISHED_BY_BILLING` | No cambian |
| Cobertura con tope menor | Igual, o `UNPUBLISHED_BY_BILLING` si no le queda ninguna operativa | Sobrantes a `STORED` |
| Vuelve la cobertura | `PUBLISHED` si le toca al menos una operativa. Incluye la que se archivó sola por inactividad | Según el tope |
| Moderada o archivada | Como hoy | No cambian |

## 6. Campos derivados

En `patch`, `update` y sus pares de admin, para una ficha múltiple, sobre `price`, `extraInfo.capacity`, `bedrooms`, `bathrooms` y `beds`:

1. Si el valor es igual al guardado, se quita del cambio y sigue.
2. Si es distinto, 422 `DERIVED_FROM_UNITS` y no se guarda **nada** del pedido.

`policies.minNights` y `policies.maxNights` son de la ficha y se editan como hoy. No son derivados.

**Moneda**: una sola por ficha múltiple. El primer grupo la define y los siguientes tienen que usarla; si no, 422 `UNIT_CURRENCY_MISMATCH`. Se puede cambiar mientras hay un solo grupo. No hay conversión de monedas.

## 7. Publicación

`publishListing` (`packages/verticals/src/publication/publish-listing.ts`) suma una rama por categoría. Todo pasa dentro de `withPublicationLock`:

1. Lee la ficha con `family`.
2. Si hay cobertura (la prueba en curso es cobertura):
   - `SINGLE`: como hoy, y `countPublished` cuenta **solo** fichas `SINGLE`.
   - Otra: no mira `max_accommodations`. Resuelve las unidades candidatas y compara `publicadas de la categoría + candidatas` con su tope.
3. Sin cobertura: sigue la rama actual que inicia la prueba, donde cuenta **cualquier** ficha publicada. Las unidades salen sin tope.
4. Escribe los estados de unidades, `first_published_at` si es NULL, el estado de la ficha y los derivados.

Candidatas: `unitIds` si vino; si no, las que ya estaban `PUBLISHED`; si no hay, todas las listas. Una lista explícita con una unidad incompleta responde 422 `UNIT_INCOMPLETE`. Si las candidatas no entran, 403 y no se publica nada: el sistema no elige por el dueño.

La clave del tope sale de `UNIT_LIMIT_KEY_BY_FAMILY` (nueva): `COMPLEX` a `max_complex_units`, `HOTEL` a `max_hotel_rooms`.

**Completitud**: `ACCOMMODATION_PUBLISH_REQUIREMENTS` recibe `family`. En una ficha múltiple no aplican `capacity`, `bedrooms` ni `bathrooms`, y se suma `readyUnit`: al menos una unidad en servicio cuyo grupo tenga nombre, precio, capacidad, dormitorios, baños y una foto visible. `description`, `policies.minNights` y `mainImage` siguen. La entrega de cuentas preparadas (`client-account.service.ts`) usa la misma función, así que no necesita una regla propia.

La dirección repetida gana sobre el tope, como hoy.

Lectores que hoy cuentan toda ficha publicada y deben separar por categoría: `countPublished`, `listByOwner`, `summarizeOwnerListings`, `publish-precheck.service.ts`, `listing-notices.service.ts`, `listing-publication.service.ts`, `late-manual-payment-return-facts.ts`, `downgrade-surplus-preview.ts`.

## 8. Recálculo de cobertura

En `coverage-recalculation.ts`, misma transacción y mismo lock:

1. Sin cobertura: las fichas se ocultan como hoy. Las unidades no se tocan.
2. Con cobertura: la pasada actual corre solo sobre fichas `SINGLE`.
3. Por cada categoría con unidades se eligen las fichas: `PUBLISHED`, `UNPUBLISHED_BY_BILLING` y las `ARCHIVED` que cumplen `isRestorableArchiveOrigin` (se archivaron solas desde uno de esos dos estados). Nunca una archivada desde borrador. Se apartan antes de repartir, y no gastan lugares, las que no pueden volver por dirección ocupada o porque les falta algo **estructural**: los requisitos de la ficha, o ningún grupo completo. Aquí no se usa `readyUnit`, que además pide una unidad en servicio: tener todo en arreglo no aparta a la ficha.
4. De esas fichas se toman las unidades `PUBLISHED` y `STORED` con su grupo completo, estén o no en arreglo, se ordenan y las primeras `tope` quedan `PUBLISHED`. El resto, `STORED`. Recién después se decide qué se muestra: cada ficha queda publicada si tiene una operativa entre las elegidas; si no, `UNPUBLISHED_BY_BILLING`, y una archivada sigue archivada.
5. Se recalculan los derivados de las fichas tocadas.

Orden (una sola regla para bajar, subir y repetir):

1. Las elegidas por el dueño en el cambio que se está aplicando.
2. Las que ya están `PUBLISHED` antes que las `STORED`.
3. `first_published_at` ascendente, y después `id`.

Estar en arreglo no cambia el orden: la unidad ocupa su lugar igual (P-4). Si solo quedan unidades en arreglo, la ficha pasa a `UNPUBLISHED_BY_BILLING` y ellas conservan sus lugares: otra ficha no los toma. Al terminar el arreglo se vuelve a correr el recálculo.

El punto 2 lo hace estable: correrlo dos veces no cambia nada (AC-16.12), y una guardada no desplaza a una visible. Una unidad en `DRAFT` nunca entra.

`coverage-reconciler.ts`: `summarize` agrega unidades publicadas y guardadas por categoría, `liveLimit` devuelve los tres topes, y la condición para correr incluye "sobran", "hay guardadas y lugar" y "hay archivadas que pueden volver". Sin eso, un aviso perdido no se corrige nunca.

Los avisos al dueño (qué quedó y qué se guardó) salen después del commit, con un solo mensaje por cambio, y solo si algo cambió.

## 9. Cambio de categoría en borrador

`PUT /family`, dentro del lock de publicación, solo si la ficha está en `DRAFT`, sin publicación previa en el historial (`listing.status_changed`) y sin conversión abierta.

| De | A | Efecto |
|---|---|---|
| `SINGLE` | `COMPLEX`, `HOTEL` | Si había precio o capacidad, se crea un grupo con una unidad. Los bloqueos a mano y calendarios pasan a esa unidad. Las fotos quedan en la ficha |
| `COMPLEX`, `HOTEL` | `SINGLE` | Pide confirmar si hay unidades. Desconecta sus calendarios y las borra |
| `COMPLEX` | `HOTEL` | Conserva todo. Cambian `type` y `unit_noun` |
| `HOTEL` | `COMPLEX` | Igual, salvo que haya grupos por cama |

## 10. Caché, moderación, traducción

- Toda escritura que cambie algo público purga `accom` de esa ficha y `list-accom`, después del commit, por el camino de revalidación que ya usa `accommodation.service.ts`. Una página pública no guarda nada por sesión.
- Una ocupación purga la ficha si cambia el estado de "todas ocupadas" del día. Los listados con fechas no se guardan en caché por fecha: conservan la regla actual.
- Nombre y descripción de grupo y área pasan por la misma moderación de texto que los de la ficha, y las fotos por la de fotos.
- Los campos `*_i18n` entran en el flujo de `listing-translations`, con el mismo permiso y cupo de traducción del plan.
- Cambios de unidades hechos por soporte dejan el mismo registro que las demás ediciones de soporte. `packages/schemas/src/catalog/listing-sections.ts` suma las secciones `units` y `commonAreas`, y `capacityPricing` queda ausente en una ficha múltiple salvo la estadía mínima.
