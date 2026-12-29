# 01. Modelo de datos

Los nombres de tablas y columnas marcados como nuevos no existen todavía. Los números de migración, extras y seed se asignan al integrar cada hoja, nunca se escriben acá (HOS-3258 ya reservó varios).

## 1. Vista general

```text
accommodations (family, unit_noun)
 ├── accommodation_unit_group          grupo de unidades iguales
 │    ├── accommodation_unit           unidad real
 │    │    ├── accommodation_occupancy.unit_id
 │    │    ├── accommodation_calendar_sync.unit_id
 │    │    └── accommodation_calendar_export.unit_id
 │    ├── r_accommodation_unit_group_amenity
 │    └── accommodation_media.unit_group_id
 └── accommodation_common_area
      └── accommodation_media.common_area_id
```

Una ficha `SINGLE` no tiene filas en las tablas nuevas y sus ocupaciones y calendarios llevan `unit_id NULL`. No se crea una "unidad implícita": la ficha común no cambia ni una fila.

## 2. Columnas nuevas en `accommodations`

| Columna | Definición | Nota |
|---|---|---|
| `family` | `varchar(16) NOT NULL DEFAULT 'SINGLE'`, CHECK `SINGLE, COMPLEX, HOTEL` | Constante en `packages/schemas/src/enums/accommodation-family.enum.ts` (nuevo) |
| `unit_noun` | `varchar(16) NULL`, CHECK `CABIN, APARTMENT, BUNGALOW, HOUSE, ROOM` | CHECK: es NULL si y solo si `family = 'SINGLE'` |
| `planned_unit_count` | `smallint NULL`, CHECK entre 1 y 300 | Lo que dijo el dueño en el alta. Solo para mostrar avance. Nunca es público |

Índice parcial `(family) WHERE deleted_at IS NULL AND family <> 'SINGLE'`.

`varchar` con CHECK y no `pgEnum`: es el patrón de `business_lines` y permite sumar valores sin `ALTER TYPE`. El CHECK se arma desde la constante de TypeScript, como `quotedList` en `accommodation.dbschema.ts`.

**Relación con `type`.** `accommodations.type` sigue siendo obligatorio y describe el establecimiento. La constante `ACCOMMODATION_TYPES_BY_FAMILY` (nueva, `packages/schemas`) dice qué clases acepta cada categoría en altas y cambios:

| `family` | Clases |
|---|---|
| `SINGLE` | Todas menos las cinco de `HOTEL`. `BED_AND_BREAKFAST` y `ROOM` van acá |
| `COMPLEX` | `CABIN`, `APARTMENT`, `HOUSE`. Bungalow se guarda como `CABIN` con `unit_noun = BUNGALOW` |
| `HOTEL` | `HOTEL`, `HOSTEL`, `APART_HOTEL`, `MOTEL`, `RESORT` (D-46) |

No es un CHECK: existen fichas `SINGLE` de las cinco clases de hotel y son válidas (D-11). Se valida en el servicio: al crear, solo con la función prendida; al editar, solo si la clase cambia.

## 3. Tablas nuevas

Todas llevan `created_at`, `updated_at` (con zona), `created_by_id`, `updated_by_id`, `deleted_at`, `deleted_by_id`, salvo la tabla de comodidades. El trigger de `extras/002-set-updated-at.trigger.sql` toma `updated_at` solo.

### 3.1 `accommodation_unit_group`

| Columna | Definición |
|---|---|
| `id` | `uuid PK` |
| `accommodation_id` | `uuid NOT NULL`, FK `accommodations(id) ON DELETE CASCADE` |
| `name`, `name_i18n` | `varchar(80) NOT NULL`, `jsonb NULL` |
| `description`, `description_i18n` | `varchar(1000) NULL`, `jsonb NULL` |
| `sale_mode` | `varchar(8) NOT NULL DEFAULT 'UNIT'`, CHECK `UNIT, BED` |
| `price_minor` | `integer NULL`, CHECK `> 0`. Centavos. Por unidad y noche, o por cama y noche si es `BED` |
| `currency` | `varchar(3) NOT NULL DEFAULT 'ARS'`, CHECK con los valores de `PriceCurrencyEnum`. La misma en todos los grupos vivos de la ficha (I-11) |
| `capacity` | `smallint NULL`, CHECK entre 1 y 100. En `BED` es la cantidad de camas |
| `bedrooms` | `smallint NULL`, CHECK entre 0 y 50 |
| `bathrooms` | `smallint NULL`, CHECK entre 0 y 50. Baños propios |
| `bathroom_kind` | `varchar(8) NOT NULL DEFAULT 'PRIVATE'`, CHECK `PRIVATE, SHARED`. Con `SHARED`, `bathrooms = 0` |
| `beds` | `jsonb NOT NULL DEFAULT '[]'`: `[{ kind, count }]`, validado con Zod |
| `area_m2` | `smallint NULL`, CHECK `> 0` |
| `sort_order` | `integer NOT NULL DEFAULT 0` |
| `version` | `integer NOT NULL DEFAULT 1`. Control de edición simultánea (AC-2.11) |

- `UNIQUE (id, accommodation_id)`: destino de las FK compuestas.
- Índice `(accommodation_id, sort_order) WHERE deleted_at IS NULL`.
- Sin índice por precio o capacidad: la búsqueda siempre entra por la ficha (`docs/05`, sección 3) y usa el de `accommodation_id`.
- Precio y capacidad aceptan NULL porque un grupo puede guardarse incompleto. Publicar los exige.

### 3.2 `accommodation_unit`

| Columna | Definición |
|---|---|
| `id` | `uuid PK` |
| `accommodation_id` | `uuid NOT NULL` |
| `unit_group_id` | `uuid NOT NULL`. FK compuesta `(unit_group_id, accommodation_id)` a `accommodation_unit_group(id, accommodation_id) ON DELETE CASCADE` |
| `name` | `varchar(60) NOT NULL`. Interno: el turista no lo ve |
| `status` | `varchar(12) NOT NULL DEFAULT 'DRAFT'`, CHECK `DRAFT, PUBLISHED, STORED` |
| `out_of_service` | `boolean NOT NULL DEFAULT false` |
| `first_published_at` | `timestamptz NULL`. Se escribe una vez. Define la antigüedad |
| `stored_at` | `timestamptz NULL`, CHECK: no nulo si y solo si `status = 'STORED'` |
| `sort_order` | `integer NOT NULL DEFAULT 0` |

- `UNIQUE (id, accommodation_id)`.
- Único parcial `(accommodation_id, lower(btrim(name))) WHERE deleted_at IS NULL`. Drizzle no lo expresa completo: va en extras.
- Índice `(unit_group_id) WHERE deleted_at IS NULL AND status = 'PUBLISHED' AND out_of_service = false`: unidades operativas. Lo usa la suma de lugares de la búsqueda.
- Índice `(accommodation_id, status) WHERE deleted_at IS NULL`: conteo del tope.

`STORED` lo escribe solo la facturación. Si el dueño oculta una unidad, vuelve a `DRAFT`. Por eso no hace falta una columna con el motivo.

### 3.3 `r_accommodation_unit_group_amenity`

`unit_group_id` (FK con cascade), `amenity_id` (FK a `amenities`), PK compuesta e índice `(amenity_id, unit_group_id)`. Sin `scope` ni `is_optional`: es propia de la unidad por definición. Las comodidades de todo el establecimiento siguen en `r_accommodation_amenity`.

### 3.4 `accommodation_common_area`

| Columna | Definición |
|---|---|
| `id`, `accommodation_id` | Como arriba, con `UNIQUE (id, accommodation_id)` |
| `kind` | `varchar(16) NOT NULL`, CHECK `POOL, BARBECUE, GARDEN, PLAYGROUND, KITCHEN, DINING_ROOM, LIVING_ROOM, BATHROOM, LAUNDRY, PARKING, GYM, SPA, GAMES_ROOM, COWORKING, BEACH, OTHER` |
| `name`, `name_i18n` | `varchar(80) NOT NULL`, `jsonb` |
| `description`, `description_i18n` | `varchar(500) NULL`, `jsonb` |
| `schedule` | `varchar(120) NULL`. Texto libre: "de 9 a 21" |
| `is_paid_extra` | `boolean NOT NULL DEFAULT false` |
| `sort_order` | `integer NOT NULL DEFAULT 0` |

Máximo técnico: 30 por ficha.

### 3.5 Conversión

`accommodation_conversion` y `accommodation_conversion_source` están en [06-conversion](06-conversion.md), sección 3.

## 4. Columnas nuevas en tablas existentes

| Tabla | Columna | Regla |
|---|---|---|
| `accommodation_occupancy` | `unit_id uuid NULL` | FK compuesta `(unit_id, accommodation_id)` a `accommodation_unit`, `ON DELETE CASCADE` |
| `accommodation_calendar_sync` | `unit_id uuid NULL` | **Sin FK**: la conexión tiene que sobrevivir a la unidad hasta que se revoque la credencial. Que la unidad exista y sea de esa ficha lo valida el trigger |
| | `feed_digest varchar(64) NULL` | HMAC-SHA256 de la URL normalizada, sin la plataforma que eligió el dueño: la misma URL es el mismo calendario. En Google, del id real del calendario, **sin** la cuenta |
| | `provider_account_digest varchar(64) NULL` | HMAC de la cuenta de Google. Solo sirve para saber si es la última conexión de esa cuenta al revocar, nunca para buscar duplicados |
| `accommodation_calendar_export` | `unit_id uuid NULL` | FK compuesta |
| | `uid_scope uuid NULL` | Id que entra en el UID exportado. NULL: el de la unidad, o el de la ficha si no hay unidad |
| `accommodation_media` | `unit_group_id uuid NULL` | FK compuesta al grupo, `ON DELETE NO ACTION`: el borrado remoto pasa primero |
| | `common_area_id uuid NULL` | FK compuesta al área, `ON DELETE NO ACTION` |
| `entity_interactions` y `entity_interaction_monthly_rollups` | `unit_group_id uuid NULL` | Sin FK: el total no puede bajar si el grupo se borra (AC-13.6) |
| `conversations` | `requested_units jsonb NULL` | `[{ unitGroupId, name, count }]`. Guarda el nombre, así sobrevive al borrado |
| `plan` | `family varchar(16) NULL` | Ver [03-planes-y-prueba](03-planes-y-prueba.md) |

CHECK en `accommodation_media`: `num_nonnulls(unit_group_id, common_area_id) <= 1` y `NOT (is_featured AND unit_group_id IS NOT NULL)`.

Claves de los HMAC: se derivan del secreto que ya usa `apps/api/src/utils/oauth-vault`, con un contexto propio. Sin variable de entorno nueva. Un hash sin clave no alcanza: las URLs de calendario son credenciales.

`feed_digest` no se puede calcular en SQL porque la URL está cifrada. Las conexiones viejas quedan en NULL hasta su próxima sincronización, que lo completa.

## 5. Claves únicas: expand y contract

Cuatro índices únicos actuales impiden dos unidades en la misma ficha. Además son el destino de `ON CONFLICT`: si desaparecen mientras corre la versión anterior del código, esa versión falla.

| Tabla | Índice actual | Índice nuevo |
|---|---|---|
| `accommodation_occupancy` | `accommodationOccupancy_accommodationId_date_source_uq` | `(accommodation_id, unit_id, date, source) NULLS NOT DISTINCT` |
| `accommodation_calendar_sync` | `accommodationCalendarSync_accommodationId_provider_uq` | `(accommodation_id, unit_id, provider) NULLS NOT DISTINCT` |
| `accommodation_calendar_export` | `accommodationCalendarExport_accommodationId_uq` | `(accommodation_id, unit_id) NULLS NOT DISTINCT` |
| `entity_interaction_monthly_rollups` | `entityInteractionMonthlyRollups_key_uq` | La misma clave más `coalesce(unit_group_id, <nil uuid>)` |

`NULLS NOT DISTINCT` hace que dos filas con `unit_id NULL` choquen, que es lo que necesita la ficha común. Pide PostgreSQL 15 o superior y todos los entornos lo cumplen: staging y producción usan 17.x (comprobado), CI 15 y desarrollo 17.

| Paso | Release | Qué pasa |
|---|---|---|
| Expand | 1 (la épica entera) | Se crean columnas e índices nuevos. Los viejos quedan. El código nuevo apunta a los nuevos. La función está apagada, así que no hay filas con unidad |
| Contract | 2 (PR chico) | Se borran los cuatro índices viejos. Recién después se puede encender la función |

Con los dos juegos de índices, una fila con unidad que choque en el índice viejo da error. Por eso la función no se enciende en la Release 1, y las pruebas de integración con varias unidades usan un helper que borra los índices viejos en su base. El helper se elimina en la Release 2.

`scripts/check-additive-migrations.ts` no rechaza `DROP INDEX`. La migración de la Release 2 lleva un comentario que explica por qué es seguro.

Únicos nuevos, sin contract:

- `accommodation_calendar_sync (accommodation_id, feed_digest) WHERE unit_id IS NOT NULL AND is_active AND feed_digest IS NOT NULL`: resuelve la carrera de AC-7.4 dentro de una ficha. Entre fichas del mismo dueño lo controla el servicio con el lock por dueño (`docs/05`, sección 2).

## 6. Triggers en extras

| Trigger | Regla | Por qué en la base |
|---|---|---|
| `enforce_unit_scope` en ocupación, sync y export (INSERT y UPDATE) | Ficha `SINGLE`: `unit_id` debe ser NULL. Otra categoría: debe tener valor. En `accommodation_calendar_sync` valida además que la unidad sea de esa ficha, y deja pasar las filas con `remote_deletion_pending_at`, que esperan la revocación | Hay seis caminos de escritura, dos en crons. Olvidar uno borraría o mezclaría reservas de otra unidad |
| Inmutabilidad de `plan.family` | Un plan no cambia de categoría | Igual que `045-plan-role-immutability.trigger.sql` |

Los dos son idempotentes. El primero no afecta a la versión anterior del código: solo conoce fichas `SINGLE` con `unit_id NULL`.

## 7. Valores derivados

Se guardan en las columnas de siempre para que tarjetas, mapa, comparador, SEO y listados sigan funcionando.

Conjunto de base: grupos con al menos una **unidad operativa**. Si la ficha no está publicada, los grupos completos con alguna unidad, para que la vista previa muestre algo.

| Destino | Cálculo |
|---|---|
| `price.price`, `price.currency` | El menor `price_minor / 100`. La columna está en pesos, no en centavos |
| `extraInfo.capacity` | La mayor `capacity`. Es la unidad más grande, nunca la suma |
| `extraInfo.bedrooms`, `extraInfo.bathrooms` | El mayor de cada uno |
| `extraInfo.beds` | La mayor cantidad de camas de un grupo |

Reglas:

- **Quién**: una sola función, `recomputeUnitDerivedFields({ accommodationId, cause, tx })`, en service-core. Nadie más escribe esos campos en una ficha múltiple.
- **Cuándo**: en la misma transacción de cada cambio de grupo, unidad, publicación, recálculo de cobertura o conversión, con la fila de `accommodations` tomada con `FOR UPDATE`.
- Se **mezcla** con `extraInfo`: las demás claves, como `aiAssistedFields`, se conservan. La estadía vive en `policies.minNights` y `policies.maxNights`: el recálculo nunca toca `policies`.
- Conjunto vacío: `price` queda NULL y se quitan las cuatro claves de `extraInfo`.
- El reconciliador diario recalcula y corrige diferencias, y las registra como error.
- `cause` separa un cambio de precio de un cambio de composición, para las alertas (`docs/05`, sección 7).

Descuentos o impuestos que hoy viven dentro de `price` no existen en la ficha múltiple: el objeto lleva solo `price` y `currency`.

## 8. Invariantes

| # | Invariante | Quién la sostiene |
|---|---|---|
| I-1 | Una ficha `SINGLE` no tiene grupos ni unidades vivas | Servicio, prueba de integración |
| I-2 | Una unidad, su ocupación y sus calendarios son de la misma ficha | FK compuesta; trigger en `accommodation_calendar_sync` |
| I-3 | Ocupación y calendarios de ficha múltiple tienen unidad | Trigger |
| I-4 | Una unidad `PUBLISHED` tiene grupo con precio, capacidad, dormitorios, baños y una foto visible | Servicio, dentro del lock |
| I-5 | Una ficha múltiple `PUBLISHED` tiene al menos una unidad operativa | Servicio y recálculo de cobertura |
| I-6 | Unidades `PUBLISHED` de fichas `PUBLISHED` de un dueño, por categoría, no superan su tope | Lock de publicación por dueño y vertical |
| I-7 | Un grupo vivo tiene al menos una unidad viva | Servicio: borrar la última borra el grupo |
| I-8 | Una foto de grupo nunca es portada de la ficha | CHECK |
| I-9 | `sale_mode = BED` solo en `HOTEL` | Servicio |
| I-10 | Los derivados coinciden con los grupos | Función única y reconciliador |
| I-11 | Los grupos vivos de una ficha tienen la misma moneda | Servicio, con la fila de `accommodations` tomada |

Orden de locks, siempre el mismo para no trabarse: lock de publicación (dueño y vertical), fila de `accommodations`, fila de grupo, filas de unidad por `id`.

## 9. Fotos

`accommodation_media` guarda todo; la columna dice de quién es cada foto:

| `unit_group_id` | `common_area_id` | Es | Cuenta en |
|---|---|---|---|
| NULL | NULL | General | `max_photos_per_accommodation` |
| NULL | valor | De un área común | `max_photos_per_accommodation` |
| valor | NULL | De un grupo | `max_photos_per_unit`, por grupo |

La portada de un grupo es su foto visible con menor `sort_order`, y sí cuenta en el tope. (La portada de la ficha no cuenta en el general: HOS-791.)

**Riesgo principal**: cada lector actual de `accommodation_media` mezclaría fotos de grupos en la galería. `accommodationMediaModel` recibe un `owner: 'listing' | { unitGroupId } | 'all'` obligatorio, y un guard estático falla si alguien consulta la tabla sin pasar por ese modelo o sin declarar `owner`.

## 10. Borrado y purga

- **Unidad**: borrado lógico, `status = 'DRAFT'`, se revoca su exportación, se desconectan sus calendarios y se borran sus ocupaciones futuras. Las pasadas quedan para estadísticas.
- **Grupo**: borrado lógico de grupo y unidades. Sus fotos toman `deleted_at` y `remote_deletion_pending_at`, y siguen el borrado remoto actual.
- **Área común**: borrado lógico. Sus fotos pasan a generales (`common_area_id = NULL`).
- **Purga de la ficha**: `packages/db/src/models/listing/listing-purge.model.ts` suma en `CONTENT_TABLES`, en este orden: `accommodation_unit`, `accommodation_unit_group`, `accommodation_common_area`. `r_accommodation_unit_group_amenity` **no** se registra: esa lista solo sabe borrar por una columna que apunte a la ficha, y la tabla no la tiene. Sus filas se van con el grupo, por la FK en cascada. Antes, `accommodation_media` suelta `unit_group_id` y `common_area_id`, porque sus filas sobreviven hasta el borrado remoto. Las conexiones siguen los pasos actuales (se marcan, se revocan después del commit y ahí se borran), pero cada una se revoca por su `connectionId` (`docs/05`, sección 2). Las conversiones de la ficha pierden `plan`, `snapshot` y `note`. Los guards `check:purged-closed-list` y `check:purge-content-columns` cubren las tablas nuevas.
- Una purga nunca elige unidades: siempre es de la ficha entera. Una unidad guardada no tiene reloj propio (AC-22.5).
