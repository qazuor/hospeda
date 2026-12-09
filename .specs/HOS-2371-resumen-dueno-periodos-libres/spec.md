---
title: "Assistant: get_owner_summary accepts free periods (last N days, this month, previous month)"
linear: HOS-2371
statusSource: linear
created: 2026-12-08
type: feature
parent: HOS-2335
smoke:
  - staging
smokeLabels:
  - status-needs-smoke-staging
areas:
  - api
---

# Resumen del dueño con períodos libres

## 1. Resumen

`get_owner_summary` solo acepta `7d` y `30d`. Los dueños piden otra cosa:
«los últimos 15 días», «el mes pasado», «desde el 1». Hoy el modelo no puede
contestarlo y tiene que redondear a 7 o 30 días, o mandar al dueño al panel.

Esta spec agrega períodos libres a la tool. Como la tool vive en el registro MCP
y el agente de WhatsApp la reutiliza (`apps/api/src/whatsapp/agent/tool-adapter.ts:32`
importa `MCP_TOOL_DEFINITIONS`, y `:230` la usa por defecto), el cambio sirve a
los dos canales sin código propio de WhatsApp.

Es hijo de HOS-2335 (fase C del MCP). Lo pidió el dueño en el smoke de esa fase
(paso P-10, 19/11/2026) y dijo que podía esperar.

## 2. Problema

- El input es `{ period?: '7d' | '30d' }` con default `30d`
  (`apps/api/src/mcp/tools/summary/get-owner-summary.ts:50-60`). Los valores
  salen de `OWNER_SUMMARY_PERIODS` (`owner-summary-types.ts:17-21`).
- Un test fija que `90d` se rechaza
  (`apps/api/test/mcp/tools/summary/get-owner-summary.test.ts:106`).
- El período entra al resumen por dos caminos
  (`owner-summary-metrics.ts:383-391`):
  - `views`: `entityViewService.getStatsForHostAccommodations` /
    `getStatsForOwnListings` con `window: '7d' | '30d'` (`:266-289`);
  - `newReviews`: `readOwnerListingReviews` con `filters: { since }`, donde
    `since = now - días * 86 400 000 ms`.
- El resultado dice el período con `metrics[vertical].period`, un string
  `'7d' | '30d'` (`owner-summary-types.ts:130-131`). No dice fechas.

## 3. Estado actual verificado (código en `origin/staging`, 2026-12-08)

### 3.1 De dónde salen los números y hasta cuándo hay datos

| Métrica | Fuente | ¿Depende del período? | Límite de datos |
|---|---|---|---|
| `views` | tabla `entity_views`, eventos crudos. `getStatsForEntities` cuenta `DISTINCT (visitor_hash, bucket de 30 min)` desde `now - windowDays * 24 h` (`packages/db/src/models/entity-view/entity-view.model.ts:370-384`) | Sí | 120 días (ver abajo) |
| `newReviews` | `readOwnerListingReviews` con `createdAt_gte` (`owner-review-reader.ts:153`). El filtro tiene `since` y **no tiene tope superior** (`:90`) | Sí | Sin límite: las reseñas no se purgan |
| `inquiries` (por mes, tasa y tiempo de respuesta) | `ConversationService`, meses fijos `LISTING_STATS_INQUIRY_MONTHS` (`owner-summary-metrics.ts:292-318`) | **No** | Fijo |
| `unansweredInquiries` | conversaciones `PENDING_OWNER` hoy (`:332-356`) | **No**, es un estado actual | n/a |
| `favorites` | marcadores vivos hoy (`:403-405`) | **No**, es un estado actual | n/a |

Hay que decirlo en la descripción de la tool: solo `views` y `newReviews`
cambian con el período. Si no, el modelo dirá «inquietudes de los últimos 15
días» sobre un número que no es de 15 días.

### 3.2 Retención de las vistas

- El cron `entity-views-purge` borra filas de `entity_views` más viejas que
  `ENTITY_VIEWS_RETENTION_DAYS = 120`
  (`apps/api/src/cron/jobs/entity-views-purge.job.ts:34`; manifest
  `schedules.manifest.ts:405`).
- Antes de purgar, `view-monthly-rollup` guarda un agregado mensual
  (`schedules.manifest.ts:420-425`, `view-monthly-rollup.job.ts:7-11`). La tabla
  `entity_view_monthly_rollups` tiene `total` y `unique_visitors` por entidad y
  mes. **Ningún servicio de lectura la usa**: solo el cron, el modelo de purga de
  listados (`listing-purge.model.ts`) y `entity-view.model.ts`.
- **Deriva a corregir**: `EntityViewService` tiene su propia constante
  `ENTITY_VIEWS_RETENTION_DAYS = 95`
  (`packages/service-core/src/services/entityView/entityView.service.ts:123`) y
  su comentario dice «95 days». El cron dice 120. La constante del servicio
  decide si `get_listing_stats` ofrece la comparación con el período anterior
  (`:1366`, `get-listing-stats.ts:109-112`), así que hoy esa tool se vuelve
  «unavailable_beyond_retention» 25 días antes de lo necesario. La spec fija una
  sola constante compartida (ver §6.4).

### 3.3 Qué precedente ya existe

`get_listing_stats` (por listing) acepta `1d | 7d | 30d | 90d` y trabaja en **días
calendario de Argentina, hoy incluido** (`get-listing-stats.ts:66-72`), con la
zona `America/Argentina/Buenos_Aires` (`packages/utils/src/local-day.ts:28`, y
`:314` como default de `getLocalDayWindow`). Devuelve `from` y `to` como
`YYYY-MM-DD` (`get-listing-stats.ts:93-101`) y un estado explícito
`unavailable_beyond_retention` en lugar de un cero (`:109-112`, `:261`).

`get_owner_summary` **no** hace eso: usa ventana móvil de `N * 24 h` hasta
`now`. Dos tools del mismo producto cuentan «los últimos 7 días» distinto.

### 3.4 Otros consumidores del mismo servicio

Las ventanas de `EntityViewWindowSchema` son `7d | 30d`
(`packages/schemas/src/entities/entityView/entityView.query.schema.ts:30`) y la
usan las rutas del portal (`routes/views/protected/accommodations-me.ts`,
`routes/{venue,experience}/protected/viewStats.ts`). **No se tocan**: el portal
sigue con sus dos botones. Esta spec agrega un camino de lectura nuevo, no cambia
el existente.

## 4. Objetivos

- G-1: Aceptar «últimos N días» (N de 1 a 90).
- G-2: Aceptar «este mes hasta hoy» y «el mes pasado».
- G-3: La respuesta declara el rango exacto usado, en fechas, para que el modelo
  lo cite sin calcular.
- G-4: Un rango que pide datos que ya no existen se rechaza con un error claro,
  nunca se devuelve un número menor ni un cero.
- G-5: `7d` y `30d` siguen funcionando igual (compatibilidad).
- G-6: Los dos canales (MCP y WhatsApp) lo reciben sin cambios propios.

## 5. Fuera de alcance

- NG-1: Rangos con `from` y `to` arbitrarios (ver decisión D-1).
- NG-2: Más de 90 días. Para eso no hay datos crudos suficientes y la lectura de
  rollups mensuales es otra spec (ver D-2).
- NG-3: Cambiar los botones 7d/30d del portal ni `EntityViewWindowSchema`.
- NG-4: Hacer que `inquiries`, `unansweredInquiries` y `favorites` dependan del
  período.
- NG-5: Comparación con el período anterior en el resumen (`get_listing_stats`
  ya la hace por listing).
- NG-6: Cambios de copy o prompts del agente de WhatsApp.

## 6. Diseño propuesto

### 6.1 Input (sujeto a D-1)

Objeto plano y `.strict()`, como hoy (C-2 de HOS-2335):

```
{
  period?: '7d' | '30d',            // se mantiene
  days?: integer 1..90,              // últimos N días, hoy incluido
  preset?: 'this_month' | 'previous_month'
}
```

- A lo sumo uno de los tres. Dos a la vez es error de input.
- Sin ninguno: `30d` como hoy.
- `this_month` = del día 1 del mes en curso hasta hoy, incluido.
- `previous_month` = del día 1 al último día del mes anterior.
- Todo en días calendario de Argentina (`getLocalDayWindow`, `MARKET_TIMEZONE`).

### 6.2 Output

Un bloque nuevo `range` en la raíz del resumen, igual para todas las verticales:

```
range: { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD', days: number,
         label: '7d'|'30d'|'last_N_days'|'this_month'|'previous_month',
         timezone: 'America/Argentina/Buenos_Aires', coversToday: boolean }
```

- `metrics[vertical].period` se mantiene con `7d`/`30d` y vale `custom` en el
  resto, para no romper lectores. El modelo debe citar `range`.
- La descripción de la tool dice qué métricas respetan el rango y cuáles no (§3.1).

### 6.3 Lectura de datos

- `views`: método nuevo en el modelo, `getStatsForEntitiesInRange({ from, to })`,
  con la misma agregación `DISTINCT (visitor, 30 min)`, en una sola consulta.
  No se suma una serie diaria, para no contar dos veces al visitante que cruza
  medianoche. El servicio expone un `getStatsForOwnListingsInRange` hermano de
  `getStatsForHostAccommodations` / `getStatsForOwnListings`
  (`entityView.service.ts:784`, `:1250`).
- `newReviews`: agregar `createdAt_lte` al filtro (`owner-review-reader.ts:90,153`)
  y pasar `until` además de `since`. El instante de inicio y fin sale de los días
  calendario locales, no de `now - N * 86 400 000`.
- Todas las lecturas siguen siendo por vertical y por lote: el número de
  consultas no crece con el rango (AC-C32 de HOS-2335).

### 6.4 Límites

- Máximo 90 días (`days <= 90`), igual que `get_listing_stats`.
- Un rango cuyo primer día cae antes de `hoy - (retención - 1)` se rechaza con
  `INVALID_INPUT` y un mensaje que nombra la fecha más antigua permitida.
- Retención: una única constante exportada desde el servicio y usada por el
  cron y por las lecturas (hoy son dos: 95 y 120, §3.2). Valor: **120**, el
  que efectivamente se purga. Esto corrige a `get_listing_stats` de paso y tiene
  su propio test.
- `previous_month` siempre cae dentro de 120 días (máximo 62 días atrás), así que
  nunca se rechaza por retención.

## 7. Criterios de aceptación

- AC-1: **Dado** un dueño con vistas, **cuando** pide `days: 15`, **entonces** el
  resultado trae `range.days = 15`, `range.to` = hoy en Argentina y `range.from`
  = hoy menos 14 días, y `views` cuenta solo ese rango.
- AC-2: **Dado** hoy 8/12, **cuando** pide `preset: 'previous_month'`, **entonces**
  `range` es `2026-11-01` a `2026-11-30`, `coversToday = false`.
- AC-3: **Dado** hoy 8/12, **cuando** pide `preset: 'this_month'`, **entonces**
  `range` es `2026-12-01` a `2026-12-08`, `coversToday = true`.
- AC-4: **Dado** un `days: 91`, **entonces** el input se rechaza con un mensaje
  que dice el máximo (90).
- AC-5: **Dado** `period` y `days` juntos (o cualquier par), **entonces** el input
  se rechaza y el mensaje dice que va uno solo.
- AC-6: **Dado** un input sin campos, **entonces** el resultado es el de hoy
  (`30d`) y `range.label = '30d'`.
- AC-7: **Dado** `period: '7d'`, **entonces** `range.label = '7d'` y
  `metrics[v].period = '7d'`.
- AC-8: **Dado** un rango cuyo inicio queda fuera de la retención, **entonces**
  falla con un error tipado que nombra la fecha más antigua; no devuelve ceros.
- AC-9: **Dado** una reseña creada el último día del rango a las 23:50 hora
  argentina, **entonces** cuenta en `newReviews`; una creada a las 00:10 del día
  siguiente, no.
- AC-10: **Dado** un `days: 15`, **entonces** `inquiries`, `unansweredInquiries` y
  `favorites` son idénticos a los de `30d` y la descripción de la tool lo dice.
- AC-11: **Dado** un vertical sin `view_basic_stats`, **entonces** su entrada sigue
  siendo la nota de omisión (D-9 de HOS-2335) con cualquier rango, y `range`
  igual aparece en la raíz.
- AC-12: **Dado** `days: 7`, **entonces** `views` coincide con la suma de
  `get_listing_stats` `7d` sobre los listings del dueño (mismos días calendario).
- AC-13: **Dado** el resumen serializado, **entonces** cabe en
  `MCP_RESULT_MAX_CHARS` con el bloque `range` incluido.
- AC-14: **Dado** la constante de retención, **entonces** el cron y
  `EntityViewService` importan el mismo valor y un test falla si divergen.
- AC-15: **Dado** el agente de WhatsApp, **entonces** la tool llega con el schema
  nuevo sin tocar `tool-adapter.ts`.

## 8. Plan de pruebas

| Capa | Qué | Dónde |
|---|---|---|
| Unit | resolver de rango: `days`, ambos presets, cruce de mes, cruce de año (enero → diciembre), día 1 del mes, `previous_month` de marzo (28/29 días), límites 1 y 90 | `apps/api/test/mcp/tools/summary/owner-summary-range.test.ts` |
| Unit | schema: exclusión mutua, `days` 0, 91, no entero, campo extra | `get-owner-summary.test.ts` (reemplaza la línea 106 por la nueva regla) |
| Modelo (integración, base real) | `getStatsForEntitiesInRange`: bordes inclusivos, dedupe de 30 min, visitante que cruza medianoche cuenta una vez | `packages/db/test/models/entity-view/` |
| Servicio | retención única; `get_listing_stats` ofrece comparación hasta 60 días con 120 | `packages/service-core/test/services/entityView/` |
| Tool | AC-1 a AC-13 con el harness `owner-summary.harness.ts` | `apps/api/test/mcp/tools/summary/` |
| Guard | el cron y el servicio comparten la constante (AC-14) | test de arquitectura junto al cron |
| Smoke staging | por MCP y por WhatsApp: «últimos 15 días», «el mes pasado», «desde el 1», «últimos 200 días» (debe explicar el límite) | tanda |

Frases del smoke y qué esperan:

| Dueño dice | Input esperado |
|---|---|
| «los últimos 15 días» | `days: 15` |
| «el mes pasado» | `preset: 'previous_month'` |
| «desde el 1» / «este mes» | `preset: 'this_month'` |
| «la última semana» | `period: '7d'` |
| «los últimos 6 meses» | rechazo con explicación del máximo, sin inventar |

## 9. Riesgos

- R-1: `7d` y `30d` cambian de ventana móvil de 24 h a días calendario (si se
  aprueba D-3). Las cifras del resumen se mueven un poco respecto de hoy y
  respecto de las tarjetas del portal, que siguen con ventana móvil. Se aclara
  en la descripción de la tool y en el closeout.
- R-2: el modelo calcula mal «hace 15 días». Se mitiga con `days` y presets (no
  fechas) y con `range` en la salida.
- R-3: el filtro de reseñas no tiene tope superior hoy. Hay que confirmar que el
  buscador de reseñas del modelo acepte `createdAt_lte` antes de implementar
  (no se verificó en esta spec).

## 10. Mapa de archivos

- `apps/api/src/mcp/tools/summary/get-owner-summary.ts` (schema, descripción)
- `apps/api/src/mcp/tools/summary/owner-summary-types.ts` (`range`, período)
- `apps/api/src/mcp/tools/summary/owner-summary-range.ts` (nuevo: resolver)
- `apps/api/src/mcp/tools/summary/owner-summary-metrics.ts` (`readViews`, `since`/`until`)
- `apps/api/src/mcp/tools/review/owner-review-reader.ts` (`until`)
- `packages/db/src/models/entity-view/entity-view.model.ts` (lectura por rango)
- `packages/service-core/src/services/entityView/entityView.service.ts` (método y constante)
- `apps/api/src/cron/jobs/entity-views-purge.job.ts` (constante compartida)
- `apps/api/docs/mcp-server.md` (documenta la tool)

## 11. Decisiones del dueño

### 11.0 Decisiones tomadas (owner, 2026-12-09, también en un comentario de HOS-2371)

- **D-1 → 1.** `days` (1..90) + `preset` (`this_month`, `previous_month`) + `period`
  heredado, mutuamente excluyentes. Sin `from`/`to`.
- **D-2 → 1.** Máximo 90 días. Sin lectura de rollups mensuales.
- **D-3 → 1.** Días calendario de Argentina, hoy incluido, para todos los períodos
  (también `7d` y `30d`). R-1 aplica: se aclara en la descripción de la tool.
- **D-4 → 1.** Una sola constante de retención, 120, compartida por el cron y
  `EntityViewService`, con test de guardia. Corrige de paso `get_listing_stats`.

Las opciones originales se conservan abajo como registro.

### D-1. Forma del input

1. **`days` + `preset` + `period` heredado (recomendada).**
   - Qué hace: lo de §6.1.
   - Pros: el modelo no calcula fechas; cubre las tres frases del dueño; sigue
     compatible.
   - Contras: tres campos mutuamente excluyentes; una frase como «del 5 al 12 de
     noviembre» no se puede pedir.
   - Impacto: schema y descripción de la tool; un resolver nuevo.
2. **Solo `from` y `to` (fechas ISO).**
   - Pros: cubre todo, un solo concepto.
   - Contras: el modelo tiene que calcular «mes pasado» y «hace 15 días», y se
     equivoca; hay que validar orden, futuro y largo.
   - Impacto: igual de grande, con más validación.
3. **Las dos formas.**
   - Pros: lo más flexible.
   - Contras: más superficie, más ambigüedad para el modelo, más pruebas.
   - Impacto: opción 1 más validación de fechas. No hay un pedido real que lo
     justifique (YAGNI).

### D-2. Máximo del rango

1. **90 días (recomendada).** Igual que `get_listing_stats`; entra en la
   retención con margen de 30 días. Contra: «los últimos 6 meses» no se puede.
2. **120 días (todo lo crudo).** Pros: aprovecha el 100%. Contras: el borde
   depende del cron de purga; un día sin purgar y otro con purga dan resultados
   distintos al límite.
3. **Más de 120 leyendo los rollups mensuales.** Pros: años de historia.
   Contras: solo granularidad mensual, tabla hoy sin lector, otra spec de tamaño
   medio.

### D-3. Qué es «los últimos N días»

1. **Días calendario de Argentina, hoy incluido (recomendada).** Coincide con
   `get_listing_stats` y con la forma en que el dueño habla. Contra: las cifras de
   `7d`/`30d` del resumen cambian levemente y dejan de coincidir al decimal con las
   tarjetas del portal.
2. **Ventana móvil de N * 24 h (como hoy).** Pros: cero cambio para `7d`/`30d` y
   coincide con el portal. Contras: no sirve para `previous_month`, así que los
   presets usarían otra regla y la tool tendría dos.
3. **Calendario solo para los períodos nuevos; `7d`/`30d` quedan móviles.** Pros:
   no mueve nada existente. Contras: la misma tool cuenta dos formas distintas.

### D-4. Constante de retención

1. **Una sola, valor 120, compartida por el cron y el servicio (recomendada).**
   Corrige también `get_listing_stats`. Contra: toca un paquete más.
2. **Dejar las dos y usar 95 en el resumen.** Pros: sin cambios en el servicio.
   Contras: la deriva queda y el límite real nunca se aprovecha.
