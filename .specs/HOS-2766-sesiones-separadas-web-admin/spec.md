---
title: Sesiones separadas para la web y el panel de admin
linear: HOS-2766
statusSource: linear
created: 2026-12-09
type: feature
smoke:
  - staging
  - prod
smokeLabels:
  - status-needs-smoke-staging
  - status-needs-smoke-prod
areas:
  - api
  - admin
  - web
  - db
  - auth
---

# Sesiones separadas para la web y el panel de admin

## 1. Resumen

Hoy la web (`hospeda.com.ar`) y el admin (`admin.hospeda.com.ar`) comparten **una sola
sesión** de Better Auth (BA). Entrar con una cuenta en una cambia la cuenta en la otra. En
el smoke de prod del 02/12 y 03/12 eso costó más de diez re-logins.

Esta spec separa las sesiones con **dos instancias de BA dentro de la misma API**, sobre las
mismas tablas:

| | Instancia `web` (sin cambios de comportamiento) | Instancia `admin` (nueva) |
|---|---|---|
| Base path | `/api/auth` | `/api/admin-auth` |
| Cookie | `better-auth.*` / `hospeda-staging.*` | `hospeda-admin.*` / `hospeda-staging-admin.*` |
| Secreto | `HOSPEDA_BETTER_AUTH_SECRET` | `HOSPEDA_BETTER_AUTH_ADMIN_SECRET` (nuevo, distinto) |
| Plugins | `admin()`, `expo()`, sandbox guard, MCP (`jwt`/`oauthProvider`) | `admin()`, sandbox guard, guard de superficie |
| Login | email+password, Google, Facebook, alta | **solo** email+password, sin alta |
| Fila en `session` | `surface = 'web'` | `surface = 'admin'` |

La API elige la instancia por ruta (`/api/v1/admin/*` → admin) o, para el resto, por el
header explícito `x-hospeda-surface: admin` que manda el admin. Sin header, web.

El diseño se validó con un **spike ejecutado** (better-auth 1.7.25 contra una base real,
16/16 tests): `../hospeda-hos-2766-session-spike/apps/api/test/spike/hos-2766-dual-instance.spike.test.ts`
(sin commitear). Sus hallazgos están en §5.4 y condicionan el diseño.

## 2. Decisiones del owner (2026-12-09, una por una, FINALES)

| # | Decisión |
|---|---|
| D-1 | El admin tiene **su propia página de login** (`admin…/auth/signin`), hecha con el formulario de `@repo/auth-ui`. `authed-guard.ts` deja de redirigir a la web. |
| D-2 | Login del admin **solo email y contraseña**. Sin login social, sin callbacks de proveedor nuevos. Una cuenta staff creada solo con Google usa el flujo «crear contraseña» que ya existe en la web. |
| D-3 | «Olvidé mi contraseña» en el admin **reusa el flujo de la web**, con un `callbackUrl` de vuelta al login del admin. |
| D-4 | El tope de 10 sesiones pasa a ser **por app**. Columna nueva `surface` en `session` (`web` \| `admin`). La instancia admin además **rechaza toda fila cuya `surface` no sea `admin`** (defensa en profundidad). |
| D-5 | **Banear una cuenta cierra sus sesiones** abiertas en las dos apps. Entra en esta spec aunque el bug exista hoy. |
| D-6 | La **pantalla de ban** del admin queda como follow-up (**HOS-2954**) (2026-12-09). Esta spec entrega el servicio, las rutas `ban`/`unban` y sus tests. |
| D-7 | Las rutas de ban se protegen con **`USER_BLOCK`**, que **sale de `CLIENT_MANAGER`** (rol de cliente, no staff) con dual-write de seed (2026-12-09). |
| D-8 | Una cuenta sin `ACCESS_PANEL_ADMIN` va al **`/auth/forbidden` del admin**, que muestra la cuenta admin y deja cerrar esa sesión (2026-12-09). |
| D-9 | **Dos PRs, no tres** (2026-12-09). Lo que era PR 2 y PR 3 se fusiona en un solo PR 2. Motivo: el PR 2 original no puede pasar el CI solo (las rutas del admin leerían la sesión admin antes de que el admin tenga cómo crearla), y los dos se promovían juntos a `main` de todas formas. |

## 3. Problema

1. **Una sola cookie para dos apps.** BA escribe `<prefix>.session_token` con
   `crossSubDomainCookies` sobre el apex (`apps/api/src/lib/auth.ts:681-687`,
   `apps/api/src/lib/auth-cookie-domain.ts`). Web, admin y api la reciben igual. No hay forma
   de tener dos cuentas a la vez.
2. **En local pasa lo mismo.** Las cookies no distinguen puerto: web (`:4321`) y admin
   (`:3000`) hablan con la api (`:3001`) en `localhost` y comparten la cookie.
3. **El admin no tiene login propio.** `decideAuthedGuard` manda al login de la web con un
   `callbackUrl` absoluto (`apps/admin/src/lib/authed-guard.ts:101-111,127-132`;
   `apps/admin/src/routes/auth/index.tsx` rebota a `/`).
4. **Banear no cierra sesiones.** El gate de ban del plugin `admin()` corre en
   `databaseHooks.session.create.before`: solo frena sesiones NUEVAS. El spike (test 6)
   midió que las existentes siguen resolviendo, con y sin cookie cache, y que quedan sus 2
   filas en `session`.

## 4. Objetivos

- G-1: sesiones independientes web/admin en el mismo navegador, en prod, staging y local.
- G-2: una sesión web no autentica ninguna ruta `/api/v1/admin/*`, ni ningún endpoint de BA
  del admin; y al revés.
- G-3: logout aislado por app.
- G-4: tope de 10 sesiones por app; la web nunca desaloja una sesión del admin.
- G-5: login propio del admin (email+password), olvidé-contraseña vía web con vuelta al
  admin.
- G-6: un único camino para banear, que borra las sesiones de las dos apps.
- G-7: web, mobile (Expo) y OAuth del MCP sin cambios de comportamiento.

## 5. Estado actual verificado (`origin/staging` @ `3e4cd8809a`)

### 5.1 Configuración de BA (`apps/api/src/lib/auth.ts`, 995 líneas)

- `getAuth()` (161) cachea `buildAuth()` (179). `AuthInstance = ReturnType<typeof buildAuth>`
  (136): el tipo se deriva del builder porque BA 1.6+ hace `Auth` invariante sobre sus
  opciones (comentario 127-135). Cualquier refactor tiene que conservar esa inferencia.
- `betterAuth({...})` en 210; `basePath: AUTH_BASE_PATH` (213), constante
  `'/api/auth'` en `apps/api/src/lib/mcp-well-known.ts:32`.
- `session.additionalFields.authMethod` (289-292), seteado en el hook `session.create.before`
  (765-772). Es el patrón a copiar para `surface`.
- `plugins` (548-651): `admin()` (597-616, se queda **solo** por el gate de ban, ver
  550-596 y `apps/api/src/lib/auth-admin-access.ts`), `expo()` (638),
  `createSandboxAccountAuthGuard` (645), `...mcpOAuth.plugins` (650).
- `advanced.cookiePrefix: resolveAuthCookiePrefix({ deployEnv })` (670);
  `crossSubDomainCookies` (681-687).
- `databaseHooks.session.create.before` (707): guard de cuenta borrada (728-737) y tope FIFO
  `MAX_SESSIONS_PER_USER = 10` (94) con una consulta **ciega a la app**: filtra solo por
  `userId` (740-762).
- `trustedOrigins: [...parseTrustedOrigins(), 'hospeda://']` (962).
- `sendResetPassword` arma el link del mail **a mano**:
  `${siteOrigin}/es/auth/reset-password?token=…` (343). Ignora el `url` que BA le pasa, y
  con él el `redirectTo` del cliente.
- No hay opción `rateLimit`: BA usa sus defaults (habilitado solo en producción, storage en
  memoria).

### 5.2 Nombre de cookie (`packages/config/src/auth-session-cookie.ts`)

`DEFAULT_AUTH_COOKIE_PREFIX = 'better-auth'` (26), `STAGING_AUTH_COOKIE_PREFIX =
'hospeda-staging'` (29), `resolveAuthCookiePrefix` (55-59), `getAuthSessionCookieNames`
(85-90). Lo consumen `auth.ts:670`, `apps/web/src/lib/middleware-helpers.ts:832-842`
(`requestHasSessionCookie`) y el guard `apps/api/test/lib/auth-cookie-prefix-wiring.guard.test.ts`.

### 5.3 Dónde está `/api/auth` escrito a mano en `apps/api/src`

| Archivo:línea | Uso |
|---|---|
| `routes/index.ts:356` | `app.route('/api/auth', betterAuthHandler)` |
| `routes/auth/handler.ts:16,155,291,392,489,702` | `getAuth()` fijo; lockout de `/sign-in/email` (105-218), `/request-password-reset` (233), `/sign-up/email` (334), `/send-verification-email` (431), catch-all (701) |
| `middlewares/rate-limit.ts:610-616` | `SESSION_READ_PATHS` incluye `/api/auth/get-session` |
| `middlewares/rate-limit.ts:650-657` | rutas OAuth del MCP (quedan web-only) |
| `middlewares/rate-limit.ts:758` | `path.startsWith('/api/auth/')` → tier `auth` |
| `middlewares/sandbox-account-guard.ts:95-130` | allowlist con `/api/auth/sign-in/email`, `/sign-out`, `oauth2/*` |
| `lib/auth-sandbox-guard.ts:72` | `${AUTH_BASE_PATH}${ctx.path}` |
| `middlewares/validation.ts:57-76` | discovery y `oauth2/*` del MCP (quedan web-only) |
| `middlewares/cache.constants.ts:67` | `NO_CACHE_ENDPOINTS` incluye `/api/auth` |
| `middlewares/cache.ts:259-262` | `AUTH_COOKIE_NAME_PREFIXES` (los dos prefijos web); `AUTH_COOKIE_KEY_SUFFIXES` (276) ya es el fallback por `.session_token` |

Otros puntos que tocan la sesión:

- `middlewares/auth.ts:117`: `getAuth().api.getSession({ headers })` fijo; 137: re-chequeo de
  cuenta borrada por request (`isUserSoftDeleted`, `lib/auth-deleted-user-guard.ts`), que
  existe justamente porque `cookieCache` (5 min) puede servir una sesión vieja.
- `utils/env-config-helpers.ts:107-139`: `REQUIRED_HEADERS` del CORS
  (`X-Client-Locale`, `X-Correlation-ID`). Un header nuevo no listado **rompe el preflight**
  de toda mutación cross-origin.
- `getAuth()` también lo usan `middlewares/mcp-auth*.ts`, `routes/well-known/index.ts`,
  `routes/profile/protected/set-password.ts`, `routes/auth/signup-as-host.ts` y
  `services/partner-application/*`. Todos son de la web y siguen con la instancia web.

### 5.4 Lo que midió el spike (evidencia)

| Test | Resultado |
|---|---|
| 1 | Dos instancias conviven en el proceso, sin ruido de consola. Una sin `admin()` también construye. |
| 2 (AC-1) | Sesiones independientes en el mismo jar: web = Alice, admin = Bob. |
| 3 (AC-2) | `sign-out` en web solo emite `Set-Cookie` del prefijo web; admin sigue con Bob. |
| 4 (AC-3) | **Con el MISMO secreto, admin acepta un token web renombrado a la cookie del admin** (`same-secret:tokenOnly` → Alice). Con secretos distintos lo rechaza (`diff-secret:tokenOnly` → sin sesión). **`cookiePrefix` no es una frontera de seguridad.** |
| 4b | Con el mismo secreto, el `sign-out` del admin con un token web **borra la fila de la web** (comparten tabla). |
| 5 | El tope es **ciego a la instancia** (FIFO): 10 web + 1 admin desalojan la web más vieja; 10 web más desalojan la del admin. |
| 6 | El ban (`users.banned = true`) frena logins nuevos en las dos (403 `BANNED_USER`) pero **las sesiones existentes siguen resolviendo** y sus filas quedan. |
| 7 | El rate limit en memoria de BA es **compartido**: 3 fallos en web dejan 429 al admin para la misma IP. La clave es IP + path relativo al `basePath` y el `Map` es de módulo. |

Verificado en el fuente instalado (`better-auth/dist/api/rate-limiter/index.mjs:6,196-248`):
`const memory = new Map()` a nivel módulo; `createRateLimitKey(ip, path)` con
`path = normalizePathname(req.url, basePath)`; si existe `rateLimit.customStorage` se usa
en vez de la memoria (197), con la interfaz `consume(key, rule) → { allowed, retryAfter }`.

### 5.5 Admin

- `apps/admin/src/lib/auth-client.ts:58-62`: `createAuthClient({ basePath: '/api/auth', plugins: [adminClient()] })`.
- `apps/admin/src/lib/auth-session.ts:180-230` (`resolveAuthSession`): SSR que reenvía la
  cookie del navegador a `/api/auth/get-session` (196) y a `/api/v1/public/auth/me` (201).
- `apps/admin/src/lib/api/client.ts:37-64` (`fetchApi`): `credentials: 'include'`, sin
  header de app.
- **`fetch` crudos** hacia la API (no pasan por `fetchApi`):
  `routes/auth/change-password.tsx:117` y `routes/_authed/account/security/change-password.tsx:96`
  (`/api/v1/protected/auth/change-password`), `routes/_authed/ai/-components/stream-chat.ts:110`
  (`/api/v1/protected/ai/*`), `features/accommodations/hooks/useAiTextImprove.ts:341`
  (`/api/v1/protected/ai/text-improve`), `features/posts/components/AiPostGeneratePanel.tsx:176`
  y `hooks/use-media-upload.ts:115` (`/api/v1/admin/*`).
- El admin llama muchas rutas `/api/v1/protected/*` vía `fetchApi` (ej.
  `hooks/use-whats-new.ts:134`, `hooks/useFeatureFlag.ts:16`, `lib/dashboard-sources/host.ts`).
  Por eso el header es indispensable: la ruta sola no alcanza.
- Logout: `contexts/auth-context.tsx:308-316` (`handleSignOut`),
  `integrations/clerk/header-user.tsx:90-98` y `routes/auth/forbidden.tsx:74-95` navegan a `/`.
- `routes/auth.tsx:53-68`: con sesión, todo `/auth/*` (salvo `forbidden` y `change-password`)
  redirige a `/`.
- `authed-guard.ts:134-142`: sin `ACCESS_PANEL_ADMIN` → página de acceso denegado de la
  **web** (`/{lang}/acceso-denegado/`, HOS-609). La del admin (`routes/auth/forbidden.tsx`)
  muestra el email de la sesión y un botón de salir.
- Claves i18n huérfanas de antes de SPEC-182: `admin-pages.auth.signin.*`
  (`packages/i18n/src/locales/{es,en,pt}/admin-pages.json`).

### 5.6 Web: olvidé mi contraseña

`apps/web/src/pages/[lang]/auth/forgot-password.astro:34` arma `resetPasswordUrl` y
`ForgotPassword.client.tsx:84` lo manda como `redirectTo`. `reset-password.astro:42` y
`ResetPassword.client.tsx:65` vuelven al login **de la web**. No hay `callbackUrl` en el
flujo, y el mail (§5.1, `auth.ts:343`) tampoco lo llevaría. La allowlist de `callbackUrl`
ya admite el origen del admin (`apps/web/src/lib/auth-callback.ts:111-150`,
`validateCallbackUrl`). **D-3 necesita un cambio chico en web y en el mail** (§6.11).

### 5.7 Ban: todos los caminos que escriben `users.banned` (investigación D-5)

**Ningún código de producción escribe `users.banned = true` hoy.**

| Lugar | Qué hay |
|---|---|
| `packages/db/src/schemas/user/user.dbschema.ts:82,86` | columnas `banned`, `ban_reason`, `ban_expires` |
| Plugin `admin()` de BA, `/api/auth/admin/ban-user` | existe, pero responde **403 a todos**: `fullAdminRole` y `noAdminRole` no otorgan ninguna acción (`apps/api/src/lib/auth-admin-access.ts:41-50`) y `users.role` queda NULL (`auth.ts:563-579`). Nadie lo llama (`rg banUser` sin resultados). |
| `packages/schemas/src/entities/user/user.crud.schema.ts:135-137` | `UserUpdateInputSchema` **omite** `banned`, `banReason`, `banExpires`: ni el PUT/PATCH admin ni el PATCH protegido (`apps/api/src/routes/user/protected/patch.ts:32`) pueden escribirlo |
| `apps/admin/src/features/users/hooks/useUserHeaderProps.tsx:158,171` | etiqueta `BANNED` muerta: `LifecycleStatusEnum` no tiene ese valor (`packages/schemas/src/enums/lifecycle-state.enum.ts:21-26`) |
| `packages/seed/src/required/systemUser.seed.ts:104` | único escritor real: la cuenta de sistema nace baneada (no logueable). No es un camino de ban. |
| `PermissionEnum.USER_BLOCK` (`packages/schemas/src/enums/permission.enum.ts:297`) | existe y está seedeado a SUPER_ADMIN, ADMIN y CLIENT_MANAGER (`packages/seed/src/required/rolePermissions.seed.ts:173,660,930`), pero **ninguna ruta lo usa**. D-7 se lo quita a CLIENT_MANAGER. |

Lectores: el gate del plugin (`session.create.before`) y `findActiveUserForActor`
(`apps/api/src/middlewares/active-user-lookup.ts:27-62`, para bearer MCP y WhatsApp).

Ya existe el helper para cerrar sesiones: `revokeUserSessions({ userId, tx })`
(`packages/service-core/src/services/user/user.session-revocation.ts:42-56`), que borra
**todas** las filas del usuario (las dos apps) y que el soft-delete ya usa
(`user.service.ts:942-984`).

Conclusión: esta spec **define el único camino de ban** (§6.10), que escribe el ban y borra
las sesiones en la misma transacción.

## 6. Diseño

### 6.1 Vocabulario compartido en `@repo/config`

Archivo nuevo `packages/config/src/auth-surface.ts`, exportado desde `index.ts` (admin, web,
api y e2e ya dependen de `@repo/config`):

```ts
/** The app a Better Auth session belongs to. */
export const AUTH_SURFACES = ['web', 'admin'] as const;
export type AuthSurface = (typeof AUTH_SURFACES)[number];
/** Header the admin app sends on every API call that is not under /api/v1/admin/*. */
export const AUTH_SURFACE_HEADER = 'x-hospeda-surface';
export const WEB_AUTH_BASE_PATH = '/api/auth';
export const ADMIN_AUTH_BASE_PATH = '/api/admin-auth';
```

`auth-session-cookie.ts` se extiende sin cambiar lo existente:

- `ADMIN_AUTH_COOKIE_PREFIX = 'hospeda-admin'` y
  `STAGING_ADMIN_AUTH_COOKIE_PREFIX = 'hospeda-staging-admin'`.
- `resolveAuthCookiePrefix({ deployEnv, surface = 'web' })`: `surface` es opcional y por
  defecto `'web'`, así que todo llamador actual devuelve lo mismo.
- `getAuthSessionCookieNames({ deployEnv, surface = 'web' })`, igual.

| `deployEnv` | web | admin |
|---|---|---|
| `preview` (staging) | `hospeda-staging` | `hospeda-staging-admin` |
| `prod`, `dev`, `test`, sin setear | `better-auth` | `hospeda-admin` |

Staging y prod comparten el apex, así que el prefijo admin también es distinto por entorno.
En local el prefijo admin difiere del web: **las sesiones quedan separadas sin configurar
nada**.

`apps/api/src/lib/mcp-well-known.ts:32` pasa a `export const AUTH_BASE_PATH = WEB_AUTH_BASE_PATH;`
(el issuer del MCP no cambia).

### 6.2 Builder compartido (`apps/api/src/lib/auth.ts` + archivos nuevos)

`auth.ts` ya tiene 995 líneas (tope 500). PR 1 lo parte:

| Archivo nuevo | Contenido |
|---|---|
| `lib/auth-base-options.ts` | `buildBaseAuthOptions(input: BaseAuthOptionsInput)`: `database`, `user`, `session` (con `surface`), `emailAndPassword` (hash/verify y, si `input.passwordReset`, `sendResetPassword`/`onPasswordReset`), `emailVerification` (solo web), `account`, `advanced` (cookies), `databaseHooks` y `trustedOrigins`. Devuelve un literal **sin anotación de tipo** para que `betterAuth()` siga infiriendo `additionalFields`. |
| `lib/auth-session-hooks.ts` | `createSessionCreateBefore({ surface })`: guard de cuenta borrada, tope FIFO **por `surface`** y `return { data: { ...session, authMethod, surface } }`. `sessionCreateAfter` (analytics) se mueve tal cual. |
| `lib/auth-user-hooks.ts` | los hooks `user.create.before/after` (811-945) tal cual. |
| `lib/auth-admin.ts` | `buildAdminAuth()`, `getAdminAuth()`, `resetAdminAuth()`, `type AdminAuthInstance = ReturnType<typeof buildAdminAuth>`. |
| `lib/auth-instance.ts` | `getAuthForSurface({ surface })`: devuelve `getAuth()` o `getAdminAuth()`. |

`auth.ts` queda con `buildAuth()`/`getAuth()`/`resetAuth()`/`AuthInstance` (web), que
pasan a componer `buildBaseAuthOptions({ surface: 'web', … })` más sus plugins, `socialProviders`,
`emailVerification` y `disabledPaths` del MCP.

```ts
export interface BaseAuthOptionsInput {
    readonly surface: AuthSurface;
    readonly secret: string;
    readonly basePath: string;
    /** Per-surface prefix from resolveAuthCookiePrefix({ deployEnv, surface }). */
    readonly cookiePrefix: string;
    /** True only for web: reset mail, verification mail, sign-up hooks. */
    readonly accountLifecycle: boolean;
}
```

**PR 1 no cambia comportamiento**: la web se construye con los mismos valores, y el tope
sigue ciego hasta que exista la columna (PR 2).

### 6.3 Instancia admin (`buildAdminAuth`, PR 2)

```ts
betterAuth({
    ...buildBaseAuthOptions({
        surface: 'admin',
        secret: env.HOSPEDA_BETTER_AUTH_ADMIN_SECRET,
        basePath: ADMIN_AUTH_BASE_PATH,
        cookiePrefix: resolveAuthCookiePrefix({ deployEnv: env.HOSPEDA_DEPLOY_ENV, surface: 'admin' }),
        accountLifecycle: false
    }),
    emailAndPassword: { …base, disableSignUp: true },   // no sendResetPassword
    disabledPaths: [...ADMIN_AUTH_DISABLED_PATHS],
    rateLimit: { customStorage: createIsolatedRateLimitStorage() },
    plugins: [
        admin({ defaultRole: RoleEnum.USER, adminRoles: [RoleEnum.SUPER_ADMIN, RoleEnum.ADMIN], roles: adminPluginRoles }),
        createSandboxAccountAuthGuard({ readSandboxFlag: readSandboxAccountFlag, basePath: ADMIN_AUTH_BASE_PATH }),
        createSessionSurfaceGuard({ surface: 'admin' })
    ]
});
```

- **Sin** `socialProviders`, `expo()`, ni plugins MCP (D-2; MCP fuera de alcance).
- `admin()` se mantiene: es el gate de ban en `session.create.before` y su campo `role` es
  parte del esquema que BA valida (`auth.ts:553-561`).
- `ADMIN_AUTH_DISABLED_PATHS` (en `lib/auth-admin.ts`): todo endpoint de BA que no esté en
  la allowlist `ADMIN_AUTH_ALLOWED_PATHS = ['/sign-in/email', '/sign-out', '/get-session', '/ok', '/error']`
  (más `/admin/*` del plugin, que igual responde 403). Incluye `/sign-up/email`,
  `/request-password-reset`, `/reset-password`, `/send-verification-email`, `/verify-email`,
  `/sign-in/social`, `/update-user`, `/change-email`, `/change-password`, `/set-password`,
  `/delete-user`, `/list-sessions`, `/revoke-session`, `/revoke-sessions`,
  `/revoke-other-sessions`, `/update-session`, `/link-social`, `/unlink-account`,
  `/list-accounts`, `/refresh-token`, `/get-access-token`, `/account-info`.
  `/list-sessions` y `/revoke-*-sessions` se apagan porque BA lista y borra **por usuario,
  sin mirar la app**: desde el admin borrarían sesiones de la web.
  BA compara `disabledPaths` por **igualdad exacta** del path normalizado
  (`better-auth/dist/api/index.mjs:169-171`): los paths con parámetro
  (`/reset-password/:token`, `/callback/:id`, `/delete-user/callback`) no se pueden apagar
  así. Son inertes en esta instancia (sin proveedores, sin `sendResetPassword`); queda
  documentado como punto ciego del test de §6.12.
- `rateLimit.customStorage`: `createIsolatedRateLimitStorage()` en
  `lib/auth-rate-limit-storage.ts`, un `Map` propio de la instancia que implementa
  `consume(key, rule)` con la misma semántica de ventana fija que el backend en memoria de BA
  (`decideConsume`, `rate-limiter/index.mjs:25-63`). La web **no cambia** (sigue con el `Map`
  de módulo de BA), y como el admin ya no lo usa, los buckets quedan aislados (cierra el
  test 7 del spike). `enabled` sigue con el default de BA (solo producción); el builder
  acepta `rateLimitEnabled` para que el test de integración lo fuerce.

### 6.4 Columna `surface` y tope por app (D-4)

Drizzle (`packages/db/src/schemas/user/session.dbschema.ts`), patrón de `check()` de
`whatsapp-pending-action.dbschema.ts:44-47`:

```ts
/** Which app minted this session (HOS-2766). Written once by session.create.before. */
surface: text('surface').$type<AuthSurface>().notNull().default('web'),
…
(table) => ({
    session_user_surface_created_idx: index('session_user_surface_created_idx')
        .on(table.userId, table.surface, table.createdAt),
    session_surface_check: check('session_surface_check', sql`${table.surface} IN ('web', 'admin')`)
})
```

- Migración con `pnpm db:generate` (carril estructural): quedó como
  `0290_hos2766_session_surface_and_user_block_privileged.sql`, que además suma el valor
  `user.block.privileged` al enum de permisos (D-10). `ADD COLUMN … NOT NULL DEFAULT 'web'`
  es aditivo: las filas vivas quedan `web`, que es lo que son. La columna no necesita
  data-migration; las de la spec son las de permisos: `0215` (D-7, §6.10) y
  `0216-hos-2766-super-admin-user-block-privileged` (D-10, grant a SUPER_ADMIN).
- BA: `session.additionalFields.surface = { type: 'string', required: false, input: false, defaultValue: 'web' }`
  en `buildBaseAuthOptions`. `input: false` impide que un cliente lo mande. El valor real lo
  escribe `createSessionCreateBefore({ surface })` en el `return { data }`, igual que
  `authMethod` hoy (`auth.ts:765-772`).
- Tope: la consulta de `auth.ts:740-744` agrega `eq(sessions.surface, surface)`. Cada app
  tiene sus 10; una sesión web nunca desaloja una del admin (cierra el test 5 del spike).

### 6.5 Guard de superficie (D-4, defensa en profundidad)

Dos capas, porque cubren lectores distintos:

1. **Plugin de BA** `createSessionSurfaceGuard({ surface })` en
   `lib/auth-session-surface-guard.ts`, mismo molde que `createSandboxAccountAuthGuard`
   (`lib/auth-sandbox-guard.ts:56-112`: `hooks.before`, `createAuthMiddleware`,
   `getSessionFromCtx`). Si hay sesión y su `surface !== 'admin'`, tira
   `APIError('UNAUTHORIZED', { code: 'SESSION_SURFACE_MISMATCH' })`. Corre en **todos** los
   endpoints del admin, incluidos `get-session` y `sign-out` (evita el test 4b del spike:
   un `sign-out` del admin no puede borrar una fila web). Solo en la instancia admin: en la
   web costaría una lectura extra por request en el endpoint más llamado.
2. **`authMiddleware`** (`middlewares/auth.ts:113-153`): después de `getSession`, si
   `sessionData.session.surface !== surface` elegida, el request sigue como invitado (mismo
   tratamiento que una cuenta borrada, 137-140). Corre en las dos superficies y cubre las
   rutas `/api/v1/*`.

Con secretos distintos (§6.7) esto no debería dispararse nunca. Existe para que un error de
configuración (mismo secreto en las dos variables) no reabra el agujero del test 4.

### 6.6 Elección de instancia en la API

Función pura nueva `resolveAuthSurface({ path, surfaceHeader }): AuthSurface` en
`apps/api/src/lib/auth-surface.ts`. Precedencia:

| # | Regla | Resultado |
|---|---|---|
| 1 | `path` empieza con `/api/v1/admin/` | `admin` (el header se ignora, aunque diga `web`) |
| 2 | header `x-hospeda-surface`, recortado y en minúsculas, es exactamente `admin` | `admin` |
| 3 | cualquier otro caso (sin header, valor desconocido) | `web` |

`authMiddleware` la usa: `getAuthForSurface({ surface }).api.getSession({ headers })` y
guarda `c.set('authSurface', surface)` (variable nueva en `AppBindings`, para logs y
tests). Los endpoints propios de BA no pasan por esta regla: `/api/auth/*` lo atiende la
instancia web y `/api/admin-auth/*` la admin (§6.8).

Falsificar el header solo elige cuál de las cookies **del propio navegador** se lee. Un sitio
ajeno no puede leerlas. Consecuencia buscada: una sesión web en `/api/v1/admin/*` resuelve
como invitado y la ruta responde 401 (AC-3).

**Regla de origen (revisión I-2).** Lo anterior NO alcanza para aislar el admin de la web: la
cookie admin va en el dominio apex (`crossSubDomainCookies`) y el CORS global confía en el
origen web con credenciales, así que el preflight del header **lo pasa** una página del
origen web, y el navegador adjunta la cookie admin. Un script inyectado en
`hospeda.com.ar` podría llamar a `/api/v1/admin/*` y `/api/admin-auth/*` con la sesión de un
miembro del staff. Por eso hay una regla propia (`lib/admin-origin-guard.ts`):

- Cuando la superficie resuelta es `admin` y el request trae `Origin`, ese origen tiene que
  ser el de `HOSPEDA_ADMIN_URL` (comparación exacta, sin minúsculas/mayúsculas). Si no (el
  origen web, `null`, un deep link, un host parecido), `authMiddleware` no resuelve la sesión
  admin: el request sigue como invitado y la ruta responde 401.
- El router de Better Auth admin (`/api/admin-auth/*`) responde 403 `FORBIDDEN` ante un
  `Origin` ajeno (`middlewares/admin-auth-origin-guard.ts`); `OPTIONS` pasa, lo contesta el CORS.
- La instancia admin confía solo en el origen admin (`trustedOrigins`), sin el origen web ni
  `hospeda://`. La instancia web no cambia.
- Un request SIN `Origin` (SSR del admin, server a server, contextos de request de e2e) sigue
  funcionando.

Límite: la garantía depende de que el navegador mande `Origin` en los requests cross-origin
(lo hace en todo `fetch`/XHR con credenciales). Un cliente que no es un navegador puede
falsificarlo, pero entonces tiene sus propias cookies, no las de la víctima. Los alias de
`HOSPEDA_EXTRA_TRUSTED_ORIGINS` (p. ej. `staging-admin`) no cuentan como origen admin: no se
distinguen de los alias web.

### 6.7 Variable de entorno nueva

`HOSPEDA_BETTER_AUTH_ADMIN_SECRET`, con el flujo completo del CLAUDE.md:

1. **Registro** en `packages/config/src/env-registry.hospeda.ts`, junto a la entrada de
   `HOSPEDA_BETTER_AUTH_SECRET` (244):
   - `description`: "Better Auth signing secret for the ADMIN panel instance (HOS-2766). Min 32 chars, MUST differ from HOSPEDA_BETTER_AUTH_SECRET: with a shared secret the admin accepts a web session token renamed to the admin cookie."
   - `descriptionEs`: "Secreto de firma de Better Auth para la instancia del panel de admin (HOS-2766). Mínimo 32 caracteres y DISTINTO de HOSPEDA_BETTER_AUTH_SECRET: con el mismo secreto el admin acepta un token de la web renombrado a su cookie."
   - `type: 'string'`, `required: true`, `secret: true`, `apps: ['api']`, `category: 'auth'`,
     `exampleValue`: un valor base64 de 44 caracteres distinto del de la web.
   - `howToObtain`/`howToObtainEs`: `openssl rand -base64 32`, estable entre deploys (rotarlo
     cierra todas las sesiones del admin), uno por entorno.
   - Regenerar `packages/config/generated/env-registry.json`.
2. **Zod** en `apps/api/src/utils/env-schema.ts` (junto a 91-93): `z.string().min(32, …)`,
   y en el `.superRefine` de `ApiEnvSchema` un error si es igual a
   `HOSPEDA_BETTER_AUTH_SECRET`. También en `packages/config/src/env.ts:297-300` (grupo
   `auth`).
3. **`.env.example`** de `apps/api` (junto a 564) y `apps/api/.env.test`.
4. **CI**: los workflows que ya setean el secreto web: `.github/workflows/ci.yml`,
   `e2e-pr.yml`, `e2e-nightly.yml`, `e2e-local.self-hosted.yml`, `lighthouse.yml`,
   `a11y-sweep.yml`.
5. **Docs**: `docs/guides/auth-architecture.md` y `docs/guides/auth-local-dev.md`
   (cada dev tiene que agregarla a su `apps/api/.env.local`, o la API no arranca).
6. **Coolify** (paso operativo, ver §11): el owner la setea en `hospeda-api-staging` y
   `hospeda-api-prod` **antes** de deployar PR 2 (`hops env-set api HOSPEDA_BETTER_AUTH_ADMIN_SECRET --secret`
   desde el VPS, o la UI). Al ser `required`, una API sin la variable no arranca.

### 6.8 Rutas, lockout y parametrización de `/api/auth`

- `routes/auth/handler.ts` pasa a una fábrica `createBetterAuthRouter({ surface })`:
  - `getAuthForSurface({ surface })` en lugar de `getAuth()` fijo.
  - Lockout de `/sign-in/email` en las dos. El contador es por email (`checkLockout({ email })`),
    o sea por cuenta: compartido entre apps **a propósito** (el brute force es contra la
    cuenta, no contra la app).
  - `/request-password-reset`, `/sign-up/email` y `/send-verification-email` solo en `web`
    (en admin están apagados por `disabledPaths`).
  - `maybeObserveOAuthFailure` solo en `web`.
- `routes/index.ts:356` monta las dos:
  `app.route(WEB_AUTH_BASE_PATH, createBetterAuthRouter({ surface: 'web' }))` y
  `app.route(ADMIN_AUTH_BASE_PATH, createBetterAuthRouter({ surface: 'admin' }))`.
- Parametrización (PR 1 introduce las constantes, PR 2 agrega las entradas admin):

| Archivo | Cambio |
|---|---|
| `middlewares/rate-limit.ts:610-616` | `SESSION_READ_PATHS` agrega `${ADMIN_AUTH_BASE_PATH}/get-session` |
| `middlewares/rate-limit.ts:758` | `AUTH_BASE_PATHS.some((p) => path.startsWith(`${p}/`))` |
| `middlewares/rate-limit.ts:650-657`, `middlewares/validation.ts:57-76` | construidos con `WEB_AUTH_BASE_PATH`; siguen web-only (MCP) |
| `middlewares/sandbox-account-guard.ts:95-130` | paths desde la constante; agrega `POST /api/admin-auth/sign-in/email` y `POST /api/admin-auth/sign-out` (el test que congela la lista se actualiza) |
| `lib/auth-sandbox-guard.ts:72` | recibe `basePath` por argumento |
| `middlewares/cache.constants.ts:67` | `NO_CACHE_ENDPOINTS` agrega `ADMIN_AUTH_BASE_PATH` |
| `middlewares/cache.ts:259-262` | `AUTH_COOKIE_NAME_PREFIXES` agrega `hospeda-admin` y `hospeda-staging-admin` |
| `utils/env-config-helpers.ts:135` | `REQUIRED_HEADERS` agrega `X-Hospeda-Surface` |

- **Guard estático nuevo**: `scripts/check-auth-base-path-literals.ts`
  (`pnpm check:auth-base-path-literals`), en `check:guards` **y** como step del job
  `Guards` de `.github/workflows/ci.yml` (`check-ci-guard-wiring` lo exige).
  - Qué mira: todo `apps/api/src/**/*.ts` que no sea test, línea por línea, sin contar
    comentarios (`//`, ` * `). Falla si un literal de string o template contiene `/api/auth`
    o `/api/admin-auth`.
  - Excepción: `packages/config/src/auth-surface.ts`, que no está en el árbol escaneado.
  - Puntos ciegos (van en el header del script): concatenaciones (`'/api/' + 'auth'`),
    paths armados desde otra variable, comentarios en bloque raros, y todo lo que está fuera
    de `apps/api/src` (admin, web, e2e, docs).

### 6.9 Admin: cliente, header y SSR (PR 2)

- `lib/auth-client.ts:58-62`: `basePath: ADMIN_AUTH_BASE_PATH`. Se saca `adminClient()`
  porque sus endpoints responden 403 y están fuera de la allowlist.
- Helper nuevo `lib/api/admin-fetch.ts`: `adminFetch({ url, init })` agrega
  `credentials: 'include'` y `[AUTH_SURFACE_HEADER]: 'admin'`. `fetchApi`
  (`lib/api/client.ts:54-64`) lo usa, igual que los seis `fetch` crudos de §5.5.
- `lib/auth-session.ts:196,201`: `${apiUrl}${ADMIN_AUTH_BASE_PATH}/get-session` y `/auth/me`
  con el header (además del `X-Internal-Request` que ya manda).
- **Guard del lado admin**: `apps/admin/test/guards/admin-fetch-surface-header.guard.test.ts`
  falla si aparece `fetch(` en `apps/admin/src/**/*.{ts,tsx}` fuera de `lib/api/admin-fetch.ts`.
  Puntos ciegos: `window.fetch`, `globalThis.fetch`, alias, `XMLHttpRequest`/`EventSource` y
  librerías de terceros. El cliente de BA no necesita el header: su ruta ya es la del admin.

### 6.10 Ban: el único camino de escritura (D-5)

- Servicio: `UserService.banUser({ actor, userId, reason, expiresAt })` y
  `UserService.unbanUser({ actor, userId })` en `packages/service-core/src/services/user/`
  (archivo propio `user.ban.ts` para no inflar `user.service.ts`), con
  `runWithLoggingAndValidation()` y permiso `PermissionEnum.USER_BLOCK`.
  - En **una transacción**: `UPDATE users SET banned = true, ban_reason, ban_expires` y
    `revokeUserSessions({ userId, tx })`. A diferencia del soft-delete (best-effort,
    `user.service.ts:942-984`), acá revocar es parte del contrato: si falla, el ban se
    revierte y la ruta responde 500.
  - Idempotente: banear a alguien ya baneado actualiza motivo y vencimiento y vuelve a
    revocar. `unbanUser` pone `banned = false`, `ban_reason = null`, `ban_expires = null`, y
    no toca sesiones.
  - Regla de negocio: un actor no puede banearse a sí mismo (422 `VALIDATION_ERROR`,
    `details.reason = CANNOT_BAN_SELF`).
- Schemas en `@repo/schemas`: `UserBanInputSchema` (`reason` 1-500 caracteres, `expiresAt`
  ISO opcional y futuro) y `UserBanResponseSchema`
  (`{ userId, banned, banExpires, revokedSessionCount }`).
- Rutas admin (`apps/api/src/routes/user/admin/ban.ts`, con `createAdminRoute` y montadas en
  `routes/user/admin/index.ts`): `POST /api/v1/admin/users/{id}/ban` y
  `POST /api/v1/admin/users/{id}/unban`. Las dos declaran
  `requiredPermissions: [PermissionEnum.USER_BLOCK]`.
- **`USER_BLOCK` sale de `CLIENT_MANAGER` (D-7), con dual-write de seed (HOS-25):**
  - Baseline: borrar `PermissionEnum.USER_BLOCK` de la lista `[RoleEnum.CLIENT_MANAGER]` en
    `packages/seed/src/required/rolePermissions.seed.ts:930`. Quedan SUPER_ADMIN (173) y
    ADMIN (660).
  - Delta para entornos vivos: `pnpm db:seed:make hos-2766-client-manager-no-user-block` genera
    `packages/seed/src/data-migrations/0215-hos-2766-client-manager-no-user-block.ts` (número
    final tras renumerar contra staging; es **destructiva**, pide `--allow-destructive`). Borra la fila de `role_permission`
    `(role = 'CLIENT_MANAGER', permission = 'user.block')`. Es idempotente: cero filas
    también es éxito. Molde: `0038-hos-374-cut-editor-panel-access.ts`, que ya le quitó
    grants a `CLIENT_MANAGER`.
  - No toca `user_permission` (grants por usuario): si alguna cuenta tuviera `user.block`
    asignado a mano, sigue siendo una decisión explícita y fuera de esta spec.
  - Tests que cambian o se suman:
    - `packages/seed/test/required/rolePermissions.seed.test.ts`: aserción nueva de que
      `CLIENT_MANAGER` no tiene `USER_BLOCK` y SUPER_ADMIN/ADMIN sí.
    - `packages/seed/test/data-migrations/0215-hos-2766-client-manager-no-user-block.test.ts`
      (nuevo): molde de `0123-hos1494-close-on-request-permission.test.ts`.
    - Revisados y **sin cambios**: `packages/seed/test/role-permission-audit.test.ts` (su
      allowlist de `CLIENT_MANAGER`, líneas 43-49, solo tiene grants «broad»; `USER_BLOCK`
      no es uno) y `packages/schemas/test/enums/permission-naming-convention.guard.test.ts`
      (el enum no cambia). Ningún test congela la cantidad de permisos de `CLIENT_MANAGER`.
      Al correr, confirmar `apps/api/test/routes/user/admin/roles.test.ts` y
      `apps/api/test/helpers/auth.ts`, que arman actores `CLIENT_MANAGER`.
- **Cierra la ventana del cookie cache.** `cookieCache` (5 min) puede reconstruir una
  sesión ya borrada sin ir a la base, igual que con las cuentas borradas. Por eso
  `lib/auth-deleted-user-guard.ts` gana `isUserAccessRefused({ userId })` (cuenta borrada,
  inexistente **o con ban activo**, con el mismo predicado `banExpires` que
  `active-user-lookup.ts:50`, extraído a `isBanActive`), y `authMiddleware` lo usa en lugar
  de `isUserSoftDeleted`. Es la misma lectura por PK que ya se hace, con dos columnas más.
  Queda un residuo aceptado: `GET /api/{admin-}auth/get-session` puede seguir devolviendo la
  sesión cacheada hasta 5 min, pero toda ruta de la API ya responde como invitado.
- Tokens OAuth del MCP y vínculos de WhatsApp no se borran: `findActiveUserForActor` ya
  rechaza a un baneado.

### 6.11 Login del admin y olvidé-contraseña (PR 2)

- **Ruta** `apps/admin/src/routes/auth/signin.tsx` (TanStack, Tailwind v4 + shadcn, layout
  de dos paneles como `forbidden.tsx`). Search params con Zod:
  `redirect: z.string().optional().catch(undefined)`, aceptado solo si empieza con `/` y no
  con `//` (path relativo del admin), si no `/dashboard`.
- **Formulario**: `SignInForm` de `@repo/auth-ui` con `showOAuth={false}` y
  `signIn={authClient.signIn}`. Se agregan dos props opcionales, compatibles hacia atrás:
  - `forgotPasswordHref?: string`: muestra el link.
  - `resolveErrorMessage?: (error: { status?: number; code?: string; message?: string }) => string`:
    mapea errores a i18n. Hoy el form muestra `result.error.message` crudo.
- **Mapeo de errores** (el que ya devuelven la API y BA):

| Respuesta | Clave i18n |
|---|---|
| 401 `INVALID_EMAIL_OR_PASSWORD` | `admin-pages.auth.signin.errors.invalidCredentials` |
| 429 `ACCOUNT_LOCKED` (lockout, `handler.ts:131-144`) | `…errors.accountLocked` (con minutos de `retryAfter`) |
| 429 sin código (rate limit de BA) | `…errors.rateLimited` |
| 403 `BANNED_USER` | `…errors.banned` |
| 403 `EMAIL_NOT_VERIFIED` | `…errors.emailNotVerified` (con link a la web) |
| 403 `ACCOUNT_DELETED` | `…errors.invalidCredentials` (no revela nada) |
| otro | `…errors.generic` |

- **Guard**: `decideAuthedGuard` reemplaza `redirect-signin` (con href web) por
  `{ kind: 'redirect-signin'; to: '/auth/signin'; search: { redirect: pathname } }`. Se
  borra `buildWebSigninHref` y los args `siteUrl`/`adminUrl` que solo usaba esa rama.
  `routes/auth/index.tsx` redirige a `/auth/signin`.
- **Ya logueado**: `routes/auth.tsx:62-66` ya manda a `/` (que lleva al dashboard).
  `signin` no entra en las excepciones.
- **Sin `ACCESS_PANEL_ADMIN` (D-8)**: la rama `redirect-web-forbidden`
  (`authed-guard.ts:65-73,134-142`) pasa a `{ kind: 'redirect-forbidden' }`, y
  `routes/_authed.tsx:99-110` la traduce a `throw redirect({ to: '/auth/forbidden' })`. Se
  borra `buildWebForbiddenHref` (85-87); el arg `preferredLocale` queda solo si otra rama lo
  usa. La página del admin (`routes/auth/forbidden.tsx`) ya hace lo pedido:
  - su loader usa `fetchAuthSession`, que tras §6.9 lee la sesión **admin**, así que el email
    visible es el de la cuenta que entró al admin;
  - su botón de salir llama `signOut` del cliente admin (74-95) y ahora navega a
    `/auth/signin`, para entrar con otra cuenta sin tocar la sesión web.
  - Se actualiza el docblock de `forbidden.tsx` (líneas 1-23, hoy dice que `_authed.tsx` no
    la usa por HOS-609) y el de `authed-guard.ts` (1-21).
  La página de la web (`/{lang}/acceso-denegado/`) no cambia: la sigue usando la web.
- **Logout**: `handleSignOut` (`auth-context.tsx:308`), `header-user.tsx:90-98` y
  `forbidden.tsx:74-95` navegan a `/auth/signin`. Solo emite `Set-Cookie` del prefijo admin:
  la sesión web queda intacta (test 3 del spike).
- **Olvidé mi contraseña (D-3)**: el link del form va a
  `{siteUrl}/{locale}/auth/forgot-password/?callbackUrl={adminUrl}/auth/signin`.
  - Web, `forgot-password.astro`: lee `callbackUrl`, lo acepta solo si su origen es
    exactamente el de admin o el del sitio (`lib/auth-reset-callback.ts`, misma regla que la
    API; NO `validateCallbackUrl`, que acepta cualquier `*.hospeda.com.ar`) y,
    si pasa, lo agrega como query a `resetPasswordUrl` (el `redirectTo`).
  - API, `sendResetPassword`: usa el `url` que BA le pasa
    (`${baseURL}/reset-password/${token}?callbackURL=${redirectTo}`,
    `better-auth/dist/api/routes/password.mjs:80-86`). La función pura nueva
    `resolveResetEmailCallbackUrl({ baResetUrl, siteUrl, adminUrl })` en
    `lib/reset-password-callback.ts` extrae el `callbackUrl` anidado y lo acepta solo si su
    origen es exactamente el de `HOSPEDA_ADMIN_URL` o `HOSPEDA_SITE_URL`. El link del mail
    pasa a `…/es/auth/reset-password?token=…&callbackUrl=…`. Sin callback válido, el link
    queda como hoy.
  - Web, `reset-password.astro`: valida `callbackUrl` con la misma regla de origen exacto y lo pasa
    como `signInUrl` a `ResetPassword.client.tsx` (que ya redirige ahí, línea 65).
- **i18n** (es/en/pt, `packages/i18n/src/locales/*/admin-pages.json`): se reusan
  `admin-pages.auth.signin.{title,subtitle,emailLabel,emailPlaceholder,passwordLabel,passwordPlaceholder,submitButton,submittingButton}`;
  se agregan `forgotPassword` y
  `errors.{invalidCredentials,accountLocked,rateLimited,banned,emailNotVerified,generic}`;
  se borran las claves sin uso `orSeparator`, `continueWithGoogle`, `noAccount` y
  `signUpLink` (y el bloque `auth.signup`) si `check:i18n-keys` confirma que nada las lee.

### 6.12 Contrato de errores

| Caso | Respuesta |
|---|---|
| `/api/v1/admin/*` sin sesión admin (incluida una sesión **web**) | 401 `UNAUTHORIZED` |
| `/api/v1/protected/*` con header admin y sin sesión admin | 401 `UNAUTHORIZED` (no cae a la sesión web) |
| Sesión admin sin permiso | 403 `FORBIDDEN` (sin cambios) |
| Endpoint de BA del admin con sesión de `surface` ajena | 401, `code: SESSION_SURFACE_MISMATCH` |
| Endpoint de BA apagado en admin | 404 (BA, `index.mjs:171`) |
| Ban: orden | 401 → 403 `FORBIDDEN` (sin `USER_BLOCK`) → 400 `VALIDATION_ERROR` (id no UUID, body inválido) → 404 `NOT_FOUND` (usuario inexistente o borrado) → 422 `CANNOT_BAN_SELF` |

Un 4xx nunca es `INTERNAL_ERROR` (R1). Los guards existentes de
`apps/api/docs/error-contract.md` cubren las rutas nuevas sin cambios.

## 7. Modelo de datos y contratos

- `session.surface text NOT NULL DEFAULT 'web'`, CHECK `IN ('web','admin')`, índice
  `(user_id, surface, created_at)`. Una migración del carril estructural, sin extras.
- `users.banned/ban_reason/ban_expires`: sin cambios de esquema; primer escritor real.
- `role_permission`: baja de `(CLIENT_MANAGER, user.block)` en baseline y en una
  data-migration de seed (D-7, §6.10). Orden en un entorno vivo, el de siempre:
  `db:migrate` → `db:apply-extras` → `db:seed:migrate`.
- Endpoints nuevos: `POST /api/v1/admin/users/{id}/ban`, `POST /api/v1/admin/users/{id}/unban`;
  montaje `/api/admin-auth/*` (BA). Header nuevo `x-hospeda-surface`.
- Cookies nuevas: `hospeda-admin.*` y `hospeda-staging-admin.*` (`session_token`,
  `session_data`, `dont_remember`). La página de cookies (`apps/web/src/pages/[lang]/legal/cookies/index.astro:20`)
  ya las cubre con `*.session_token`. `packages/logger/src/redact.ts:41` redacta por la clave
  `session_token`, también cubierta.
- Env var nueva `HOSPEDA_BETTER_AUTH_ADMIN_SECRET` (§6.7). Va a la sección «Env vars
  added/changed» del issue, y la migración estructural y la data-migration a «Migrations
  added».

## 8. Criterios de aceptación

Todos tienen un test nombrado en §9. Salvo que se diga otra cosa, «sesión admin» es una
cookie emitida por `/api/admin-auth/sign-in/email` y «sesión web» una de
`/api/auth/sign-in/email`.

**AC-1 (issue). Dos cuentas a la vez.**
Dado un navegador con sesión web de la cuenta A y sesión admin de un SUPER_ADMIN B,
cuando la web pide `GET /api/v1/public/auth/me` sin header y el admin lo pide con
`x-hospeda-surface: admin`,
entonces la web ve a A y el admin ve a B, y las dos siguen así tras varios requests
alternados.

**AC-2 (issue). Logout aislado.**
Dado el estado de AC-1,
cuando se hace `POST /api/auth/sign-out` (o el logout del admin),
entonces la respuesta solo trae `Set-Cookie` del prefijo de esa app, y la otra app sigue
viendo a su cuenta (también sin cookie cache, contra la base).

**AC-3 (issue). La sesión web no entra al admin.**
Dado un navegador con solo sesión web de un SUPER_ADMIN,
cuando pide cualquier `GET /api/v1/admin/*`, con o sin `x-hospeda-surface: web`,
entonces responde 401 `UNAUTHORIZED`; y `GET /api/admin-auth/get-session` devuelve sin
sesión.

**AC-4 (issue). Login, recuperación y MCP siguen andando.**
Dado el deploy de esta spec,
cuando se hace login con email y contraseña en la web y en el admin, Google en la web,
recuperación de contraseña desde los dos y el flujo OAuth del MCP (registro, consent,
token, `/mcp`),
entonces todos terminan bien. El MCP usa la sesión web; su issuer sigue en `/api/auth`.

**AC-5. Tope por app.**
Dado un usuario con 10 sesiones web y 1 admin,
cuando abre una sesión web más,
entonces se borra la sesión web más vieja, la admin sigue viva y quedan 10 web + 1 admin.
Y dado un usuario con 10 sesiones admin, cuando abre la 11.ª admin, se desaloja la admin
más vieja y ninguna web.

**AC-6. El admin rechaza filas de otra app.**
Dadas dos instancias construidas **con el mismo secreto** (configuración incorrecta
simulada) y un token web puesto bajo el nombre de cookie del admin,
cuando se pide `GET /api/admin-auth/get-session` o `POST /api/admin-auth/sign-out`,
entonces la respuesta es 401 `SESSION_SURFACE_MISMATCH`, la fila web sigue existiendo, y
`GET /api/v1/admin/*` con esa cookie responde 401.

**AC-7. Aceptación cruzada con secretos distintos.**
Dada la configuración real (secretos distintos),
cuando un token web se presenta bajo el nombre de cookie del admin (solo token, solo
`session_data`, o ambos),
entonces `GET /api/admin-auth/get-session` devuelve sin sesión.

**AC-8. Secretos iguales no arrancan.**
Dado `HOSPEDA_BETTER_AUTH_ADMIN_SECRET` igual a `HOSPEDA_BETTER_AUTH_SECRET`, o con menos
de 32 caracteres, o ausente,
cuando corre `validateApiEnv()`,
entonces falla con un mensaje que nombra la variable.

**AC-9. Banear cierra todo.**
Dado un usuario con sesiones web y admin abiertas,
cuando un actor con `USER_BLOCK` hace `POST /api/v1/admin/users/{id}/ban`,
entonces responde 200 con `revokedSessionCount` igual a las filas que tenía, no queda
ninguna fila en `session` para ese usuario, el siguiente request con cualquiera de sus
cookies (aún con `session_data` vigente) resuelve como invitado en las rutas `/api/v1/*`, y
un login nuevo en las dos instancias responde 403 `BANNED_USER`.

**AC-10. Contrato del ban.**
Cuando el actor no tiene sesión → 401; sin `USER_BLOCK` → 403; id no UUID o `reason`
vacío → 400; usuario inexistente → 404; el actor se banea a sí mismo → 422
`CANNOT_BAN_SELF`. `unban` vuelve a permitir el login y no crea sesiones.

**AC-11. Rate limit de BA aislado.**
Con el rate limit habilitado, cuando una IP agota `/sign-in/email` en la web (3 fallos en
10 s),
entonces el siguiente intento de esa IP en `/api/admin-auth/sign-in/email` **no** responde
429 por ese motivo, y viceversa.

**AC-12. Corte.**
Dado un staff con sesión compartida previa al deploy de PR 2,
cuando PR 2 se deploya,
entonces el admin le pide login (su cookie admin no existe), y su sesión web, las sesiones
de mobile y los tokens del MCP siguen funcionando sin re-login.

**AC-13. Login del admin.**

- Credenciales correctas y `?redirect=/accommodations` → termina en `/accommodations`; sin
  `redirect` (o con uno externo como `//evil.com` o `https://…`) → `/dashboard`.
- Contraseña incorrecta → mensaje `invalidCredentials`, sin sesión.
- Cuenta bloqueada por el lockout existente (5 fallos) → `accountLocked` con los minutos.
- Usuario sin `ACCESS_PANEL_ADMIN` → ver AC-19.
- Ya logueado en el admin, entrar a `/auth/signin` → `/` (dashboard).
- No hay botones sociales ni link de alta.

**AC-14. Olvidé mi contraseña desde el admin.**
Dado el link del login del admin,
cuando el usuario pide el reset y abre el mail,
entonces el link del mail lleva `callbackUrl={adminUrl}/auth/signin`, y tras cambiar la
contraseña aterriza en el login del admin. Con un `callbackUrl` de otro origen, el mail y la
página lo descartan y vuelven al login de la web.

**AC-15. Logout del admin.**
Cuando el usuario sale desde el menú del admin, termina en `/auth/signin` del admin y la
web sigue logueada con su cuenta.

**AC-16. Local.**
Dado `pnpm dev` en `localhost` (web 4321, admin 3000, api 3001) sin variables extra (salvo
el secreto admin en `.env.local`),
cuando se loguea una cuenta en la web y otra en el admin,
entonces cada app mantiene la suya (prefijos distintos en el mismo host).

**AC-17. Guards.**
`pnpm check:auth-base-path-literals` falla si se agrega un literal `'/api/auth/x'` en
`apps/api/src`, y el guard del admin falla si se agrega un `fetch(` fuera de `admin-fetch.ts`.

**AC-18. `CLIENT_MANAGER` no puede banear (D-7).**
Dado un actor cuya única capacidad sobre usuarios viene del rol `CLIENT_MANAGER`, en una
base sembrada desde el baseline **y** en una base sembrada con el baseline anterior a la que
se le corrió `db:seed:migrate`,
cuando hace `POST /api/v1/admin/users/{id}/ban` o `/unban`,
entonces responde 403 `FORBIDDEN`, no cambia `users.banned` y no borra ninguna sesión; y
`role_permission` no tiene la fila `(CLIENT_MANAGER, user.block)`. Correr la data-migration
dos veces no falla. SUPER_ADMIN y ADMIN conservan `USER_BLOCK`.

**AC-19. Usuario sin permiso de panel en el admin (D-8).**
Dado un navegador con sesión **web** de un SUPER_ADMIN A y sesión **admin** de una cuenta B
sin `ACCESS_PANEL_ADMIN`,
cuando B navega cualquier ruta bajo `/_authed`,
entonces termina en `/auth/forbidden` **del admin** (nunca en `/{lang}/acceso-denegado/` de
la web), la página muestra el email de B (no el de A), y al tocar «salir» se cierra solo la
sesión admin de B, se llega a `/auth/signin` del admin, y la web sigue logueada con A.

## 9. Estrategia de tests

### 9.1 Unit (`apps/api/test/lib/`, `packages/config/src/__tests__/`)

- `auth-surface.test.ts`: la tabla de precedencia de §6.6 completa (ruta admin con header
  `web`, header con mayúsculas y espacios, valor desconocido, sin header).
- `auth-session-cookie.test.ts` (existente): casos `surface: 'admin'` × los 4 `deployEnv`;
  los casos actuales sin `surface` no cambian.
- `auth-session-hooks.test.ts`: el tope filtra por `surface`; escribe `surface` y
  `authMethod`; el guard de cuenta borrada sigue antes del desalojo.
- `auth-rate-limit-storage.test.ts`: ventana, `max`, `retryAfter`, y dos storages no
  comparten estado.
- `reset-password-callback.test.ts`: origen admin aceptado, otro origen descartado, URL
  malformada, sin callback.
- `auth-admin.disabled-paths.test.ts`: enumera los paths de `getAdminAuth().api` y exige
  que todo path fuera de `ADMIN_AUTH_ALLOWED_PATHS` esté en `ADMIN_AUTH_DISABLED_PATHS` o en
  la lista declarada de paths con parámetro (falla cerrado ante un upgrade de BA).
- `env-schema` (api) y `env-registry.test.ts` (config): AC-8.
- `user.ban.test.ts` (service-core): permiso, self-ban, idempotencia, rollback si
  `revokeUserSessions` falla.
- `apps/admin/test/lib/authed-guard.test.ts`: nueva forma de `redirect-signin` y
  `redirect-forbidden` (sin href a la web, AC-19); el `redirect` relativo se preserva.
- Seed (AC-18): `packages/seed/test/required/rolePermissions.seed.test.ts` (aserción nueva) y
  `packages/seed/test/data-migrations/0215-hos-2766-client-manager-no-user-block.test.ts`
  (borra la fila, idempotente con cero filas, no toca SUPER_ADMIN/ADMIN).

### 9.2 Integración (convierte el spike en test real)

`apps/api/test/integration/auth/dual-instance-sessions.test.ts`. Corre en
`pnpm test:integration` (`vitest.config.integration.ts`; `test/integration/auth/**` no
está excluido en `integration-suite.ts`). Sigue el molde de
`banned-user-signin.test.ts`: `HOSPEDA_DISABLE_AUTH=false`, `validateApiEnv()`,
`initApp()`, `testDb.setup()`, `@repo/db` real (el mock global de `@repo/db` es de
`vitest.config.ts`, no de esta config), y requests por `app.request(...)` contra las rutas
montadas: ejercita el builder, el montaje, la elección de instancia y los middlewares
reales, no una réplica como el spike.

Cubre AC-1, 2, 3, 5, 7, 9 (con cookie cache vigente), 11 (construye el admin con
`rateLimitEnabled: true`) y 12 (una cookie web emitida antes no da sesión admin). Para
AC-6 arma con los builders exportados dos instancias con el mismo secreto (el env real lo
prohíbe). El tarro de cookies reusa la clase `Jar` del spike. Se corre con
`useSecureCookies` en los dos valores (`describe.each`, como el spike).

Además: `ban.test.ts` (rutas, AC-10 y AC-18 con un actor `CLIENT_MANAGER` real resuelto
desde `role_permission`) en `test/integration/user/`.

### 9.3 E2E (Playwright, `apps/e2e`)

- Fixtures: `signInAdminSurface({ user })` en `fixtures/api-helpers.ts` (`POST
  /api/admin-auth/sign-in/email`) y un `useAdminSession(page, user)` compartido en
  `fixtures/admin-session.ts`, que reemplaza las **15 copias locales** de los specs de
  `tests/admin/` (`rg -l useAdminSession apps/e2e/tests`) y se usa en los otros 11 specs
  que inyectan una cookie web en el origen del admin (26 en total según
  `rg -l sessionCookie | xargs rg -l adminBaseUrl`).
- `extractSessionCookie` (`api-helpers.ts:778-…`) y `refreshSession` (306) aceptan cualquier
  prefijo (hoy el comentario asume `better-auth.*`).
- Spec nuevo `tests/security/sec-0N-separate-sessions.spec.ts`: un SUPER_ADMIN en el admin
  y otra cuenta en la web, en el mismo `BrowserContext`; navega las dos, sale de una y
  verifica la otra (AC-1, AC-2, AC-15). Más un caso de login del admin por la UI
  (AC-13: éxito con `redirect`, contraseña mala) y el caso sin permiso de panel (AC-19:
  SUPER_ADMIN en la web, cuenta sin `ACCESS_PANEL_ADMIN` en el admin, `/auth/forbidden`
  del admin con el email correcto, salir y verificar que la web sigue logueada).
- `tests/spec-096/e2e-05-profile-edit-web-to-admin.spec.ts` y
  `tests/security/sec-02-guest-no-admin.spec.ts` se revisan: asumen la sesión compartida.

### 9.4 Guards

- `scripts/__tests__/check-auth-base-path-literals.test.ts`: mutación (literal agregado →
  rojo; dentro de un comentario → verde; concatenación → verde, punto ciego declarado).
- `apps/admin/test/guards/admin-fetch-surface-header.guard.test.ts` (AC-17).
- `apps/api/test/middlewares/cache.auth-cookie-names.test.ts`: lee los nombres de cookie
  de las **dos** instancias reales.

### 9.5 Tests existentes que cambian (nombres de cookie o sesión compartida)

`apps/api/test/integration/auth/{banned-user-signin,signout-session,max-sessions,multi-session-signout}.test.ts`,
`apps/api/test/integration/post/draft-cache-leak.test.ts`,
`apps/api/test/lib/auth-mcp-flag-regression.test.ts`,
`apps/api/test/lib/auth-cookie-prefix-wiring.guard.test.ts`,
`apps/api/test/middlewares/{cache.auth-cookie-names,cache.credentials-bypass,visitor-id,sandbox-account-guard.routes}.test.ts`,
`apps/web/test/lib/middleware-helpers.test.ts`, `apps/web/test/middleware.test.ts`,
`apps/web/test/middleware-receipt-capability.test.ts`,
`apps/web/test/lib/{account/receipt-direct,api/user-bookmarks-api,editor/resolve-editor-page,editor/resolve-listing-editor-page,listing/resolve-listing-qr-page}.test.ts`,
`apps/web/test/pages/hos2655-audit.test.ts`,
`packages/config/src/__tests__/auth-session-cookie.test.ts`,
`apps/e2e/tests/host/host-01-onboarding-handoff.spec.ts`,
`apps/e2e/tests/listing-owner/listing-owner-0{1,2,3}-*.spec.ts`,
`apps/e2e/tests/newsletter/admin-send-flow.spec.ts`,
y los tests del admin de `auth-client`, `auth-session`, `authed-guard` y `auth-context`.
Los de la web probablemente no cambian de expectativa (la web sigue con su prefijo): se
listan porque escriben el nombre a mano y hay que confirmarlo al correr.

## 10. Riesgos

| # | Riesgo | Mitigación |
|---|---|---|
| R-1 | Secretos iguales por error de config reabren la aceptación cruzada (spike 4). | `superRefine` (AC-8) + guard de superficie en BA y middleware (AC-6). |
| R-2 | Un `fetch` del admin sin header lee la sesión **web** y muestra otra cuenta. | `adminFetch` único + guard (AC-17); `/api/v1/admin/*` elige por ruta, sin depender del header. |
| R-3 | El preflight CORS rechaza el header y rompe toda mutación del admin. | `REQUIRED_HEADERS` (§6.8); el e2e del admin lo ejercita. |
| R-4 | PR 2 se deploya sin la env var: la API no arranca. | Paso operativo explícito antes del deploy (§11), y `required` hace que falle ruidoso, no a medias. |
| R-5 | El refactor del builder pierde la inferencia de tipos de BA (`Auth` invariante). | `buildBaseAuthOptions` sin anotación de retorno; `pnpm typecheck` de api + admin + mobile como gate de PR 1; `AuthInstance` y `AdminAuthInstance` derivados de sus builders. |
| R-6 | Un upgrade de BA agrega un endpoint que el admin expone sin querer. | Test de `disabledPaths` falla cerrado (§9.1). |
| R-7 | `customStorage` cambia de interfaz en un upgrade de BA. | Test de aislamiento (AC-11) en integración; la interfaz verificada está citada en §5.4. |
| R-8 | Ventana de 5 min del cookie cache tras un ban en `get-session`. | Las rutas `/api/v1/*` se cortan en el acto (`isUserAccessRefused`); el residuo queda documentado. |
| R-9 | El corte saca al staff del admin en pleno uso. | Deploy en horario acordado; aviso previo a staff (son 5 cuentas). |
| R-10 | Devs sin la variable en `.env.local` no levantan la API. | `.env.example`, `auth-local-dev.md` y mensaje de Zod que dice cómo generarla. |
| R-11 | Los 26 specs e2e del admin fallan en masa si la sesión admin no existe todavía. | D-9: el cliente del admin, el header, el login nuevo y las fixtures (`signInAdminSurface`, `useAdminSession`) viajan en el **mismo PR 2**, así el CI queda verde. |
| R-12 | Las rutas de ban quedan alcanzables por `CLIENT_MANAGER` en un entorno donde la data-migration no corrió. | Baseline y data-migration en el mismo PR que las rutas (D-7); el orden de deploy corre `db:seed:migrate`; AC-18 cubre los dos caminos (fresh y migrado). |

## 11. Fases (2 PRs a `staging`, D-9)

**PR 1. Refactor sin cambio de comportamiento.** `[HOS-2766] refactor(api): …`

- `packages/config/src/auth-surface.ts` (nuevo), `auth-session-cookie.ts` (`surface`
  opcional), `index.ts`.
- `apps/api/src/lib/auth.ts` partido en `auth-base-options.ts`, `auth-session-hooks.ts`,
  `auth-user-hooks.ts`, `auth-instance.ts` (solo web todavía).
- `lib/mcp-well-known.ts:32`, `lib/auth-sandbox-guard.ts` (`basePath`).
- `routes/auth/handler.ts` → `createBetterAuthRouter({ surface })`; `routes/index.ts:356`.
- Constantes en `middlewares/rate-limit.ts`, `validation.ts`, `sandbox-account-guard.ts`,
  `cache.constants.ts`.
- `scripts/check-auth-base-path-literals.ts` + test + `package.json` + `ci.yml`.
- Tests: los actuales verdes sin cambios de expectativa, más unit de las constantes de `auth-surface` (`packages/config`).

**PR 2. Instancia admin, `surface`, elección, rate limit, cache, ban, login del admin y docs.** `[HOS-2766] feat(api): …` (lleva `Closes HOS-2766`)

- **Antes de mergear**: el owner setea `HOSPEDA_BETTER_AUTH_ADMIN_SECRET` en Coolify para
  `hospeda-api-staging` y `hospeda-api-prod` (valores distintos entre sí y del secreto web).
  Sin eso, el deploy de staging no arranca.
- `packages/db/src/schemas/user/session.dbschema.ts` + migración generada.
- `lib/auth-admin.ts`, `lib/auth-session-surface-guard.ts`, `lib/auth-rate-limit-storage.ts`,
  `lib/auth-surface.ts`, `lib/auth-deleted-user-guard.ts` (`isUserAccessRefused`),
  `middlewares/active-user-lookup.ts` (`isBanActive` extraído).
- `middlewares/auth.ts`, `middlewares/cache.ts`, `rate-limit.ts`, `sandbox-account-guard.ts`,
  `cache.constants.ts`, `utils/env-config-helpers.ts`, `routes/index.ts`, `types.ts`
  (`authSurface`).
- Env: registro, `generated/env-registry.json`, `env-schema.ts`, `packages/config/src/env.ts`,
  `.env.example`, `.env.test`, los 6 workflows.
- Ban: `packages/schemas` (input/response), `packages/service-core/src/services/user/user.ban.ts`,
  `apps/api/src/routes/user/admin/ban.ts` + `index.ts`.
- Permisos (D-7, en el mismo PR que las rutas para que nunca exista una ruta de ban
  alcanzable por `CLIENT_MANAGER`): `packages/seed/src/required/rolePermissions.seed.ts`
  (baseline) y `packages/seed/src/data-migrations/0215-hos-2766-client-manager-no-user-block.ts`
  (generada con `pnpm db:seed:make`), más sus tests. El guard
  `scripts/check-seed-dual-write.sh` exige las dos piezas en el mismo diff.
- `apps/e2e/fixtures/{api-helpers,admin-session}.ts` y los 26 specs del admin (R-11).
- Tests de §9.1, §9.2 y §9.5 de la API.

Incluye también, en el mismo PR 2 (D-9): login del admin, cliente, header, olvidé-contraseña y docs.

- `apps/admin/src/lib/auth-client.ts`, `lib/api/admin-fetch.ts` (nuevo), `lib/api/client.ts`,
  `lib/auth-session.ts`, los 6 `fetch` crudos, `lib/authed-guard.ts`, `routes/_authed.tsx`,
  `routes/auth/signin.tsx` (nuevo), `routes/auth/index.tsx`, `routes/auth/forbidden.tsx`,
  `contexts/auth-context.tsx`, `integrations/clerk/header-user.tsx`. Con D-8,
  `authed-guard.ts` cambia sus dos ramas de redirect (signin y forbidden),
  `routes/_authed.tsx` traduce `redirect-forbidden` a `/auth/forbidden`, y
  `routes/auth/forbidden.tsx` cambia el destino de salir y su docblock.
- `packages/auth-ui/src/sign-in-form.tsx` (`forgotPasswordHref`, `resolveErrorMessage`).
- `packages/i18n/src/locales/{es,en,pt}/admin-pages.json`.
- Web: `forgot-password.astro`, `ForgotPassword.client.tsx`, `reset-password.astro`.
  API: `lib/reset-password-callback.ts` + `sendResetPassword`.
- Guard del admin, e2e de §9.3, docs `auth-architecture.md`, `auth-local-dev.md`,
  `apps/api/docs/route-architecture.md` (montaje `/api/admin-auth` y regla del header) y
  `apps/admin/CLAUDE.md` (el admin vuelve a tener login).
- Nota de corte: al deployar, todo staff tiene que volver a entrar al admin, que ahora
  tiene su propio login (§6.11). No hay ventana sin login: el login, el cliente y el header
  viajan en este mismo PR. Se promueve a `main` como una unidad.
- Decisiones de la descomposición de tareas (alineadas con `tasks/`):
  - `lib/auth-instance.ts` (`getAuthForSurface`) nace en PR 1 solo con la rama `web`; PR 2
    agrega la rama `admin`.
  - `resolveAuthSurface` (`lib/auth-surface.ts`) y su test son de PR 2. El unit de PR 1 es
    el de las constantes de `@repo/config` (`auth-surface.test.ts` en `packages/config`).
  - PR 1 solo reemplaza literales por constantes en `rate-limit.ts`, `validation.ts`,
    `sandbox-account-guard.ts` y `cache.constants.ts`; las entradas admin llegan en PR 2.
  - El mapeo de errores del login vive en `apps/admin/src/lib/auth-signin-errors.ts`.
  - Los tests de §9.5 de la API van en PR 2; los de web y config se confirman en PR 2.

## 12. Fuera de alcance

- Login social en el admin y páginas de recuperación propias del admin (D-2, D-3).
- Cambios en mobile (`apps/mobile`, sigue en la instancia web con `expo()`).
- Cambios en el flujo OAuth del MCP (issuer, consent, tokens).
- Borrar tokens OAuth del MCP al banear (ya los rechaza `findActiveUserForActor`).
- **Pantalla de ban en el admin (D-6), follow-up.** Botón «Bloquear/Desbloquear» en el
  detalle de usuario, con motivo y vencimiento opcional, consumiendo las rutas de §6.10; y
  arreglo de la etiqueta muerta «Bloqueado»/`BANNED` de
  `apps/admin/src/features/users/hooks/useUserHeaderProps.tsx:158,171` (hoy lee
  `lifecycleState`, que no tiene ese valor; debería leer `banned`/`banExpires`). Va en
  **HOS-2954**, creado el 2026-12-09 y relacionado con HOS-2766. Hasta entonces se banea
  por API.

## 13. Preguntas abiertas (owner)

Ninguna. OQ-1 y OQ-2 del borrador quedaron resueltas el 2026-12-09 como D-6, D-7 y D-8
(§2).

## 14. Labels de smoke

`status-needs-smoke-staging` y `status-needs-smoke-prod`. Cookies de dominio real,
`__Secure-` y el apex compartido entre staging y prod no se pueden probar en local.
Checklist del smoke (Claude in Chrome; el owner solo hace los logins):

1. Admin con SUPER_ADMIN y web con otra cuenta, en el mismo navegador; navegar las dos.
2. Salir de cada una y verificar la otra.
3. Olvidé-contraseña desde el admin hasta volver a su login.
4. OAuth del MCP de punta a punta.
5. Staging y prod abiertos a la vez: los cuatro prefijos no se pisan.
6. Ban por API de una cuenta de prueba con sesiones en las dos apps.

## 15. Linear

Seguimiento: HOS-2766.

## Internal Review Notes

### Pasada 1. Legibilidad para un junior

- Agregué la tabla de comparación web/admin en §1 y la tabla de precedencia en §6.6, para
  que la regla de elección se pueda implementar sin interpretar prosa.
- Cada archivo citado tiene línea verificada contra `origin/staging` @ `3e4cd8809a`.
- §11 nombra los archivos por PR, y R-11 explica por qué las fixtures e2e van en PR 2.

### Pasada 2. Coherencia técnica

- **Encontré** que el plan suponía reusar el olvidé-contraseña de la web tal cual. No
  alcanza: el mail arma el link a mano (`auth.ts:343`) e ignora `redirectTo`, y la página de
  reset vuelve siempre al login web. Se agregó §6.11 (función
  `resolveResetEmailCallbackUrl` + dos páginas web).
- **Encontré** que BA lista y borra sesiones por usuario sin mirar la app
  (`/list-sessions`, `/revoke-*-sessions`). En el admin se apagan.
- **Encontré** que el ban, aun borrando filas, deja hasta 5 min de sesión por el cookie
  cache. Se cerró en el middleware con `isUserAccessRefused` (mismo patrón que H-163).
- **Encontré** que el CORS fuerza una lista de headers (`env-config-helpers.ts:135`): sin
  agregar `X-Hospeda-Surface`, el admin se rompería entero (R-3).
- **Encontré** que el corte dejaba el admin sin login entre PR 2 y PR 3. Resuelto por D-9: un solo PR 2 con el login incluido.
- El lockout es por email y queda compartido a propósito (§6.8).

### Pasada 3. Exactitud de la librería (better-auth 1.7.25 instalado)

| Opción | Verificado en | Resultado |
|---|---|---|
| `basePath` | `dist/context/create-context.mjs:87` | default `/api/auth`; por instancia |
| `rateLimit.enabled` default | `create-context.mjs:172` | `isProduction` |
| `rateLimit.customStorage` | `dist/api/rate-limiter/index.mjs:197,302` | reemplaza la memoria; interfaz `consume(key, rule)` |
| store en memoria compartido | `rate-limiter/index.mjs:6,248` | `Map` de módulo, clave IP + path relativo |
| `disabledPaths` | `dist/api/index.mjs:169-171` | igualdad exacta del path normalizado; 404 |
| `emailAndPassword.disableSignUp` | `dist/api/routes/sign-up.mjs:145` | `EMAIL_PASSWORD_SIGN_UP_DISABLED` |
| `sendResetPassword({ user, url, token })` | `dist/api/routes/password.mjs:80-86` | `url` lleva `?callbackURL=<redirectTo>` |
| `advanced.cookiePrefix`, `session.additionalFields` | uso existente en `auth.ts:289-292,670` y spike tests 1-3 | funcionan por instancia |
| `getSessionFromCtx` en `hooks.before` | uso existente en `lib/auth-sandbox-guard.ts:76` | patrón ya probado en el repo |

No verificado en el fuente (queda para la implementación, con test que lo cubre):
`additionalFields.defaultValue` (el valor real lo escribe el hook y la columna tiene
default, así que no es carga); que `session_data` del cookie cache incluya `surface`
(si no lo incluyera, el plugin y el middleware lo leen de la fila; lo cubre AC-6 con cookie
cache vigente).

### Pasada 4. Testabilidad de los AC

- Cada AC de §8 tiene test nombrado en §9. AC-6 se volvió testeable construyendo dos
  instancias con el mismo secreto en el test (el env real lo prohíbe por AC-8).
- AC-11 necesita forzar `rateLimitEnabled` porque BA lo apaga fuera de producción.
- AC-4 (MCP) y AC-12 (corte real) tienen además paso de smoke (§14), porque dependen de
  dominios y cookies reales.

### Qué reforcé respecto del plan

1. Olvidé-contraseña con callback de punta a punta (mail incluido).
2. `disabledPaths` del admin como allowlist con test que falla cerrado.
3. Ventana del cookie cache tras el ban.
4. Header en `REQUIRED_HEADERS` del CORS.
5. Fixtures e2e movidas a PR 2.
6. Ban transaccional (no best-effort) con contrato de errores propio.

### Pasada 5. Respuestas del owner (2026-12-09)

- D-6, D-7 y D-8 aplicadas en §2, §6.10, §6.11, §7, §8 (AC-18, AC-19; AC-13 remite a
  AC-19), §9, §10 (R-12), §11 y §12. §13 queda sin preguntas.
- D-7 verificada contra el código: `scripts/check-seed-dual-write.sh:75` lista
  `rolePermissions.seed.ts` como baseline guardado, así que el guard exige la
  data-migration en el mismo diff. Ningún test congela la cantidad de permisos de
  `CLIENT_MANAGER`; la allowlist de `role-permission-audit.test.ts:43-49` no incluye
  `USER_BLOCK`; el guard de naming del enum no se ve afectado porque el enum no cambia.
- D-8: `/auth/forbidden` del admin ya muestra el email y tiene un botón de salir. Con el
  cambio de `fetchAuthSession` a la sesión admin (§6.9), muestra la cuenta correcta sin
  tocar su lógica. Solo cambian el destino tras salir y los docblocks.
- Consistencia: los AC nuevos se agregaron al final (AC-18, AC-19) para no renumerar las
  referencias existentes. Los AC de D-7 van en PR 2 (junto a las rutas) y los de D-8 en
  PR 2 (junto al guard del admin).

### Pasada 6. Decisión D-9 (2026-12-09)

- Los 3 PRs pasan a 2 (§2 D-9, §11). R-11 y la nota de corte reescritas; ya no hay ventana entre PR 2 y PR 3. Las decisiones de descomposición de tareas (§11) alinean la spec con `tasks/`.
