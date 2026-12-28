# Sentry Alert Rules

> Tracking de alertas configuradas y pendientes en Sentry para Hospeda.
> Cada alerta tiene owner, fecha de creación y drill de verificación.

## Tracking

| # | Alerta | Estado | Owner | Fecha creación | Drill verificado | Proyecto Sentry |
|---|--------|--------|-------|----------------|------------------|-----------------|
| 1 | Moderation Degraded — staging | **Pendiente** | — | — | No | `hospeda-api-staging` |
| 2 | Moderation Degraded — prod | **Pendiente** | — | — | No | `hospeda-api-prod` |
| 3 | API Error Rate Spike | **Pendiente** | — | — | No | `hospeda-api-prod` |
| 4 | Billing Webhook Failure | **Pendiente** | — | — | No | `hospeda-api-staging` / `hospeda-api-prod` |
| 5 | Cron Job Failure | **Pendiente** | — | — | No | `hospeda-api-staging` / `hospeda-api-prod` |
| 6 | Auth Failure Spike | **Pendiente** | — | — | No | `hospeda-api-prod` |
| 7 | DB Connection Pool Exhaustion | **Pendiente** | — | — | No | `hospeda-api-staging` / `hospeda-api-prod` |

**Leyenda**:

- **Pendiente**: no creada aún
- **Activa**: creada, drill verificado, monitoreando
- **Archivada**: deshabilitada (reason en notes)

---

## 1. Moderation Degraded — staging

> **SPEC-195** — Muestra cuándo el engine de moderación cae en fallback degradado.

### Cuándo dispara

El engine de moderación entra en `score: 0.5` (forzando PENDING) porque:

- OpenAI API timeout / 5xx / 429
- DB word-list query falló
- Todos los providers fallaron

### Configuración

| Campo | Valor |
|---|---|
| **Project** | `hospeda-api-staging` |
| **Alert type** | Issue alert |
| **Trigger** | `A new issue is created` |
| **Search query** | `message:"moderation.degraded"` |
| **Level** | `warning` |
| **Environment** | `staging` |
| **Action** | Email → equipo / Slack canal `#alertas-staging` |
| **Auto-resolve** | Sí — `When resolved` → notificar |

### Código fuente

```typescript
// packages/content-moderation/src/engine/orchestrator.ts
Sentry.captureMessage('moderation.degraded', 'warning');
```

### Drill de verificación (5 min)

1. Coolify → `hospeda-api-staging` → env vars → set `HOSPEDA_MODERATION_PROVIDER=stub` → Redeploy
2. Esperar ~30s a que el engine cargue con `provider=stub`
3. Hacer un POST que triggeree moderación (ej: crear un review)
4. Verificar en Sentry → Issues → debería aparecer `moderation.degraded`
5. Verificar que la notificación llega (email / Slack)
6. Volver a setear `HOSPEDA_MODERATION_PROVIDER=openai` → Redeploy
7. Verificar que Sentry marca el issue como **Resolved**

---

## 2. Moderation Degraded — prod

> Igual que #1 pero para producción. Se activa DESPUÉS del soak de staging.

### Configuración

| Campo | Valor |
|---|---|
| **Project** | `hospeda-api-prod` |
| **Alert type** | Issue alert |
| **Trigger** | `A new issue is created` |
| **Search query** | `message:"moderation.degraded"` |
| **Level** | `warning` |
| **Environment** | `production` |
| **Action** | Email → equipo / Slack canal `#alertas-prod` / PagerDuty |
| **Auto-resolve** | Sí |

### Activación

1. Crear la regla **sin activar** (toggle OFF)
2. Después de 7 días de soak en staging con `provider=openai` → activar
3. Flip `HOSPEDA_MODERATION_PROVIDER=openai` en prod
4. Verificar drill

---

## 3. API Error Rate Spike

> Detecta cuando la tasa de errores 5xx en la API supera un umbral.

### Configuración

| Campo | Valor |
|---|---|
| **Project** | `hospeda-api-prod` |
| **Alert type** | Metric alert |
| **Metric** | `count()` where `level:error` |
| **Time window** | 5 minutes |
| **Threshold** | `>50` events in 5 min |
| **Action** | Email + Slack `#alertas-prod` |

### Notas

- Útil para detectar deploys rotos, errores de DB, o provider outages
- El threshold de 50 es conservador — ajustar según volumen normal de la API
- Para staging: threshold más bajo (ej: `>10`)

---

## 4. Billing Webhook Failure

> Detecta cuando un webhook de MercadoPago falla al procesarse.

### Configuración

| Campo | Valor |
|---|---|
| **Project** | `hospeda-api-staging` / `hospeda-api-prod` |
| **Alert type** | Issue alert |
| **Trigger** | `A new issue is created` |
| **Search query** | `message:"webhook" level:error` |
| **Action** | Email + Slack `#alertas-billing` |

### Notas

- Los webhooks de MP son críticos: si fallan, el estado de suscripciones se desincroniza
- Crear en staging primero, probar con sandbox de MP, luego activar en prod
- El endpoint `/api/v1/protected/billing/webhooks` ya loguea errores a Sentry

---

## 5. Cron Job Failure

> Detecta cuando un cron job programado falla.

### Configuración

| Campo | Valor |
|---|---|
| **Project** | `hospeda-api-staging` / `hospeda-api-prod` |
| **Alert type** | Issue alert |
| **Trigger** | `A new issue is created` |
| **Search query** | `message:"cron" level:error` |
| **Action** | Email + Slack `#alertas-ops` |

### Cron jobs monitoreados

| Cron | Descripción | Frecuencia |
|------|-------------|------------|
| `trial-machine-expiry` | Vence trials en curso cuya fecha de fin pasó | Cada 15 min |
| `subscription-window-expiry` | Vence ventanas de autorización de suscripción | Cada 15 min |
| `billing-reconciliation-sweep` | Barrido de conciliación de cobros contra el proveedor | Tres slices: 02:10, 03:10 y 04:10; un ciclo diario |
| `conversation-notification` | Procesa notificaciones de mensajes | Cada 5 min |

> Los nombres y las frecuencias salen de `apps/api/src/cron/schedules.manifest.ts`,
> nunca de un nombre de archivo. Los crons de billing del stack anterior
> (`trial-reconcile`, `apply-scheduled-plan-changes`, dunning) ya no existen.

---

## 6. Auth Failure Spike

> Detecta intentos de login fallidos en masa (posible brute force).

### Configuración

| Campo | Valor |
|---|---|
| **Project** | `hospeda-api-prod` |
| **Alert type** | Metric alert |
| **Metric** | `count()` where `message:"auth" level:warning` |
| **Time window** | 5 minutes |
| **Threshold** | `>20` events in 5 min |
| **Action** | Email + Slack `#alertas-security` |

### Notas

- Better Auth ya loguea intentos fallidos
- Si el threshold se dispara frecuentemente, considerar rate-limiting en el endpoint de login
- Para staging: no aplica (solo test users)

---

## 7. DB Connection Pool Exhaustion

> Detecta cuando el pool de conexiones PostgreSQL se agota.

### Configuración

| Campo | Valor |
|---|---|
| **Project** | `hospeda-api-staging` / `hospeda-api-prod` |
| **Alert type** | Issue alert |
| **Trigger** | `A new issue is created` |
| **Search query** | `message:"connection" message:"pool" level:error` |
| **Action** | Email + Slack `#alertas-ops` |

### Notas

- Drizzle/pg pool tiene un límite configurable (default 10)
- Si se dispara, puede indicar: queries lentas, conexiones no liberadas, o pico de tráfico
- Revisar `packages/db/src/client.ts` para la config del pool

---

## Setup inicial de Sentry (si no está hecho)

### 1. Crear proyectos en Sentry

1. Andá a <https://sentry.io> → **Create Project**
2. **Framework**: Node.js
3. Nombre: `hospeda-api-staging` (environment: `staging`)
4. Nombre: `hospeda-api-prod` (environment: `production`)
5. Nombre: `hospeda-web-staging` / `hospeda-web-prod` (Astro, optional)

### 2. Configurar DSN en Coolify

```bash
# En la VPS
hops env-set staging HOSPEDA_SENTRY_DSN "https://xxx@sentry.io/yyy"
hops env-set prod HOSPEDA_SENTRY_DSN "https://xxx@sentry.io/yyy"
hops redeploy staging
hops redeploy prod
```

### 3. Verificar que los eventos llegan

1. Deploy a staging con `HOSPEDA_SENTRY_DSN` seteado
2. Trigger un error manual (ej: GET a un endpoint que no existe)
3. Verificar en Sentry → Issues → debería aparecer el error

---

## Leer Sentry desde el panel (HOS-3796)

La API lee los errores de Sentry para mostrarlos en el panel. Usa tres variables, todas
opcionales y sólo de `hospeda-api-*`:

| Variable | Secreta | Valor |
|---|---|---|
| `HOSPEDA_SENTRY_API_TOKEN` | Sí | Token de una integración interna de Sentry |
| `HOSPEDA_SENTRY_ORG_SLUG` | No | Slug de la organización |
| `HOSPEDA_SENTRY_PROJECT_SLUGS` | No | Slugs de los proyectos, separados por comas |

1. En Sentry → Settings → Custom Integrations, crear una integración interna con **un solo
   permiso: `event:read`**, y copiar el token.
2. No reutilizar `SENTRY_AUTH_TOKEN`: es del build (sube los source maps) y tiene otros permisos.
3. Cargar las tres en Coolify, en staging y en producción, cada una con los proyectos de su
   entorno. Después, redeploy: un restart no toma variables nuevas.

Sin el token la API arranca igual y el panel avisa que Sentry no está configurado. En la lista de
proyectos se ignoran los espacios y las entradas vacías.

---

## Reglas de mantenimiento

1. **Revisar alertas quarterly**: ¿siguen siendo relevantes? ¿el threshold es correcto?
2. **Documentar cambios**: si se actualiza un threshold o se agrega una nueva alerta, actualizar esta tabla
3. **Archivar alertas obsoletas**: si una feature se depreca, archivar la alerta y documentar por qué
4. **Drill anual**: una vez al año, hacer el drill completo de cada alerta para confirmar que funciona

---

## References

- [Sentry Alert Docs](https://docs.sentry.io/product/alerts/)
- [Sentry Search Syntax](https://docs.sentry.io/concepts/search/)
- SPEC-195 (legacy `.qtm/` spec, removed in HOS-1352 U1; still present on `staging`) — moderation degraded alert
- SPEC-143 (legacy `.qtm/` spec, removed in HOS-1352 U1; still present on `staging`) — billing testing coverage (webhook monitoring)
