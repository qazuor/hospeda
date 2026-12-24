---
title: Analítica — switch en el admin para medir a todos los visitantes (modo de medición)
linear: HOS-3216
statusSource: linear
created: 2026-12-24
type: feature
areas:
  - web
  - admin
  - api
  - content
smokeGates:
  # La medición real contra Umami, el banner, el caché de Cloudflare sobre el
  # endpoint público y la grabadora de sesiones solo se ejercen de verdad en
  # staging (visitante sin consentimiento, con consentimiento, y el cambio de
  # modo en caliente).
  - status-needs-smoke-staging
blocks:
  - HOS-3217  # página pública de estadísticas: lee el modo vigente de este switch
---

# Analítica — switch en el admin para medir a todos los visitantes

## 1. Summary

Hoy Umami mide únicamente a los visitantes que aceptaron la categoría de cookies
`analytics` (HOS-2681). Esta spec agrega un interruptor de plataforma,
`platform_settings` key `analytics.trackingMode`, con dos valores:

- `consent` (default, el comportamiento actual): se mide solo con consentimiento.
- `all`: se mide a todos los visitantes, tengan o no consentimiento.

El admin lo cambia desde un control con el modo vigente a la vista. La web lo lee
de un endpoint público cacheado (mismo patrón que `GET /api/v1/public/session-recording`)
y decide con **una sola función**, `isAnalyticsAllowed()`, usada por el loader, el
pageview, el cliente de eventos/identify y el gate de identidad. La grabadora de
sesiones (HOS-2347) queda **fuera**: siempre exige consentimiento, también en `all`.
Los textos legales (banner, política de cookies, política de privacidad) tienen que
ser verdaderos en ambos modos, en es/en/pt.

## 2. Problem

Con el modelo actual solo se cuenta a quien aprieta "Aceptar" en el banner. Los
números de visitantes y páginas vistas subestiman el tráfico real por un factor
desconocido, lo que:

- impide dimensionar el tráfico para las conversaciones comerciales (HOS-3217 muestra
  esos números a clientes potenciales);
- vuelve incomparables los números de Umami con los de Cloudflare Web Analytics;
- no hay forma de medir la diferencia sin cambiar el modo y comparar.

Medir sin consentimiento es una decisión de negocio **y legal** del dueño, reversible
y que debe poder apagarse en minutos. Por eso es un switch operado desde el admin y
no un cambio de código, y por eso el default queda en `consent`.

## 3. Goals

- G-1 Clave `analytics.trackingMode` = `consent` | `all`, default `consent` (fila
  ausente o inválida = `consent`).
- G-2 Control en el admin, bajo el permiso nuevo `ANALYTICS_TRACKING_MODE_MANAGE`, que muestra el modo
  vigente, quién lo cambió y cuándo, y pide confirmación para cambiarlo.
- G-3 Endpoint público cacheado que devuelve `{ mode }`, mismo patrón que
  `session-recording`. Ninguna página SSR lo lee.
- G-4 Una única función de permiso en la web (`isAnalyticsAllowed()`) = consentimiento
  `analytics` **o** modo `all`, usada por los cuatro módulos que hoy consultan
  `getConsent()?.analytics`.
- G-5 La grabadora de sesiones sigue exigiendo consentimiento en ambos modos. Revocar
  el consentimiento en `all` no detiene la medición pero sí detiene la grabadora.
- G-6 El modo se lee antes del primer pageview; si el endpoint falla o tarda, la web
  cae a `consent` (fail-closed).
- G-7 Banner, política de cookies y política de privacidad son verdaderos en ambos
  modos (es/en/pt).
- G-8 Los tests y guards de "nada se envía antes del consentimiento" quedan
  restringidos a modo `consent`; hay tests nuevos de modo `all` y uno que prueba que la
  grabadora sigue bloqueada en `all`.

## 4. Non-goals

- NG-1 Cambiar qué se mide (eventos, propiedades, identify) o cómo. Solo cambia **a
  quién**.
- NG-2 Tocar la grabadora de sesiones, sus exclusiones de ruta, su retención o su
  switch (`analytics.sessionRecording`).
- NG-3 Medición del lado servidor (eventos `server-side` a Umami, `entity_views`,
  `entity_interactions`): ya corre sin consentimiento y no cambia.
- NG-4 Cloudflare Web Analytics y Sentry: sus reglas de consentimiento no cambian.
- NG-5 Renombrar o ampliar `ANALYTICS_SESSION_RECORDING_MANAGE`: sigue gobernando solo la
  grabadora de sesiones.
- NG-8 Un mecanismo de exclusión (opt-out) para el modo `all`: ni Global Privacy Control, ni
  Do Not Track, ni enlace de baja. Decisión del dueño; lo revisa el seguimiento HOS-3224.
- NG-6 Granularidad por país, por ruta o por usuario del modo. Es global.
- NG-7 Cambiar el default de producción. Producción arranca en `consent`; pasar a `all`
  es una acción posterior del dueño en el admin, no parte de esta spec.

## 4.1 Decisiones del dueño (2026-12-24)

- D-1 **Permiso nuevo `ANALYTICS_TRACKING_MODE_MANAGE`** (no se reutiliza
  `ANALYTICS_SESSION_RECORDING_MANAGE`). Lo comparte la spec HOS-3217 para sus pantallas de
  admin. Detalle de alta en 6.8.
- D-2 **`identify` entra en `all`.** Ya lo había decidido el dueño en el issue: en modo `all`
  también se asocia el identificador interno de cuenta a usuarios logueados que no aceptaron.
  No es pregunta abierta.
- D-3 **Sin mecanismo de exclusión por ahora.** Ni GPC, ni DNT, ni enlace de baja. El
  seguimiento HOS-3224 (Backlog) lo revisará. Consecuencia obligatoria: los textos legales
  dicen **claramente** que en modo `all` se mide cada visita.
- D-4 **La aprobación de la redacción legal es del dueño, en la revisión del PR**; no es una
  pregunta de diseño abierta. La spec fija estructura, claves y el contenido mínimo que cada
  texto debe afirmar (6.6).

## 5. Current baseline

**Datos / API (ya existe, se extiende):**

- Tabla `platform_settings`: `key varchar(128) PK`, `value jsonb`, `updated_at`,
  `updated_by` (`packages/db/src/schemas/platform/platform-settings.dbschema.ts`).
  La clave NO es un enum de Postgres, así que agregar una clave **no requiere
  migración**. Ojo: `updated_at` es `timestamp` sin zona horaria.
- Claves y schemas: `packages/schemas/src/entities/platformSettings/platform-settings.schema.ts`
  (`PlatformSettingsKeySchema`, append-only; `PlatformSettingsResponseSchema`
  discriminada por `key`; precedente `SessionRecordingValueSchema` y
  `PublicSessionRecordingResponseSchema`, estricto, una sola key).
- Servicio: `packages/service-core/src/services/platformSettings/platform-settings.service.ts`.
  Mapas de permiso por clave `requiredReadPermission` / `requiredWritePermission`
  (líneas ~98-140, con `default: never` exhaustivo), `UpsertInputSchema` (~línea 76),
  y el lector sin actor `isSessionRecordingEnabled()` (línea ~322) que falla cerrado
  ante fila ausente o inválida y deja propagar el error de DB.
- Rutas admin genéricas: `apps/api/src/routes/platform-settings/admin/index.ts`
  (`GET`/`PATCH /api/v1/admin/platform-settings/{key}`); el gate por clave vive en el
  servicio. Agregar la clave al enum la habilita sin tocar la ruta.
- Ruta pública modelo: `apps/api/src/routes/platform-settings/public/session-recording.ts`
  (`createPublicRoute`, `Cache-Control: public, max-age=30, s-maxage=30` puesto DESPUÉS
  de la lectura exitosa, `customRateLimit 100/min`, NO está en `PUBLIC_CACHE_ENDPOINTS`),
  montada en `apps/api/src/routes/index.ts:491`. Test modelo:
  `apps/api/test/routes/platform-settings-session-recording.test.ts` (incluye el guard
  que verifica que la ruta no esté en `PUBLIC_CACHE_ENDPOINTS`/`PRIVATE_CACHE_ENDPOINTS`
  de `apps/api/src/middlewares/cache.constants.ts`).
- Precedente de permiso de analítica: `PermissionEnum.ANALYTICS_SESSION_RECORDING_MANAGE`
  (`packages/schemas/src/enums/permission.enum.ts:344`, valor
  `analytics.sessionRecording.manage`), concedido solo a SUPER_ADMIN en
  `packages/seed/src/required/rolePermissions.seed.ts:281`, con migración estructural
  `packages/db/src/migrations/0231_hos2347_session_recording_permission.sql` (`ALTER TYPE
  "permission_enum" ADD VALUE`) y data-migration
  `packages/seed/src/data-migrations/0182-hos2347-session-recording-permission.ts` (+ test
  `packages/seed/test/data-migrations/0182-hos2347-session-recording-permission.test.ts`). No está
  en `SUPER_ADMIN_EXCLUSIVE_PERMISSIONS` (decisión D-3 de HOS-2347): lo tiene SUPER_ADMIN por
  seed y se puede extender por override por usuario.

**Admin:**

- `apps/admin/src/hooks/use-platform-setting.ts`: tipo `PlatformSettingValue<K>` (mapa
  clave a valor, líneas ~50-62), `usePlatformSetting`, `useUpdatePlatformSetting`.
- Card modelo: `apps/admin/src/features/session-recording/components/SessionRecordingCard.tsx`
  (no renderiza sin permiso, diálogo de confirmación, el estado solo muestra lo que la
  API confirmó) con test en `.../components/__tests__/SessionRecordingCard.test.tsx`;
  montada en `apps/admin/src/routes/_authed/platform/critical/index.tsx:104`. Copy en
  `packages/i18n/src/locales/{es,en,pt}/admin-pages.json`
  (`systemSettings.critical.sessionRecording`, línea ~1523 en es).

**Web (Astro, `apps/web`):**

- `apps/web/src/components/analytics/UmamiScript.astro`: renderiza un
  `<meta name="umami-config">` inerte en cada página (sin datos por usuario, para que
  las páginas sigan siendo session-blind) y el script empaquetado que arranca loader,
  pageviews y grabadora. `StandaloneLayout.astro` incluye `UmamiScript` pero **no**
  incluye el banner de cookies.
- Los cuatro puntos que hoy deciden con `getConsent()?.analytics === true`:
  - `apps/web/src/lib/analytics/umami-loader.ts`: inyecta el script del tracker solo con
    consentimiento (`startUmamiLoader`, línea ~96; `onConsentChanged`, línea ~82). En
    revocación pone el flag `umami.disabled` en localStorage.
  - `apps/web/src/lib/analytics/umami-pageview.ts`: `hasAnalyticsConsent()` (línea ~255)
    usada en `countCurrentPage` (líneas ~223 y ~230); `onConsentChanged` (línea ~262)
    recuenta la página al conceder.
  - `apps/web/src/lib/analytics/umami-client.ts`: `hasAnalyticsConsent()` (línea ~187),
    usada en el envío de eventos (líneas ~113-115, ~256), en `identify` (~372, ~406) y
    en el listener de revocación `attachConsentListenerOnce` (~319) que ejecuta
    `forgetIdentityOnRevocation` (recarga la página si el tracker ya tenía identidad).
  - `apps/web/src/lib/analytics/umami-identity-gate.ts`: `shouldHoldForVisitorIdentity()`
    (línea ~76) retiene el primer pageview solo si hay consentimiento.
- Grabadora: `apps/web/src/lib/analytics/umami-recorder.ts` (HOS-2347). Su `consentGranted()`
  (línea ~127) lee `getConsent()` directo; su switch se lee con `isSwitchOn()` (línea
  ~135, `fetch` con timeout, `credentials: 'omit'`, falla cerrado). Revocar el consentimiento
  no recarga: la grabación se corta en la siguiente navegación (D-2, `onBeforePreparation`).
- Consentimiento: `apps/web/src/lib/cookie-consent.ts` (`getConsent`, `saveConsent`,
  `CONSENT_CHANGED_EVENT`).
- Textos legales hoy dicen que sin consentimiento solo se mide Cloudflare Web Analytics
  (falso en modo `all`):
  `packages/i18n/src/locales/{es,en,pt}/cookieConsent.json` (`categories.analytics.description`),
  `.../cookies.json` (cuerpo de la sección de cookies, línea ~59 en es),
  `.../privacy.json` (sección de analítica, línea ~49 en es). Páginas SSR:
  `apps/web/src/pages/[lang]/legal/cookies/index.astro` y
  `apps/web/src/pages/[lang]/legal/privacidad/index.astro`. Banner (island React):
  `apps/web/src/components/legal/CookieConsentBanner.client.tsx`.
- Guard de páginas session-blind: ya no es un test de vitest; vive en
  `scripts/check-web-cache-contract.ts` con las reglas en
  `scripts/web-source-contracts/rules-cache-session.ts`.

## 6. Proposed design

### 6.1 Contrato de datos (`@repo/schemas`)

En `platform-settings.schema.ts` (siempre aditivo, la clave se agrega al final del enum):

- `PlatformSettingsKeySchema`: agregar `'analytics.trackingMode'`.
- `TRACKING_MODES = ['consent', 'all'] as const`, `TrackingModeSchema = z.enum(...)`,
  `DEFAULT_TRACKING_MODE = 'consent'`.
- `TrackingModeValueSchema = z.object({ mode: TrackingModeSchema })` (valor guardado).
  Sin campo `retention` ni nada más: es un interruptor.
- `PublicTrackingModeResponseSchema = z.object({ mode: TrackingModeSchema }).strict()`:
  la lectura pública nunca expone `updatedAt` ni `updatedBy` (igual que
  `PublicSessionRecordingResponseSchema`).
- Entrada nueva en `PlatformSettingsResponseSchema` (unión discriminada).

### 6.2 Servicio (`@repo/service-core`)

En `platform-settings.service.ts`:

- `requiredReadPermission` / `requiredWritePermission`: `analytics.trackingMode` mapea
  a `ANALYTICS_TRACKING_MODE_MANAGE` (D-1, lectura y escritura colapsadas como en la grabadora).
  El `default: never` fuerza a completar ambos mapas.
- `UpsertInputSchema`: entrada `analytics.trackingMode` con `TrackingModeValueSchema`
  (escritura completa, no hay merge).
- `getTrackingMode(): Promise<TrackingMode>`: lector **sin actor** (lo usa el endpoint
  público). Fila ausente o valor inválido: `'consent'` + `logger.warn` en el inválido.
  El error de lectura de DB **no se traga** (propaga, la ruta responde 500 y la web cae
  a `consent`).
- `getTrackingModeState(): Promise<{ mode: TrackingMode; since: Date | null }>`: lo mismo
  más `updated_at` de la fila (`null` si nunca se escribió). Lo consume HOS-3217 para
  marcar en el gráfico el salto `consent` a `all`. `updated_at` es `timestamp` sin zona:
  convertir con la misma convención que el resto de `platform_settings` y testearlo.
- Actualizar el docblock de cabecera del servicio con el permiso de la nueva clave.

### 6.3 Endpoint público

`apps/api/src/routes/platform-settings/public/tracking-mode.ts`, copia estructural de
`session-recording.ts`:

- `GET /api/v1/public/tracking-mode` (montaje en `apps/api/src/routes/index.ts`, junto a
  la línea 491, con comentario de la spec).
- `createPublicRoute`, `skipAuth: true`, `customRateLimit` 100/min,
  `responseSchema: PublicTrackingModeResponseSchema`.
- `Cache-Control: public, max-age=30, s-maxage=30`, exportado como
  `TRACKING_MODE_CACHE_CONTROL`, puesto solo **después** de una lectura exitosa (una
  respuesta de error nunca lleva `public`).
- NO se agrega a `PUBLIC_CACHE_ENDPOINTS` (el caché en proceso tiene un TTL global no
  atado a 60 s; el mismo guard de `session-recording` lo verifica).
- Frescura: peor caso tras un cambio es 30 s en el edge + 30 s en el navegador. Un
  cambio `all` a `consent` (el sentido que importa legalmente) tarda como máximo ~60 s
  más lo que tarde el documento abierto en volver a leer el modo (ver 6.5).
- Contrato de errores (`apps/api/docs/error-contract.md`): sin auth, sin parámetros; los
  únicos 4xx posibles son los de rate limit; un error de DB es 500 estándar, nunca un 4xx.
- Ninguna página SSR de `apps/web` consulta este endpoint (regla session-blind): la web
  lo llama solo desde el navegador.

### 6.4 Admin

- `apps/admin/src/hooks/use-platform-setting.ts`: agregar `TrackingModeValue` al tipo
  `PlatformSettingValue<K>`.
- Nueva feature `apps/admin/src/features/tracking-mode/components/TrackingModeCard.tsx`
  (+ `__tests__/TrackingModeCard.test.tsx`), Tailwind + componentes shadcn, modelada sobre
  `SessionRecordingCard`:
  - No se renderiza sin `ANALYTICS_TRACKING_MODE_MANAGE`.
  - Muestra el modo vigente (badge), una explicación de una línea de cada modo, y
    "cambiado el <fecha> por <usuario>" cuando hay fila.
  - Cambiar de modo siempre pasa por un `AlertDialog` de confirmación. El texto del
    diálogo para pasar a `all` dice explícitamente que se medirá también a quienes no
    aceptaron cookies y que la grabadora de sesiones sigue exigiendo consentimiento.
  - El estado visible es solo lo que la API confirmó: una escritura fallida no lo mueve.
- Montaje en `apps/admin/src/routes/_authed/platform/critical/index.tsx` justo debajo de
  `<SessionRecordingCard />` (línea ~104).
- Copy en `packages/i18n/src/locales/{es,en,pt}/admin-pages.json` bajo
  `systemSettings.critical.trackingMode`.

### 6.5 Web: una sola función de permiso

Módulo nuevo `apps/web/src/lib/analytics/tracking-mode.ts` (utilidad en kebab-case, RO-RO,
JSDoc):

- `TRACKING_MODE_ENDPOINT_PATH = '/api/v1/public/tracking-mode'`.
- Estado de módulo `currentMode: TrackingMode`, **inicial `'consent'`** (fail-closed):
  mientras no haya una respuesta 200 válida, el modo vigente es `consent`.
- `loadTrackingMode({ fetchImpl?, timeoutMs? })`: `fetch` con `AbortController`,
  `credentials: 'omit'`, timeout `TRACKING_MODE_TIMEOUT_MS = 2000`; cualquier no-200, body
  fuera de `{ mode }`, error de red o timeout resuelve `'consent'`. Nunca lanza. Mismo
  esquema defensivo que `isSwitchOn()` de `umami-recorder.ts`.
- `ensureTrackingModeLoaded()`: memoiza la promesa; reutiliza el valor mientras no pasen
  `TRACKING_MODE_TTL_MS = 120_000` y vuelve a leer en el siguiente `astro:page-load` pasado
  el TTL (un documento abierto durante horas no queda atrapado en `all`).
- `isAnalyticsAllowed(): boolean` = `getConsent()?.analytics === true || currentMode === 'all'`.
  Es síncrona y es **la única** que decide medición de Umami.
- Evento `TRACKING_MODE_CHANGED_EVENT = 'analytics-tracking-mode:changed'` (detail
  `{ mode }`), despachado solo cuando el modo vigente cambia.

Cableado, con el comportamiento exacto:

| Módulo | Cambio |
|---|---|
| `umami-loader.ts` | Con consentimiento, igual que hoy (inyecta sin esperar el modo). Sin consentimiento: `await ensureTrackingModeLoaded()`; si `all`, quita el flag `umami.disabled` e inyecta. Escucha `TRACKING_MODE_CHANGED_EVENT`: a `all` inyecta; a `consent` sin consentimiento pone `umami.disabled`. En revocación de consentimiento solo pone `umami.disabled` si `isAnalyticsAllowed()` es falso después de revocar. |
| `umami-pageview.ts` | `hasAnalyticsConsent()` pasa a `isAnalyticsAllowed()`. Si no hay consentimiento, `countCurrentPage` espera `ensureTrackingModeLoaded()` (con su timeout, acotado) **antes** de decidir; con consentimiento no espera. Un cambio del modo a `all` recuenta la página actual una vez (igual que una concesión). |
| `umami-client.ts` | `hasAnalyticsConsent()` pasa a `isAnalyticsAllowed()` en eventos e identify. La revocación de consentimiento solo ejecuta `forgetIdentityOnRevocation` (que recarga si había identidad) cuando `isAnalyticsAllowed()` sigue siendo falso. Un cambio del modo a `consent` no recarga: los gates detienen los envíos. |
| `umami-identity-gate.ts` | `shouldHoldForVisitorIdentity()` usa `isAnalyticsAllowed()`. |
| `umami-recorder.ts` | Sin cambio funcional: `consentGranted()` sigue leyendo `getConsent()` directo. Se agrega un comentario que cita esta spec y los tests de 8. |

### 6.6 Textos legales

El modo cambia lo que es verdad, así que el texto tiene que resolverse **en el cliente**
(las páginas legales son SSR y no pueden leer el modo, regla session-blind):

- Texto base SSR **neutral y verdadero en ambos modos** (la medición de uso con Umami
  puede ocurrir sin tu elección según la configuración; con tu consentimiento se suman las
  grabaciones de sesión y los mapas de calor). Es lo que ve el HTML cacheado y quien no
  ejecuta JS.
- Island nueva `apps/web/src/components/legal/TrackingModeNotice.client.tsx` que lee el
  modo (`ensureTrackingModeLoaded`) y reemplaza el párrafo por la versión exacta del modo:
  - `consent`: texto actual (solo con consentimiento; sin él, solo rendimiento agregado
    con Cloudflare Web Analytics).
  - `all`: dice **en términos claros** que se mide **cada visita**, aceptes o no las cookies
    de analítica; que, si iniciaste sesión, esa medición puede quedar asociada al identificador
    interno de tu cuenta (nunca a tu email); que hoy no hay una opción para excluirte de esa
    medición (D-3); y que el consentimiento de analítica rige solo las grabaciones de sesión y
    los mapas de calor.
- El banner (`CookieConsentBanner.client.tsx`) ya es una island: la descripción de la
  categoría `analytics` usa la clave de `all` cuando el modo es `all`.
- Claves nuevas en es/en/pt: `cookieConsent.categories.analytics.descriptionAllMode`,
  `cookies.trackingMode.{neutral,consent,all}`, `privacy.trackingMode.{neutral,consent,all}`.
  Las claves existentes de `consent` se conservan literalmente.
- La redacción final la aprueba el dueño al revisar el PR (D-4). No se agrega ningún control
  de exclusión ni enlace de baja (D-3); el copy `all` no debe sugerir que existe uno.

### 6.7 Documentación

- `docs/guides/view-tracking-privacy.md`: sección "Modo de medición" (qué es, default,
  cómo se cambia, qué no cambia, la grabadora).
- Cabeceras de `UmamiScript.astro`, `umami-loader.ts` y `umami-pageview.ts`: dejar de
  afirmar que nada carga antes del consentimiento; apuntar a `tracking-mode.ts`.

### 6.8 Permiso nuevo `ANALYTICS_TRACKING_MODE_MANAGE` (D-1)

Se sigue exactamente el camino de `ANALYTICS_SESSION_RECORDING_MANAGE` (HOS-2347):

1. **Enum** `PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE = 'analytics.trackingMode.manage'`
   en `packages/schemas/src/enums/permission.enum.ts`, justo debajo de la entrada de la
   grabadora (el orden del enum define el orden del tipo en Postgres). El valor sigue la forma
   `<dominio>.<camelCase>.manage` del hermano. El guard
   `packages/schemas/test/enums/permission-naming-convention.guard.test.ts` no lo toca: solo
   congela los 13 valores cuyo prefijo punteado duplica una familia camelCase existente, y
   `analytics.trackingMode` no tiene familia `analyticsTrackingMode`. Se verifica corriéndolo.
2. **Inventarios congelados** que hay que actualizar a mano en el mismo PR:
   `packages/schemas/test/enums/permission-values.frozen.json` (lista de valores),
   `packages/schemas/test/enums/__snapshots__/enums.snapshot.test.ts.snap`,
   `packages/schemas/test/enums/permission.enum.test.ts` y
   `permission-catalog-completeness.test.ts` si comparan conteos, y
   `packages/schemas/test/utils/permission-system-fallback.guard.test.ts` (la clave cae en la
   categoría `SYSTEM` por prefijo, como la de la grabadora: se agrega a su lista nombrada, o se le
   da categoría en `packages/schemas/src/utils/permission-grouping.ts`; recomendado: la lista,
   mismo criterio que el precedente).
3. **Migración estructural** (carril 1): `pnpm db:generate` produce el
   `ALTER TYPE "public"."permission_enum" ADD VALUE 'analytics.trackingMode.manage' ...`
   (siguiente número tras `0324`, más su `meta/*_snapshot.json`). El valor nuevo solo se agrega
   en esa migración y no se usa dentro de ella, así que `ADD VALUE` en la transacción es seguro
   (mismo razonamiento que la `0231`).
4. **Quién lo recibe por defecto: solo SUPER_ADMIN**, igual que
   `ANALYTICS_SESSION_RECORDING_MANAGE`. Es una decisión de privacidad con consecuencias legales;
   ADMIN y EDITOR no lo reciben. No se agrega a `SUPER_ADMIN_EXCLUSIVE_PERMISSIONS`
   (`packages/schemas/src/entities/permission/permission.super-admin-exclusive.schema.ts`):
   queda extensible por override por usuario, como el precedente.
5. **Seed dual-write (obligatorio)**, en el mismo PR:
   - baseline: `packages/seed/src/required/rolePermissions.seed.ts`, en el bloque de SUPER_ADMIN
     junto a la línea de la grabadora (~281), para las bases nuevas;
   - data-migration numerada creada con `pnpm db:seed:make hos-3216-tracking-mode-permission`
     (siguiente número tras `0251` en `packages/seed/src/data-migrations/`), con el mismo
     contenido que la `0182` (un `insert ... onConflictDoNothing` del grant a SUPER_ADMIN) y su
     test espejo en `packages/seed/test/data-migrations/`, para staging y producción.
   - Orden en un entorno vivo: `db:migrate` primero y `db:seed:migrate` después (sin la
     migración, el valor falla con `invalid input value for enum permission_enum`).
   - El guard `scripts/check-seed-dual-write.sh` exige ambos lados en el mismo PR.
6. **Consumidores:** el mapa del servicio (6.2), `TrackingModeCard` (6.4) y, en HOS-3217, sus
   rutas y pantallas de admin. Las pantallas que ya usaban el gate de la grabadora no cambian.

## 7. Data model / contracts

- **La clave del setting no necesita migración.** `platform_settings.key` es `varchar`; la fila
  no existe hasta la primera escritura y su ausencia significa `consent` ("producción arranca en
  `consent`" se cumple por construcción).
- **Sí hay migración por el permiso nuevo** (6.8): un `ALTER TYPE ... ADD VALUE` estructural
  (carril 1) y una data-migration de seed + baseline (carril 3, dual-write).
- **Env vars: ninguna nueva.** La web ya conoce la URL de la API (`getApiUrl` de
  `@/lib/env`) y la ruta usa el mismo rate limit y caché que `session-recording`.
- **Permiso nuevo** `ANALYTICS_TRACKING_MODE_MANAGE` (D-1, 6.8), solo SUPER_ADMIN por defecto.
- Contrato nuevo en `@repo/schemas`: `TrackingModeSchema`, `TrackingModeValueSchema`,
  `PublicTrackingModeResponseSchema`, clave `analytics.trackingMode`.
- Endpoint nuevo: `GET /api/v1/public/tracking-mode` (200 `{ mode }`, 429, 500).
- Endpoint existente sin cambios de forma: `GET|PATCH /api/v1/admin/platform-settings/analytics.trackingMode`.

## 8. UX / UI behavior

- Admin, `Plataforma > Críticos`: tarjeta "Modo de medición" con el modo vigente. Al
  cambiar, diálogo de confirmación. Error de escritura: mensaje en línea, el modo mostrado
  no cambia.
- Web, visitante sin consentimiento y modo `consent`: idéntico a hoy (cero requests a
  Umami).
- Web, visitante sin consentimiento y modo `all`: el tracker se inyecta, hay pageview y
  eventos; el banner sigue apareciendo (donde hoy aparece) con la descripción del modo
  `all`. Aceptar o rechazar no cambia la medición; sí habilita o no la grabadora.
- Aviso: `StandaloneLayout` (presentaciones, brochure) no tiene banner. En modo `all` esas
  páginas se miden igual; en modo `consent` solo se miden si el visitante ya había
  aceptado en otra página.

## 9. Acceptance criteria

Escenarios (Given / When / Then):

- AC-1 Given la clave sin escribir, when GET `/api/v1/public/tracking-mode`, then 200
  `{ "mode": "consent" }` con `Cache-Control: public, max-age=30, s-maxage=30`.
- AC-2 Given la clave con un valor inválido, when GET, then 200 `{ "mode": "consent" }` y
  un warning en el log.
- AC-3 Given un error de lectura de DB, when GET, then 500 sin header `public`.
- AC-4 Given un admin sin `ANALYTICS_TRACKING_MODE_MANAGE` (incluido uno que sí tiene
  `ANALYTICS_SESSION_RECORDING_MANAGE`), when GET o PATCH de la clave, then 403 del gate del
  servicio; and la tarjeta no se renderiza.
- AC-4b Given SUPER_ADMIN en una base recién sembrada y en una base migrada por
  `db:seed:migrate`, then ambos tienen `ANALYTICS_TRACKING_MODE_MANAGE`, y ADMIN/EDITOR no.
- AC-5 Given SUPER_ADMIN, when confirma el cambio a `all` en el diálogo, then PATCH 200 y
  la tarjeta muestra `all` con fecha y usuario; si el PATCH falla, la tarjeta no cambia.
- AC-6 Given modo `consent` y visitante sin consentimiento, when navega, then no se
  inyecta el tracker ni se envía pageview, evento ni identify.
- AC-7 Given modo `all` y visitante sin consentimiento, when carga una página, then se
  inyecta el tracker y se envía exactamente un pageview (no dos), y los eventos de la
  página salen.
- AC-8 Given modo `all`, when el primer pageview está listo, then el modo ya fue resuelto
  (la decisión de enviar no se toma con el modo sin leer); y given el endpoint caído, lento
  (más de 2 s) o con body inválido, then se comporta como `consent`.
- AC-9 Given modo `all` y un usuario logueado sin consentimiento, when el identity gate
  corre, then retiene el primer pageview hasta que la identidad se asienta, igual que con
  consentimiento.
- AC-10 Given modo `all` sin consentimiento, when el visitante acepta analytics en el
  banner, then no se recuenta la página y no se inyecta el tracker por segunda vez.
- AC-11 Given modo `all` y consentimiento concedido, when el visitante lo revoca, then la
  medición **continúa**, no se pone `umami.disabled` y no hay recarga; and la grabadora se
  detiene en la siguiente navegación.
- AC-12 Given modo `all` y consentimiento ausente, then la grabadora **no** se inyecta,
  aunque `analytics.sessionRecording` esté encendido.
- AC-13 Given un documento en `all` cuando el admin vuelve a `consent`, when pasa el TTL y
  ocurre la siguiente página, then el modo vigente es `consent`, se pone `umami.disabled`
  y los envíos se detienen sin recargar.
- AC-14 Given cualquier modo, when se renderiza SSR cualquier página de `apps/web/src/pages`,
  then no importa `tracking-mode` ni llama al endpoint (guard session-blind verde).
- AC-15 Given cada locale (es/en/pt), then el banner, `/legal/cookies/` y `/legal/privacidad/`
  muestran un texto verdadero para el modo vigente y el HTML SSR trae el texto neutral; y en modo
  `all` el texto dice que se mide cada visita, que `identify` asocia el id interno de cuenta, y
  que no hay opción de exclusión por ahora.
- AC-16 Given el repo, then solo `umami-recorder.ts` (y `cookie-consent.ts`) leen
  `getConsent()?.analytics` dentro de `apps/web/src/lib/analytics/`; el resto decide por
  `isAnalyticsAllowed()` (guard estático).

## 10. Risks

- R-1 **Legal (el mayor).** Medir sin consentimiento y, con `identify` (D-2), asociar al
  identificador interno de cuenta a usuarios logueados que no aceptaron, es la parte más
  sensible del modo `all`, y no hay vía de exclusión (D-3, HOS-3224). Mitigaciones: default
  `consent`, switch reversible en ~60 s, copy verdadero y explícito en ambos modos, y revisión
  del texto por el dueño antes de encender `all` en producción.
- R-2 Un visitante que revocó o rechazó antes (flag `umami.disabled` persistido) pasa a
  ser medido en `all`. Es inherente al modo; el copy lo dice (D-3).
- R-3 **Doble conteo / carrera de arranque.** El primer pageview sin consentimiento espera
  el modo; si el pageview y la carga del modo se cruzan con una concesión de consentimiento
  puede contarse dos veces. Cubierto por AC-7/AC-10 y por los tests de `umami-pageview`.
- R-4 Caché: el endpoint está cacheado 30+30 s; un documento largo puede tardar hasta
  TTL (2 min) más ~60 s en notar un `all` a `consent`. Está acotado y documentado; no se
  promete corte inmediato.
- R-5 La señal de "modo no leído" debe ser `consent`, no `undefined`: cualquier bug que
  deje el estado sin inicializar tiene que fallar cerrado (por eso el estado inicial es
  `'consent'` y no hay rama `unknown`).
- R-6 Los guards actuales que afirman "nada se envía antes del consentimiento" quedan
  falsos en `all`; hay que acotarlos, no borrarlos (sección 11).
- R-7 Subir el modo cambia los números de Umami de forma discontinua; HOS-3217 lo marca en
  el gráfico, pero el dueño debe saber que `all` rompe la comparación mes contra mes.

## 11. Tests and guards

**Nuevos**

- `packages/schemas/test/entities/platformSettings/platform-settings.schema.test.ts`
  (extender): clave nueva, `TrackingModeValueSchema`, `PublicTrackingModeResponseSchema`
  estricto (rechaza `updatedAt`), entrada en la unión discriminada.
- `packages/seed/test/data-migrations/0252-hos-3216-tracking-mode-permission.test.ts` (modelo:
  el de la `0182`): inserta el grant a SUPER_ADMIN y es idempotente.
- `packages/service-core/test/services/platformSettings/platform-settings.tracking-mode.service.test.ts`
  (modelo: `platform-settings.session-recording.service.test.ts`): permisos por clave,
  `getTrackingMode` (ausente, inválido, válido, error propagado), `getTrackingModeState`.
- `apps/api/test/routes/platform-settings-tracking-mode.test.ts` (modelo:
  `platform-settings-session-recording.test.ts`): AC-1 a AC-4, el header exacto, y que la
  ruta no está en `PUBLIC_CACHE_ENDPOINTS`.
- `apps/admin/src/features/tracking-mode/components/__tests__/TrackingModeCard.test.tsx`:
  AC-4 y AC-5, el diálogo, el estado que no se mueve ante un error.
- `apps/web/test/lib/analytics/tracking-mode.test.ts`: fail-closed ante no-200, body
  inválido, timeout, error de red; estado inicial `consent`; TTL; evento de cambio;
  `isAnalyticsAllowed` en la tabla consentimiento x modo.
- `apps/web/test/lib/analytics/analytics-permission.guard.test.ts` (modelo:
  `recorder-placement.guard.test.ts`): AC-16 y AC-14 (ningún archivo de `src/pages` ni
  componente servidor importa `tracking-mode`).
- `packages/i18n/test/tracking-mode-legal-copy.guard.test.ts` (modelo:
  `session-recording-legal-copy.guard.test.ts`): las claves neutral/consent/all existen en
  es/en/pt, el texto `all` dice que la medición ocurre sin elección y que el consentimiento
  rige las grabaciones, y el texto `consent` conserva "sin ese consentimiento".

**Modificados (inventarios del permiso nuevo: `permission-values.frozen.json`, el snapshot de
enums, `permission.enum.test.ts`, `permission-catalog-completeness.test.ts`,
`permission-system-fallback.guard.test.ts`, `permission-naming-convention.guard.test.ts` como
verificación; y los de "nada antes del consentimiento" pasan a modo `consent` y se duplican
para `all`)**

- `apps/web/test/lib/analytics/umami-loader.test.ts`, `umami-pageview.test.ts`,
  `umami-first-pageview-gate.test.ts`, `umami-client.test.ts`,
  `umami-client-identify-order.test.ts`: fijar el modo en `consent` en el `beforeEach` y
  agregar los casos de AC-7 a AC-11.
- `apps/web/test/lib/analytics/umami-recorder.test.ts`: caso nuevo AC-12 y AC-11 (la
  grabadora no se carga en `all` sin consentimiento; revocar la detiene).
- `apps/web/test/components/analytics/umami-script.test.ts`,
  `apps/web/test/helpers/umami-tracker-stub.ts`: ajustar al estado de módulo nuevo.
- `apps/web/test/pages/legal-pages-copy.test.ts`,
  `apps/web/test/lib/cookie-consent.session-recording-copy.test.tsx`,
  `packages/i18n/test/session-recording-legal-copy.guard.test.ts`: no deben romperse por las
  claves nuevas; revisar los que afirman la frase "sin ese consentimiento".
- Guard session-blind (`scripts/web-source-contracts/rules-cache-session.ts`,
  `scripts/__tests__/check-web-cache-contract.test.ts`): sin cambio de regla; correrlo
  como verificación (AC-14).

## 12. Implementation plan

Orden y atomicidad (cada ítem es un commit o un PR chico; 1 a 3 son backend, 4 es admin,
5 a 7 web, 8 contenido):

0. **T-0 Permiso nuevo** (6.8), PR propio y primero: enum, inventarios congelados,
   `pnpm db:generate` + migración, baseline en `rolePermissions.seed.ts`, data-migration con
   `pnpm db:seed:make` y su test, y corrida de los guards de permisos y de dual-write. Los
   demás pasos lo consumen (HOS-3217 también).
1. **T-1 Schemas.** Clave, `TrackingModeSchema`, valor, respuesta pública, unión
   discriminada + tests de schema. (`packages/schemas`)
2. **T-2 Servicio.** Mapas de permiso (con el permiso nuevo), `UpsertInputSchema`, `getTrackingMode`,
   `getTrackingModeState`, docblock + tests. (`packages/service-core`)
3. **T-3 Endpoint público.** `tracking-mode.ts`, montaje en `routes/index.ts`, test de
   ruta, nota en la doc de la API si hay listado de endpoints públicos. (`apps/api`)
4. **T-4 Admin.** Tipo en `use-platform-setting.ts`, `TrackingModeCard`, montaje, i18n admin
   es/en/pt, test.
5. **T-5 `tracking-mode.ts` en la web** + `tracking-mode.test.ts`. Sin cablear todavía
   (nadie lo usa: sin efecto en runtime).
6. **T-6 Cableado.** Loader, pageview, client e identity gate sobre
   `isAnalyticsAllowed()`; ajuste de los tests existentes a modo `consent` y casos `all`.
   Este es el único paso que cambia el comportamiento y, con el default `consent`, no lo
   cambia en producción.
7. **T-7 Candado de la grabadora.** Tests AC-11/AC-12 en `umami-recorder.test.ts`, comentario
   en `umami-recorder.ts` y `analytics-permission.guard.test.ts` (AC-14, AC-16).
8. **T-8 Textos legales.** Claves es/en/pt, `TrackingModeNotice.client.tsx`, banner, páginas
   `cookies` y `privacidad`, guard de i18n. El dueño aprueba la redacción al revisar el PR (D-4);
   el texto `all` incluye que se mide cada visita y que no hay exclusión (D-3).
9. **T-9 Documentación.** `docs/guides/view-tracking-privacy.md` y cabeceras.
10. **T-10 Smoke en staging** (`status-needs-smoke-staging`): con el modo en `consent`
    verificar cero requests a Umami para un visitante sin consentimiento; pasar a `all` en el
    admin, verificar tracker + un pageview, esperar el TTL y volver a `consent`; con
    consentimiento y `all`, revocar y comprobar que la grabadora se corta; leer el banner y
    las políticas en los tres idiomas. La grabadora y el caché de Cloudflare solo se ven acá.

Los pasos 0 a 3 son independientes de la web y se pueden mergear sin riesgo. HOS-3217
depende de 0, 1 y 2 (`getTrackingModeState`).

## 13. Open questions

Ninguna que bloquee la implementación. Las tres preguntas originales quedaron resueltas por el
dueño el 2026-12-24 y están registradas como D-1 (permiso nuevo), D-2 (`identify` incluido) y
D-3/D-4 (sin exclusión por ahora, redacción aprobada por el dueño en la revisión). La política de
exclusión se retoma en HOS-3224.

## 14. Linear

Canonical tracking:
HOS-3216

Bloquea a HOS-3217 (página pública de estadísticas para ventas).
