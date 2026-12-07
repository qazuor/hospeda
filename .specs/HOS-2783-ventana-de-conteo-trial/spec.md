---
title: "Per-key counting window: the trial_period window and the WhatsApp trial limit"
linear: HOS-2783
statusSource: linear
created: 2026-12-06
type: feature
smoke:
  - staging
smokeLabels:
  - status-needs-smoke-staging
areas:
  - billing
  - api
  - db
  - web
---

# Ventana de conteo por clave: `trial_period` y el límite de WhatsApp en la prueba

## 1. Resumen

Hoy toda clave medida cuenta en el **mes calendario de Argentina**. Esta spec
agrega un atributo nuevo a cada clave de límite del catálogo: su **ventana de
conteo**. Dos valores: `calendar_month` (lo de hoy, para todas las claves que
existen) y `trial_period` (toda la prueba, de `startedAt` a `endsAt`, con las
extensiones incluidas).

La primera clave con `trial_period` es `max_whatsapp_interactions_per_trial`:
50 interacciones con el asistente de WhatsApp durante toda la prueba, por
vertical, como override del plan de prueba. Cada interacción de WhatsApp queda
**atribuida** al cupo que consumió (la prueba de una vertical o el cupo
mensual), y el panel muestra de dónde sale lo que le queda a la persona. Es lo
que bloquea las tareas T-051 y T-052 de HOS-2185.

## 2. Problema

- HOS-2185 quiere que quien está en prueba use el asistente de WhatsApp con un
  tope **para toda la prueba**, no por mes. El catálogo no tiene cómo decirlo:
  el contador (`getMonthlyCallCount`) siempre cuenta el mes calendario.
- Hoy una persona en prueba ya recibe `whatsapp_assistant_access` (se deriva
  del Premium, §5.3), pero su límite mensual es 0, porque los limits de la
  prueba se derivan del Básico, que no trae el límite de WhatsApp. Si no la
  frena la allowlist del piloto, recibe el aviso de corte en su primer mensaje.
- Si se resolviera con un número mensual en el plan de prueba, una prueba que
  cruza fin de mes tendría dos cupos y una extensión no cambiaría nada.
- Con varios cupos a la vez (una prueba en una vertical, un Premium en otra),
  un solo contador por persona no sabe a qué cupo fue cada interacción. Sin
  atribución, cualquier regla regala o descuenta de más.

## 3. Objetivos

- G-1: Cada clave de límite declara su ventana de conteo en código, al lado de
  scope, agregación, enforcement y clase. Ninguna queda sin declarar.
- G-2: El atributo viaja a la columna `catalog_key.counting_window` y G18 lo
  compara como compara los otros cuatro.
- G-3: El contador genérico de `@repo/ai-core` recibe un **rango** en vez de
  calcular el mes adentro. Lo siguen usando las claves de IA.
- G-4: Nueva clave `max_whatsapp_interactions_per_trial` (vertical, SUM,
  DISABLE, COMMERCIAL, `trial_period`), valor 50 como override del plan de
  prueba de alojamiento, gastronomía y experiencias.
- G-5: Cada interacción de WhatsApp registra qué cupo consumió, en un orden
  fijo: primero las pruebas (la que vence antes primero), después el mensual.
- G-6: El aviso del 80% y el de corte salen una vez por período; el corte en
  prueba trae el link a los planes que incluyen el asistente.
- G-7: El panel muestra el desglose: cuánto queda y de qué cupo sale cada parte
  (es/en/pt).

## 4. Fuera de alcance

- NG-1: **`anchored_month`** (mes anclado a la fecha de alta). Va en un issue
  aparte, más adelante. Por qué no ahora: no hay **un** ancla. Las suscripciones
  son por vertical; un cambio de plan crea una fila sucesora con otra fecha; y
  el contador de WhatsApp es uno por persona y abarca varias verticales.
- NG-2: El arreglo del add-on de scope `USER` que hoy suma 300 por cada vertical
  con título (hallazgo de revisión L3, `addon-sources.ts:100` + `plegable.ts`).
  Es un issue de Linear **aparte**. Acá sólo es dependencia (§6.5, R-4).
- NG-3: Cambiar la ventana de cualquier clave existente. Todas quedan en
  `calendar_month`, incluida `max_whatsapp_interactions_per_month`.
- NG-4: Ventanas para claves de entitlement. El atributo es sólo de limits.
- NG-5: Usar `trial_period` en otras claves de IA (`max_ai_*`). El gate genérico
  `evaluateAiQuota` rechaza una ventana distinta de `calendar_month` (§6.4).
- NG-6: Atribución por cupo para las claves de IA (`max_ai_*`). Siguen contando
  `ai_usage` en el mes, como hoy.
- NG-7: Packs extra de interacciones, avisos proactivos, cualquier cosa de
  HOS-2185 que no sea el límite de la prueba.
- NG-8: El reporte de costos del piloto (`whatsapp/reporting/cost-report.ts`):
  sigue por mes calendario. Es un reporte, no un cupo.
- NG-9: Traducir los nombres de planes. `plan.name` vive en la base sólo en
  castellano (HOS-2614); el desglose lo muestra tal cual en las tres locales.

## 5. Estado actual (verificado contra `origin/staging` `e00eaf9b84`, 2026-12-06)

### 5.1 Catálogo de claves

- Fila compacta `[key, scope, aggregation, enforcement, class]`:
  `packages/schemas/src/catalog/key-row.ts:11-17`. `toDefinitions` la expande:
  `key-row.ts:27-36`. La usan las dos listas: `entitlement-keys.ts:12` y
  `limit-keys.ts:12`.
- `CatalogKeyDefinitionSchema` es estricto (`key-attributes.ts:74-83`) y el
  test fija los campos permitidos
  (`packages/schemas/test/catalog/key-catalog.test.ts:38-51`).
- Las claves de IA y WhatsApp son todas `vertical`, `SUM`, `DISABLE`,
  `COMMERCIAL` (`limit-keys.ts:28-39`). `whatsapp_assistant_access` es
  `global` (`entitlement-keys.ts:76`).
- Tabla `catalog_key`: `packages/db/src/schemas/vertical/catalog-key.dbschema.ts:21-53`,
  con un CHECK por atributo. Las filas viajan como SQL generado
  (`scripts/generate-catalog-sql.ts:80-110`, columnas en `:94-101`).
  Ejemplo: `packages/db/src/migrations/0268_hos2185_whatsapp_catalog_keys.sql`.
- G18 (`scripts/check-catalog-sql.ts`) junta las filas de **todos** los
  `INSERT` de las migraciones y las compara columna por columna con el
  generador (`:313-374`). Un `UPDATE` que toca una columna comparada lo hace
  fallar (`:31-36`, `:209-230`, `:265-276`). **No sabe** de columnas agregadas
  después con valor para filas viejas.

### 5.2 Conteo

- `getMonthlyCallCount` (`packages/ai-core/src/usage/reporting/monthly-call-count.ts:109-121`)
  calcula el mes adentro con `getQuotaMonthRange` (`month-range.ts:77-80`) y
  delega en `countAiUsageForUserFeatureMonth` (`storage/usage.queries.ts`, que
  ya recibe `monthStart`/`monthEnd`). Cuenta `ai_usage` con status
  `success|fallback`.
- Llamadores: `evaluateAiQuota` (`apps/api/src/utils/listing-access/ai-quota-gate.ts:73-78`,
  usa `new Date()` adentro), `resolveWhatsAppQuota`
  (`apps/api/src/whatsapp/gate/whatsapp-quota-resolver.ts:94-98`; su comentario
  `:63-64` anticipa "un segundo término" para la prueba), `ai-quota-balance.ts:86,105`
  (panel de HOS-2674), `ai-quota-threshold/ai-quota-threshold-notice.ts:66`, y
  `whatsapp-usage-status.ts:55` (vía el resolver).
- `ai_usage` (`packages/db/src/schemas/ai/ai_usage.dbschema.ts`) **no tiene**
  columna de metadata ni jsonb: `user_id`, `consumer_user_id`, `feature`,
  provider, model, tokens, costo, latencia, `status`, `created_at`. Índice
  `(user_id, feature, created_at)` (`:117`). No hay cron que la purgue.

### 5.3 Prueba y conjunto efectivo

- Tabla `trial` (`packages/db/src/schemas/trial/trial.dbschema.ts`): única por
  `(user_id, vertical)` y de por vida, `startedAt`/`endsAt`. Una extensión mueve
  `endsAt` en el lugar (`packages/verticals/src/trial/trial-extension.ts`).
- La fuente TRIAL de la cobertura lleva `since: startedAt`, `until: endsAt` y
  sólo existe con status `TRIAL_ACTIVE`
  (`packages/verticals/src/coverage/trial-and-base-sources.ts:83-96`). El puerto
  `findTrial` devuelve `status`, `trialPlanId`, `startedAt`, `endsAt`
  (`trial-and-base-sources.ts:20-27`); en la API lo arma
  `createBootstrapCoverageReader()` (`apps/api/src/utils/listing-access/ports.ts:73`).
- Conjunto efectivo de la prueba (`packages/verticals/src/effective-set/trial-ratchet.ts:1-30`):
  entitlements del plan vendible de **mayor** rank, limits del de **menor**
  rank, después los `plan_version_limit` del plan de prueba como overrides
  (`applyOverrides`, `:191-198`: un override puede agregar una clave que la
  derivación no tiene), después trinquete contra el piso.
- **Verificado:** `findSellableCurrentVersions` ordena por `rank` ascendente
  (`packages/db/src/models/plan-catalog/plan-catalog.model.ts:209-225`): el de
  mayor rank es el Premium (rank 30, `scripts/production-catalog/catalog.ts`).
  La data-migration `0202` dio `whatsapp_assistant_access` y
  `max_whatsapp_interactions_per_month = 300` a **todas** las versiones de los
  tres Premium (`packages/seed/src/data-migrations/0202-hos-2185-whatsapp-assistant-grant.ts:1-22`).
  Una prueba viva **ya tiene acceso**; su límite mensual sale del Básico, sin la
  clave: `whatsapp-quota-resolver.ts:84` lo lee como 0. **No hace falta ningún
  mecanismo nuevo de entitlement para la prueba.**
- Una suscripción reemplaza a la prueba de su vertical: con un título
  SUBSCRIPTION vivo, la fuente TRIAL no se pliega
  (`packages/verticals/src/effective-set/plegable.ts:57-73`). Las claves de la
  prueba sólo aparecen en el conjunto efectivo con prueba viva y sin plan pago
  en esa vertical.
- `resolveEffectiveLimitBreakdown` (`packages/verticals/src/effective-set/limit-breakdown.ts`)
  ya arma un desglose por tipo de fuente sobre el mismo plegado, pero sólo
  acepta claves de fotos y agrupa por tipo, sin ids de plan.
- `plan.name` trae el nombre visible con la vertical adentro, en castellano
  ("Alojamiento Premium", "Alojamiento Prueba";
  `packages/seed/src/data-migrations/0192-hos-2614-spanish-plan-names.ts:55-70`).
  `PLAN_VERSION_SUMMARY_COLUMNS` no lo trae (`plan-catalog.model.ts:38-45`).
- La allowlist `HOSPEDA_WHATSAPP_PILOT_USER_IDS` filtra antes de todo
  (`whatsapp-assistant-gate.ts:176-180`). En staging tiene sólo al owner (nota de
  T-046). Sólo achica: no da acceso.
- El plan de prueba acepta como limits **sólo** una lista cerrada de una clave
  por vertical (`TRIAL_OVERRIDE_LIMIT_KEY_BY_VERTICAL`,
  `packages/service-core/src/services/plan-catalog/plan-publication.rejections.ts:31-41`,
  aplicada en `plan-publication.validation.ts:66-78`). El comentario dice que
  agregar una clave "es una decisión registrada". DEC-TRIAL-001
  (`.specs/HOS-1352-billing-verticals-redesign/spec-consolidada/01-decisiones-vigentes.md:37-55`)
  habla de una **lista** de overrides cuyo primer elemento es el máximo de fichas.

### 5.4 Gate, registro de la interacción y panel

- El gate corre **antes** del agente (`conversation-handler.ts:14-16`). La
  interacción se cuenta **después** de mandar la respuesta, con una fila
  `ai_usage` (`whatsapp_assistant`, 0 tokens) en `recordInteraction`
  (`apps/api/src/whatsapp/agent/conversation-handler.ts:343-372`, llamada en
  `:499`). Esa función nunca lanza: si falla, loguea y la interacción no cuenta.
  El puerto `metering.recordUsage` hoy devuelve `Promise<unknown>` (`:128`),
  aunque `recordAiUsage` devuelve la fila (`packages/ai-core/src/usage/usage-recorder.ts:108`).
- Cada mensaje entrante tiene fila propia en `whatsapp_inbound_message`
  (`id` uuid, `wamid` único como clave de idempotencia,
  `packages/db/src/schemas/whatsapp/whatsapp-inbound-message.dbschema.ts:42-60`).
- `whatsapp-assistant-gate.ts`: `used = count + 1` (`:202`), corte una vez por
  mes vía `countByKindInRange` del ledger de salida (`:141-155`, `:203-216`),
  aviso del 80% (`:47`, `:218-229`). El rango es siempre
  `getQuotaMonthRange({ now })` (`:203`). El header acepta que dos mensajes
  simultáneos manden el aviso dos veces (`:21-22`).
- Precedente de lock: `pg_advisory_xact_lock(hashtextextended(<clave>, 0))`
  (`apps/api/src/utils/trial/trial-machine-ports.ts:231`).
- Textos del bot: `apps/api/src/whatsapp/copy.ts:189-205` ("de este mes",
  "hasta el mes que viene").
- Panel: `apps/web/src/components/account/WhatsAppUsage.tsx:30-75`, claves
  `account.aiAssistants.whatsapp.usage.*` en
  `packages/i18n/src/locales/{es,en,pt}/account.json` (es: `:735-741`). Todo
  dice "este mes". Esquema: `WhatsAppUsageSchema`
  (`packages/schemas/src/entities/whatsapp/whatsapp-link.schema.ts:41-50`).
  Nombres de verticales para mostrar: `verticalNames` en
  `packages/i18n/src/locales/es/admin-billing.json:2772` (es del admin; ver
  §6.8 para el panel web).

### 5.5 Consumidores en HOS-2185

- T-051: clave con ventana, SQL generado, override del plan de prueba
  (dual-write), i18n.
- T-052: contar la prueba sobre su ventana en el resolver; "overlap sum".
- Las dos están en `blocked` esperando esta spec, que **absorbe** su trabajo
  (§12.3).

## 6. Diseño propuesto

### 6.1 Decisiones del owner registradas

| Fecha | Decisión |
|---|---|
| 2026-12-05 (HOS-2185) | El límite de la prueba es una clave propia, `max_whatsapp_interactions_per_trial`, con una ventana de conteo declarada por clave. |
| 2026-12-05 (HOS-2185) | Límite entre verticales = suma de los límites por vertical; las interacciones de la persona se cuentan juntas, sin importar la ficha. |
| 2026-12-06 | Alcance opción 1: sólo `calendar_month` y `trial_period`. `anchored_month` queda afuera (NG-1). |
| 2026-12-06 | El valor es un override `plan_version_limit` del plan de prueba. Es dato del catálogo, nunca código (G7). |
| 2026-12-06 | El cupo de WhatsApp es **por plan pago, sumado entre verticales** (Premium en alojamiento + gastronomía = 600). Un add-on de scope `USER` cuenta **una vez** por persona (300 una vez). El arreglo del add-on va en un issue aparte (NG-2). |
| 2026-12-06 (ex P-1) | **50 por vertical en prueba.** Valor del catálogo, cargado por data-migration. Con pruebas en tres verticales, son 150. |
| 2026-12-06 (ex P-2) | **Atribución exacta.** Cada interacción registra qué cupo consumió. Orden fijo: primero las pruebas (vencen antes; entre varias, la de `endsAt` más temprano primero), después el mensual. Saldo de cada cupo = límite − interacciones atribuidas a ese cupo dentro de su ventana. Saldo total = suma de saldos. Corte cuando el saldo total es 0. |
| 2026-12-06 (ex P-3) | **El corte en prueba suma un link a los planes que incluyen el asistente.** Sale una vez por ventana de prueba. |
| 2026-12-06 (panel) | El panel muestra el **desglose** de lo que queda, por ejemplo "Te quedan 280: 30 de la prueba de Alojamiento y 250 de Comer y salir Premium". |
| 2026-12-06 (Q1, revisión) | El panel muestra el **título** sólo para una prueba sola o un cupo mixto. Un cupo mensual se queda sin título, como hoy. |
| 2026-12-06 (Q2, revisión) | `remaining`, `period` y `terms` son **obligatorios** en el contrato de uso (schema, respuesta de la API y tipos de la web). La web no tiene rama de compatibilidad para una respuesta sin ellos. |
| 2026-12-06 (Q3, revisión) | El párrafo de ayuda sobre el límite de la prueba en el artículo de asistentes de IA queda aprobado como está. |

**Derivada de la quinta fila:** hay un cupo de prueba por vertical, en cada
vertical donde la persona tiene una prueba viva y ningún título pago. Su límite
es el override del plan de prueba (50). Los cupos se suman entre verticales,
igual que los pagos.

### 6.2 Atributo `countingWindow` en el catálogo

**En `@repo/schemas`:**

- `key-attributes.ts`: lista cerrada nueva
  `COUNTING_WINDOWS = ['calendar_month', 'trial_period'] as const`, tipo
  `CountingWindow` y `CountingWindowSchema`. El JSDoc dice qué es cada una y que
  `anchored_month` queda para otro issue.
- `CatalogKeyDefinitionSchema` suma `countingWindow: CountingWindowSchema.nullable()`
  con un `superRefine`: `kind === 'limit'` exige valor; `kind === 'entitlement'`
  exige `null`. Sigue `.strict()`.
- `key-row.ts`: tipo nuevo
  `LimitKeyRow = readonly [key, scope, aggregation, enforcement, keyClass, countingWindow]`.
  `KeyRow` (5 elementos) queda para entitlements. `toDefinitions` pasa a dos
  funciones: `toEntitlementDefinitions({ rows: KeyRow[] })` (pone
  `countingWindow: null`) y `toLimitDefinitions({ rows: LimitKeyRow[] })`.
- `limit-keys.ts`: las 27 filas de hoy suman `'calendar_month'` **escrito**,
  una por una. Se agrega:
  `['max_whatsapp_interactions_per_trial', 'vertical', 'SUM', 'DISABLE', 'COMMERCIAL', 'trial_period']`.
- `key-enums.ts`: `LimitKeyEnum.MAX_WHATSAPP_INTERACTIONS_PER_TRIAL`.
- Helper exportado `getLimitKeyCountingWindow({ key }): CountingWindow`. Lanza el
  mismo error de clave desconocida que ya usa el catálogo si la clave no existe
  o no es de límite.

**Alternativas evaluadas:**

| Opción | Pros | Contras | Elegida |
|---|---|---|---|
| A. Sexto elemento obligatorio en una fila de límites aparte | Cada clave de límite declara su ventana a la vista; el compilador falla si falta | Toca las 27 filas | **Sí** |
| B. Sexto elemento opcional con default `calendar_month` | Diff chico | Una clave nueva hereda la ventana sin que nadie la piense; contradice G-1 | No |
| C. Mapa aparte `COUNTING_WINDOW_BY_KEY` | No toca las filas | Dos lugares que se pueden desincronizar | No |

### 6.3 Columna `catalog_key.counting_window` (carril estructural)

1. `catalog-key.dbschema.ts`: columna
   `countingWindow: varchar('counting_window', { length: 16 })` **nullable**, y
   un CHECK nuevo `ck_catalog_key_counting_window`:
   `(kind = 'limit' AND counting_window IS NOT NULL AND counting_window IN (<COUNTING_WINDOWS>)) OR (kind = 'entitlement' AND counting_window IS NULL)`.
   **Corrección de implementación:** el `IS NOT NULL` es obligatorio. Sin él,
   un límite con `counting_window` nulo hace que `IN (...)` dé `NULL`, y un
   CHECK que da `NULL` pasa: la fila entraría sin ventana.
2. `pnpm db:generate` genera `ADD COLUMN` + `ADD CONSTRAINT`. **A mano**, en el
   mismo archivo y **entre** los dos, se agrega el backfill
   `UPDATE "catalog_key" SET "counting_window" = 'calendar_month' WHERE "kind" = 'limit';`
   y después el `INSERT` de la clave nueva (salida de
   `pnpm gen:catalog-sql --load=catalog_key`, sólo la fila nueva, con la columna
   `counting_window`). Orden final: ADD COLUMN → UPDATE → INSERT → ADD
   CONSTRAINT. Si el CHECK queda antes del UPDATE, la migración falla porque las
   filas viejas están en NULL.
3. `generate-catalog-sql.ts`: `counting_window` como séptima columna de la carga
   `catalog_key` (`d.countingWindow`, `NULL` para entitlements).
4. **G18 aprende una forma nueva, y sólo una:**
   `UPDATE "<tabla>" SET "<col>" = '<literal>' [, ...] WHERE "<col>" = '<literal>'`
   (asignaciones de literales y un WHERE de una sola igualdad) se pliega al
   conjunto de filas: aplica las asignaciones a cada fila ya insertada cuyo
   valor en la columna del WHERE sea igual. Cualquier otra forma de UPDATE sobre
   una columna comparada sigue fallando. Una fila insertada antes, sin la
   columna, vale `NULL` en ella.
5. Tests de G18 (`scripts/__tests__/check-catalog-sql.test.ts`):
   - control positivo: la historia real queda verde;
   - clave de límite sin backfill → rojo, nombrando la clave y `counting_window`;
   - UPDATE con WHERE compuesto (`AND`) → rojo, "forma que G18 no sabe plegar";
   - UPDATE de una columna comparada sin WHERE → rojo;
   - fila de entitlement con `counting_window` no nulo → rojo.
   `check-catalog-sql-baseline.test.ts` y `production-catalog-g18.test.ts`
   tienen que seguir verdes; si alguno fija la lista de columnas, se actualiza.

**Alternativas evaluadas:**

| Opción | Pros | Contras | Elegida |
|---|---|---|---|
| A. Columna en `catalog_key` + G18 aprende un UPDATE simple | Un solo lugar para los atributos; lo pide el issue | Hay que enseñarle a G18 una forma nueva | **Sí** |
| B. Tabla aparte `catalog_limit_window(key, counting_window)` | G18 ya la soporta como carga nueva | Un atributo de la clave queda en otra tabla | No |
| C. Columna `NOT NULL DEFAULT 'calendar_month'` en todas las filas | Sin UPDATE de límites | Los entitlements quedan con una ventana sin sentido, o hace falta otro UPDATE | No |

### 6.4 Contador genérico por rango (claves de IA)

- `@repo/ai-core`: nuevo `getCallCountInRange({ userId, features, range: { from, to }, keyedBy? })`
  en `usage/reporting/call-count-in-range.ts`. `from` inclusivo, `to`
  exclusivo. Si `from >= to`, lanza `InvalidCountRangeError`. Mismos status
  `success|fallback`. Delega en `countAiUsageForUserFeatureMonth`.
- `getMonthlyCallCount` queda como envoltorio: calcula `getQuotaMonthRange` y
  llama a `getCallCountInRange`. Ningún llamador de IA cambia de comportamiento.
- `evaluateAiQuota`: lee `getLimitKeyCountingWindow({ key: args.limitKey })`. Si
  no es `calendar_month`, lanza `UnsupportedCountingWindowError` (error de
  programación: ese gate no conoce ventanas de prueba). Un test recorre
  `AI_LIMIT_KEY_BY_FEATURE` (`ai-quota-catalog.ts`) y exige `calendar_month` en
  todas.
- `ai-quota-balance.ts` y `ai-quota-threshold-notice.ts`: la misma afirmación
  (`calendar_month`) para las claves que leen. Sin cambio de comportamiento.
- **WhatsApp ya no usa este contador**: cuenta por atribución (§6.5, §6.6).

### 6.5 Cupos de WhatsApp: definición y orden

**Cupo** (en código, `WhatsAppQuotaTerm`): un límite con su ventana. La lógica
vive en un archivo puro nuevo, `apps/api/src/whatsapp/gate/whatsapp-quota-terms.ts`;
`resolveWhatsAppQuota` junta los datos y lo llama.

- **Cupo mensual** (uno por persona): `limit` = suma de
  `max_whatsapp_interactions_per_month` de cada vertical con acceso (como hoy,
  `whatsapp-quota-resolver.ts:80-101`). Ventana = mes calendario de Argentina de
  `now`. `id` = `'monthly'`.
- **Cupo de prueba de la vertical V**: existe si (a) el conjunto efectivo de V
  tiene `max_whatsapp_interactions_per_trial` (sólo pasa con prueba viva y sin
  suscripción en V, §5.3), (b) `findTrial` de V devuelve `TRIAL_ACTIVE` con
  `startedAt` y `endsAt`, y (c) `now < endsAt`. Ventana = `[startedAt, endsAt)`.
  `id` = `'trial:<vertical>'`. Si pasa (a) pero no (b) o (c), el cupo no existe
  y se loguea un `warn` (`@repo/logger`) con `userId` y `vertical`. Eso pasa en
  el rato entre `endsAt` y la corrida del cron `trial-machine-expiry`.
- La lista de verticales y la regla de acceso no cambian (`WHATSAPP_VERTICALS`,
  `isGranted`). Sin acceso en ninguna vertical → como hoy (`hasAccess: false`).
- Algún cupo ilimitado → `'unlimited'` (absorbente, como hoy). No hay corte ni
  avisos, pero la interacción igual se atribuye (§6.6) para que el desglose sea
  correcto.

**Orden de consumo (fijo):**

1. Los cupos de prueba, ordenados por `endsAt` ascendente. Empate: orden de
   `WHATSAPP_VERTICALS` (alojamiento, gastronomía, experiencias).
2. El cupo mensual.

**Saldo:**

- `used(k)` = interacciones atribuidas al cupo `k` cuyo momento cae dentro de la
  ventana de `k` (§6.6 dice de dónde sale ese número).
- `remaining(k) = max(0, limit(k) − used(k))`.
- `remaining total` = suma de `remaining(k)`. Si es 0, corte.
- El gate responde si `remaining total ≥ 1`. La interacción se atribuye al
  **primer** cupo del orden con `remaining ≥ 1`.

**Ejemplos (van a los tests, §12.2):**

| Caso | Cupos | Resultado |
|---|---|---|
| Sólo prueba en alojamiento, 10/11 → 10/12 | prueba 50 | 50 en toda la prueba; el 1/12 **no** resetea |
| Igual, extendida el 5/12 hasta el 20/12 | prueba 50 | sigue en 50, sin reset; lo ya usado sigue contando |
| Pruebas en alojamiento (vence 1/12) y gastronomía (vence 15/12), 60 interacciones | 50 + 50 | las primeras 50 van a alojamiento, las 10 siguientes a gastronomía; quedan 40 |
| Premium en gastronomía (300) + prueba en alojamiento desde 10/12, 100 interacciones del 1 al 9/12 | 50 + 300 | las 100 viejas son mensuales; desde el 10/12 va primero la prueba y después el mensual: quedan 50 + 200 |
| Premium en alojamiento y gastronomía | 600 mensual | 600 en el mes |
| Prueba + suscripción en la misma vertical | sólo mensual (la prueba no se pliega) | 300 |
| Prueba que terminó el 10/12 y pasó a Premium, 30 de prueba entre el 1 y el 10/12 | mensual 300 | las 30 eran de la prueba: quedan 300 enteras en diciembre |

**Dependencia NG-2:** el cupo mensual suma lo que el conjunto efectivo resuelve
por vertical. Mientras el add-on `USER` aparezca en cada vertical con título, el
mensual lo cuenta varias veces. Esta spec no lo arregla. El test "un add-on USER
cuenta una vez" vive en ese issue.

### 6.6 Atribución: almacenamiento, escritura y concurrencia

**Opciones evaluadas:**

| Opción | Pros | Contras | Elegida |
|---|---|---|---|
| A. Columna jsonb de metadata en `ai_usage` | Un solo insert | `ai_usage` no tiene metadata; agregarla a una tabla de todas las features de IA por una sola; jsonb sin CHECK ni FK; contar por path es más frágil | No |
| B. Columnas dedicadas en `ai_usage` (`quota_term_kind`, `quota_term_vertical`) | Tipadas, un insert | `ai_usage` la escribe `@repo/ai-core` para todas las features; columnas que sólo usa WhatsApp; el insert está en un paquete que no sabe de cupos | No |
| C. Tabla propia `whatsapp_quota_consumption`, una fila por interacción atribuida | Tipada, con CHECK y FK; idempotente por mensaje entrante; WhatsApp es dueño de su regla; `ai_usage` no se toca | Un insert más y una tabla más | **Sí** |

**Por qué C es la más robusta:** la atribución es una regla de WhatsApp, no de
IA, y queda donde vive el resto de WhatsApp (`packages/db/src/schemas/whatsapp/`).
La clave única por mensaje entrante impide atribuir dos veces la misma
interacción si corre la recuperación. Y cada falla cae hacia el cupo mensual
(ver abajo), con log, nunca en silencio.

**Tabla `whatsapp_quota_consumption`** (carril 1, estructural, `pnpm db:generate`):

| Columna | Tipo | Regla |
|---|---|---|
| `id` | uuid pk | `defaultRandom()` |
| `user_id` | uuid not null | FK `users.id` |
| `ai_usage_id` | uuid not null **unique** | FK `ai_usage.id` `ON DELETE CASCADE`: la fila `ai_usage` de la interacción |
| `inbound_message_id` | uuid **null** **unique** | FK `whatsapp_inbound_message.id` `ON DELETE SET NULL`: idempotencia por mensaje. **Corrección de implementación:** es nullable porque los mensajes entrantes se borran a los 30 días (retención) y la atribución tiene que sobrevivir a ese borrado; con `NOT NULL` el borrado fallaría o arrastraría la atribución. Postgres trata cada `NULL` como distinto, así que el `unique` sigue valiendo para los mensajes vivos |
| `term_kind` | varchar(16) not null | CHECK `IN ('trial', 'monthly')` |
| `vertical` | varchar(32) null | FK `vertical.id`; CHECK `(term_kind = 'trial') = (vertical IS NOT NULL)` |
| `window_start` | timestamptz not null | inicio de la ventana del cupo al atribuir (auditoría) |
| `window_end` | timestamptz not null | fin de la ventana al atribuir; una extensión posterior no lo cambia; es auditoría, no se usa para contar |
| `created_at` | timestamptz not null | `defaultNow()`; el momento que cuenta |

Índice: `whatsapp_quota_consumption_user_term_created_idx` sobre
`(user_id, term_kind, vertical, created_at)`. Los dos `unique` ya dan índice
para el join por `ai_usage_id` y para la idempotencia.

**Cómo se cuenta `used`** (modelo nuevo `WhatsappQuotaConsumptionModel` en
`packages/db/src/models/whatsapp/`, extiende `BaseModel`):

- `countTrialAttributed({ userId, vertical, from, to })`: filas `term_kind = 'trial'`
  de esa vertical con `created_at` en `[from, to)`. Como la prueba es una sola
  por vida y por vertical, la vertical identifica la prueba.
- `countMonthlyAttributed({ userId, from, to })`: filas de `ai_usage` con
  `feature = 'whatsapp_assistant'`, status `success|fallback` y `created_at` en
  `[from, to)`, **menos** las que tienen fila de atribución `term_kind = 'trial'`
  (`NOT EXISTS` por `ai_usage_id`).
- Consecuencias de contar el mensual así:
  - **Interacciones grabadas antes de este cambio** (sin fila de atribución)
    cuentan como mensuales. No hace falta backfill.
  - Si la fila de atribución falla después de grabar `ai_usage`, la interacción
    cuenta como mensual y se loguea un `error`. En alguien sólo en prueba, con
    mensual 0, esa interacción queda sin descontar de la prueba: es un regalo de
    1 por falla, visible en el log.
  - Las filas `monthly` del ledger quedan para auditoría y para el desglose; el
    número mensual sale de `ai_usage`, que es la fuente que ya existía.

**Escritura** (en `recordInteraction`, `conversation-handler.ts:343-372`):

1. `metering.recordUsage` pasa a devolver la fila (`{ id }`); hoy el tipo es
   `Promise<unknown>` (`:128`) pero `recordAiUsage` ya la devuelve.
2. Con ese id, `attributeInteraction({ userId, aiUsageId, inboundMessageId, terms, now })`,
   donde `terms` es la foto de cupos que armó el gate (el resultado del gate la
   lleva; el handler ya tiene `gate` a mano, `:503`).
3. `attributeInteraction` corre en **una transacción**:
   `SELECT pg_advisory_xact_lock(hashtextextended('wa-quota:' || userId, 0))`,
   recuenta `used` de cada cupo de la foto, elige el primero del orden con
   saldo, inserta la fila con `ON CONFLICT (inbound_message_id) DO NOTHING`: si
   la recuperación vuelve a pasar, no duplica.
4. Si ningún cupo de la foto tiene saldo (pasa sólo en la carrera de abajo), se
   atribuye al **último cupo del orden que tenía saldo en la foto del gate**.
   Ese cupo queda pasado en 1; `remaining` se corta en 0 y no contagia a otros.
5. Nunca lanza (como hoy): la respuesta ya salió. Error → log `error` con
   `inboundId`.

**Concurrencia, explícito:** la **atribución** es atómica (lock por persona):
dos interacciones nunca toman el mismo último lugar de un cupo si hay otro con
saldo. La **decisión de responder** no lo es: el gate lee sin lock antes del
agente, y bloquear durante la corrida del agente no es aceptable. Dos mensajes
simultáneos con saldo total 1 se responden los dos. **Se tolera un sobrepaso de
1 por cada mensaje concurrente** (en la práctica, 1). Es la misma tolerancia que
el gate ya acepta para los avisos (`whatsapp-assistant-gate.ts:21-22`).

### 6.7 Avisos: una vez por período

- El resolver devuelve `period: { kind: 'calendar_month' | 'trial_period' | 'mixed', from, to }`.
  `kind` es `trial_period` si todos los cupos con límite > 0 son de prueba,
  `calendar_month` si es sólo el mensual, `mixed` si hay de los dos. `from` = el
  inicio más reciente entre esos cupos; `to` = el fin más tardío. Sirve **sólo**
  para no repetir avisos y para el texto del panel. **No** interviene en el
  saldo, que sale de §6.5.
- **Corrección de implementación: deduplicación por conjunto de cupos.** El
  rango solo no alcanza. Si un plan pago aparece después de que salieron los
  avisos de la prueba, el `from` del período mensual es el inicio del mes, que
  es ANTERIOR a esos avisos: el aviso del 80% y el corte del mes quedarían
  suprimidos y el bot se callaría en 300/300. Ejemplo: prueba del 10/11 al
  10/12, aviso el 2/12, corte el 4/12, compra Premium el 6/12. Lo mismo pasa
  con un cupo mixto cuando el pago llega después. Por eso el período lleva una
  `key`: los ids y los inicios de ventana de los cupos que lo forman (por
  ejemplo `trial:venue@2026-11-10T03:00:00.000Z|monthly@2026-12-01T03:00:00.000Z`).
  Cada aviso de cupo guarda esa clave en
  `whatsapp_outbound_message.quota_key` (columna nueva, nullable, migración
  `0273`), y `wasSent` cuenta sólo los avisos con la misma clave dentro de
  `[period.from, period.to)`. Una extensión de la prueba conserva el inicio y,
  con él, la clave; un mes nuevo, otra prueba o un plan pago la cambian. Los
  avisos enviados antes de la migración no tienen clave y pueden repetirse una
  vez. Se descartó usar como `from` el momento del último cambio del conjunto:
  ese instante no queda guardado en ningún lado y habría que derivarlo.
- **Prueba vencida antes del cron (AC-13).** Una prueba `TRIAL_ACTIVE` con
  `now >= endsAt` no da cupo. Si la persona queda cortada en ese hueco, el corte
  usa el texto de la prueba con el link a los planes (nunca "hasta el mes que
  viene"), una vez por esa ventana de prueba (clave
  `expired:trial:<vertical>@<startedAt>`). El aviso del log de ese hueco sale en
  `warn` una vez por (persona, vertical, prueba) y por proceso, y en `debug`
  después.
- El gate usa `[period.from, period.to)` y la `key` en `wasSent` en lugar de
  `getQuotaMonthRange` (`whatsapp-assistant-gate.ts:203`). Con eso:
  - en una prueba sola, el corte y el aviso salen una vez en toda la prueba,
    aunque cruce fin de mes (decisión ex P-3: una vez por ventana de prueba);
  - una extensión mueve `to` pero no `from`: lo ya enviado sigue en el rango y
    no se repite;
  - cuando aparece un cupo nuevo (empieza el mes, empieza otra prueba, paga un
    plan), `from` cambia y los avisos vuelven a poder salir, porque hay saldo
    nuevo.
- **Aviso del 80%**: sale cuando, contando la interacción que se responde, lo
  usado llega al 80% del total: `(limitTotal − remainingTotal + 1) * 100 >= limitTotal * 80`
  (aritmética entera, como hoy, `:218-219`). `limitTotal` = suma de límites de
  los cupos activos.
- **Textos del bot** (`copy.ts`), según `period.kind`:
  - corte en prueba (`trial_period`, o `mixed` con alguna prueba activa):
    "Llegaste al límite de consultas de WhatsApp de tu prueba. Para seguir
    usando el asistente, mirá los planes que lo incluyen: {plansUrl}. Mientras
    tanto podés gestionar todo desde tu panel ({panelUrl})." `plansUrl` se arma
    igual que en el aviso de "no está en tu plan" (`buildPortalUrl`, destino
    `plans`, `whatsapp-assistant-gate.ts:131-136`), con la vertical de la prueba
    que vence antes.
  - corte mensual: el de hoy, sin cambios.
  - aviso del 80% en prueba: "Ojo: ya usaste {used} de las {limit} consultas de
    WhatsApp de tu prueba."
  - aviso del 80% `mixed`: "Ojo: ya usaste {used} de tus {limit} consultas de
    WhatsApp. Te quedan {remaining}."
  - **El aviso del 80% no lleva desglose.** Decisión de diseño: en WhatsApp un
    mensaje corto se lee mejor y el desglose ya está en el panel. El aviso
    `mixed` sí dice cuánto queda en total.

### 6.8 Panel y contrato de `whatsapp-usage-status`

**Contrato** (`WhatsAppUsageSchema`, `whatsapp-link.schema.ts`; lo llena
`getWhatsAppUsageStatus` en `whatsapp-usage-status.ts` y lo devuelve
`link-status.ts`). Se mantienen `count` y `limit` (totales, para no romper al
cliente) y se agrega, **todo obligatorio** (decisión Q2 del owner; la web no
acepta una respuesta sin estos campos). **Corrección de implementación:**
`count` es lo consumido por los cupos VISIBLES (`limit − remaining`, como lo lee
el gate), nunca la suma de `used`: el cupo mensual de límite 0 está oculto pero
cuenta las filas `ai_usage` no atribuidas, y sumarlo contradecía a `remaining`:

```
remaining: number | 'unlimited'
period: { kind: 'calendar_month' | 'trial_period' | 'mixed', endsAt: string /* ISO */ } | null
terms: Array<{
  id: string                      // 'monthly' | 'trial:<vertical>'
  kind: 'trial' | 'monthly'
  limit: number | 'unlimited'
  used: number
  remaining: number | 'unlimited'
  windowEndsAt: string            // ISO; fin del mes o endsAt de la prueba
  sources: Array<{
    sourceKind: 'TRIAL' | 'PLAN' | 'ADDON' | 'COURTESY' | 'PERMANENT_GRANT'
    vertical: VerticalEnum
    name: string | null           // plan.name o nombre del add-on; null si no hay
    limit: number | 'unlimited'
  }>
}>
```

- `count` = suma de `used`; `limit` = suma de límites; `remaining` = suma de
  `remaining`.
- `period` es `null` sin acceso o con ilimitado.
- Los cupos vienen en el orden de consumo (§6.5). Los que tienen límite 0 no
  aparecen.
- Cupo de prueba: una sola fuente `TRIAL` con el nombre del plan de prueba
  (`trial.trialPlanId` → `plan.name`).
- Cupo mensual: una fuente por cada contribución con valor > 0 de cada vertical
  con acceso. Para saber de qué plan o add-on sale cada una:
  - En `@repo/verticals`, función nueva `resolveLimitSources({ ...ResolveEffectiveSetArgs, key })`
    hermana de `resolveEffectiveLimitBreakdown`: reusa `collectFoldableSources`
    y `selectPlegableSources` y devuelve, por fuente plegada con valor > 0,
    `{ type, reference, value }` (la `reference` trae `planVersionId` o
    `addonVersionId`). No cambia el plegado ni el resultado del límite.
  - En la API, los ids se convierten a nombre con un método nuevo del modelo de
    catálogo que une `plan_version` con `plan` y devuelve `plan.name` (y el
    equivalente para add-ons).
- El mismo resolver alimenta el gate, así que el panel y el gate leen el mismo
  número.

**Panel** (`WhatsAppUsage.tsx`):

- Título según `period.kind`: "Uso de este mes" (hoy), "Uso de tu prueba", "Tu
  uso de WhatsApp".
- Línea principal: "{{count}} de {{limit}} interacciones" + fin de período:
  "este mes" / "hasta el {{date}}" (fecha con el locale de la página).
- **Desglose** (si hay más de un cupo, o si el único es de prueba):
  "Te quedan {{remaining}}: {{parts}}". `parts` se arma con `Intl.ListFormat`
  del locale (`type: 'conjunction'`), una parte por cupo con saldo > 0, en orden
  de consumo:
  - prueba: "{{n}} de la prueba de {{vertical}}" (el label de vertical que ya
    use el panel web; si no hay uno en web, se agregan las tres claves
    `account.aiAssistants.whatsapp.usage.verticals.*`);
  - mensual con una fuente: "{{n}} de {{name}}" (por ejemplo "250 de Comer y
    salir Premium");
  - mensual con varias fuentes: "{{n}} de tus planes ({{names}})", `names` con
    `Intl.ListFormat`;
  - fuente sin nombre: "{{n}} de un beneficio".
- Ejemplo del owner, con nombres reales: "Te quedan 280: 30 de la prueba de
  Alojamiento y 250 de Comer y salir Premium".
- Avisos del panel: los de hoy para el mes; "Ya usaste el 80% de tus
  interacciones de la prueba." / "Llegaste al límite de interacciones de tu
  prueba." con un link "Ver planes" para la prueba; versión neutra para `mixed`.
- Claves i18n nuevas en `account.aiAssistants.whatsapp.usage`, en es/en/pt:
  `titleTrial`, `titleMixed`, `countUntil`, `remainingBreakdown`, `partTrial`,
  `partSingleSource`, `partManySources`, `partUnnamed`, `nearLimitTrial`,
  `limitReachedTrial`, `nearLimitMixed`, `limitReachedMixed`, `seePlans`.
  `plan.name` se muestra como viene (NG-9).
- La constante del 80% del panel (`NEAR_LIMIT_RATIO`) no cambia.

### 6.9 Plan de prueba: override y lista cerrada

- `plan-publication.rejections.ts`: `TRIAL_OVERRIDE_LIMIT_KEY_BY_VERTICAL` pasa a
  `TRIAL_OVERRIDE_LIMIT_KEYS_BY_VERTICAL`, con un **array** por vertical. El
  primer elemento sigue siendo la clave de fichas (DEC-TRIAL-001). Alojamiento,
  gastronomía y experiencias suman `max_whatsapp_interactions_per_trial`. Se
  actualiza el comentario (la decisión que lo registra es la de 2026-12-06) y el
  texto de `trialLimitOutsideOverrides` ("…la cantidad de fichas y el límite de
  WhatsApp de la prueba").
- `plan-publication.validation.ts:66-78`: usa `includes` sobre el array.
- **Regla nueva de publicación** en `validatePublication`: una clave con ventana
  `trial_period` sólo se acepta en una versión de un plan con rol
  `TRIAL_PLAN_ROLE`. En cualquier otro plan, rechazo con mensaje propio
  (`trialWindowOutsideTrialPlan`: "una clave con ventana de prueba sólo va en el
  plan de prueba").
- En el issue de Linear se deja asentado que DEC-TRIAL-001 suma un segundo
  override. El doc consolidado no se edita en esta spec.

## 7. Modelo de datos y contratos

| Qué | Dónde | Carril |
|---|---|---|
| `COUNTING_WINDOWS`, `CountingWindow`, `countingWindow` en la definición | `packages/schemas/src/catalog/key-attributes.ts`, `key-row.ts`, `limit-keys.ts`, `key-enums.ts` | código |
| Columna `counting_window` + CHECK + backfill + INSERT de la clave nueva | `catalog-key.dbschema.ts` + migración `NNNN_hos2783_counting_window.sql` (de `pnpm db:generate`, editada como dice §6.3) | 1 (estructural) |
| Tabla `whatsapp_quota_consumption` + índice + CHECKs + FKs | `packages/db/src/schemas/whatsapp/whatsapp-quota-consumption.dbschema.ts` + migración de `pnpm db:generate` | 1 (estructural) |
| `WhatsappQuotaConsumptionModel` | `packages/db/src/models/whatsapp/` | código |
| Override 50 en el plan de prueba | data-migration `NNNN-hos-2783-whatsapp-trial-limit.ts` (de `pnpm db:seed:make hos-2783-whatsapp-trial-limit`) + constante en `packages/seed/src/catalog/next-version-entitlements.ts` | 3 (datos de seed) |
| `getCallCountInRange` | `packages/ai-core/src/usage/reporting/call-count-in-range.ts`, exportado en `usage/index.ts` | código |
| `resolveLimitSources` | `packages/verticals/src/effective-set/limit-sources.ts` | código |
| `remaining`, `period`, `terms` en la respuesta | `WhatsAppUsageSchema` | código |

Si las dos tablas salen en una sola migración, mejor: un solo archivo editado a
mano. Si `db:generate` las separa, el orden entre ellas no importa.

**Data-migration del override** (patrón `0202`):

- Constante `PRODUCTION_PLAN_WHATSAPP_TRIAL_LIMITS` en
  `next-version-entitlements.ts`:
  `{ vertical, slug: 'trial', limit: { key: 'max_whatsapp_interactions_per_trial', value: 50 } }`
  para `accommodation`, `venue`, `experience`. Nada para `tourist` ni `partner`.
- Inserta en **todas** las versiones de esos tres planes de prueba: el piso de
  una prueba en curso apunta a una versión vieja del plan de prueba
  (`floorTrialPlanVersionId`) y el trinquete compara contra ese piso.
- Usa el carril aditivo acotado: `set_config('hospeda.catalog_additive_grant', 'HOS-2783', true)`,
  insertar sólo si la versión no tiene la clave, resetear el setting
  (`extras/041-plan-catalog-immutability.trigger.sql`). Correr
  `scripts/check-catalog-additive-grant.ts` antes del PR.
- `meta`: `group: 'required'`, `destructive: false`, `contentOnly: true`.
- **Dual-write:** verificar con `git grep` que ningún baseline de
  `packages/seed/src/data` escribe filas de `plan_version_limit` del plan de
  prueba (hoy salen de la migración 0144). Si alguno lo hace, se edita en el
  mismo PR. `scripts/check-seed-dual-write.sh` tiene que quedar verde.
- **Orden en un entorno vivo:** `db:migrate` (crea la columna, la clave en
  `catalog_key` que la FK de `plan_version_limit.key` necesita, y la tabla de
  atribución) → `db:apply-extras` → `db:seed:migrate` (inserta el override). Es
  la dirección que el orden estándar satisface.
- Interacciones previas al deploy: no se tocan; cuentan como mensuales (§6.6).

## 8. UX

- Persona en prueba, con acceso por el piloto: escribe al bot y recibe
  respuesta hasta 50 interacciones en toda su prueba de esa vertical.
- Al llegar al 80% (la interacción 40 de 50): el aviso sale **una vez** en la
  prueba, después de la respuesta.
- Al pasarse: un solo mensaje de corte con link a los planes; después, silencio
  hasta que aparezca saldo nuevo (paga un plan, empieza otra prueba, o empieza el
  mes si tiene cupo mensual).
- Panel, prueba sola: "12 de 50 interacciones hasta el 20/12/2026" y "Te quedan
  38: 38 de la prueba de Alojamiento". Nunca "este mes" durante una prueba sola.
- Panel, mixto: "70 de 350 interacciones hasta el 31/12/2026" y "Te quedan 280:
  30 de la prueba de Alojamiento y 250 de Comer y salir Premium".
- Panel, sólo plan pago con una fuente: igual que hoy, sin desglose.
- Termina la prueba sin pagar: el conjunto efectivo pierde el acceso → aviso de
  "no está en tu plan", como hoy.
- Termina la prueba y paga Premium: cupo mensual de 300. Lo usado en la prueba
  no descuenta del mensual, aunque sea del mismo mes.
- Estado de carga, vacío y error del panel: sin cambios respecto de hoy.
- Accesibilidad: el desglose es texto en un `<p>`, sin tablas ni iconos solos;
  los avisos usan el mismo `Alert`.

## 9. Criterios de aceptación

**Historias:**

- H-1: Como dueño en prueba, quiero usar el asistente de WhatsApp durante mi
  prueba, para probarlo antes de pagar.
- H-2: Como dueño, quiero ver cuánto me queda y de dónde sale cada parte, para
  entender qué me da cada plan.
- H-3: Como dueño en prueba que llegó al tope, quiero un link a los planes, para
  seguir usándolo.
- H-4: Como owner de Hospeda, quiero que el tope de la prueba sea un dato del
  catálogo, para cambiarlo sin deploy.
- H-5: Como dev, quiero que cada clave de límite declare su ventana, para que
  nadie herede una ventana sin pensarla.

### Catálogo y guards

- AC-1: Dado el catálogo, cuando corre `key-catalog.test.ts`, entonces cada
  definición `limit` tiene `countingWindow` en `COUNTING_WINDOWS` y cada
  `entitlement` tiene `countingWindow: null`.
- AC-2: Dada una fila de 5 elementos en `limit-keys.ts`, cuando corre
  `pnpm typecheck` en `@repo/schemas`, entonces falla.
- AC-3: Dado el código y las migraciones, cuando corre G18, entonces sale 0; y
  si se borra el UPDATE de backfill, sale 1 nombrando `catalog_key`, una clave
  de límite y `counting_window`.
- AC-4: Dado un UPDATE con `WHERE "kind" = 'limit' AND "scope" = 'vertical'`
  sobre `counting_window`, cuando corre G18, entonces sale 1 con "forma que G18
  no sabe plegar".
- AC-5: Dada una base vacía, cuando corre `pnpm db:migrate`, entonces
  `select count(*) from catalog_key where kind = 'limit' and counting_window is null`
  da 0, `select counting_window from catalog_key where key = 'max_whatsapp_interactions_per_trial'`
  da `trial_period`, y existe `whatsapp_quota_consumption` con sus dos `unique`.
- AC-6: Dada la publicación de una versión de un Premium con
  `max_whatsapp_interactions_per_trial`, cuando se valida, entonces se rechaza
  con `trialWindowOutsideTrialPlan`.
- AC-7: Dada la publicación de una versión del plan de prueba de alojamiento con
  `max_accommodations` y `max_whatsapp_interactions_per_trial`, cuando se
  valida, entonces pasa; con `max_photos_per_accommodation`, se rechaza con
  `trialLimitOutsideOverrides`.
- AC-8: Dado `evaluateAiQuota` con una clave `trial_period`, cuando se llama,
  entonces lanza `UnsupportedCountingWindowError`.
- AC-9: Dada una fila de atribución con `term_kind = 'trial'` y `vertical` nulo,
  cuando se inserta, entonces Postgres la rechaza (CHECK); con
  `term_kind = 'monthly'` y una vertical, también.

### Datos

- AC-10: Dada la data-migration, cuando corre dos veces, entonces la segunda
  inserta 0 filas; cada versión de los planes de prueba de alojamiento,
  gastronomía y experiencias tiene la fila con valor 50; los planes `tourist`,
  `partner`, Básico, Pro y Premium no tienen la clave.

**Atribución, conteo y gate** (reloj fijo, `now` inyectado)

- AC-11: Prueba sola del 10/11 al 10/12, con 49 interacciones atribuidas a la
  prueba hasta el 30/11: el 2/12 la siguiente se responde y se atribuye a
  `trial:accommodation`; la que sigue recibe el corte. El 1/12 no resetea nada.
- AC-12: Igual, con la prueba extendida el 5/12 hasta el 20/12 y 50 ya usadas:
  la siguiente no se responde y **no** sale un segundo corte.
- AC-13: Prueba con `endsAt` = 10/12 00:00 y status todavía `TRIAL_ACTIVE` el
  10/12 00:05: no hay cupo de prueba y queda un `warn` con `userId` y `vertical`.
- AC-14: Prueba + suscripción Premium en alojamiento: hay sólo cupo mensual de
  300 y la interacción se atribuye a `monthly`.
- AC-15: Pruebas en alojamiento (vence 1/12) y gastronomía (vence 15/12), con 50
  ya atribuidas a alojamiento: la siguiente se atribuye a `trial:venue`.
- AC-16: Premium en gastronomía + prueba en alojamiento desde 10/12, con 100
  interacciones del 1 al 9/12 sin fila de atribución: el 10/12 el saldo total es
  50 + 200 = 250, y la siguiente se atribuye a `trial:accommodation`.
- AC-17: Prueba que terminó el 10/12 y pasó a Premium, con 30 interacciones
  atribuidas a la prueba entre el 1 y el 10/12: el 11/12 el saldo mensual es 300.
- AC-18: Interacciones grabadas antes del deploy (fila `ai_usage` sin
  atribución) cuentan en el mensual de su mes y en ningún cupo de prueba.
- AC-19: La misma interacción procesada dos veces (recuperación) deja **una**
  sola fila de atribución.
- AC-20: Con una falla simulada del insert de atribución después de grabar
  `ai_usage`: `recordInteraction` no lanza, queda un log `error` con
  `inboundId`, y la interacción cuenta en el mensual.
- AC-21: Dos atribuciones concurrentes de la misma persona, con saldo 1 en la
  prueba y saldo en el mensual: una va a la prueba y la otra al mensual. Con
  saldo total 1: las dos van al mismo cupo, que queda en `used = limit + 1` y
  `remaining = 0`.
- AC-22: Al llegar al 80% del total en una prueba sola (interacción 40 de 50)
  sale un `quota_warning_80` con el texto de prueba; la 41 no lo repite.
- AC-23: El corte en prueba incluye la URL de planes de la vertical de la prueba
  que vence antes y sale una vez por ventana de prueba.
- AC-24: Un aviso o un corte no crea fila en `ai_usage` ni en
  `whatsapp_quota_consumption`.
- AC-25: Las llamadas de IA a `getMonthlyCallCount` siguen dando el mismo número
  para los mismos datos (los tests actuales quedan verdes sin cambiar
  aserciones).

### Panel

- AC-26: Con una prueba sola, link-status trae `period.kind: 'trial_period'`,
  `period.endsAt` = `endsAt` y un solo cupo `trial:accommodation` con fuente
  `TRIAL` y `name` = nombre del plan de prueba; el panel muestra el texto de
  prueba con la fecha en el locale.
- AC-27: Con prueba en alojamiento (saldo 30) y Comer y salir Premium (saldo
  250), el panel en `es` muestra exactamente "Te quedan 280: 30 de la prueba de
  Alojamiento y 250 de Comer y salir Premium", y los cupos vienen en orden
  prueba → mensual.
- AC-28: Con Premium en dos verticales, el cupo mensual trae dos fuentes y el
  panel dice "… de tus planes (Alojamiento Premium y Comer y salir Premium)".
- AC-29: Con un solo plan pago, el panel muestra exactamente los textos de hoy y
  ningún desglose.
- AC-30: `es`, `en` y `pt` tienen todas las claves nuevas (lo chequean los
  guards de i18n).

## 10. Riesgos

- R-1: **G18 aprende una forma nueva.** Si la regla queda ancha, deja pasar
  UPDATEs que no sabe interpretar. Mitigación: sólo WHERE de una igualdad, tests
  negativos (AC-4), y mutar el parser a mano antes del PR.
- R-2: **Orden del archivo de migración.** El generador pone el CHECK donde
  quiere. Si queda antes del backfill, falla al aplicarse. Mitigación: AC-5
  sobre base vacía en CI (`packages/db/test/integration/catalog-key-fk-from-empty.test.ts`
  u otro test de integración).
- R-3: **El efecto real depende del piloto.** Mientras
  `HOSPEDA_WHATSAPP_PILOT_USER_IDS` tenga valor, sólo los listados ven el cupo de
  prueba. Hoy, sin esta spec, un listado en prueba recibe el corte de entrada.
- R-4: **Add-on USER sumado por vertical (NG-2).** Hasta que se arregle, el cupo
  mensual puede inflarse para alguien con add-on y dos verticales con título.
  Esta spec no lo empeora.
- R-5: **Sobrepaso por concurrencia.** Tolerado en 1 por mensaje concurrente
  (§6.6). Si el piloto muestra ráfagas, la salida es serializar por persona en
  la cola de entrada, que es otro issue.
- R-6: **Dos fuentes para el mensual.** El número mensual sale de `ai_usage`
  menos lo atribuido a pruebas; el ledger también guarda filas `monthly`. Quien
  cuente el mensual desde el ledger no ve lo previo al deploy. El modelo expone
  un único método por cupo para que nadie lo arme a mano.
- R-7: **Nombres de planes en castellano en en/pt** (NG-9).
- R-8: **Lock por persona.** La transacción de atribución es corta (unos pocos
  `COUNT` y un insert). No corre durante el agente.
- R-9: **Smoke de billing.** Toca el catálogo y el plan de prueba: hace falta el
  smoke de staging antes del merge (§11).

## 11. Plan de smoke (staging)

Va en la sección **staging** de `docs/billing/smoke-checklist.md`, con su
entrada de sign-off. Prerrequisitos: migraciones y data-migration aplicadas en
staging (`hops db-migrate --target=staging`, después `db:seed:migrate`), y la
cuenta de prueba agregada a `HOSPEDA_WHATSAPP_PILOT_USER_IDS` (lo setea el owner;
un cambio de env var necesita redeploy y su OK).

1. Cuenta nueva en staging; publica su primera ficha de alojamiento → prueba
   `TRIAL_ACTIVE`.
2. Vincular WhatsApp. Panel: "0 de 50 interacciones hasta el …" y "Te quedan 50:
   50 de la prueba de Alojamiento".
3. Mandar un mensaje. Verificar con `hops psql --target=staging` que hay una
   fila en `whatsapp_quota_consumption` con `term_kind = 'trial'` y
   `vertical = 'accommodation'`.
4. Para no mandar 50 mensajes a mano, no se toca el override del catálogo. Se
   insertan filas `ai_usage` + atribución `trial` para esa cuenta con
   `hops psql` hasta llegar a 39 (es una escritura: pedir OK del owner antes).
   Mandar la 40: sale un aviso del 80% con texto de prueba, una vez.
5. Llegar a 51: un solo corte con link a planes; después, silencio.
6. Extender la prueba (acción admin): sigue en silencio, sin segundo corte; el
   panel muestra la fecha nueva.
7. Con la misma cuenta, suscribir Comer y salir Premium (sandbox de
   MercadoPago). El panel muestra "Te quedan 300: 300 de Comer y salir Premium"
   (la prueba agotada no aparece como parte); el bot vuelve a responder y la
   fila nueva de atribución es `monthly`.
8. Cuenta con Premium vigente y sin prueba: el panel y el bot no cambian
   respecto de hoy.

## 12. Notas de implementación

### 12.1 Fases sugeridas

1. **Catálogo (schemas):** atributo, filas, clave nueva, enum, tests de
   catálogo. Pausa: `@repo/schemas` verde.
2. **Base y G18:** columna, CHECK, migración editada, generador, G18 + tests;
   tabla `whatsapp_quota_consumption` y su modelo; AC-5, AC-9. Pausa: guards
   verdes (`pnpm check:guards`).
3. **Contador genérico:** `getCallCountInRange`, envoltorio, afirmaciones de
   `calendar_month` en los llamadores de IA.
4. **Publicación del plan de prueba:** lista cerrada en array, regla
   `trial_period` sólo en el plan de prueba.
5. **Datos:** constante + data-migration + test (patrón de tests de 0202).
6. **WhatsApp, lógica pura:** `whatsapp-quota-terms.ts` (armar cupos, ordenar,
   saldos, elegir cupo; tests primero).
7. **WhatsApp, cableado:** resolver con los puertos nuevos (`trialWindow`,
   `consumption`, `limitSources`), `recordUsage` devolviendo el id,
   `attributeInteraction` con lock, gate con `period`, `copy.ts`.
8. **Panel + i18n:** esquema, `resolveLimitSources`, nombres de plan,
   link-status, `WhatsAppUsage.tsx`, es/en/pt, label de la clave en
   `billing.json` (los tres bloques donde hoy aparece
   `max_whatsapp_interactions_per_month`: `:481`, `:839`, `:870`).
9. **Lugares que listan claves de límite:** revisar con
   `git grep -n max_whatsapp_interactions_per_month apps packages` cada sitio
   (por ejemplo `apps/web/src/lib/billing-limit-error.ts:116`,
   `apps/web/src/lib/billing/addon-category.ts:96`) y decidir si la clave nueva
   va ahí. Un `Record` sobre todas las claves falla en typecheck si falta.
10. **Smoke y cierre.**

### 12.2 Plan de tests (AAA, reloj fijo)

| Archivo | Qué cubre | Casos trampa |
|---|---|---|
| `packages/schemas/test/catalog/key-catalog.test.ts` | AC-1, ventana obligatoria, entitlement nulo | entitlement con ventana; límite sin ventana |
| `scripts/__tests__/check-catalog-sql.test.ts` | AC-3, AC-4 | WHERE compuesto; UPDATE sin WHERE; entitlement con columna no nula |
| `packages/ai-core/test/usage/reporting/call-count-in-range.test.ts` | rango semiabierto; `from >= to` lanza | fila justo en `to` no cuenta; fila justo en `from` sí |
| `packages/service-core/test/.../plan-publication.validation.test.ts` | AC-6, AC-7 | clave de prueba en Premium; en el plan de prueba de `tourist` |
| `apps/api/test/utils/listing-access/ai-quota-gate.test.ts` | AC-8, AC-25 | todas las claves de `AI_LIMIT_KEY_BY_FEATURE` son `calendar_month` |
| `apps/api/test/whatsapp/gate/whatsapp-quota-terms.test.ts` (puro) | §6.5 completo | extensión a mitad de prueba; prueba terminada con status viejo; prueba + pago en la misma vertical; fin de mes dentro de la prueba; dos pruebas con distinto `endsAt` y con empate; pago + prueba; saldo pasado se corta en 0; ilimitado absorbe |
| `packages/db/test/integration/whatsapp-quota-consumption.test.ts` | AC-9, AC-18, AC-19, AC-21, conteos del modelo | `ai_usage` sin atribución cuenta como mensual; atribución `trial` resta del mensual; dos atribuciones concurrentes con `Promise.all` (lock real) |
| `apps/api/test/whatsapp/gate/whatsapp-quota-resolver.trial.test.ts` | arma los cupos desde puertos falsos | clave presente sin `TRIAL_ACTIVE` → `warn` y sin cupo |
| `apps/api/test/whatsapp/gate/whatsapp-assistant-gate.test.ts` | AC-11, AC-12, AC-22, AC-23, AC-24 | corte que no se repite tras la extensión; aviso que vuelve a salir cuando cambia `period.from` |
| `apps/api/test/whatsapp/agent/conversation-handler.test.ts` | AC-20, atribución tras la respuesta | falla del insert de atribución no lanza |
| `packages/seed/test/data-migrations/NNNN-hos-2783-whatsapp-trial-limit.test.ts` | AC-10 | segunda corrida inserta 0 |
| `packages/verticals/test/effective-set/limit-sources.test.ts` | fuentes por plegado | prueba descartada por suscripción no aparece; add-on aparece con su id |
| test de `WhatsAppUsage` (web) | AC-26 a AC-29 | `mixed` con fecha; fuente sin nombre; una sola fuente paga sin desglose |

Cada guard nuevo se verifica con una mutación a mano (romper el predicado, ver
rojo, volver), y se exige que la cantidad de tests corridos sea mayor que 0. No
correr suites completas de paquete en local: correr los archivos tocados y dejar
el resto al CI. El test de integración usa la base de integración de la API; si
otra sesión la está usando, los deadlocks no son del código.

### 12.3 Relación con HOS-2185

- T-051 y T-052 quedan cubiertas por esta spec (fases 1, 5, 6, 7, 8). Al cerrar
  HOS-2783, marcarlas hechas por HOS-2783 en el `state.json` de HOS-2185, con el
  número de PR.
- La pregunta abierta de T-051 ("¿el plan de prueba da el acceso?") queda
  respondida: ya lo da, por derivación del Premium (§5.3).
- La frase de HOS-2185 §6.7 "qué ventana usa `max_whatsapp_interactions_per_month`
  se decide en HOS-2783" queda respondida: `calendar_month`.
- El "overlap sum" de T-052 queda reemplazado por la atribución exacta (§6.5,
  §6.6).

## 13. Decisiones pendientes del owner

Ninguna. Las tres que había (valor, combinación de ventanas y link en el corte)
quedaron decididas el 2026-12-06 y están en §6.1.

## 14. Linear

Seguimiento canónico: HOS-2783. Relacionados: HOS-2185 (consume T-051/T-052),
HOS-1352 (DEC-TRIAL-001), issue aparte del add-on `USER` (NG-2, a crear).
