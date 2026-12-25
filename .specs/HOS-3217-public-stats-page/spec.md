---
title: Página pública de estadísticas para ventas ("un Umami para clientes no técnicos")
linear: HOS-3217
statusSource: linear
created: 2026-12-24
type: feature
areas:
  - db
  - api
  - web
  - admin
  - content
blockedBy:
  - HOS-3216  # permiso ANALYTICS_TRACKING_MODE_MANAGE + modo de medición vigente (getTrackingModeState)
phases:
  - id: F1
    name: Página pública con snapshot diario, rangos preestablecidos, admin de visibilidad
  - id: F2
    name: Modo detallado con enlace personal por cliente (consulta en vivo)
    linear: HOS-3225
smokeGates:
  # Umami real (3.5.0), el caché de Cloudflare sobre la página y el endpoint, el
  # cron en horario real, el PDF y el enlace personal solo se ejercen de verdad
  # en staging. Una pasada por fase.
  - status-needs-smoke-staging
---

# Página pública de estadísticas para ventas

> **Bloqueada por HOS-3216.** Usa su permiso nuevo `ANALYTICS_TRACKING_MODE_MANAGE` y
> `PlatformSettingsService.getTrackingModeState()` (HOS-3216, T-0 y T-2). La medición T-1 y el
> esquema de DB no dependen de HOS-3216 y pueden avanzar antes.

## 1. Summary

Una página **no listada** (`noindex,nofollow`, fuera del sitemap, sin enlaces desde el sitio,
es/en/pt, sin sesión) que el equipo comercial manda a clientes potenciales. Concepto: **"un
Umami para clientes no técnicos"**. Replica las vistas de Umami (contadores generales, series de
tiempo, páginas y destinos, canales de referencia, países, provincias, dispositivos) con
rótulos y explicaciones en lenguaje llano, y se queda con lo que le importa a un cliente
potencial. Suma eventos propios de la base de datos (consultas enviadas a dueños, clics de
WhatsApp y teléfono, reseñas) y los rankings de destinos y categorías.

Tiene **dos modos** en la misma URL:

- **Público (Fase 1):** datos de un **snapshot diario** precalculado por un cron, por vertical
  y por rango preestablecido (ayer, 7 días, 30 días, este mes, mes pasado, 12 meses, este año).
  El servidor aplica la configuración del admin (qué métricas, mínimos, redondeo) y **nunca**
  consulta Umami en vivo ni envía lo oculto.
- **Detallado (Fase 2):** quien abre `#acceso=<token>` (fragmento), un enlace personal con vencimiento que el
  admin genera y puede revocar, ve **valores exactos, todas las métricas, desgloses extra y un
  rango de fechas libre**, consultado en vivo a Umami y a la DB del lado servidor, con
  `Cache-Control: private, no-store`.

El PDF sale del navegador (`window.print()`), sin dependencias nuevas. La página usa una
cáscara mínima de Hospeda (logo, pie liviano), no la navegación del sitio.

## 2. Problem

Cuando se le muestra Hospeda a un potencial cliente la pregunta es "¿cuánta gente lo ve y qué
hace?". Hoy no hay forma de responderla con datos sin exponer el panel de Umami, que además no
es presentable a alguien no técnico. Necesitamos una vista controlada por el dueño, estable (no
cambia entre dos aperturas del mismo día), barata (no golpea Umami por visita), segura (no filtra
lo que se decidió ocultar) y con un modo más profundo para clientes con los que ya hay
conversación, entregado por un enlace que se puede vencer y revocar.

## 3. Goals

- G-1 Tabla de snapshots por día, alcance (todo y cada vertical) y **rango**, con el modo de
  medición de HOS-3216 vigente ese día.
- G-2 Cron diario que lo escribe; si Umami falla se conserva el snapshot anterior y se loguea.
- G-3 Configuración en `platform_settings` (`analytics.publicStats`): mostrar/ocultar por
  métrica, "ocultar bajo el mínimo" con mínimo editable por métrica y "redondear valores", con
  vista previa en el admin.
- G-4 Endpoint público cacheado que devuelve el snapshot de un rango, **ya filtrado y redondeado
  en el servidor**, con todos los alcances.
- G-5 Página es/en/pt con selector de rango y de vertical, ambos del lado cliente sobre una
  respuesta cacheada, sin re-renderizar el SSR ni romper el caché de Cloudflare.
- G-6 Cáscara mínima de Hospeda (logo y pie liviano), `noindex,nofollow`, session-blind,
  `Referrer-Policy: no-referrer`.
- G-7 CTA "Ver el panel completo" que lleva a hablar con el equipo.
- G-8 PDF por impresión, A4, con fecha de corte, sin navegación.
- G-9 Estado vacío cuando no hay snapshot (no ceros).
- G-10 El gráfico marca el salto de modo `consent` a `all`.
- G-11 (F2) Enlaces personales: generación, listado, revocación y registro de aperturas en el
  admin; modo detallado por token con rango libre y consulta en vivo.

## 4. Non-goals

- NG-1 Consultar Umami en vivo desde el modo público (el modo detallado sí, y solo con token
  válido).
- NG-2 Datos por ficha, por dueño o por persona. Solo agregados de plataforma.
- NG-3 Dependencias nuevas (PDF del lado servidor, librerías de gráficos).
- NG-4 Enlazar la página desde el sitio, el sitemap, `llms.txt` o cualquier índice.
- NG-5 Cambiar el modo de medición (HOS-3216) o la forma de medir.
- NG-6 Un token en la página pública: el modo público es "no listado" y nada más (decisión del
  dueño). El token existe solo para el modo detallado.
- NG-7 Un formulario propio de captura de datos del cliente potencial (ver 6.10 y OQ-1).
- NG-8 Cuentas de usuario para clientes: el enlace personal es lo único que los identifica.
- NG-9 Precios u otros valores comerciales (guard `check:commercial-values`).

## 4.1 Decisiones del dueño

2026-12-23

- D-1 Página no listada, `noindex,nofollow`, fuera del sitemap, sin enlaces, es/en/pt, sin
  sesión.
- D-2 Datos de un snapshot diario; **nunca** Umami en vivo desde la página pública. Si Umami
  falla se conserva el snapshot anterior y se loguea.
- D-3 El conteo de la DB excluye `deleted_at` y lo no publicado.
- D-4 Control en `platform_settings`: mostrar/ocultar por métrica, mínimos, redondeo y vista
  previa. El endpoint público filtra y redondea en el servidor.
- D-5 Filtro por vertical sin re-render SSR. PDF por `window.print()`. Estado vacío sin ceros.

2026-12-24

- D-6 Permiso de las pantallas de admin de esta spec: el **nuevo**
  `ANALYTICS_TRACKING_MODE_MANAGE` (HOS-3216, D-1).
- D-7 **Redondeo a dos cifras significativas, hacia abajo; los valores menores a 100 no se
  tocan** (6.5).
- D-8 Ruta `/[lang]/estadisticas/`. La privacidad del enlace público es solo "no listado"
  (`noindex`, fuera del sitemap, sin enlaces); sin token en la página pública.
- D-9 **Fichas publicadas = lo que hoy se ve en la web** (`PUBLISHED` con cobertura vigente por
  plan, prueba o cortesía). Una ficha suspendida por falta de pago no cuenta. Se reutiliza el
  predicado real de las lecturas públicas (5 y 6.6), no se inventa uno.
- D-10 Concepto "un Umami para clientes no técnicos": espejo de las vistas de Umami con rótulos y
  explicaciones llanas, solo lo que importa a un cliente potencial, más eventos propios de la DB.
- D-11 **Rangos preestablecidos precalculados por el cron**, por alcance: ayer (reemplaza a
  "hoy", ver 6.3), 7 días, 30 días, este mes, mes pasado, 12 meses, este año. Los visitantes únicos
  no son aditivos, así que cada rango se pide directo a Umami para su ventana, no se suma de
  filas diarias. Selector de rango en la página como el desplegable de Umami.
- D-12 Cáscara mínima de Hospeda: logo/encabezado de marca y pie liviano, no la navegación
  completa; sigue `noindex` y session-blind.
- D-13 CTA "Ver el panel completo": formulario corto (nombre, negocio, WhatsApp) o enlace de
  WhatsApp al equipo. Antes de proponer algo nuevo, revisar si se puede reutilizar uno existente.
- D-14 **Modo detallado por enlace personal generado desde el admin**: vencimiento (30 días por
  defecto), revocable; la misma página con `#acceso=<token>` pasa a valores exactos, sin ocultar
  por mínimo, sin redondeo, todas las métricas, desgloses extra y **rango libre (calendario)**.
  Consulta Umami **en vivo** del lado servidor (solo con token válido), respuestas
  `Cache-Control: private, no-store`, nunca cacheadas en el borde, más lecturas en vivo de la DB.
  Se registra el acceso (primera y última apertura, cantidad), visible en el admin.
  **Decisión 2026-12-24: el token viaja en el fragmento (`#acceso=`), no en query, para que no
  llegue a logs de servidor/CDN** (el fragmento nunca se envía al servidor ni en un Referer). La
  query `?acceso=` NO se acepta.

## 5. Current baseline

**Umami (solo lectura desde la API):**

- `apps/api/src/lib/umami-stats-client.ts` implementa `TrafficStatsClientPort` **por entidad**:
  cada request lleva `tag=<entityId>` o `pf_entity_id=eq.<id>` y valida el UUID
  (`assertEntityId`), porque una consulta sin filtro devuelve el total del sitio. No sirve tal
  cual para métricas de sitio; se reutiliza su plomería (`request`, timeout 3 s
  `UMAMI_STATS_TIMEOUT_MS`, `UmamiStatsError`, bearer que no se loguea) en un cliente hermano.
- Env existentes: `HOSPEDA_UMAMI_URL`, `HOSPEDA_UMAMI_WEBSITE_ID_WEB`, `HOSPEDA_UMAMI_API_KEY`
  (`apps/api/src/utils/env-schema.ts`, ~637-643). **No se agrega ninguna variable de entorno.**
  El guard `apps/api/test/guards/no-umami-write-credential.guard.test.ts` prohíbe escribir en
  Umami (solo `GET`).
- Sintaxis de filtros Umami 3.5.0 ya usada: `eq.<valor>` (`pf_entity_id=eq.<id>`;
  `apps/api/src/services/qr-campaign-umami.ts`: `utmCampaign=eq.<campaña>`). El operador
  "contiene" (`c.`) no está medido.
- Hallazgos previos: `.specs/HOS-2119-posthog-to-umami/docs/umami-spike-findings.md` (Umami omite
  el tráfico directo de `metrics`; sin filtro responde el total del sitio).

**Base de datos:**

- Contacto: los clics de WhatsApp y teléfono **sí están en la DB**: `entity_interactions`
  (`packages/db/src/schemas/entity-interaction/entity_interaction.dbschema.ts`), `kind` en
  `EntityInteractionKindEnum` (`PHONE_CLICK`, `WHATSAPP_CLICK`, `MAP_CLICK`, `WEBSITE_CLICK`,
  `INSTAGRAM_CLICK`, `TICKET_CLICK`...; `packages/schemas/src/enums/entity-interaction-kind.enum.ts`).
  Captura del lado servidor, sin pasar por el consentimiento. Retención en vivo de 120 días
  (`ENTITY_VIEWS_RETENTION_DAYS`; purga en `apps/api/src/cron/jobs/entity-views-purge.job.ts`,
  03:30 hora de Buenos Aires) y resumen mensual permanente en
  `entity_interaction_monthly_rollups`. Lectores existentes:
  `packages/service-core/src/services/entityInteraction/entityInteraction.service.ts`,
  `listingEngagement.service.ts`, `providerContact.service.ts`.
- Vistas: `entity_views` + `entity_view_monthly_rollups`
  (`packages/db/src/schemas/entity-view/`), con `entity_type` (`DESTINATION`, `ACCOMMODATION`,
  `VENUE`, `EXPERIENCE`, ... en `EntityTypeEnum`). Alimenta "destinos más vistos" **sin Umami** y
  sin depender del consentimiento.
- Consultas a dueños: `conversations`
  (`packages/db/src/schemas/conversation/conversations.dbschema.ts`) con `accommodation_id` /
  `venue_id` / `experience_id`, `status` (`ConversationStatusEnum`; el invitado anónimo arranca en
  `PENDING_VERIFICATION`), `deleted_at`.
- Fichas: `accommodations`, `venues`, `experiences` comparten `listingPublicationColumns()`
  (`packages/db/src/schemas/listing/listing-publication-columns.ts`), `publication_status`
  (`PublicationStatusEnum`) y `deleted_at`.
- Reseñas: `accommodation_reviews`, `venue_reviews`, `experience_reviews` con `moderation_state`
  (`ModerationStatusEnum.APPROVED`) y `deleted_at`.
- `platform_settings`: `key varchar(128)`, `value jsonb`, `updated_at` sin zona
  (`packages/db/src/schemas/platform/platform-settings.dbschema.ts`).
- Día de mercado: `MARKET_TIMEZONE = 'America/Argentina/Buenos_Aires'`
  (`packages/utils/src/local-day.ts`). Última migración: `0324_eminent_tomas.sql`.

**Predicado real de "visible en la web"** (base de D-9):

- Las lecturas públicas de las tres verticales usan `publication_status = 'PUBLISHED'` y
  `deleted_at IS NULL`: `AccommodationModel.countByFilters({ publishedOnly: true })`
  (`packages/db/src/models/accommodation/accommodation.model.ts`, ~438-460),
  `VenueModel.findPublicFilterOptions` (`.../venue/venue.model.ts`, ~300) y
  `ExperienceModel.findPublicFilterOptions` (`.../experience/experience.model.ts`, ~275-290);
  `AccommodationService._isPubliclyVisible` documenta que `PUBLISHED` es el único estado que otra
  cuenta ve (`packages/service-core/src/services/accommodation/accommodation.service.ts`, ~970).
- **La cobertura (plan, prueba o cortesía) ya está dentro de ese estado.** Cuando una cuenta pierde
  la cobertura, `recalculateCoverage` baja sus fichas de `PUBLISHED` a `UNPUBLISHED_BY_BILLING`
  (`packages/verticals/src/publication/coverage-recalculation.ts`, ~70-100), disparado por el
  listener de avisos de cobertura y por el cron diario `listing-coverage-reconciler`
  (`apps/api/src/cron/jobs/listing-coverage-reconciler.job.ts`). Por eso el predicado de D-9 es
  `PUBLISHED AND deleted_at IS NULL`, sin una unión extra contra billing; el desfase posible es el
  de ese reconciliador (ver R-8).

**Cron:** registro en `apps/api/src/cron/registry.ts` (importa de `jobs/index.ts`) y lista
autoritativa en `apps/api/src/cron/schedules.manifest.ts`; `apps/api/test/cron/schedules-manifest.test.ts`
falla si falta un lado. Job modelo `session-recording-retention.job.ts`. Docs en
`apps/api/docs/cron-system.md` (~967). Banda de mantenimiento 03:00-04:00 hora de Buenos Aires.

**API:** ya existe `GET /api/v1/public/stats` (`apps/api/src/routes/stats/public/get-platform-stats.ts`,
contadores del home); esta spec usa paths distintos. Ruta modelo con caché 30 s:
`apps/api/src/routes/platform-settings/public/session-recording.ts` (montada en
`apps/api/src/routes/index.ts:491`). Precedente de lecturas ligadas a un token: las conversaciones
de invitado usan `privateNoStoreMiddleware`
(`apps/api/src/middlewares/private-no-store.ts`, HOS-2779: "ningún intermediario ni el caché de la
API guarda una copia, o la respuesta sobreviviría a la revocación o el vencimiento del token") en
`apps/api/src/routes/conversations/public/index.ts`. Precedente de token con hash en reposo y
respuesta uniforme: `apps/api/src/services/partner-application/partner-link-claim.service.ts`
(SHA-256 + `timingSafeEqual` + un único 404) y
`packages/db/src/schemas/vertical/receipt-access-token.dbschema.ts` (+
`apps/api/src/services/payment-receipt/receipt-token-read.ts`). Contrato de errores:
`apps/api/docs/error-contract.md` (auth 401, permiso 403, forma 400, existencia 404, reglas de
negocio 409/422; "un recurso ajeno responde 404, no 403"). CORS por defecto permite
`Content-Type,Authorization,...` (`apps/api/src/utils/env-config-helpers.ts`, ~107-142).
Formularios públicos con honeypot `_hp` + límite por IP:
`apps/api/src/routes/alliance/public/create-lead.ts`,
`apps/api/src/routes/partner-application/public/submit.ts`.

**Web:**

- Precedente de página comercial no listada: `apps/web/src/pages/[lang]/presentacion/index.astro`
  (`StandaloneLayout`, `noindex` + `nofollow`, `SITEMAP_EXCLUDED_PATHS` en
  `apps/web/src/lib/seo-config.ts` ~25, `applyCacheHeaders` con `cacheClass: 'static'`). Esas
  páginas son **solo español** (HOS-3172, `apps/web/src/lib/presentacion/spanish-only.ts`);
  la de estadísticas es es/en/pt, así que **no** va bajo `/presentacion/`.
- Cáscara de marca existente: `apps/web/src/components/presentacion/PresentationBrandBar.astro`
  (logo + wordmark) y `PresentationFooter.astro` (pie con eslogan fijo en español) usan
  `presentacion.css`; no se reutilizan tal cual porque están acoplados al CSS y a la copia en
  español de las presentaciones (6.10).
- `StandaloneLayout.astro` no tiene cabecera, pie, banner de cookies ni navegación, e incluye
  `UmamiScript` sin opción de apagarlo. `SEOHead.astro` tiene `noindex`, `nofollow` y
  `translatedLocales`.
- `Referrer-Policy: no-referrer` por página: `apps/web/src/pages/[lang]/avisos/baja/index.astro`
  (~32) y `.../avisos/reactivar/index.astro` (~30) lo fijan con
  `Astro.response.headers.set(...)`, y `apps/web/src/lib/security-headers.ts` (~86) lo respeta
  (`keepNoReferrer`).
- Precedente de credencial en la URL que no debe llegar a analítica:
  `stripReceiptToken` en `apps/web/src/lib/analytics/umami-pageview.ts` (~183, HOS-2765) y
  `apps/web/src/lib/observability/sentry-privacy.ts` (`urlQueryParams: { allow: [] }` +
  `stripQueryAndFragment`).
- WhatsApp del equipo: `packages/config/src/brand-contact.ts` (`BRAND_PHONE_DISPLAY`,
  `buildBrandWhatsAppUrl`), usado desde `apps/web/src/lib/constants.ts`.
- Verticales y prefijos públicos reales: `VerticalEnum` = `accommodation | venue | experience |
  tourist | partner` (`packages/schemas/src/enums/vertical.enum.ts`). Páginas públicas en
  `apps/web/src/pages/[lang]/alojamientos/` (accommodation), `.../comer-y-salir/` (venue:
  gastronomía y vida nocturna) y `.../experiencias/` (experience). El segmento es el mismo en los
  tres idiomas. `tourist` y `partner` no son verticales de listados con tráfico propio y quedan
  fuera del filtro.
- Regla session-blind: `scripts/check-web-cache-contract.ts` +
  `scripts/web-source-contracts/rules-cache-session.ts` (toda página de `src/pages` lo es por
  defecto). Por eso los datos se piden desde una isla en el navegador.
- i18n web: namespaces en `packages/i18n/src/config.shared.ts` (ejemplo `presentations`),
  tipos por `packages/i18n/scripts/generate-types.ts`.

**Admin:** `apps/admin/src/hooks/use-platform-setting.ts`; card modelo
`apps/admin/src/features/session-recording/components/SessionRecordingCard.tsx`; navegación en
`apps/admin/src/config/ia/sidebars.ts` (~801) y `apps/admin/src/lib/menu.ts` (~223). Formularios:
TanStack Form + Zod de `@repo/schemas`; Tailwind v4.

## 6. Proposed design

### 6.1 Fases

- **F1, página pública:** T-1 a T-13 (sección 12). Entrega la página, el cron, la configuración y
  la vista previa. Es útil y desplegable sola.
- **F2, modo detallado:** T-14 a T-20. Enlaces personales, endpoints por token, consulta en vivo,
  calendario y desgloses extra. Es la parte con más superficie de seguridad; va en su propia
  tanda de PRs y su propio smoke. **Decisión del dueño (2026-12-24):** F2 se sigue en el issue
  hijo **HOS-3225**, para que F1 se pueda mergear y cerrar su smoke sin esperar. La spec es una
  sola (esta).

### 6.2 Medición previa en Umami 3.5.0 (T-1, con fallback)

Produce `.specs/HOS-3217-public-stats-page/docs/umami-measurements.md`, medido contra el Umami
de staging con la key de solo lectura:

1. **Visitantes únicos por vertical.** ¿`GET /api/websites/:id/stats?path=c./alojamientos/...`
   acepta "contiene" y devuelve `visitors` filtrado? Comparar con el total y con la suma exacta
   por path. Medir si el filtro cuenta `/presentacion/alojamientos/` (comparten prefijo).
2. **Fallback si `c.` no existe o no es confiable:** por vertical se muestran **páginas vistas**
   (suma de las filas de `metrics?type=path` que cumplen `^/(es|en|pt)/<prefijo>/`, paginando) y
   **no** visitantes únicos; estos quedan solo en el alcance "todo". El tipo de métricas ya
   contempla `visitors` ausente por vertical.
3. Tipos de `metrics` y su formato: `country`, `region` (¿ISO 3166-2 tipo `AR-E`?), `city`,
   `device`, `browser`, `os`, `referrer`, `channel` (si no existe, el canal se clasifica en código
   desde `referrer`), `path`.
4. Series: `pageviews?unit=hour|day|month&timezone=America/Argentina/Buenos_Aires` (forma de `x`
   y de las dos series, visitantes y páginas, por unidad).
5. Tráfico directo (Umami lo omite de `metrics`): cómo derivarlo (`visits` menos la suma de
   referrers) y que sea coherente.
6. Costo: cuántas requests y cuánto tarda el barrido completo de 28 combinaciones alcance x rango
   (6.6), límites de paginación de `metrics`, y si Umami aguanta la concurrencia elegida.

El resultado fija los campos de cada alcance; el resto de las tareas no cambia de forma.

### 6.3 Rangos preestablecidos

Todos relativos a `snapshotDate`, que es el **último día completo** en hora de mercado (la fecha
de la corrida menos un día). La zona es `America/Argentina/Buenos_Aires` para Umami y la DB.

| Clave | Ventana (cerrada, días de mercado) | Granularidad de la serie |
|---|---|---|
| `yesterday` | `snapshotDate` | hora (24 puntos) |
| `last7d` | `snapshotDate - 6 ... snapshotDate` | día |
| `last30d` | `snapshotDate - 29 ... snapshotDate` | día |
| `thisMonth` | día 1 del mes de `snapshotDate` ... `snapshotDate` | día |
| `lastMonth` | mes calendario anterior al de `snapshotDate` | día |
| `last12m` | `snapshotDate - 1 año + 1 día ... snapshotDate` | mes |
| `thisYear` | 1 de enero del año de `snapshotDate` ... `snapshotDate` | mes |

**"Hoy" se reemplaza por "ayer" (decisión de esta spec):** un snapshot que se escribe una vez por
la madrugada no tiene datos de "hoy" (sería un número casi vacío y cambiaría durante el día sin
que la página lo sepa). "Ayer" es el último día completo y coincide con la fecha de corte que
muestra la página. Efecto de la definición relativa: el día 1 de un mes, `thisMonth` y `lastMonth`
no se pisan (`snapshotDate` es el último día del mes anterior, que es su "este mes"), y ninguna
ventana queda vacía. La respuesta lleva `from` y `to` de cada rango para que la UI los muestre.

Los visitantes únicos **no son aditivos**: cada combinación alcance x rango se pide directo a
Umami con su propia ventana; nunca se suma de filas diarias. Las métricas de la DB sí se calculan
con la misma ventana. Para rangos más largos que la retención en vivo (120 días) los clics de
contacto y las vistas usan los resúmenes mensuales, con la ventana alineada a meses completos y
marcada `granularity: 'month'` en la respuesta (R-5). Los meses enteros salen
del resumen; un mes que la ventana toca solo en parte (el mes en curso, sobre todo) se cuenta desde
las filas en vivo recortadas a la ventana, y ya purgadas no aporta nada (HOS-3231).

### 6.4 Modelo de datos

**Tabla `public_stats_snapshots`**
(`packages/db/src/schemas/platform/public-stats-snapshot.dbschema.ts`, exportada desde
`.../platform/index.ts`; plural y `snake_case` como los vecinos de telemetría; sin soft delete,
es historia inmutable). **Una fila por `snapshot_date` x `scope` x `range`:**

| Columna | Tipo | Notas |
|---|---|---|
| `id` | `uuid` PK | `defaultRandom()` |
| `snapshot_date` | `date` | Último día completo en hora de mercado (la "fecha de corte"). |
| `scope` | enum `public_stats_scope_enum` | `all`, `accommodation`, `venue`, `experience` |
| `range_key` | enum `public_stats_range_enum` | los siete de 6.3 |
| `range_from`, `range_to` | `date` | ventana real calculada |
| `tracking_mode` | `varchar(16)` | `consent` o `all` al correr (HOS-3216) |
| `tracking_mode_since` | `timestamptz` null | desde cuándo rige ese modo |
| `tracking_mode_history` | `jsonb` | `[{ mode, since }]`, **arrastrado** del snapshot anterior y ampliado cuando el modo cambia, así no depende de conservar filas viejas |
| `metrics` | `jsonb` | forma cruda validada con `PublicStatsSnapshotMetricsSchema` (6.7) |
| `generated_at` | `timestamptz` | `defaultNow()` |

`UNIQUE (snapshot_date, scope, range_key)` (el job es idempotente: reescribir el día hace upsert)
e índice `(range_key, scope, snapshot_date DESC)`.

**Tamaño:** 4 alcances x 7 rangos = **28 filas por día**. Cada `metrics` ronda 6-10 KB (series de
24, 31 o 12 puntos x 2, más ~8 desgloses de hasta 10 filas), o sea unos 250 KB por día en bruto.
Solo se lee el último snapshot y el historial de modos viaja en cada fila, así que el job **purga
al final** las filas con más de 35 días (`PUBLIC_STATS_SNAPSHOT_RETENTION_DAYS = 35`, margen para
un cron que no corrió): ~1.000 filas, menos de 10 MB. Sin la purga serían ~10.000 filas y ~90 MB
por año; se descarta guardar historia que nada lee.

Migraciones: **carril 1** (`pnpm db:generate` + `pnpm db:migrate`: dos enums, la tabla, índices; en
F2, otra para los enlaces). Sin carril 2 (sin triggers ni CHECK) y sin carril 3 (**sin datos de
seed; el dual-write no aplica** a esta spec, el del permiso es de HOS-3216). El guard de drift
exige esquema TS y migración en el mismo PR.

**Tabla `public_stats_access_links` (F2, ver 6.12).**

**Clave `analytics.publicStats`** en `platform_settings` (sin migración):

```ts
PublicStatsConfigValueSchema = z.object({
  metrics: z.record(PublicStatMetricKeySchema, z.object({
    visible: z.boolean(),
    minimum: z.number().int().nonnegative()   // 0 = sin mínimo
  })),
  hideBelowMinimum: z.boolean(),
  roundValues: z.boolean()
})
```

Fila ausente o inválida: **nada visible** (fail-closed). La config **solo** afecta al modo
público; el modo detallado ignora visibilidad, mínimos y redondeo (D-14).

### 6.5 Política de visibilidad y redondeo (una función pura, en el servidor)

`applyPublicStatsPolicy({ snapshot, config })` en
`packages/service-core/src/services/publicStats/public-stats-policy.ts`. Reglas:

1. Una métrica con `visible = false` **no existe** en el resultado (clave ausente).
2. Con `hideBelowMinimum`, si el "valor de cabecera" de una métrica (el número, la suma de la
   serie, o la suma de las filas) es menor que su `minimum`, la métrica se oculta entera; y toda
   fila con `value < minimum` se descarta. Regla única: **ningún valor menor al mínimo de su
   métrica aparece**.
3. Una métrica que se queda sin filas se oculta (nunca una tabla vacía).
4. **Redondeo (D-7), con `roundValues`:** cada valor entero `v` (número, fila, punto de serie)
   conserva sus **dos primeras cifras significativas** y el resto pasa a cero, **hacia abajo**.
   Los valores menores a 100 quedan exactos. Ejemplos: 2.347 pasa a 2.300; 187 pasa a 180; 12.345
   pasa a 12.000; 1.999 pasa a 1.900; 100 queda 100; 99 queda 99; 0 queda 0. Se calcula con
   aritmética entera sobre la cantidad de dígitos (`step = 10^(digitos - 2)`, `floor(v / step) *
   step`), **no** con `log10` en punto flotante (1.000 daría 2,9999...). La respuesta marca
   `approximate: true` solo cuando el valor redondeado difiere del exacto; la web lo muestra como
   "+2.300". `sharePct` se calcula **antes** de redondear, sobre los totales exactos. El valor
   exacto no sale del servidor.
5. `seasonality` solo se emite si hay al menos 12 meses cerrados con datos; si no, se oculta.
6. El mismo resultado sirve al endpoint público y a la vista previa del admin: una sola
   implementación (Single Source of Truth).

### 6.6 Servicio, lecturas y job

- `PublicStatsService` en `packages/service-core/src/services/publicStats/` (lecturas, composición
  del snapshot, `getLatestPublicView({ range })`, política) y `PublicStatsSnapshotModel` en
  `packages/db/src/models/`.
- Lecturas de la DB, por alcance y ventana (todas excluyen `deleted_at` y lo no publicado):
  - `publishedListings` (stock **actual**, igual en todos los rangos): `COUNT` con el predicado de
    D-9, reutilizando los modelos de las lecturas públicas (`AccommodationModel.countByFilters({
    publishedOnly: true })`; un `count` equivalente en `VenueModel` y `ExperienceModel` con
    `and(isNull(deletedAt), eq(publicationStatus, PUBLISHED))`, **sin** inventar un predicado
    nuevo). Un test de contrato recorre una base de prueba con una ficha en cada estado
    (`DRAFT`, `PUBLISHED`, `UNPUBLISHED_BY_BILLING`, `ARCHIVED`, `MODERATED`, `PURGED`, borrada) y
    afirma que solo cuenta la `PUBLISHED` viva.
  - `inquiries`: `conversations` creadas en la ventana, con `deleted_at IS NULL`, la FK de la
    vertical no nula y `status <> 'PENDING_VERIFICATION'` (consulta realmente enviada al dueño),
    más su serie.
  - `contactClicks`: `PHONE_CLICK` y `WHATSAPP_CLICK` en la ventana, informados por tipo y total.
    Se reutiliza el lector de `entityInteraction.service.ts` (y, si no expone la ventana, se
    extiende ahí; no se reescribe la lógica de rollup), sin doble conteo en el borde entre filas
    en vivo y resumen mensual.
  - `publishedReviews`: reseñas `APPROVED` y `deleted_at IS NULL` creadas en la ventana, de las
    tres tablas.
  - `topDestinations` y `topCategories`: vistas (`entity_views` + resumen mensual) por
    `entity_type = 'DESTINATION'` y por tipo de ficha en la ventana, sobre destinos y fichas
    publicados. El detalle de columnas de tipo se fija al implementar leyendo cada esquema.
- Lecturas de Umami (solo `GET`, cliente hermano de `umami-stats-client.ts`, tests con `fetchImpl`
  inyectado): por cada combinación alcance x rango, `stats` (visitantes, páginas, visitas), la
  serie (`pageviews`), y los desgloses `country`, `region`, `device`, canal y `path`. Reintento de
  hasta 2 veces por request con espera corta y **concurrencia acotada (4)** para no cargar el
  Umami propio.
- **Regla de fallo (D-2):** si cualquier lectura de Umami sigue fallando tras los reintentos, el
  job **no escribe ninguna fila ese día** (las 28 se escriben en una sola transacción, todo o
  nada), deja el último snapshot como vigente, loguea la causa y termina con `success: false`
  (rojo en el admin de crons). Falla de la DB propaga.
- Job `apps/api/src/cron/jobs/public-stats-snapshot.job.ts`, nombre `public-stats-snapshot`,
  schedule `50 2 * * *` (02:50 hora de Buenos Aires, **antes** de la purga de interacciones de las
  03:30 que borra filas en vivo tras resumirlas), `timeoutMs: 600_000` (28 combinaciones x ~9
  requests, ~250 en total; a 4 en paralelo y ~1 s cada una son 1-2 minutos, con margen), categoría
  `system`. `dryRun` calcula y loguea sin escribir. Imports perezosos como los jobs hermanos. Al
  terminar con éxito purga las filas con más de 35 días. Registro: `jobs/index.ts`, `registry.ts`,
  `schedules.manifest.ts` (displayName en español) y fila en `apps/api/docs/cron-system.md`.
- Umami sin configurar (falta alguna de las tres env): loguea el motivo y no escribe; fuera de
  producción termina `success: true` con `processed: 0`, en producción `success: false` (mismo
  criterio que `session-recording-retention`).
- `tracking_mode` y `tracking_mode_since` salen de `getTrackingModeState()` (HOS-3216).

### 6.7 Contratos (`@repo/schemas`, `packages/schemas/src/entities/publicStats/`)

- `PUBLIC_STAT_METRIC_KEYS` (lista cerrada, eje de la config y del admin): `visitors`,
  `pageviews`, `countries`, `regions`, `devices`, `channels`, `seasonality`, `publishedListings`,
  `inquiries`, `contactClicks`, `publishedReviews`, `topDestinations`, `topCategories`.
  `visitors` y `pageviews` llevan además su serie.
- `PUBLIC_STATS_RANGES` (los siete de 6.3), `PublicStatsRangeSchema`, `PublicStatsScopeSchema`.
- `PublicStatsSnapshotMetricsSchema` (forma **cruda** del job): por clave un **número**
  (`{ value }`), una **serie** (`{ points: [{ t, value }] }`) o **filas** (`{ rows: [{ key, value
  }] }`, tope 10, de mayor a menor). `visitors` puede faltar por vertical (fallback de 6.2).
- `PublicStatsPublicResponseSchema` (`.strict()`, lo que sale al público):
  `{ snapshotDate, generatedAt, range: { key, from, to }, trackingModeHistory, scopes: { <scope>:
  { <metricKey>?: <forma pública> } } }`. La forma pública lleva `value` y `approximate`; las filas
  añaden `sharePct` (entero). **Nunca** lleva `minimum`, `visible`, la config ni exactos con
  redondeo activo.
- `PublicStatsDetailResponseSchema` (F2): la forma exacta, con las métricas extra de 6.12.
- Sin snapshot: `{ snapshotDate: null, scopes: {} }` con 200 (no 404: la página distingue vacío
  de error).

### 6.8 API

Públicas (`createPublicRoute`, sin auth, `customRateLimit` 100/min, modelo `session-recording.ts`):

- `GET /api/v1/public/stats-snapshot?range=<clave>` (`range` por defecto `last30d`; un valor
  fuera de `PUBLIC_STATS_RANGES` responde 400). Devuelve **todos los alcances** del rango ya
  filtrados y redondeados. **Decisión de payload:** una respuesta **por rango** (siete URLs
  cacheables) y no una sola con los siete: cada rango ronda 30-40 KB en bruto (4 alcances x
  8-10 KB) y los siete juntos pasarían los 250 KB, que la primera carga no necesita. Cambiar de
  vertical no pide nada (ya están los cuatro alcances en la respuesta); cambiar de rango pide la
  respuesta de ese rango, que el borde ya tiene cacheada. `Cache-Control: public, max-age=30,
  s-maxage=30` puesto solo tras una lectura exitosa; fuera de `PUBLIC_CACHE_ENDPOINTS`. El filtro
  se aplica **en cada respuesta con la config vigente**, así que ocultar algo en el admin lo saca
  del público en ≤ 60 s. Sin snapshot: 200 con `snapshotDate: null`. Error de DB: 500 estándar
  (nunca un 4xx para un fallo interno).
- Archivos: `apps/api/src/routes/public-stats/public/index.ts`, montaje en
  `apps/api/src/routes/index.ts` junto a `public/session-recording`.

Admin (`createAdminRoute`, permiso `ANALYTICS_TRACKING_MODE_MANAGE`, gate en el servicio; 401/403
según el contrato):

- `GET /api/v1/admin/public-stats/latest?range=` (crudo, exacto) y
  `POST /api/v1/admin/public-stats/preview` (body `{ config, range }`, devuelve la respuesta
  pública calculada con esa config sin guardarla; misma `applyPublicStatsPolicy`).
- La config se lee y escribe por las rutas genéricas existentes
  `GET|PATCH /api/v1/admin/platform-settings/analytics.publicStats` (la clave se agrega al enum,
  a la unión discriminada, a `UpsertInputSchema` y a los mapas de permiso del servicio con el
  permiso nuevo). Valor guardado completo, sin merge parcial.
- F2 agrega las rutas de enlaces (6.12).

### 6.9 Admin (F1)

- Ruta `apps/admin/src/routes/_authed/platform/public-stats/index.tsx`, entrada de menú en
  `apps/admin/src/config/ia/sidebars.ts` y `apps/admin/src/lib/menu.ts` junto a "Críticos", solo
  con el permiso.
- Feature `apps/admin/src/features/public-stats/`: **TanStack Form + Zod** (`safeParse` en el
  handler, sin `zodResolver`): tabla de métricas (switch "mostrar", mínimo entero, con el valor
  crudo actual al lado para elegir mínimos con números reales), switch "ocultar métricas bajo el
  mínimo", switch "redondear valores", selector de rango para la vista previa, botón "Vista
  previa" y panel de vista previa, botón "Guardar" con confirmación (el estado visible es el que la
  API confirmó). Muestra la fecha del último snapshot y avisa si pasaron más de 2 días sin uno.
- Tailwind + shadcn. i18n en `packages/i18n/src/locales/{es,en,pt}/admin-pages.json`.

### 6.10 Web (F1)

- Página `apps/web/src/pages/[lang]/estadisticas/index.astro` (D-8):
  - `StandaloneLayout` con una **cáscara mínima propia**: `StatsBrandBar.astro` (logo y wordmark,
    mismo asset `@/assets/images/logo.webp` que `PresentationBrandBar`) y `StatsFooter.astro`
    (pie liviano con el eslogan **traducido** por i18n y la dirección del sitio), ambos con CSS
    Module en `apps/web/src/components/stats/`, sin acoplarse a `presentacion.css`. Sin navegación,
    sin banner de cookies, sin cabecera ni pie del sitio.
  - `SEOHead` con `noindex={true}` y `nofollow={true}`, `translatedLocales` es/en/pt.
    `Astro.response.headers.set('Referrer-Policy', 'no-referrer')` (como `avisos/baja`) y
    `<meta name="referrer" content="no-referrer">`. `applyCacheHeaders` con `cacheClass:
    'static'`: el HTML es idéntico para todos y **no contiene datos**; sin lectura de sesión ni
    llamadas a la API en el frontmatter.
  - **Sin Umami en esta página:** `StandaloneLayout` gana una prop `analytics` (default `true`,
    sin cambio para las demás páginas) y la de estadísticas la pasa en `false`. Es lo que garantiza
    que ni el pageview, ni los eventos, ni el `referrer` lleven el token (6.12); una página
    comercial para un tercero tampoco debe ensuciar los números que ella misma muestra. La
    decisión se toma por página, estática, así que sigue session-blind.
  - `/estadisticas/` entra en `SITEMAP_EXCLUDED_PATHS`; se verifica que no esté en
    `static-sitemap-pages.ts`, `llms` ni `robots`. **Sin** `Disallow` en `robots.txt` (el crawler
    tiene que poder leer el `noindex`). Nada del sitio la enlaza (guard estático).
- Isla `apps/web/src/components/stats/PublicStatsDashboard.client.tsx` (React, `client:load`,
  `PublicStatsDashboard.module.css`, sin Tailwind):
  - Pide `GET /api/v1/public/stats-snapshot?range=<rango>` (`credentials: 'omit'`). **Selector de
    rango** como el desplegable de Umami (los siete; defecto "últimos 30 días") y **filtro de
    vertical** (todo, alojamientos, gastronomía y vida nocturna, experiencias). El vertical es
    estado local: cambiarlo no pide nada; cambiar el rango pide la respuesta de ese rango (cacheada
    en el borde). Ni uno ni otro re-renderizan el SSR ni alteran el `Cache-Control` de la página.
    Ambos se reflejan en `?rango=` y `?vertical=` con `history.replaceState` para poder compartir
    el enlace; el SSR ignora los parámetros.
  - **Lenguaje llano:** cada tarjeta lleva un título corto y una línea que explica qué mide
    ("Personas distintas que visitaron Hospeda", "Páginas que se abrieron en total", "De dónde
    llegan las visitas", "Cuántas veces tocaron para escribir por WhatsApp"). Los rótulos técnicos
    de Umami (`referrer`, `bounce`, `visits`) no aparecen. Textos en `public-stats` (i18n, es/en/
    pt).
  - Qué muestra (el espejo de Umami, recortado a lo que importa a un cliente): personas y páginas
    vistas con su tendencia, estacionalidad (solo en `last12m`/`thisYear` y con ≥ 12 meses),
    canales de llegada, países, provincias, dispositivos; de la DB: fichas publicadas, consultas
    enviadas, toques de contacto (WhatsApp y teléfono), reseñas publicadas, destinos y categorías
    más vistos. Navegadores, sistemas operativos, páginas individuales y ciudades quedan para el
    modo detallado.
  - Gráficos en SVG a mano (líneas y barras, sin librería). Marca con una línea y una nota el mes
    en que entró `all` (`trackingModeHistory`): "a partir de acá se mide a todos los visitantes; la
    comparación con meses anteriores no es directa". Formato con `Intl.NumberFormat(locale)`;
    `approximate` se muestra "+2.300". Países con `Intl.DisplayNames(locale, { type: 'region' })`;
    provincias con una tabla ISO 3166-2 a nombre en `packages/schemas` (es/en/pt) según el formato
    medido en T-1.
  - Estado vacío: sin snapshot o sin ninguna métrica visible, "Todavía no hay estadísticas para
    mostrar" (nunca ceros ni gráficos vacíos). Error de red: mensaje con reintento.
- **CTA "Ver el panel completo" (D-13): enlace de WhatsApp al equipo, sin formulario ni backend
  nuevo.** Se revisó la alternativa: el formulario público existente más cercano es el de
  alianzas (`POST /api/v1/public/alliance/leads`, `apps/api/src/routes/alliance/public/create-lead.ts`),
  que exige email y un `kind` cerrado (`sponsor | editor | service_provider`) y dispara su flujo de
  aprobación en el admin; no sirve para "quiero ver el panel" sin torcer su modelo. Reutilizar el
  número de la marca (`buildBrandWhatsAppUrl`, `packages/config/src/brand-contact.ts`) con un
  texto precargado traducido ("Hola, vi las estadísticas de Hospeda y quiero ver el panel
  completo") cumple la decisión sin guardar datos personales y sin superficie de spam nueva. Se
  abre con `rel="noopener noreferrer"`. Si el dueño prefiere capturar nombre y negocio, ver OQ-1.
- **PDF (decisión):** botón "Descargar PDF" que llama a `window.print()` y una hoja `@media print`
  en el CSS Module: `@page { size: A4; margin: 12mm }`, oculta botones, selectores y CTA, fondo
  claro, `break-inside: avoid` en tarjetas. **Imprime el rango seleccionado y los cuatro
  alcances, uno por sección** (todo, alojamientos, gastronomía y vida nocturna, experiencias),
  porque la respuesta de un rango ya trae los cuatro alcances (cero requests extra) y un PDF para
  ventas debe mostrar el panorama completo, no solo el vertical que quedó elegido en pantalla.
  Lleva la **fecha de corte** (`snapshotDate`), el rango con sus fechas y la fecha de generación.
  En modo detallado (F2) imprime **el alcance y rango seleccionados** (cada alcance extra es una
  consulta en vivo a Umami; no se dispara una por cada vertical al imprimir).
- i18n: namespace `public-stats` en `packages/i18n/src/locales/{es,en,pt}/public-stats.json`,
  registrado en `packages/i18n/src/config.shared.ts`, tipos regenerados.

### 6.11 Documentación

Guía corta en `docs/guides/` (cómo se genera, qué decide el admin, qué hacer si falta el snapshot,
cómo se emiten y revocan enlaces) y la fila del job en `apps/api/docs/cron-system.md`.

### 6.12 Modo detallado por enlace personal (F2, D-14)

**Tabla `public_stats_access_links`** (`.../platform/public-stats-access-link.dbschema.ts`):

| Columna | Notas |
|---|---|
| `id` | `uuid` PK |
| `token_hash` | `char(64)` único: SHA-256 hex del token. El token **no se guarda**. |
| `token_hint` | últimos 4 caracteres del token, solo para reconocer el enlace en el listado |
| `label` | nombre del cliente o negocio, texto libre (obligatorio) |
| `created_by` | FK a `users`, quien lo generó |
| `created_at`, `expires_at` | vencimiento por defecto 30 días; el admin elige 7, 30, 90 o 180 |
| `revoked_at`, `revoked_by` | nulos mientras esté vigente |
| `first_opened_at`, `last_opened_at`, `open_count` | registro de acceso |

Índices: único sobre `token_hash`; `(expires_at)`. Migración de carril 1 propia en F2.

**Token:** 32 bytes de CSPRNG en base64url (43 caracteres), prefijo `hst_`. Se muestra **una sola
vez**, al crear (consecuencia directa de guardar solo el hash: "copiar enlace" existe en el diálogo
de creación; después el listado muestra etiqueta, `token_hint`, vencimiento y estado, y si se
perdió se revoca y se genera otro). Hash con un helper genérico (no el de `partner-claim-secret`,
que es del dominio de partners) siguiendo el patrón de
`partner-link-claim.service.ts`.

**Endpoints públicos por token** (`createPublicRoute`, `skipAuth`, router envuelto con
`privateNoStoreMiddleware` → `Cache-Control: private, no-store`; fuera de `PUBLIC_CACHE_ENDPOINTS`;
`customRateLimit` 20/min por IP; el token viaja en el **body de un POST**, nunca en la URL de la
API ni en cabeceras que el CORS o la capa de auth reinterpreten):

- `POST /api/v1/public/stats-access/session` body `{ token }`: valida y registra la apertura.
  Registra a lo sumo una apertura cada 10 minutos por enlace (`UPDATE ... WHERE last_opened_at IS
  NULL OR last_opened_at < now() - interval '10 minutes'`), para que recargar o cambiar de rango no
  infle `open_count`. Devuelve `{ label, expiresAt }`.
- `POST /api/v1/public/stats-access/query` body `{ token, scope, from, to }` (`from`/`to`
  `YYYY-MM-DD` en hora de mercado, `from <= to`, máximo 366 días, `to <=` hoy): valida el token y
  devuelve `PublicStatsDetailResponseSchema` calculado **en vivo** (Umami + DB), sin config de
  visibilidad, sin mínimos, sin redondeo. No cuenta aperturas. Un caché **en memoria del proceso**
  de 60 s por `(scope, from, to)` (el resultado es el mismo para cualquier token válido) y un
  semáforo de concurrencia protegen a Umami; nunca hay caché de borde.
- **Contrato de errores** (orden de `error-contract.md`): forma inválida del body o de las fechas
  → **400** `VALIDATION_ERROR`; token **inexistente, vencido o revocado** → **404** `NOT_FOUND`
  con **el mismo cuerpo y la misma latencia aproximada** en los tres casos (siempre se calcula el
  hash y se hace una lectura; el motivo solo va al log, nunca a la respuesta), de modo que nadie
  puede averiguar si un token existió; límite → 429; Umami caído con token válido → 503
  `SERVICE_UNAVAILABLE`. Nunca un 403 ni un 401.
- Un token válido solo abre estos endpoints: no da sesión, ni permisos, ni acceso a nada más.

**Métricas del modo detallado** (todas exactas y sin ocultar): las trece del modo público más
visitas, rebote opcional si Umami lo da, **páginas individuales más vistas, navegadores, sistemas
operativos, ciudades**, clics de contacto por tipo (`MAP_CLICK`, `WEBSITE_CLICK`, `INSTAGRAM_CLICK`,
etc.), consultas por día, y fichas publicadas por tipo. Rango **libre** con un calendario de rango
(el desplegable de presets sigue disponible; elegir un preset en detallado también consulta en
vivo). Para ventanas que cruzan la retención en vivo de 120 días las métricas de contacto y vistas
bajan a granularidad mensual y la respuesta lo marca (R-5).

**Admin (F2):** pantalla `apps/admin/src/routes/_authed/platform/public-stats/links.tsx` (con
pestaña o ítem de menú junto a la config): crear (etiqueta + vencimiento; el diálogo muestra el
enlace completo `.../estadisticas/#acceso=<token>` con "Copiar"), listar (etiqueta, `token_hint`,
creado por, estado vigente/vencido/revocado, vencimiento, primera y última apertura, cantidad) y
revocar (confirmación; efecto inmediato). Rutas
`GET|POST /api/v1/admin/public-stats/links` y `POST /api/v1/admin/public-stats/links/{id}/revoke`,
mismo permiso nuevo; un enlace de otro id responde 404. TanStack Form + Zod, Tailwind.

**Web (F2):** el enlace es `/{lang}/estadisticas/#acceso=<token>`. Un script `is:inline` síncrono
en el `<head>` lee `location.hash`, deja el token en un global de un solo uso y **borra el
fragmento con `history.replaceState`** antes que cualquier otra cosa; la isla lo toma de ahí (o,
si el script no corrió, lee y borra el hash ella misma como primera acción). El token **no se
guarda en ningún storage**: recargar la pestaña pide el enlace de nuevo. Llama a `.../session`; si
responde 404 (también si un `query` responde 404 con la sesión abierta) muestra el modo público
con un aviso neutro ("este enlace ya no está disponible"), sin distinguir el motivo y sin
reintentar. Con sesión válida muestra el modo detallado: marca "Vista detallada para <label>", el
calendario, las métricas
extra, y oculta la CTA de venta. El SSR y su HTML siguen idénticos para todos.

**Fuga del token (defensas combinadas):** (1) la página no carga Umami (6.10), así que no hay
pageview ni eventos con la URL ni `referrer`; (2) el fragmento no viaja al servidor y `history.replaceState` lo quita
enseguida; (3) `Referrer-Policy: no-referrer`; (4) `sentry-privacy.ts` descarta query y
fragmento de eventos, breadcrumbs y spans, no hay replay en esta página, y un test lo fija; (5) el token no se loguea en la API (los logs de acceso registran la
ruta, no el body); (6) al ir en el fragmento no queda en los logs de acceso del borde ni del origen (R-9).

## 7. Data model / contracts

- DB (F1): `public_stats_snapshots` + enums `public_stats_scope_enum` y `public_stats_range_enum`;
  clave `analytics.publicStats` (sin migración). DB (F2): `public_stats_access_links`.
- **Sin variables de entorno nuevas.** Si T-1 mostrara que hace falta una, se registra en
  `packages/config` y se avisa al dueño para Coolify según la regla del repo.
- Permiso: `ANALYTICS_TRACKING_MODE_MANAGE` (alta en HOS-3216 T-0, dual-write allá). Esta spec no
  agrega permisos.
- Schemas nuevos en `@repo/schemas`: claves de métricas, alcances, rangos, forma cruda, config,
  forma pública y detallada, provincias, entradas y salidas de los enlaces.
- Endpoints nuevos: público `GET /api/v1/public/stats-snapshot`; admin `GET .../latest`, `POST
  .../preview`; F2: público `POST /api/v1/public/stats-access/{session,query}` y admin de enlaces.
- Cron nuevo: `public-stats-snapshot`.
- Guard `check:commercial-values`: la página no muestra ni lee precios; i18n sin montos.
- Sin seed ni dual-write en esta spec.

## 8. UX / UI behavior

- Visitante (cliente potencial): abre el enlace, ve el tablero de "todo" en los últimos 30 días,
  cambia el rango o el vertical, descarga un PDF A4, y con "Ver el panel completo" abre WhatsApp con
  el equipo.
- Cliente con enlace personal (F2): ve la vista detallada con su nombre, con calendario libre, sin
  datos ocultos ni redondeados.
- Dueño en el admin: ajusta qué se muestra y ve la vista previa por rango; emite, copia y revoca
  enlaces personales y ve cuándo se abrieron.
- Una línea metodológica en el pie: "las visitas se miden con Umami, una herramienta propia;
  desde <mes> se mide a todos los visitantes".

## 9. Acceptance criteria

F1:

- AC-1 Given una corrida con Umami sano, then existen 28 filas (4 alcances x 7 rangos) para
  `snapshot_date` = ayer en hora de mercado, cada una con `range_from`/`range_to`, `tracking_mode`,
  `tracking_mode_since` e `tracking_mode_history`; y una segunda corrida el mismo día hace upsert
  sin duplicar.
- AC-2 Given Umami caído o con timeout tras los reintentos, then no se escribe ninguna fila, el
  último snapshot sigue vigente, hay un log con la causa y la corrida queda `success: false`.
- AC-3 Given que los visitantes únicos de `last30d` no son la suma de los de 30 días sueltos,
  then el snapshot guarda el valor pedido directo a Umami para esa ventana.
- AC-4 Given fichas, conversaciones y reseñas con `deleted_at` o no publicadas, then no entran en
  ningún conteo; y given una ficha `UNPUBLISHED_BY_BILLING`, `ARCHIVED`, `MODERATED`, `PURGED` o
  `DRAFT`, then no cuenta en `publishedListings`; solo la `PUBLISHED` viva (D-9).
- AC-5 Given contactos que mezclan filas en vivo y resúmenes mensuales, then un mes no se cuenta
  dos veces.
- AC-6 Given una métrica con `visible = false`, when `GET /api/v1/public/stats-snapshot`, then
  esa clave no aparece en ningún alcance de ningún rango.
- AC-7 Given `hideBelowMinimum` con mínimo 100, una métrica de 80 no aparece, una fila de 60 se
  descarta y ningún valor menor al mínimo aparece.
- AC-8 Given `roundValues = true`, then 2.347 sale 2.300, 187 sale 180, 12.345 sale 12.000, 99 sale
  99 (exacto, sin `approximate`), y ningún valor exacto distinto del redondeado sale en el cuerpo
  JSON (se inspecciona el cuerpo completo); con `false` salen exactos.
- AC-9 Given la config ausente o inválida, then la respuesta no trae métricas y la página muestra
  el estado vacío.
- AC-10 Given que el admin oculta una métrica, then desaparece del público en ≤ 60 s.
- AC-11 Given que no existe ningún snapshot, then el endpoint responde 200 con `snapshotDate: null`
  y la página muestra "todavía no hay estadísticas", sin ceros ni gráficos.
- AC-12 Given un `range` inválido, then 400 `VALIDATION_ERROR`.
- AC-13 Given es, en y pt, then textos, números, países y provincias salen en el idioma de la URL
  y la respuesta SSR es la misma para todos los visitantes.
- AC-14 Given la página, then lleva `<meta name="robots" content="noindex,nofollow">`, la respuesta
  lleva `Referrer-Policy: no-referrer`, la ruta no está en ningún sitemap ni en `llms.txt`, ninguna
  página, layout, menú ni pie de `apps/web/src` la enlaza, y no carga el tracker de Umami.
- AC-15 Given el cambio de vertical, then no hay navegación ni request; y given el cambio de rango,
  then hay una sola request a la respuesta de ese rango y el DOM SSR no se reemplaza ni varía el
  `Cache-Control` de la página.
- AC-16 Given el cambio de modo `consent` a `all` entre snapshots, then el gráfico marca ese mes
  con la línea y la nota.
- AC-17 Given "Descargar PDF", then `window.print()` produce una vista A4 sin botones, selectores
  ni CTA, con fecha de corte, el rango con sus fechas y los cuatro alcances, sin cortar tarjetas.
- AC-18 Given la cáscara, then hay logo y pie liviano con el eslogan traducido, sin la navegación
  del sitio.
- AC-19 Given "Ver el panel completo", then abre el WhatsApp del equipo con el texto precargado
  en el idioma de la página y no se envía ni guarda ningún dato.
- AC-20 Given T-1 mostró que el filtro de visitantes únicos por vertical no es fiable, then los
  alcances por vertical muestran páginas vistas y no visitantes únicos.
- AC-21 Given el admin con `ANALYTICS_TRACKING_MODE_MANAGE`, then ve la tabla con valores crudos y
  la vista previa coincide con lo que el endpoint público devolvería con esa config; sin el permiso
  (incluido quien solo tiene `ANALYTICS_SESSION_RECORDING_MANAGE`), la ruta y el menú no existen y
  la API responde 403.
- AC-22 Given que el día 1 de un mes corre el cron, then `thisMonth` y `lastMonth` no son iguales y
  ninguna ventana queda vacía.

F2:

- AC-23 Given que el admin crea un enlace, then se muestra el enlace completo una sola vez, la DB
  guarda solo el hash SHA-256 y los últimos 4 caracteres, y no hay forma de recuperar el token
  después.
- AC-24 Given un token vigente, when `POST .../session`, then 200 con `{ label, expiresAt }`,
  `Cache-Control: private, no-store`, y `first_opened_at`, `last_opened_at` y `open_count` se
  actualizan, con a lo sumo una apertura contada cada 10 minutos.
- AC-25 Given un token inexistente, vencido o revocado, then ambos endpoints responden 404
  `NOT_FOUND` con el **mismo cuerpo** (prueba que compara los tres cuerpos) y sin indicar el
  motivo; y given un body mal formado, 400.
- AC-26 Given que el admin revoca un enlace, then la siguiente request con ese token responde 404
  de inmediato (sin caché de borde ni de API entre medio).
- AC-27 Given un token válido y un rango libre (`from`, `to`), then `POST .../query` devuelve
  valores **exactos**, sin ocultar por mínimo ni redondear, con todas las métricas y los desgloses
  extra, calculados en vivo, con `Cache-Control: private, no-store`; un rango de más de 366 días o
  con `to` futuro responde 400.
- AC-28 Given la página con `#acceso=<token>`, then el HTML SSR es idéntico al de la página sin
  token, el fragmento desaparece de la URL antes de cualquier request, ningún request a Umami lleva el
  token ni la URL con el token, y los eventos de Sentry no lo contienen.
- AC-29 Given un token válido y Umami caído, then 503 `SERVICE_UNAVAILABLE` sin cuerpo que revele
  detalles internos.
- AC-30 Given el listado del admin, then muestra etiqueta, `token_hint`, creado por, estado,
  vencimiento, primera y última apertura y cantidad; y un enlace de otro id responde 404.
- AC-31 Given más de 20 requests por minuto desde una IP a los endpoints de acceso, then 429.

## 10. Risks

- R-1 **Fuga de lo oculto (público).** Un valor oculto o exacto en el JSON. Mitigación: filtro y
  redondeo en el servidor con una sola función pura, tests que inspeccionan el cuerpo completo y
  un test de mutación sobre `applyPublicStatsPolicy`.
- R-2 **Números que cambian de significado.** El salto `consent` a `all` (HOS-3216) rompe la
  comparación mes contra mes; se marca y se avisa. En `consent` los números subestiman el tráfico.
- R-3 **Contaminación del filtro por vertical** por `/presentacion/<vertical>/`; T-1 lo mide.
- R-4 **Costo del barrido.** 28 combinaciones x ~9 requests a Umami cada madrugada y, en F2,
  consultas en vivo a pedido. Mitigación: concurrencia acotada, reintentos, caché de 60 s y semáforo
  en F2, timeout del job de 10 minutos; T-1 mide el costo real. Un día en el que algo falla deja el
  snapshot del día anterior (la página dice la fecha de corte).
- R-5 **Datos de la DB más allá de la retención en vivo (120 días):** contactos y vistas se leen
  de los resúmenes mensuales, con granularidad de mes; la respuesta lo marca y la UI lo explica.
  El job corre antes de la purga de las 03:30.
- R-6 Estacionalidad con poca historia (Umami es reciente y `consent` reduce los números): se oculta
  hasta tener 12 meses cerrados.
- R-7 Un cliente comparte su enlace personal. Mitigación: vencimiento, revocación y registro de
  aperturas; la falta de identidad más allá del token es una decisión del dueño (NG-8).
- R-8 **Desfase de cobertura (D-9).** Una ficha de una cuenta que perdió la cobertura sigue
  `PUBLISHED` hasta que corre el recálculo (listener de avisos o `listing-coverage-reconciler`
  diario); el conteo hereda ese desfase, que es el mismo que ve cualquier visitante de la web.
- R-9 **El token en la URL** iría a los logs de acceso del borde y del origen si viajara en la
  query. Decisión 2026-12-24: viaja en el fragmento (`#acceso=`), que nunca se envía al servidor,
  y se quita de la barra con `replaceState` antes de cualquier request. Queda el historial del
  navegador de quien pegó el enlace y lo que haga con él; lo acotan el vencimiento corto, la
  revocación y que el token no da acceso a nada más.
- R-10 Cloudflare puede cachear la página y el endpoint más de lo esperado; el endpoint usa 30+30 s
  y las respuestas con token `no-store`; se verifica en el smoke.
- R-11 Impresión: `window.print()` depende del navegador; se verifica en Chrome y Safari.
- R-12 Si el CORS o la capa de auth de la API trataran distinto un POST público con body JSON, los
  endpoints de acceso fallarían en el navegador; el body va en JSON (`Content-Type` ya permitido) y
  se cubre con el smoke.

## 11. Tests and guards

F1, nuevos:

- `packages/schemas/test/entities/publicStats/*.test.ts`: forma cruda, forma pública `.strict()`,
  config (fail-closed ante inválido), rangos, tabla de provincias completa.
- `packages/service-core/test/services/publicStats/public-stats-policy.test.ts`: reglas de 6.5 con
  casos trampa (mínimo igual al valor, serie con un punto bajo el mínimo, redondeo de 0, 9, 99, 100,
  187, 999, 1.000, 1.999, 2.347, 12.345, 99.999), y un test que serializa la respuesta y afirma que
  ningún exacto redondeado está en el texto.
- `packages/service-core/test/services/publicStats/public-stats.service.test.ts` y
  `public-stats-ranges.test.ts`: ventanas de 6.3 (incluido el día 1 del mes, 29 de febrero, cambio
  de año), conteos con y sin `deleted_at`, `PENDING_VERIFICATION`, contrato de `publishedListings`
  por estado (D-9), sin doble conteo en `contactClicks`, composición del snapshot, falla de Umami =
  nada escrito.
- `packages/db/test/integration/public-stats-snapshot.model.integration.test.ts`: upsert idempotente
  por `(snapshot_date, scope, range_key)`, "último por rango y alcance", purga de 35 días.
- `apps/api/test/lib/umami-site-stats-client.test.ts` (cliente hermano, `fetchImpl` inyectado, la key
  no aparece en errores) con el guard `no-umami-write-credential` verde (solo `GET`).
- `apps/api/test/cron/public-stats-snapshot.job.test.ts` (modelo:
  `session-recording-retention.job.test.ts`): dry run, Umami no configurado, falla, éxito, purga.
- `apps/api/test/routes/public-stats-snapshot.test.ts` (modelo:
  `platform-settings-session-recording.test.ts`): 200 con y sin snapshot, `range` inválido, header
  exacto, fuera de `PUBLIC_CACHE_ENDPOINTS`, 500 sin header `public`, AC-6 a AC-10.
- `apps/api/test/routes/admin-public-stats.test.ts`: permiso nuevo (y que el de la grabadora no
  alcanza), `latest` crudo, `preview` idéntico al público.
- `apps/web/test/components/stats/PublicStatsDashboard.test.tsx`: vacío, error, filtro de vertical
  sin request, cambio de rango con una request, formato "+2.300", marca del salto de modo, CTA de
  WhatsApp, es/en/pt, hoja de impresión (clases presentes).
- `apps/web/test/pages/estadisticas-unlisted.test.ts` (guard estático): `noindex,nofollow`,
  `Referrer-Policy`, ruta en `SITEMAP_EXCLUDED_PATHS`, ningún archivo de `apps/web/src` contiene el
  path salvo la propia página, la página no llama a la API en el frontmatter y **no incluye
  `UmamiScript`** (la prop `analytics={false}` de `StandaloneLayout` y su default `true` para el
  resto, con test de no regresión).
- `packages/i18n/test/public-stats-locales.test.ts`: claves en es/en/pt, sin montos.
- Admin: `apps/admin/src/features/public-stats/__tests__/*.test.tsx` (formulario, validación,
  vista previa, permiso).

F2, nuevos:

- `packages/service-core/test/services/publicStats/access-link.service.test.ts`: generación (43
  caracteres, prefijo, hash en reposo, nunca el token), validación, vencimiento, revocación,
  apertura contada a lo sumo cada 10 minutos.
- `apps/api/test/routes/public-stats-access.test.ts`: AC-24 a AC-31, **los tres 404 son
  idénticos** (cuerpo y claves), `private, no-store`, 400 de forma, 429, 503, el caché en memoria no
  mezcla alcances, y un test estático de que el router está envuelto en `privateNoStoreMiddleware`
  y fuera de las listas de caché.
- `apps/api/test/routes/admin-public-stats-links.test.ts`: crear (token mostrado una vez),
  listar, revocar, permiso, 404 de id ajeno.
- Guards de fuga del token en la web: `apps/web/test/pages/estadisticas-token-leak.test.ts`
  (el script del head y la isla borran `#acceso` de la URL antes del primer request; ni `fetch` ni
  el `Referrer` lo llevan), y casos en el test de `sentry-privacy.ts` con `?acceso=` y `#acceso=`
  en `request.url`, breadcrumbs y spans.
- `apps/web/test/components/stats/PublicStatsDashboard.detail.test.tsx`: 404 de sesión muestra el
  público con aviso neutro sin distinguir motivo; calendario; métricas extra; CTA oculta.

Modificados:

- `apps/api/test/cron/schedules-manifest.test.ts` (se sincroniza solo; debe quedar verde).
- `packages/schemas/test/entities/platformSettings/platform-settings.schema.test.ts`: clave
  `analytics.publicStats`.
- `scripts/__tests__/check-web-cache-contract.test.ts` y el guard session-blind: la página nueva
  debe pasar sin exención.
- El test del sitemap que enumera `SITEMAP_EXCLUDED_PATHS` (`apps/web/test/lib/seo/*`).
- Tests de `StandaloneLayout` / páginas que lo usan: la prop `analytics` no cambia a las demás.

## 12. Implementation plan

Atómico: cada tarea es un commit o un PR chico. Fase 1 se puede mergear y smokear sola.

Fase 1 (página pública):

1. **T-1 Medición en Umami 3.5.0** (sin código de producción): `docs/umami-measurements.md` con los
   seis puntos de 6.2 y la decisión (filtro `c.` o fallback). Bloquea solo el diseño de los
   alcances por vertical.
2. **T-2 Schemas** (`@repo/schemas`): métricas, alcances, rangos, forma cruda, config, forma
   pública, provincias, clave `analytics.publicStats` en `platform-settings.schema.ts`.
3. **T-3 Política pura y redondeo** `applyPublicStatsPolicy` + tests (cuerpo JSON, casos de
   redondeo).
4. **T-4 Rangos**: función pura de ventanas de 6.3 (`resolvePublicStatsRanges`) + tests de
   calendario.
5. **T-5 DB**: esquema, enums, índices, modelo, migración (`pnpm db:generate`, `pnpm db:migrate`),
   purga de 35 días, test de integración.
6. **T-6 Cliente de Umami de sitio** + mapeo a la forma cruda + tests (independiente de T-5).
7. **T-7 Servicio de lecturas de la DB**: `publishedListings` con el predicado de D-9 (modelos
   públicos), `inquiries`, `contactClicks`, `publishedReviews`, `topDestinations`, `topCategories` +
   tests (incluido el contrato por estado de ficha).
8. **T-8 Composición del snapshot y job** `public-stats-snapshot` + registro, manifest, docs de cron,
   tests. Depende de HOS-3216 T-2.
9. **T-9 API**: endpoint público `stats-snapshot`, admin `latest` y `preview`, permisos de la clave
   en `PlatformSettingsService` con el permiso nuevo, tests.
10. **T-10 Admin (F1)**: ruta, menú, formulario (TanStack Form), vista previa por rango, i18n, tests.
11. **T-11 Web: cáscara y página**: namespace i18n, `StatsBrandBar`/`StatsFooter`, prop `analytics`
    en `StandaloneLayout`, página con cabeceras, exclusión de sitemap, guard de "no listada".
12. **T-12 Web: isla**: selector de rango y de vertical, tarjetas en lenguaje llano, gráficos SVG,
    marca del salto de modo, estado vacío, CTA de WhatsApp, hoja de impresión y PDF, tests.
13. **T-13 Documentación y smoke F1** (`status-needs-smoke-staging`): correr el job desde el admin
    de crons, comprobar las 28 filas, abrir es/en/pt, cambiar rango y vertical, ocultar una métrica
    (≤ 60 s), activar redondeo, imprimir (Chrome y Safari), revisar cabeceras y caché de
    Cloudflare, cortar Umami (key inválida) y ver que se conserva el snapshot.

Fase 2 (modo detallado), propuesta como issue hijo o tanda propia de PRs:

14. **T-14 DB y servicio de enlaces**: tabla, migración, generación y hash del token, validación,
    revocación, conteo de aperturas + tests.
15. **T-15 API admin de enlaces** (crear, listar, revocar) + tests.
16. **T-16 Admin: pantalla de enlaces** (crear con "copiar" una sola vez, listado con estado y
    aperturas, revocar) + tests.
17. **T-17 Lecturas en vivo**: consulta de Umami y de la DB para un rango libre, desgloses extra,
    caché en memoria de 60 s y semáforo + tests.
18. **T-18 Endpoints públicos por token** (`session`, `query`) con `privateNoStoreMiddleware`, 404
    uniforme, límite, tests de contrato de errores.
19. **T-19 Web detallado**: lectura y borrado del `#acceso` (script del head), sin storage, modo detallado,
    calendario, métricas extra, aviso neutro ante 404, tests de fuga del token.
20. **T-20 Smoke F2** (`status-needs-smoke-staging`): emitir un enlace, abrirlo (aperturas en el
    admin), ver exactos y rango libre, revocar y comprobar el 404, vencer uno, confirmar que el token
    no aparece en Umami ni en Sentry ni en la barra de direcciones, y que las respuestas llevan
    `no-store`.

T-2 a T-7 son casi independientes entre sí tras T-1 y pueden ir en paralelo; T-8 en adelante
necesita HOS-3216 mergeado. F2 solo necesita F1 mergeado (reutiliza el cliente de Umami de T-6 y el
esquema de T-2).

## 13. Open questions

- OQ-1 **CTA: WhatsApp o formulario.** La spec implementa el enlace de WhatsApp al equipo (sin
  backend ni datos guardados), porque el único formulario público existente (alianzas) exige email y
  un `kind` cerrado que no corresponde. ¿Querés además capturar nombre y negocio? Si sí, hace
  falta un endpoint y una tabla nuevos (honeypot `_hp` y 5/min por IP, como `create-lead.ts`) más
  una pantalla de revisión; es una tarea adicional en F1 y no cambia el resto. No bloquea: se
  implementa lo de WhatsApp salvo que el dueño diga lo contrario.

Las demás preguntas del borrador anterior (redondeo, ruta, privacidad del enlace público, criterio
de fichas publicadas) quedaron resueltas por el dueño el 2026-12-24 (D-7, D-8, D-9). No hay
ninguna otra que bloquee la implementación.

## 14. Linear

Canonical tracking:
HOS-3217

Bloqueada por HOS-3216 (switch de modo de medición y permiso `ANALYTICS_TRACKING_MODE_MANAGE`).
