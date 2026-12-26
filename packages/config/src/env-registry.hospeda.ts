/**
 * HOSPEDA_* environment variable definitions for the Hospeda monorepo.
 *
 * This module contains only the server-side `HOSPEDA_*` prefixed variables.
 * It is re-exported from `env-registry.ts` as part of the full `ENV_REGISTRY`.
 *
 * @module env-registry.hospeda
 */
import type { EnvVarDefinition } from './env-registry-types.js';

/**
 * All `HOSPEDA_*` environment variable definitions grouped by logical category.
 *
 * @example
 * ```ts
 * import { HOSPEDA_ENV_VARS } from './env-registry.hospeda.js';
 * const secretVars = HOSPEDA_ENV_VARS.filter(v => v.secret);
 * ```
 */
export const HOSPEDA_ENV_VARS = [
    // -------------------------------------------------------------------------
    // Core
    // -------------------------------------------------------------------------
    {
        name: 'HOSPEDA_API_URL',
        description: 'API base URL',
        descriptionEs: 'URL base de la API',
        type: 'url',
        required: true,
        secret: false,
        exampleValue: 'http://localhost:3001',
        apps: ['api', 'web', 'admin'],
        category: 'core',
        howToObtain:
            'Where the Hono API lives. Local: http://localhost:3001. Production: https://api.hospeda.com.ar (Coolify-managed deployment on the VPS).',
        howToObtainEs:
            'Donde corre la API de Hono. Local: http://localhost:3001. Producción: https://api.hospeda.com.ar (deploy gestionado por Coolify en el VPS).'
    },
    {
        name: 'HOSPEDA_SITE_URL',
        description: 'Web app base URL',
        descriptionEs: 'URL base del sitio web',
        type: 'url',
        required: true,
        secret: false,
        exampleValue: 'http://localhost:4321',
        apps: ['api', 'web'],
        category: 'core',
        howToObtain:
            'Where the public Astro website lives. Local: http://localhost:4321. Production: https://hospeda.com.ar (or your real domain). The API uses this for CORS allowlist and outbound links.',
        howToObtainEs:
            'Donde corre el sitio público de Astro. Local: http://localhost:4321. Producción: https://hospeda.com.ar (o tu dominio real). La API la usa para el allowlist de CORS y para armar links de salida.'
    },
    {
        name: 'HOSPEDA_ADMIN_URL',
        description: 'Admin app URL (CORS, server-side links from web)',
        descriptionEs: 'URL del admin (para CORS y para links del lado servidor desde la web)',
        type: 'url',
        required: true,
        requiredScope: 'always',
        secret: false,
        exampleValue: 'http://localhost:3000',
        apps: ['api', 'web'],
        category: 'core',
        howToObtain:
            'Where the TanStack Start admin dashboard lives. Local: http://localhost:3000. Production: https://admin.hospeda.com.ar (or your real subdomain). Used by API for CORS.',
        howToObtainEs:
            'Donde corre el dashboard de admin (TanStack Start). Local: http://localhost:3000. Producción: https://admin.hospeda.com.ar (o tu subdominio real). La API la usa para CORS.'
    },
    {
        name: 'HOSPEDA_BRAND_PHONE',
        description:
            "Hospeda's brand contact phone number (HOS-364), in call/display form — WITHOUT the AR mobile 9 (e.g. '+54 3442 470650'). Single source of truth for every phone surface in apps/web: the footer, the contact page, the FAQ WhatsApp CTA, the six presentation pages, and the schema.org Organization telephone. web derives the display text, the tel: href, and the wa.me WhatsApp link (which inserts the AR mobile 9) all from this one value via apps/web/src/lib/brand-phone.ts — no call site should hardcode the number again.",
        descriptionEs:
            "Teléfono de contacto de la marca Hospeda (HOS-364), en formato de llamada/display — SIN el 9 móvil argentino (ej: '+54 3442 470650'). Fuente única para toda superficie de teléfono en apps/web: el footer, la página de contacto, el CTA de WhatsApp de las FAQ, las seis páginas de presentación y el telephone del Organization de schema.org. web deriva el texto a mostrar, el href tel: y el link de WhatsApp wa.me (que inserta el 9 móvil) a partir de este único valor vía apps/web/src/lib/brand-phone.ts — ningún call site debería volver a hardcodear el número.",
        type: 'string',
        required: false,
        secret: false,
        defaultValue: '+54 3442 470650',
        exampleValue: '+54 3442 470650',
        apps: ['web'],
        category: 'core',
        howToObtain:
            "Hospeda's own published contact number, in '+<country code> <area> <number>' form, WITHOUT the AR mobile 9 — apps/web/src/lib/brand-phone.ts inserts it only for the wa.me link. Change this ONE value (and redeploy) to change the number everywhere it is shown.",
        howToObtainEs:
            "El número de contacto publicado por Hospeda, en formato '+<código país> <área> <número>', SIN el 9 móvil argentino — apps/web/src/lib/brand-phone.ts lo inserta solo para el link de wa.me. Cambiar este ÚNICO valor (y redeployar) cambia el número en todos lados donde se muestra."
    },
    {
        name: 'HOSPEDA_INTERNAL_API_URL',
        description:
            'Internal API base URL for server-to-server fetches made by the web SSR (HOS-103) and by the admin server functions (HOS-1153). When set, those server-side calls use it instead of the public URL, keeping traffic off the public Cloudflare hostname. It also GATES the X-Internal-Request header: left unset, the shared secret is never put on the wire. Server-only; browser calls always use the public URL. Leave unset in local dev.',
        descriptionEs:
            'URL base interna de la API para los fetches server-to-server del SSR del web (HOS-103) y de las server functions del admin (HOS-1153). Cuando está seteada, esas llamadas server-side la usan en vez de la URL pública, manteniendo el tráfico fuera del hostname público de Cloudflare. Además GATEA el header X-Internal-Request: sin setear, el secreto compartido nunca sale a la red. Solo server; el browser siempre usa la URL pública. Dejar sin setear en dev local.',
        type: 'url',
        required: false,
        secret: false,
        exampleValue: 'http://hospeda-api-prod:3001',
        apps: ['web', 'admin'],
        category: 'core',
        howToObtain:
            'The API reachable from the web/admin container over the internal Coolify/docker network (service name or private host), e.g. http://hospeda-api-prod:3001. Must NOT go through Cloudflare — the shared secret travels on this hop and Cloudflare terminates TLS. Pair with HOSPEDA_INTERNAL_REQUEST_SECRET so the API exempts this traffic from the rate limit; without this URL the secret is deliberately NOT sent at all.',
        howToObtainEs:
            'La API alcanzable desde el contenedor del web/admin por la red interna de Coolify/docker (nombre de servicio o host privado), ej: http://hospeda-api-prod:3001. NO debe pasar por Cloudflare: el secreto compartido viaja en ese salto y Cloudflare termina TLS. Usar junto con HOSPEDA_INTERNAL_REQUEST_SECRET para que la API exima ese tráfico del rate limit; sin esta URL el secreto deliberadamente NO se manda.'
    },
    {
        name: 'HOSPEDA_INTERNAL_REQUEST_SECRET',
        description:
            'Shared secret exempting internal server-to-server SSR traffic from the public rate limit (HOS-103, extended to the admin by HOS-1153). The web sends it as the X-Internal-Request header on SSR fetches and the admin sends it on the two session reads its _authed beforeLoad makes; the API bypasses rate limiting only when it matches. MUST be identical in apps/api, apps/web AND apps/admin for the same environment. Min 32 characters. Fails safe: unset on either side → no bypass.',
        descriptionEs:
            'Secreto compartido que exime del rate limit público al tráfico SSR server-to-server interno (HOS-103, extendido al admin por HOS-1153). El web lo manda como header X-Internal-Request en los fetches del SSR y el admin lo manda en las dos lecturas de sesión que hace su beforeLoad de _authed; la API omite el rate limit solo cuando matchea. TIENE que ser idéntico en apps/api, apps/web Y apps/admin para el mismo entorno. Mínimo 32 caracteres. Falla seguro: sin setear en cualquiera de los dos lados → no hay bypass.',
        type: 'string',
        required: false,
        secret: true,
        exampleValue: 'a-shared-internal-request-secret-min-32-chars',
        apps: ['api', 'web', 'admin'],
        category: 'core',
        howToObtain:
            "Generate with:  openssl rand -base64 32  — MUST be identical in apps/api, apps/web AND apps/admin for the same environment. Leave unset in local dev (server-side calls hit the same localhost API as the browser). In staging/prod set it on an app ONLY together with that app's own HOSPEDA_INTERNAL_API_URL: both web and admin refuse to send the header without an internal URL, precisely so the secret never crosses Cloudflare, which terminates TLS and would see it in the clear.",
        howToObtainEs:
            'Generalo con:  openssl rand -base64 32  — TIENE que ser idéntico en apps/api, apps/web Y apps/admin para el mismo entorno. Dejalo sin setear en dev local (las llamadas server-side pegan a la misma API localhost que el browser). En staging/prod seteálo en una app SOLO junto con el HOSPEDA_INTERNAL_API_URL de esa misma app: web y admin se niegan a mandar el header sin URL interna, justamente para que el secreto nunca cruce Cloudflare, que termina TLS y lo vería en claro.'
    },
    {
        name: 'HOSPEDA_EXTRA_TRUSTED_ORIGINS',
        description:
            'Comma-separated extra trusted origins. Applied to BOTH the Hono CORS allow-list and the Better Auth trustedOrigins (single source of truth). Used for hostname aliases beyond HOSPEDA_SITE_URL / HOSPEDA_ADMIN_URL — e.g. staging.hospeda.com.ar during pre-launch. Without this, sign-up and OAuth flows from those aliases get rejected with a CORS / origin-not-trusted error.',
        descriptionEs:
            'Lista CSV de orígenes trusted adicionales. Se aplica TANTO al allow-list de CORS de Hono COMO a Better Auth trustedOrigins (única fuente de verdad). Se usa para alias de hostname más allá de HOSPEDA_SITE_URL / HOSPEDA_ADMIN_URL — ej: staging.hospeda.com.ar durante pre-launch. Sin esto, signup y OAuth desde esos alias se rechazan con CORS / origin-not-trusted.',
        type: 'string',
        required: false,
        secret: false,
        exampleValue: 'https://staging.hospeda.com.ar,https://staging-admin.hospeda.com.ar',
        apps: ['api'],
        category: 'core',
        howToObtain:
            'Comma-separated list of full URLs (with https:// prefix, no trailing slash). Include any hostname aliased to the same prod containers that initiates auth requests. Example for pre-launch: https://staging.hospeda.com.ar,https://staging-admin.hospeda.com.ar',
        howToObtainEs:
            'Lista CSV de URLs completas (con https://, sin trailing slash). Incluí cualquier hostname aliased a los containers prod que inicie requests de auth. Ejemplo pre-launch: https://staging.hospeda.com.ar,https://staging-admin.hospeda.com.ar'
    },

    // -------------------------------------------------------------------------
    // Database
    // -------------------------------------------------------------------------
    {
        name: 'HOSPEDA_DATABASE_URL',
        description: 'PostgreSQL connection string',
        descriptionEs: 'Connection string de PostgreSQL',
        type: 'url',
        required: true,
        secret: true,
        exampleValue: 'postgresql://user:password@host:5432/dbname',
        apps: ['api', 'seed'],
        category: 'database',
        howToObtain:
            'Format: postgresql://USER:PASSWORD@HOST:PORT/DBNAME. For local dev use the Docker compose values (default: postgresql://hospeda_user:hospeda_pass@localhost:5436/hospeda_dev). In production read the connection string from the Coolify-managed Postgres service on the VPS.',
        howToObtainEs:
            'Formato: postgresql://USUARIO:PASSWORD@HOST:PUERTO/BASE. Para dev local usá los valores del Docker compose (default: postgresql://hospeda_user:hospeda_pass@localhost:5436/hospeda_dev). En producción tomá la connection string del servicio Postgres gestionado por Coolify en el VPS.'
    },
    {
        name: 'HOSPEDA_DB_POOL_MAX_CONNECTIONS',
        description: 'DB pool max connections',
        descriptionEs: 'Máximo de conexiones del pool de la DB',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '10',
        exampleValue: '10',
        apps: ['api'],
        category: 'database',
        howToObtain:
            'Max simultaneous Postgres connections per app instance. Default 10. Lower it if your Postgres instance has a hard cap or if you run multiple replicas of the API.',
        howToObtainEs:
            'Conexiones simultáneas máximas a Postgres por instancia de la app. Por defecto 10. Bajalo si tu Postgres tiene un tope o si corrés varias réplicas de la API.'
    },
    {
        name: 'HOSPEDA_DB_POOL_IDLE_TIMEOUT_MS',
        description: 'DB pool idle timeout',
        descriptionEs: 'Timeout de inactividad del pool de la DB',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '30000',
        exampleValue: '30000',
        apps: ['api'],
        category: 'database',
        howToObtain:
            'How long an idle connection stays alive before being closed (ms). Default 30000 (30s).',
        howToObtainEs:
            'Cuánto tiempo se mantiene viva una conexión inactiva antes de cerrarse (ms). Por defecto 30000 (30s).'
    },
    {
        name: 'HOSPEDA_DB_POOL_CONNECTION_TIMEOUT_MS',
        description: 'DB pool connection timeout',
        descriptionEs: 'Timeout para conseguir una conexión del pool',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '5000',
        exampleValue: '5000',
        apps: ['api'],
        category: 'database',
        howToObtain:
            'How long to wait for a free connection before failing the request (ms). Default 5000 (5s) — fine for the long-running Node server on the VPS. Lower it if you want faster fail-fast under load.',
        howToObtainEs:
            'Cuánto tiempo esperar una conexión libre antes de fallar el request (ms). Por defecto 5000 (5s) — adecuado para el server Node long-running en el VPS. Bajalo si querés fail-fast más rápido bajo carga.'
    },
    {
        name: 'HOSPEDA_SEED_SUPER_ADMIN_PASSWORD',
        description: 'Super admin password for seeding',
        descriptionEs: 'Contraseña del super admin para el seed inicial',
        type: 'string',
        required: false,
        secret: true,
        exampleValue: 'your-super-admin-password',
        apps: ['seed'],
        category: 'database',
        howToObtain:
            'Pick a strong password — it becomes the password of the bootstrapped super-admin user during db:seed. Used only at seed time; you can change it later via the admin UI.',
        howToObtainEs:
            'Elegí una contraseña fuerte; se convierte en la contraseña del usuario super-admin que crea db:seed. Solo se usa al sembrar la DB; después la podés cambiar desde la UI del admin.'
    },
    {
        name: 'HOSPEDA_ALLOW_DESTRUCTIVE_MIGRATION',
        description:
            'Safety flag required to allow destructive versioned seed data-migrations (deletes/irreversible updates) to run in production environments. Must be exactly "true".',
        descriptionEs:
            'Flag de seguridad requerido para permitir que las data-migrations de seed versionadas destructivas (deletes/updates irreversibles) corran en entornos de producción. Debe ser exactamente "true".',
        type: 'boolean',
        required: false,
        secret: false,
        defaultValue: 'false',
        exampleValue: 'false',
        apps: ['seed'],
        category: 'database',
        howToObtain:
            'Hard guard (HOS-25 T-011). Keep "false". Set to "true" ONLY for the duration of an authorized, reviewed run of a destructive data-migration in production, then revert to false immediately. Equivalent to passing --allow-destructive to the seed CLI.',
        howToObtainEs:
            'Guarda dura (HOS-25 T-011). Dejalo en "false". Ponelo en "true" SOLO durante una corrida autorizada y revisada de una data-migration destructiva en producción; después volvelo a false inmediatamente. Equivalente a pasar --allow-destructive al CLI de seed.'
    },

    // -------------------------------------------------------------------------
    // Auth
    // -------------------------------------------------------------------------
    {
        name: 'HOSPEDA_BETTER_AUTH_SECRET',
        description:
            'Better Auth session signing secret. Min 32 chars enforced by Zod (apps/api/src/utils/env.ts).',
        descriptionEs:
            'Secreto de firma de sesiones de Better Auth. Mínimo 32 caracteres (validado por Zod en apps/api/src/utils/env.ts).',
        type: 'string',
        required: true,
        secret: true,
        exampleValue: 'X9k2n8Q4f7H3p1L6m0R5s2T8v4W7y3Z6a9B2c5D8e1F4=',
        apps: ['api'],
        category: 'auth',
        howToObtain:
            'Generate a random 32+ char base64 secret with:  openssl rand -base64 32  — keep it stable across deploys (rotating invalidates all sessions). Each environment (dev/preview/prod) MUST have its own value.',
        howToObtainEs:
            'Generá un secreto aleatorio de 32+ chars en base64 con:  openssl rand -base64 32  — dejalo estable entre deploys (si lo rotás, invalidás todas las sesiones). Cada entorno (dev/preview/prod) DEBE tener el suyo propio.'
    },
    {
        name: 'HOSPEDA_BETTER_AUTH_ADMIN_SECRET',
        description:
            'Better Auth signing secret for the ADMIN panel instance (HOS-2766). Min 32 chars, MUST differ from HOSPEDA_BETTER_AUTH_SECRET: with a shared secret the admin accepts a web session token renamed to the admin cookie.',
        descriptionEs:
            'Secreto de firma de Better Auth para la instancia del panel de admin (HOS-2766). Mínimo 32 caracteres y DISTINTO de HOSPEDA_BETTER_AUTH_SECRET: con el mismo secreto el admin acepta un token de la web renombrado a su cookie.',
        type: 'string',
        required: true,
        secret: true,
        exampleValue: 'GF78nnq9f2sDQCd6EQOD+PsSzCJHuwmHsR7khSKWdEk=',
        apps: ['api'],
        category: 'auth',
        howToObtain:
            'Generate a random 32+ char base64 secret with:  openssl rand -base64 32  — it MUST differ from HOSPEDA_BETTER_AUTH_SECRET (the API refuses to boot otherwise). Keep it stable across deploys (rotating it signs out every admin session). Each environment (dev/preview/prod) MUST have its own value.',
        howToObtainEs:
            'Generá un secreto aleatorio de 32+ chars en base64 con:  openssl rand -base64 32  — DEBE ser distinto de HOSPEDA_BETTER_AUTH_SECRET (si no, la API no arranca). Dejalo estable entre deploys (si lo rotás, se cierran todas las sesiones del admin). Cada entorno (dev/preview/prod) DEBE tener el suyo propio.'
    },
    {
        name: 'HOSPEDA_LOCATION_SALT',
        description:
            'Server-only salt for deterministic accommodation location obfuscation (privacy-aware approximate coordinates). Min 32 chars enforced by Zod. Rotating changes all approximate locations shown to public visitors.',
        descriptionEs:
            'Salt server-only para ofuscar de forma determinística la ubicación de alojamientos (coordenadas aproximadas con criterio de privacidad). Mínimo 32 caracteres validado por Zod. Si lo rotás, cambian todas las ubicaciones aproximadas que ven los visitantes.',
        type: 'string',
        required: true,
        secret: true,
        exampleValue: 'L8m3p6Q9r2S5t8U1v4W7x0Y3z6A9b2C5d8E1f4G7h0J=',
        apps: ['api'],
        category: 'auth',
        howToObtain:
            'Generate with:  openssl rand -base64 32  — NEVER rotate in prod (would shift every public approximate location). Service-core consumes it transitively (location-obfuscation.ts, accommodation.projections.ts).',
        howToObtainEs:
            'Generalo con:  openssl rand -base64 32  — NUNCA lo rotes en prod (movería todas las ubicaciones aproximadas que se muestran al público). Lo consume service-core de forma transitiva (location-obfuscation.ts, accommodation.projections.ts).'
    },
    {
        name: 'HOSPEDA_VIEWS_HASH_SECRET',
        description:
            'Server-only HMAC secret used as a pepper when computing privacy-safe, day-scoped visitor deduplication hashes for cross-entity view tracking (SPEC-159). The hash is SHA-256(HMAC-SHA256(secret, date) + truncatedIp + userAgent) — the raw IP is never stored or logged. Min 32 chars enforced by Zod. Rotating this value invalidates all outstanding day-hashes (visitors will be counted as new for that day).',
        descriptionEs:
            'Secreto HMAC server-only que actúa como pepper al computar hashes de visita con privacidad por día para el seguimiento de vistas entre entidades (SPEC-159). El hash es SHA-256(HMAC-SHA256(secret, fecha) + ipTruncada + userAgent); la IP cruda nunca se almacena ni se loguea. Mínimo 32 caracteres validado por Zod. Rotarlo invalida todos los hashes del día actual (los visitantes se cuentan como nuevos).',
        type: 'string',
        required: true,
        secret: true,
        exampleValue: 'V7k4n1Q8f2H5p9L3m6R0s4T7v1W4y8Z2a5B8c1D4e7F0=',
        apps: ['api'],
        category: 'auth',
        howToObtain:
            'Generate with:  openssl rand -base64 48  — keep stable across deploys (rotating changes the day-hash for all current visitors). Each environment (dev/staging/prod) MUST have its own distinct value. The secret is consumed exclusively by apps/api/src/utils/visitor-hash.ts.',
        howToObtainEs:
            'Generalo con:  openssl rand -base64 48  — dejalo estable entre deploys (rotarlo cambia el hash del día para todos los visitantes activos). Cada entorno (dev/staging/prod) DEBE tener su propio valor. Lo consume exclusivamente apps/api/src/utils/visitor-hash.ts.'
    },
    {
        name: 'HOSPEDA_GEOCODING_USER_AGENT',
        description:
            'User-Agent header sent to Photon (Komoot) and Nominatim (OSM) when the admin location picker queries them. Required by Nominatim usage policy; missing or generic values may cause throttling.',
        descriptionEs:
            'Header User-Agent que se manda a Photon (Komoot) y Nominatim (OSM) cuando el location picker del admin los consulta. Lo exige la policy de Nominatim; si lo dejás vacío o genérico te van a tirar throttling.',
        type: 'string',
        required: false,
        secret: false,
        defaultValue: 'Hospeda/1.0 (https://hospeda.com.ar)',
        exampleValue: 'Hospeda/1.0 (https://hospeda.com.ar)',
        apps: ['api'],
        category: 'integrations',
        howToObtain:
            'Free text identifying your app to OSM Nominatim, e.g. "Hospeda/1.0 (https://hospeda.com.ar)". Nominatim policy requires this — generic UAs get rate-limited or banned.',
        howToObtainEs:
            'Texto libre que identifica tu app a Nominatim de OSM, ej: "Hospeda/1.0 (https://hospeda.com.ar)". La policy de Nominatim lo exige; los UAs genéricos sufren rate-limit o ban.'
    },
    {
        name: 'HOSPEDA_BETTER_AUTH_URL',
        description: 'Better Auth endpoint URL',
        descriptionEs: 'URL del endpoint de Better Auth',
        type: 'url',
        required: true,
        secret: false,
        exampleValue: 'http://localhost:3001/api/auth',
        apps: ['api', 'web'],
        category: 'auth',
        howToObtain:
            'Always HOSPEDA_API_URL + "/api/auth". Local: http://localhost:3001/api/auth. Production: https://api.hospeda.com.ar/api/auth. Better Auth handles sign-in/sign-out/sessions at this path.',
        howToObtainEs:
            'Siempre es HOSPEDA_API_URL + "/api/auth". Local: http://localhost:3001/api/auth. Producción: https://api.hospeda.com.ar/api/auth. Better Auth maneja sign-in/sign-out/sesiones en esa ruta.'
    },
    {
        name: 'HOSPEDA_DEV_COOKIE_DOMAIN',
        description:
            'DEV-ONLY session-cookie domain override for the *.hospeda.local cross-subdomain recipe (SPEC-182). Ignored in production (cookie domain is pinned to hospeda.com.ar). See docs/guides/auth-local-dev.md.',
        descriptionEs:
            'Override DEV-ONLY del dominio de la cookie de sesión para la receta cross-subdomain *.hospeda.local (SPEC-182). Se ignora en producción (el dominio queda fijo en hospeda.com.ar). Ver docs/guides/auth-local-dev.md.',
        type: 'string',
        required: false,
        secret: false,
        exampleValue: '.hospeda.local',
        apps: ['api'],
        category: 'auth',
        howToObtain:
            'Set to `.hospeda.local` in apps/api/.env.local AFTER adding the /etc/hosts entries (web/admin/api.hospeda.local -> 127.0.0.1). Leave unset for plain localhost development (per-host cookies). Never set in Coolify.',
        howToObtainEs:
            'Poné `.hospeda.local` en apps/api/.env.local DESPUÉS de agregar las entradas de /etc/hosts (web/admin/api.hospeda.local -> 127.0.0.1). Dejala sin setear para desarrollo en localhost plano (cookies por host). Nunca la setees en Coolify.'
    },
    {
        name: 'HOSPEDA_GOOGLE_CLIENT_ID',
        description: 'Google OAuth client ID',
        descriptionEs: 'Client ID de OAuth de Google',
        type: 'string',
        required: false,
        secret: true,
        exampleValue: 'your-google-client-id',
        apps: ['api'],
        category: 'auth',
        helpUrl: 'https://console.cloud.google.com/apis/credentials',
        howToObtain:
            'Google Cloud Console → APIs & Services → Credentials → Create credentials → OAuth Client ID (Web application). Add HOSPEDA_BETTER_AUTH_URL/callback as the authorized redirect URI.',
        howToObtainEs:
            'Google Cloud Console → APIs & Services → Credentials → Create credentials → OAuth Client ID (Web application). Agregá HOSPEDA_BETTER_AUTH_URL/callback como redirect URI autorizada.'
    },
    {
        name: 'HOSPEDA_GOOGLE_CLIENT_SECRET',
        description: 'Google OAuth secret',
        descriptionEs: 'Secret de OAuth de Google',
        type: 'string',
        required: false,
        secret: true,
        exampleValue: 'your-google-client-secret',
        apps: ['api'],
        category: 'auth',
        helpUrl: 'https://console.cloud.google.com/apis/credentials',
        howToObtain: 'Same OAuth Client created above — copy the Client Secret.',
        howToObtainEs: 'El mismo OAuth Client que creaste arriba; copiá el Client Secret.'
    },
    {
        name: 'HOSPEDA_FACEBOOK_CLIENT_ID',
        description: 'Facebook OAuth client ID',
        descriptionEs: 'Client ID de OAuth de Facebook',
        type: 'string',
        required: false,
        secret: true,
        exampleValue: 'your-facebook-client-id',
        apps: ['api'],
        category: 'auth',
        helpUrl: 'https://developers.facebook.com/apps',
        howToObtain:
            'Meta for Developers → your app → Settings → Basic → App ID. Configure Facebook Login product and add the OAuth redirect URI.',
        howToObtainEs:
            'Meta for Developers → tu app → Settings → Basic → App ID. Configurá el producto Facebook Login y agregá la redirect URI de OAuth.'
    },
    {
        name: 'HOSPEDA_FACEBOOK_CLIENT_SECRET',
        description: 'Facebook OAuth secret',
        descriptionEs: 'Secret de OAuth de Facebook',
        type: 'string',
        required: false,
        secret: true,
        exampleValue: 'your-facebook-client-secret',
        apps: ['api'],
        category: 'auth',
        helpUrl: 'https://developers.facebook.com/apps',
        howToObtain: 'Same Meta app → Settings → Basic → App Secret (click "Show").',
        howToObtainEs: 'La misma app de Meta → Settings → Basic → App Secret (clickeá "Show").'
    },

    // -------------------------------------------------------------------------
    // Cache
    // -------------------------------------------------------------------------
    {
        name: 'HOSPEDA_REDIS_URL',
        description:
            'Redis URL for rate limiting. REQUIRED in production (a superRefine in apps/api/src/utils/env.ts rejects startup if empty when NODE_ENV=production). Optional in development/test.',
        descriptionEs:
            'URL de Redis para rate limiting. OBLIGATORIA en producción (un superRefine en apps/api/src/utils/env.ts rechaza el startup si queda vacía con NODE_ENV=production). Opcional en development/test.',
        type: 'url',
        required: false,
        secret: true,
        exampleValue: 'redis://localhost:6381',
        apps: ['api'],
        category: 'cache',
        howToObtain:
            'Format: redis://[user:pass@]host:port. Local: redis://localhost:6381 (Docker compose — port offset from default 6379 to avoid clashing with system Redis). Production: use the Coolify-managed Redis service on the VPS (internal docker network URL). NOTE: hard-required in production — startup will fail if missing.',
        howToObtainEs:
            'Formato: redis://[usuario:pass@]host:puerto. Local: redis://localhost:6381 (Docker compose — puerto desplazado del default 6379 para no chocar con un Redis del sistema). Producción: usá el servicio Redis gestionado por Coolify en el VPS (URL de la red docker interna). OJO: en producción es obligatoria — el startup falla si queda vacía.'
    },
    {
        name: 'HOSPEDA_RATE_LIMIT_BACKEND',
        description:
            'Storage backend for the sliding-window per-user rate limiter. "memory" uses an in-process Map (single-instance dev/staging). "redis" uses Redis sorted sets for distributed multi-instance deployments. Falls back to in-memory when Redis is unavailable.',
        descriptionEs:
            'Backend de almacenamiento del rate limiter por-usuario (sliding window). "memory" usa un Map en memoria (single-instance, dev/staging). "redis" usa sorted sets de Redis para deploys distribuidos multi-instancia. Cae a in-memory si Redis no está disponible.',
        type: 'enum',
        required: false,
        secret: false,
        defaultValue: 'memory',
        exampleValue: 'redis',
        enumValues: ['memory', 'redis'] as const,
        apps: ['api'],
        category: 'cache'
    },

    // -------------------------------------------------------------------------
    // Billing
    // -------------------------------------------------------------------------
    {
        name: 'HOSPEDA_MERCADO_PAGO_ACCESS_TOKEN',
        description: 'MercadoPago API token',
        descriptionEs: 'Token de API de MercadoPago',
        type: 'string',
        required: false,
        requiredScope: 'production',
        secret: true,
        exampleValue: 'APP_USR-1234567890123456-010100-abcdef0123456789abcdef0123456789-123456789',
        apps: ['api'],
        category: 'billing',
        helpUrl: 'https://www.mercadopago.com.ar/developers/panel/app',
        howToObtain:
            'Create an application in the Mercado Pago developer panel → Credentials. Use the access token from the "Test credentials" section for development/preview/staging and "Production credentials" for production; each environment must use its own pair. The token starts with "APP_USR-" for most applications, but some apps issue their Test credentials with a "TEST-" prefix — both formats are valid and accepted. Sandbox testing additionally relies on test users + test cards (https://www.mercadopago.com.ar/developers/en/docs/your-integrations/test/cards).',
        howToObtainEs:
            'Creá una aplicación en el panel de developers de Mercado Pago → Credenciales. Usá el access token de la sección "Credenciales de prueba" para development/preview/staging y "Credenciales de producción" para producción; cada entorno usa su propio par. El token empieza con "APP_USR-" en la mayoría de las apps, pero algunas emiten sus credenciales de prueba con prefijo "TEST-" — ambos formatos son válidos y se aceptan. El sandbox además usa test users + tarjetas de prueba (https://www.mercadopago.com.ar/developers/en/docs/your-integrations/test/cards).'
    },
    {
        name: 'HOSPEDA_MERCADO_PAGO_WEBHOOK_SECRET',
        description: 'MercadoPago webhook signature secret',
        descriptionEs: 'Secreto para firmar webhooks de MercadoPago',
        type: 'string',
        required: false,
        requiredScope: 'production',
        secret: true,
        exampleValue: 'a1b2c3d4e5f6789012345678901234567890abcdef1234567890abcdef123456',
        apps: ['api'],
        category: 'billing',
        helpUrl: 'https://www.mercadopago.com.ar/developers/panel/app',
        howToObtain:
            'Same Mercado Pago app → Webhooks section → "Configure notifications" → copy the "Secret signature" string. MP shows it once on creation — it is an opaque random string (no fixed prefix like "whsec_"). Used with HMAC-SHA256 to verify incoming webhook payloads via the x-signature header.',
        howToObtainEs:
            'La misma app de Mercado Pago → sección Webhooks → "Configurar notificaciones" → copiá la "Clave secreta". MP la muestra una sola vez al crearla — es un string random opaco (no tiene prefijo fijo tipo "whsec_"). Se usa con HMAC-SHA256 para validar el header x-signature de los webhooks entrantes.'
    },
    {
        name: 'HOSPEDA_MERCADO_PAGO_SANDBOX',
        description: 'Enable MercadoPago sandbox mode',
        descriptionEs: 'Activa el modo sandbox de MercadoPago',
        type: 'boolean',
        required: false,
        secret: false,
        defaultValue: 'true',
        exampleValue: 'true',
        apps: ['api'],
        category: 'billing',
        howToObtain:
            'true = use Mercado Pago sandbox (test cards, no real charges). false = real production charges. Keep true for development and preview, false only for production.',
        howToObtainEs:
            'true = usar el sandbox de Mercado Pago (tarjetas de prueba, sin cobros reales). false = cobros reales de producción. Dejá true en development y preview; false solo en producción.'
    },
    {
        name: 'HOSPEDA_MERCADO_PAGO_API_BASE_URL',
        description: 'Mercado Pago API base URL',
        descriptionEs: 'URL base de la API de Mercado Pago',
        type: 'url',
        required: false,
        secret: false,
        defaultValue: 'https://api.mercadopago.com',
        exampleValue: 'https://api.mercadopago.com',
        apps: ['api'],
        category: 'billing',
        howToObtainEs:
            'Usa el endpoint oficial de Mercado Pago; sólo cambiá este valor para un servidor compatible de pruebas.'
    },
    {
        name: 'HOSPEDA_E2E_CLOCK_FILE',
        description: 'Local E2E clock control file',
        descriptionEs: 'Archivo de control del reloj E2E local',
        type: 'string',
        required: false,
        secret: false,
        exampleValue: './test-results/provider-clock.json',
        apps: ['api'],
        category: 'billing',
        howToObtainEs: 'Sólo para pruebas E2E locales; está prohibida fuera de localhost.'
    },
    {
        name: 'HOSPEDA_E2E_MAIL_CAPTURE_URL',
        description: 'Local E2E mail capture server base URL',
        descriptionEs: 'URL base del servidor local de captura de correo E2E',
        type: 'url',
        required: false,
        secret: false,
        exampleValue: 'http://127.0.0.1:18091',
        apps: ['api'],
        category: 'email',
        howToObtainEs:
            'Sólo para E2E locales; prohibida fuera de localhost y nunca se configura en Coolify.'
    },
    {
        name: 'HOSPEDA_MERCADO_PAGO_TIMEOUT',
        description: 'MercadoPago API request timeout in ms',
        descriptionEs: 'Timeout en ms para los requests a la API de MercadoPago',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '5000',
        exampleValue: '5000',
        apps: ['api'],
        category: 'billing'
    },
    {
        name: 'HOSPEDA_MERCADO_PAGO_GOVERNOR_MODE',
        description:
            'Mercado Pago traffic governor mode: off disables it, observe records traffic without changing requests, enforce applies admission control, shared cool-down and governor-owned read retries',
        descriptionEs:
            'Modo del governor de tráfico de Mercado Pago: off lo desactiva, observe registra tráfico sin cambiar requests y enforce aplica control de admisión, cool-down compartido y retries de lectura bajo el governor',
        type: 'enum',
        enumValues: ['off', 'observe', 'enforce'],
        required: false,
        secret: false,
        defaultValue: 'observe',
        exampleValue: 'observe',
        apps: ['api'],
        category: 'billing'
    },
    {
        name: 'HOSPEDA_MERCADO_PAGO_PLATFORM_ID',
        description: 'MercadoPago platform ID for marketplace tracking',
        descriptionEs: 'Platform ID de MercadoPago para tracking de marketplace',
        type: 'string',
        required: false,
        secret: false,
        defaultValue: '',
        exampleValue: 'leave-empty-unless-mp-assigned',
        apps: ['api'],
        category: 'billing',
        howToObtain:
            'Optional marketplace identifier issued by Mercado Pago to platform partners. Leave EMPTY (default) unless MP support assigned one to your account — there is no public format and you cannot generate it yourself. When given, MP delivers it via email or in the partner portal.',
        howToObtainEs:
            'Identificador opcional de marketplace que Mercado Pago entrega a partners. Dejalo VACÍO (default) salvo que el soporte de MP te haya asignado uno — no tiene formato público y no se genera solo. Cuando te lo dan, MP lo manda por mail o lo ves en el portal de partners.'
    },
    {
        name: 'HOSPEDA_MERCADO_PAGO_INTEGRATOR_ID',
        description: 'MercadoPago integrator ID for tracking',
        descriptionEs: 'Integrator ID de MercadoPago para tracking',
        type: 'string',
        required: false,
        secret: false,
        defaultValue: '',
        exampleValue: 'leave-empty-unless-mp-certified',
        apps: ['api'],
        category: 'billing',
        howToObtain:
            'Optional integrator tracking ID issued by Mercado Pago to certified integration partners (developers/agencies who completed MP certification). Leave EMPTY (default) unless you have completed MP certification and were issued one.',
        howToObtainEs:
            'Tracking ID opcional que Mercado Pago da a partners de integración certificados (developers/agencias que completaron la certificación de MP). Dejalo VACÍO (default) salvo que hayas completado la certificación y te hayan asignado uno.'
    },

    // -------------------------------------------------------------------------
    // AI / Credential Vault
    // -------------------------------------------------------------------------
    {
        name: 'HOSPEDA_AI_VAULT_MASTER_KEY',
        description:
            'AES-256-GCM master key for the AI credential vault (apps/api only). Encrypts/decrypts provider API keys at rest. Min 32 chars (Zod). Optional until AI features are wired everywhere.',
        descriptionEs:
            'Clave maestra AES-256-GCM para el vault de credenciales de IA (solo apps/api). Cifra/descifra las API keys de proveedores en reposo. Mínimo 32 caracteres (Zod). Opcional hasta que las features de IA estén cableadas en todos los entornos.',
        type: 'string',
        required: false,
        requiredScope: 'production',
        secret: true,
        exampleValue: 'your-aes-256-gcm-master-key-min-32-chars-xxxxxxxx',
        apps: ['api'],
        category: 'ai',
        howToObtain:
            'Generate a random 32+ char base64 key with:  openssl rand -base64 32  — keep it STABLE across deploys (rotating it invalidates all vault-encrypted credentials). Each environment (dev/staging/prod) MUST have its own value, set in Coolify.',
        howToObtainEs:
            'Generá una clave aleatoria de 32+ chars en base64 con:  openssl rand -base64 32  — mantenela ESTABLE entre deploys (si la rotás, invalidás todas las credenciales cifradas del vault). Cada entorno (dev/staging/prod) DEBE tener la suya, seteada en Coolify.'
    },
    {
        name: 'HOSPEDA_OAUTH_VAULT_MASTER_KEY',
        description:
            'AES-256-GCM master key for the OAuth credentials vault (apps/api only, HOS-45). Encrypts/decrypts third-party OAuth tokens (currently MercadoLibre) at rest. Deliberately provider-agnostic name (not ML-specific) because the credentials table it protects is designed to extend to future OAuth providers beyond MercadoLibre. Optional until an OAuth-integrated tier is enabled.',
        descriptionEs:
            'Clave maestra AES-256-GCM para el vault de credenciales OAuth (solo apps/api, HOS-45). Cifra/descifra tokens OAuth de terceros (actualmente MercadoLibre) en reposo. Nombre deliberadamente agnóstico de proveedor (no específico de ML) porque la tabla de credenciales que protege está diseñada para extenderse a futuros proveedores OAuth más allá de MercadoLibre. Opcional hasta que un tier integrado por OAuth esté habilitado.',
        type: 'string',
        required: false,
        secret: true,
        exampleValue: 'your-aes-256-gcm-master-key-min-32-chars-xxxxxxxx',
        apps: ['api'],
        category: 'integrations',
        howToObtain:
            'Generate a random 32+ char base64 key with:  openssl rand -base64 32  — keep it STABLE across deploys (rotating it invalidates all vault-encrypted OAuth credentials). Each environment (dev/staging/prod) MUST have its own value, set in Coolify.',
        howToObtainEs:
            'Generá una clave aleatoria de 32+ chars en base64 con:  openssl rand -base64 32  — mantenela ESTABLE entre deploys (si la rotás, invalidás todas las credenciales OAuth cifradas del vault). Cada entorno (dev/staging/prod) DEBE tener la suya, seteada en Coolify.'
    },

    // -------------------------------------------------------------------------
    // Email
    // -------------------------------------------------------------------------
    {
        name: 'HOSPEDA_EMAIL_API_KEY',
        description: 'Transactional email provider API key (currently Brevo)',
        descriptionEs: 'API key del proveedor de email transaccional (actualmente Brevo)',
        type: 'string',
        required: false,
        requiredScope: 'production',
        secret: true,
        exampleValue: 'xkeysib-xxxx',
        apps: ['api'],
        category: 'email',
        helpUrl: 'https://app.brevo.com/settings/keys/api',
        howToObtain:
            'Brevo dashboard → SMTP & API → API Keys → Generate a new API key → copy the value starting with "xkeysib-". Authenticate your sending domain first under Senders, Domains & Dedicated IPs.',
        howToObtainEs:
            'Brevo dashboard → SMTP & API → API Keys → Generate a new API key → copiá el valor que empieza con "xkeysib-". Antes autenticá tu dominio de envío en Senders, Domains & Dedicated IPs.'
    },
    {
        name: 'HOSPEDA_EMAIL_FROM_EMAIL',
        description: 'Sender email address',
        descriptionEs: 'Dirección de email del remitente',
        type: 'string',
        required: false,
        requiredScope: 'production',
        secret: false,
        exampleValue: 'noreply@hospeda.com.ar',
        apps: ['api'],
        category: 'email',
        howToObtain:
            'A "From" address using a domain authenticated in your email provider (e.g. noreply@yourdomain.com). Cannot use a free-mail address (Gmail/Yahoo); must be on a domain you control.',
        howToObtainEs:
            'Dirección "From" usando un dominio autenticado en tu proveedor de email (ej: noreply@tudominio.com). NO podés usar Gmail/Yahoo; tiene que ser un dominio tuyo.'
    },
    {
        name: 'HOSPEDA_EMAIL_FROM_NAME',
        description: 'Sender display name',
        descriptionEs: 'Nombre visible del remitente',
        type: 'string',
        required: false,
        secret: false,
        exampleValue: 'Hospeda',
        apps: ['api'],
        category: 'email',
        howToObtain:
            'Friendly name shown next to the email address (e.g. "Hospeda", "Hospeda Notifications"). Free text — pick what you want recipients to see.',
        howToObtainEs:
            'Nombre amigable que aparece al lado del email (ej: "Hospeda", "Hospeda Notificaciones"). Texto libre; elegí lo que quieras que vean los destinatarios.'
    },
    {
        name: 'HOSPEDA_EMAIL_RECIPIENT_ALLOWLIST',
        description:
            'Recipient allowlist for outgoing email (HOS-2751). Comma-separated entries, each a full address (qa@gmail.com) or a domain (@hospeda.com.ar or hospeda.com.ar), case-insensitive. A full address also accepts its plus aliases (qa+c1@gmail.com). A recipient outside the list is NOT sent to (logged by domain, treated as handled, never retried). Unset or empty = no filtering (production behaviour).',
        descriptionEs:
            'Allowlist de destinatarios para el email saliente (HOS-2751). Entradas separadas por coma, cada una una dirección completa (qa@gmail.com) o un dominio (@hospeda.com.ar o hospeda.com.ar), sin distinguir mayúsculas. Una dirección completa también acepta sus alias con + (qa+c1@gmail.com). Un destinatario fuera de la lista NO recibe el mail (se loguea por dominio, se trata como resuelto, nunca se reintenta). Sin setear o vacía = sin filtro (comportamiento de producción).',
        type: 'string',
        required: false,
        secret: false,
        exampleValue: '@hospeda.com.ar,qa.tester@gmail.com',
        apps: ['api'],
        category: 'email',
        howToObtain:
            'Set it ONLY on non-production environments (staging) so seed addresses like *@local.test never reach the provider and bounce. Leave it unset on production: any value there would silently drop real customer mail.',
        howToObtainEs:
            'Setéala SOLO en entornos no productivos (staging) para que direcciones del seed como *@local.test nunca lleguen al proveedor y reboten. Dejala sin setear en producción: cualquier valor ahí descartaría en silencio mails de clientes reales.'
    },
    {
        name: 'HOSPEDA_DIRECT_EMAIL_FROM_EMAIL',
        description:
            'Sender email address for admin direct emails (HOS-2685). Intended to live on a dedicated subdomain so cold mail does not hurt the reputation of transactional and newsletter mail. Unset falls back to HOSPEDA_EMAIL_FROM_EMAIL.',
        descriptionEs:
            'Dirección de email del remitente de los correos directos del admin (HOS-2685). Pensada para un subdominio propio, así un correo en frío marcado como spam no daña la reputación del transaccional y el newsletter. Sin setear usa HOSPEDA_EMAIL_FROM_EMAIL.',
        type: 'string',
        required: false,
        secret: false,
        exampleValue: 'contacto@comercial.hospeda.com.ar',
        apps: ['api'],
        category: 'email',
        howToObtain:
            'An address on a dedicated sending subdomain (e.g. contacto@comercial.hospeda.com.ar). Register the subdomain in Brevo (Senders, Domains & Dedicated IPs) and add its SPF/DKIM records in Cloudflare BEFORE setting this var: Brevo rejects a From on an unverified domain. Leave unset until then.',
        howToObtainEs:
            'Una dirección en un subdominio de envío propio (ej: contacto@comercial.hospeda.com.ar). Registrá el subdominio en Brevo (Senders, Domains & Dedicated IPs) y agregá sus registros SPF/DKIM en Cloudflare ANTES de setear esta var: Brevo rechaza un From en un dominio sin verificar. Dejala sin setear hasta entonces.'
    },
    {
        name: 'HOSPEDA_ADMIN_NOTIFICATION_EMAILS',
        description:
            'Comma-separated admin emails for operational alerts: MercadoPago disputes/webhooks, newsletter campaigns that close with failed deliveries (SPEC-108), AND new acquisition leads from the venue, experience and alliance funnels (H-62 / H-148).',
        descriptionEs:
            'Emails de admin separados por comas para alertas operativas: disputas/webhooks de MercadoPago, campañas de newsletter que cierran con entregas fallidas (SPEC-108) Y leads nuevos de los embudos de comercio y aliados (H-62 / H-148).',
        type: 'string',
        required: false,
        secret: false,
        exampleValue: 'admin@hospeda.com.ar',
        apps: ['api'],
        category: 'email',
        howToObtain:
            'List of email addresses (comma-separated, no spaces) that receive ops alerts: payment disputes, webhook failures, newsletter campaigns that close with failed > 0, and every new venue/experience/alliance lead. Example: alice@hospeda.ar,bob@hospeda.ar. Unset = those alerts are silently skipped, which for leads means an acquisition funnel nobody hears — the API logs a WARN per dropped lead and the lead-intake-backstop cron keeps retrying it.',
        howToObtainEs:
            'Lista de emails (separados por comas, sin espacios) que reciben alertas operativas: disputas de pagos, fallos de webhooks, campañas de newsletter que cierran con failed > 0, y cada lead nuevo de comercio/aliados. Ejemplo: alice@hospeda.ar,bob@hospeda.ar. Si queda sin setear, esas alertas se omiten: para los leads eso significa un embudo de captación que nadie escucha — la API loguea un WARN por lead descartado y el cron lead-intake-backstop lo sigue reintentando.'
    },

    // -------------------------------------------------------------------------
    // Newsletter (SPEC-101)
    // -------------------------------------------------------------------------
    {
        name: 'HOSPEDA_NEWSLETTER_HMAC_SECRET',
        description:
            'HMAC-SHA256 secret used to sign newsletter verification and unsubscribe tokens. Must be at least 32 bytes of entropy.',
        descriptionEs:
            'Secreto HMAC-SHA256 que firma los tokens de verificación y de baja del newsletter. Mínimo 32 bytes de entropía.',
        type: 'string',
        required: true,
        requiredScope: 'always',
        secret: true,
        exampleValue: 'change-me-to-a-32-byte-random-secret-xxxxxxxx',
        apps: ['api'],
        category: 'newsletter',
        howToObtain:
            'Generate a random 32-byte string: `openssl rand -base64 48`. Treat as a long-lived secret — rotating it invalidates every outstanding verification email and unsubscribe link. Use HOSPEDA_NEWSLETTER_HMAC_SECRET_PREV for graceful rotation.',
        howToObtainEs:
            'Generá un string random de 32 bytes: `openssl rand -base64 48`. Tratalo como secreto de larga vida — rotarlo invalida todos los emails de verificación pendientes y links de baja. Usá HOSPEDA_NEWSLETTER_HMAC_SECRET_PREV para una rotación con ventana de gracia.'
    },
    {
        name: 'HOSPEDA_NEWSLETTER_HMAC_SECRET_PREV',
        description:
            'Previous newsletter HMAC secret, accepted during the rotation window. Verification falls back to this when the current secret rejects a token.',
        descriptionEs:
            'Secreto HMAC anterior del newsletter, aceptado durante la ventana de rotación. La verificación cae a este si el secreto actual rechaza el token.',
        type: 'string',
        required: false,
        secret: true,
        exampleValue: 'old-32-byte-random-secret-from-previous-rotation',
        apps: ['api'],
        category: 'newsletter',
        howToObtain:
            'Set only during a key rotation. Workflow: (1) keep current value, copy it to HOSPEDA_NEWSLETTER_HMAC_SECRET_PREV; (2) generate a new HOSPEDA_NEWSLETTER_HMAC_SECRET; (3) after 72h (verification token TTL), unset HOSPEDA_NEWSLETTER_HMAC_SECRET_PREV. Leave blank in steady state.',
        howToObtainEs:
            'Solo se setea durante una rotación de clave. Pasos: (1) guardás el valor actual en HOSPEDA_NEWSLETTER_HMAC_SECRET_PREV; (2) generás un nuevo HOSPEDA_NEWSLETTER_HMAC_SECRET; (3) pasadas 72h (TTL del token de verificación), borrás HOSPEDA_NEWSLETTER_HMAC_SECRET_PREV. En estado normal, dejala vacía.'
    },
    {
        name: 'HOSPEDA_BREVO_WEBHOOK_SECRET',
        description:
            'Static secret Brevo sends in the `X-Sib-Webhook-Token` header so the API can verify webhook authenticity. Min 10 bytes.',
        descriptionEs:
            'Secreto estático que Brevo envía en el header `X-Sib-Webhook-Token` para que la API valide la autenticidad de los webhooks. Mínimo 10 bytes.',
        type: 'string',
        required: true,
        secret: true,
        exampleValue: 'replace-with-brevo-webhook-token',
        apps: ['api'],
        category: 'newsletter',
        howToObtain:
            'Brevo dashboard → Transactional → Email → Settings → Webhook → create a webhook and set a custom "token". Brevo will then send that exact value in every X-Sib-Webhook-Token header. Compare with timingSafeEqual on the receiving end.',
        howToObtainEs:
            'Dashboard de Brevo → Transactional → Email → Settings → Webhook → creá un webhook y poné un "token" custom. Brevo va a enviar ese valor exacto en cada header X-Sib-Webhook-Token. Comparalo con timingSafeEqual del lado del receptor.'
    },
    {
        name: 'HOSPEDA_NEWSLETTER_WEEKLY_CAP',
        description:
            'Maximum counted newsletter deliveries per subscriber in any rolling seven-day period.',
        descriptionEs:
            'Máximo de entregas de boletines contabilizadas por suscriptor en una ventana móvil de siete días.',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '2',
        exampleValue: '2',
        apps: ['api'],
        category: 'newsletter',
        howToObtain: 'Positive integer. Default: 2. Leave unset to use the default.',
        howToObtainEs: 'Entero positivo. Valor predeterminado: 2.'
    },
    {
        name: 'HOSPEDA_NEWSLETTER_BATCH_SIZE',
        description:
            'Number of recipients per Brevo `messageVersions` batch call (1-100). Brevo enforces a hard ceiling of 100 per batch.',
        descriptionEs:
            'Cantidad de destinatarios por llamada batch a Brevo (`messageVersions`, 1-100). Brevo impone un tope duro de 100 por batch.',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '100',
        exampleValue: '100',
        apps: ['api'],
        category: 'newsletter',
        howToObtain:
            'Integer 1-100. Lower values fan out more BullMQ jobs (better parallelism but more API calls); higher values send more recipients per call (fewer requests but larger blast radius on a single failure). Default 100 = Brevo limit.',
        howToObtainEs:
            'Entero 1-100. Valores más bajos abren más jobs en BullMQ (más paralelismo pero más calls a la API); valores más altos mandan más destinatarios por call (menos requests pero más impacto si uno falla). Default 100 = límite de Brevo.'
    },
    {
        name: 'HOSPEDA_NEWSLETTER_WORKER_CONCURRENCY',
        description:
            'BullMQ worker concurrency for the newsletter dispatch queue — number of batch jobs the worker processes in parallel.',
        descriptionEs:
            'Concurrencia del worker BullMQ del newsletter — cantidad de jobs batch que el worker procesa en paralelo.',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '5',
        exampleValue: '5',
        apps: ['api'],
        category: 'newsletter',
        howToObtain:
            'Integer 1-20. Bound by Brevo throughput limits and DB connection budget. Default 5 is conservative; raise carefully and watch for Brevo 429s.',
        howToObtainEs:
            'Entero 1-20. Acotado por los limits de throughput de Brevo y el budget de conexiones a la DB. Default 5 es conservador; subilo con cuidado y monitoreá los 429 de Brevo.'
    },
    {
        name: 'HOSPEDA_NEWSLETTER_WA_CHANNEL_URL',
        description:
            'WhatsApp broadcast channel invite URL. When set, the post-verification welcome email shows a CTA to join the channel; otherwise the block is hidden.',
        descriptionEs:
            'URL de invitación al canal de difusión de WhatsApp. Si está seteada, el email de bienvenida muestra un CTA para sumarse; si no, se oculta.',
        type: 'url',
        required: false,
        secret: false,
        exampleValue: 'https://whatsapp.com/channel/0029Va6S3oPxxxxxxxxxxxx',
        apps: ['api'],
        category: 'newsletter',
        howToObtain:
            'WhatsApp → Channels → your channel → Channel link → copy the public invite URL. Leave unset to hide the CTA entirely. Mirrors the client-side value of PUBLIC_HOSPEDA_WHATSAPP_CHANNEL_URL (web).',
        howToObtainEs:
            'WhatsApp → Channels → tu canal → Channel link → copiá la URL pública. Dejala vacía para ocultar el CTA. Mirror del valor cliente PUBLIC_HOSPEDA_WHATSAPP_CHANNEL_URL (web).'
    },

    // -------------------------------------------------------------------------
    // Cron
    // -------------------------------------------------------------------------
    {
        name: 'HOSPEDA_CRON_ADAPTER',
        description:
            'Cron scheduler type. Use "node-cron" in production (in-process scheduling on the VPS) and "manual" in dev/tests/CI when a human or test harness triggers jobs.',
        descriptionEs:
            'Tipo de scheduler de cron. Usá "node-cron" en producción (scheduling in-process en el VPS) y "manual" en dev/tests/CI cuando los jobs los dispara una persona o el test harness.',
        type: 'enum',
        required: false,
        secret: false,
        exampleValue: 'manual',
        enumValues: ['manual', 'node-cron'] as const,
        apps: ['api'],
        category: 'cron',
        howToObtain:
            'Pick "node-cron" for production VPS deploys (the API process schedules and runs all jobs itself). Pick "manual" for dev/tests/CI where jobs are triggered through the admin panel or test fixtures.',
        howToObtainEs:
            'Elegí "node-cron" para deploys productivos en el VPS (el proceso de la API agenda y ejecuta los jobs). Elegí "manual" para dev/tests/CI donde los jobs los dispara el panel admin o los fixtures de tests.'
    },
    {
        name: 'HOSPEDA_REVALIDATION_SECRET',
        description:
            'Shared secret for authenticating ISR revalidation requests from the API. Min 32 characters.',
        descriptionEs:
            'Secreto compartido para autenticar requests de revalidación ISR que vienen de la API. Mínimo 32 caracteres.',
        type: 'string',
        required: true,
        requiredScope: 'always',
        secret: true,
        exampleValue: 'a-secret-string-of-at-least-32-characters',
        apps: ['api', 'web'],
        category: 'cron',
        howToObtain:
            'Generate with:  openssl rand -base64 32  — MUST be identical in apps/api AND apps/web for the same environment, otherwise revalidation hits will be rejected with 401.',
        howToObtainEs:
            'Generalo con:  openssl rand -base64 32  — TIENE que ser idéntico en apps/api Y apps/web para el mismo entorno; sino los hits de revalidación se rechazan con 401.'
    },
    {
        name: 'HOSPEDA_REVALIDATION_CRON_SCHEDULE',
        description: 'Cron schedule for automatic page revalidation',
        descriptionEs: 'Schedule cron para la revalidación automática de páginas',
        type: 'string',
        required: false,
        secret: false,
        defaultValue: '0 * * * *',
        exampleValue: '0 * * * *',
        apps: ['api'],
        category: 'cron',
        howToObtain:
            'Standard 5-field cron expression. Default "0 * * * *" = top of every hour. Hospeda runs cron in-process via node-cron on the VPS, so there is no per-day quota — the hourly default is fine. Use crontab.guru to compose other schedules. Examples: "*/15 * * * *" (every 15 min), "0 3 * * *" (3 AM daily).',
        howToObtainEs:
            'Expresión cron estándar de 5 campos. Por defecto "0 * * * *" = inicio de cada hora. Hospeda corre cron in-process con node-cron en el VPS, así que no hay quota por día — el default por hora va bien. Usá crontab.guru para otros schedules. Ejemplos: "*/15 * * * *" (cada 15 min), "0 3 * * *" (3 AM diario).'
    },

    // -------------------------------------------------------------------------
    // Addon lifecycle
    // -------------------------------------------------------------------------

    // -------------------------------------------------------------------------
    // User self-service subscription cancellation (SPEC-147)
    // -------------------------------------------------------------------------

    // -------------------------------------------------------------------------
    // MercadoPago subscription polling fallback (SPEC-143)
    // -------------------------------------------------------------------------

    // -------------------------------------------------------------------------
    // Plan price-INCREASE propagation (HOS-176 Increment A)
    // -------------------------------------------------------------------------

    // -------------------------------------------------------------------------
    // Own-preapproval checkout (HOS-937 step 1)
    // -------------------------------------------------------------------------

    // -------------------------------------------------------------------------
    // Recurring add-on charging (HOS-847)
    // -------------------------------------------------------------------------

    // -------------------------------------------------------------------------
    // Auth lockout (brute-force protection)
    // -------------------------------------------------------------------------
    {
        name: 'HOSPEDA_AUTH_LOCKOUT_MAX_ATTEMPTS',
        description: 'Max failed login attempts before temporary lockout',
        descriptionEs: 'Intentos fallidos máximos de login antes del lockout temporal',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '5',
        exampleValue: '5',
        apps: ['api'],
        category: 'auth',
        howToObtain:
            'Number of failed sign-in attempts allowed within the lockout window before the account is temporarily locked. Default 5. Lower for stricter brute-force protection.',
        howToObtainEs:
            'Cantidad de intentos fallidos de sign-in permitidos dentro de la ventana antes de que se bloquee temporalmente la cuenta. Por defecto 5. Bajalo para protección anti-brute-force más estricta.'
    },
    {
        name: 'HOSPEDA_AUTH_LOCKOUT_WINDOW_MS',
        description: 'Lockout window in milliseconds (default 900000 = 15 min)',
        descriptionEs: 'Ventana de lockout en milisegundos (por defecto 900000 = 15 min)',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '900000',
        exampleValue: '900000',
        apps: ['api'],
        category: 'auth',
        howToObtain:
            'How long the lockout lasts after exceeding max attempts (in ms). Default 900000 = 15 min. Use 1800000 = 30 min for stricter, 300000 = 5 min for friendlier.',
        howToObtainEs:
            'Cuánto dura el lockout después de pasar el máximo de intentos (en ms). Por defecto 900000 = 15 min. Usá 1800000 = 30 min para más estricto, 300000 = 5 min para más amable.'
    },

    // -------------------------------------------------------------------------
    // Integrations
    // -------------------------------------------------------------------------
    {
        name: 'HOSPEDA_LINEAR_API_KEY',
        description: 'Linear bug report API key',
        descriptionEs: 'API key de Linear para reportes de bugs',
        type: 'string',
        required: false,
        requiredScope: 'production',
        secret: true,
        exampleValue: 'lin_api_xxxx',
        apps: ['api'],
        category: 'integrations',
        helpUrl: 'https://linear.app/settings/api',
        howToObtain:
            'Linear → Settings → API → Personal API Keys → "Create new key" → copy the value starting with "lin_api_". Used to create issues automatically from feedback widget.',
        howToObtainEs:
            'Linear → Settings → API → Personal API Keys → "Create new key" → copiá el valor que empieza con "lin_api_". Se usa para crear issues automáticamente desde el widget de feedback.'
    },
    {
        name: 'PUBLIC_FEEDBACK_ENABLED',
        description:
            'Enables the Hospeda feedback FAB widget in the web app. Gate visibility per environment (dev/preview/production).',
        descriptionEs:
            'Habilita el widget FAB de feedback de Hospeda en la app web. Controlá la visibilidad por entorno (dev/preview/producción).',
        type: 'boolean',
        required: false,
        secret: false,
        defaultValue: 'false',
        exampleValue: 'true',
        apps: ['web'],
        category: 'integrations',
        howToObtain:
            'Set to "true" in preview and production environments to show the feedback FAB. Leave unset locally (defaults to false so dev/local stays quiet).',
        howToObtainEs:
            'Poné "true" en los entornos de preview y producción para mostrar el FAB de feedback. Dejalo sin setear en local (por defecto es false así no molesta en dev).'
    },
    {
        name: 'VITE_FEEDBACK_ENABLED',
        description:
            'Enables the Hospeda feedback FAB widget in the admin app. Gate visibility per environment (dev/preview/production). Admin twin of PUBLIC_FEEDBACK_ENABLED.',
        descriptionEs:
            'Habilita el widget FAB de feedback de Hospeda en el admin. Controlá la visibilidad por entorno (dev/preview/producción). Gemela para admin de PUBLIC_FEEDBACK_ENABLED.',
        type: 'boolean',
        required: false,
        secret: false,
        defaultValue: 'false',
        exampleValue: 'true',
        apps: ['admin'],
        category: 'integrations',
        howToObtain:
            'Set to "true" in preview and production environments to show the feedback FAB. Leave unset locally (defaults to false so dev/local stays quiet).',
        howToObtainEs:
            'Poné "true" en los entornos de preview y producción para mostrar el FAB de feedback. Dejalo sin setear en local (por defecto es false así no molesta en dev).'
    },
    {
        name: 'HOSPEDA_FEEDBACK_ENABLED',
        description: 'Kill switch to disable feedback endpoint (set to "false" to disable)',
        descriptionEs:
            'Kill switch para desactivar el endpoint de feedback (poné "false" para desactivar)',
        type: 'boolean',
        required: false,
        secret: false,
        defaultValue: 'true',
        exampleValue: 'true',
        apps: ['api'],
        category: 'integrations',
        howToObtain:
            'Set "true" to enable the in-app feedback widget, "false" to hide it and reject submissions. Internally Zod transforms via `(v) => v !== "false"` — any value other than the literal string "false" is truthy. Useful as kill switch if Linear integration is down.',
        howToObtainEs:
            'Poné "true" para habilitar el widget de feedback in-app, "false" para esconderlo y rechazar envíos. Internamente Zod usa `(v) => v !== "false"` — cualquier valor distinto del string literal "false" se interpreta como true. Sirve como kill switch si la integración con Linear se rompe.'
    },
    {
        name: 'HOSPEDA_FEEDBACK_FALLBACK_EMAIL',
        description: 'Email address for feedback fallback notifications when Linear is unavailable',
        descriptionEs: 'Email para recibir feedback cuando Linear no está disponible (fallback)',
        type: 'string',
        required: false,
        secret: false,
        exampleValue: 'feedback@hospeda.com',
        apps: ['api'],
        category: 'integrations',
        howToObtain:
            'Single email that receives feedback submissions when Linear API fails (so feedback is never lost). Use a real monitored inbox.',
        howToObtainEs:
            'Email único que recibe los envíos de feedback cuando falla la API de Linear (para no perder feedback). Usá una casilla real que estés monitoreando.'
    },
    {
        name: 'PUBLIC_TURNSTILE_SITE_KEY',
        description:
            'Cloudflare Turnstile site key (PUBLIC — ships in the browser bundle). Powers the invisible bot-detection widget on the public feedback form (SPEC-301). When unset, the widget is not rendered and the server applies its own fail-closed policy. Use the always-passes test key (1x00000000000000000000AA) locally.',
        descriptionEs:
            'Site key de Cloudflare Turnstile (PUBLIC — viaja en el bundle del navegador). Activa el widget invisible de detección de bots en el form de feedback público (SPEC-301). Cuando no está seteada, el widget no se renderiza y el servidor aplica su política fail-closed propia. Usá la clave de prueba always-passes (1x00000000000000000000AA) en local.',
        type: 'string',
        required: false,
        requiredScope: 'production',
        secret: false,
        exampleValue: '1x00000000000000000000AA',
        apps: ['web'],
        category: 'integrations',
        helpUrl: 'https://developers.cloudflare.com/turnstile/get-started/',
        howToObtain:
            'Cloudflare Dashboard → Turnstile → Add site → choose Invisible widget type → copy the Site Key. For local/staging use the always-passes test site key: 1x00000000000000000000AA. Set the real production key in Coolify for hospeda-web-prod. The site key is intentionally public (it ships in the browser bundle — that is by design).',
        howToObtainEs:
            'Cloudflare Dashboard → Turnstile → Add site → elegí el tipo Invisible → copiá el Site Key. Para local/staging usá la clave de prueba always-passes: 1x00000000000000000000AA. La clave de producción real va en Coolify para hospeda-web-prod. La site key es intencionalmente pública (viaja en el bundle del browser — eso es por diseño).'
    },
    {
        name: 'PUBLIC_DAILYMOTION_PLAYER_ID',
        description:
            "Dailymotion Player ID (PUBLIC — ships in the page HTML). Dailymotion's embed host (geo.dailymotion.com) answers 403 to a third-party iframe unless the URL names a Player: https://geo.dailymotion.com/player/<PLAYER_ID>.html?video=<id>. When unset, Dailymotion videos on accommodation pages degrade to an external link to the video page instead of an embedded player (HOS-1217). Alphanumeric only.",
        descriptionEs:
            'Player ID de Dailymotion (PUBLIC — viaja en el HTML de la página). El host de embed de Dailymotion (geo.dailymotion.com) responde 403 a un iframe de terceros salvo que la URL nombre un Player: https://geo.dailymotion.com/player/<PLAYER_ID>.html?video=<id>. Cuando no está seteada, los videos de Dailymotion en las fichas de alojamiento pasan a un enlace externo a la página del video en vez de un reproductor embebido (HOS-1217). Solo alfanumérico.',
        type: 'string',
        required: false,
        secret: false,
        exampleValue: 'xabc1',
        apps: ['web'],
        category: 'integrations',
        helpUrl: 'https://developers.dailymotion.com/docs/iframe-web',
        howToObtain:
            'Dailymotion Studio → Players → create a Player for the Hospeda channel → copy its Player ID (the segment in geo.dailymotion.com/player/<PLAYER_ID>.html). Set it in Coolify for hospeda-web-staging / hospeda-web-prod. It is a build-time PUBLIC_ var: redeploy the web app after setting it.',
        howToObtainEs:
            'Dailymotion Studio → Players → creá un Player para el canal de Hospeda → copiá su Player ID (el segmento de geo.dailymotion.com/player/<PLAYER_ID>.html). Va en Coolify para hospeda-web-staging / hospeda-web-prod. Es una variable PUBLIC_ de build: redeployá el web después de setearla.'
    },
    {
        name: 'VITE_TURNSTILE_SITE_KEY',
        description:
            'Cloudflare Turnstile site key for the admin app (PUBLIC — ships in the browser bundle). Powers the invisible bot-detection widget on the admin feedback form (SPEC-301 T-010). When unset, the widget is not rendered and the server applies its own fail-closed policy. Use the always-passes test key (1x00000000000000000000AA) locally.',
        descriptionEs:
            'Site key de Cloudflare Turnstile para el admin (PUBLIC — viaja en el bundle del navegador). Activa el widget invisible de detección de bots en el form de feedback del admin (SPEC-301 T-010). Cuando no está seteada, el widget no se renderiza y el servidor aplica su política fail-closed propia. Usá la clave de prueba always-passes (1x00000000000000000000AA) en local.',
        type: 'string',
        required: false,
        requiredScope: 'production',
        secret: false,
        exampleValue: '1x00000000000000000000AA',
        apps: ['admin'],
        category: 'integrations',
        helpUrl: 'https://developers.cloudflare.com/turnstile/get-started/',
        howToObtain:
            'Cloudflare Dashboard → Turnstile → Add site → choose Invisible widget type → copy the Site Key. For local/staging use the always-passes test site key: 1x00000000000000000000AA. Set the real production key in Coolify for hospeda-admin-prod. The site key is intentionally public (it ships in the browser bundle — that is by design).',
        howToObtainEs:
            'Cloudflare Dashboard → Turnstile → Add site → elegí el tipo Invisible → copiá el Site Key. Para local/staging usá la clave de prueba always-passes: 1x00000000000000000000AA. La clave de producción real va en Coolify para hospeda-admin-prod. La site key es intencionalmente pública (viaja en el bundle del browser — eso es por diseño).'
    },
    {
        name: 'HOSPEDA_TURNSTILE_SECRET_KEY',
        description:
            'Cloudflare Turnstile secret key for server-side token verification (SPEC-301). When set, every public feedback submission must include a valid Turnstile token or be rejected (fail-closed, R-2). Use the always-passes test key (1x0000000000000000000000000000000AA) in dev/staging; provide a real key in production.',
        descriptionEs:
            'Clave secreta de Cloudflare Turnstile para verificar tokens del lado servidor (SPEC-301). Cuando está seteada, cada envío de feedback debe incluir un token Turnstile válido o es rechazado (fail-closed, R-2). Usá la clave de prueba always-passes (1x0000000000000000000000000000000AA) en dev/staging; en producción usá una clave real.',
        type: 'string',
        required: false,
        requiredScope: 'production',
        secret: true,
        exampleValue: '1x0000000000000000000000000000000AA',
        apps: ['api'],
        category: 'integrations',
        helpUrl: 'https://developers.cloudflare.com/turnstile/get-started/',
        howToObtain:
            'Cloudflare Dashboard → Turnstile → Add site → copy the Secret Key. For local/staging use the always-passes test key: 1x0000000000000000000000000000000AA (never charges users, always returns success:true). For failure-testing use: 2x0000000000000000000000000000000AA. Set the real production key in Coolify for hospeda-api-prod.',
        howToObtainEs:
            'Cloudflare Dashboard → Turnstile → Add site → copiá el Secret Key. Para local/staging usá la clave de prueba always-passes: 1x0000000000000000000000000000000AA (nunca cobra, siempre devuelve success:true). Para probar fallos usá: 2x0000000000000000000000000000000AA. La clave de producción real va en Coolify para hospeda-api-prod.'
    },
    {
        name: 'HOSPEDA_EXCHANGE_RATE_API_KEY',
        description: 'ExchangeRate-API key',
        descriptionEs: 'API key de ExchangeRate-API',
        type: 'string',
        required: false,
        secret: true,
        exampleValue: 'your-api-key',
        apps: ['api'],
        category: 'integrations',
        helpUrl: 'https://app.exchangerate-api.com/dashboard',
        howToObtain:
            'Sign up at exchangerate-api.com → Dashboard → copy the API key. Free tier: 1,500 requests/month. Used for converting prices between USD/ARS/etc.',
        howToObtainEs:
            'Registrate en exchangerate-api.com → Dashboard → copiá la API key. Free tier: 1.500 requests/mes. Se usa para convertir precios entre USD/ARS/etc.'
    },
    {
        name: 'HOSPEDA_DOLAR_API_BASE_URL',
        description: 'DolarAPI base URL',
        descriptionEs: 'URL base de DolarAPI',
        type: 'url',
        required: false,
        secret: false,
        exampleValue: 'https://dolarapi.com/v1',
        apps: ['api'],
        category: 'integrations',
        howToObtain:
            'Public free Argentine USD/ARS rate API — keep the default unless you need a fork or proxy. No key required.',
        howToObtainEs:
            'API pública y gratuita de cotización USD/ARS argentina; dejá el default salvo que necesites un fork o proxy. No requiere key.'
    },
    {
        name: 'HOSPEDA_EXCHANGE_RATE_API_BASE_URL',
        description: 'ExchangeRate-API base URL',
        descriptionEs: 'URL base de ExchangeRate-API',
        type: 'url',
        required: false,
        secret: false,
        exampleValue: 'https://v6.exchangerate-api.com/v6',
        apps: ['api'],
        category: 'integrations',
        howToObtain:
            'Default endpoint for exchangerate-api.com v6 — keep it unless their docs ask you to switch. The API key is appended automatically by the client.',
        howToObtainEs:
            'Endpoint default de exchangerate-api.com v6; dejalo salvo que su doc te pida cambiarlo. La API key la agrega automáticamente el cliente.'
    },

    // -------------------------------------------------------------------------
    // Cloudinary (Image Management)
    // -------------------------------------------------------------------------
    {
        name: 'HOSPEDA_CLOUDINARY_CLOUD_NAME',
        description: 'Cloudinary account cloud name for image storage and CDN delivery',
        descriptionEs:
            'Cloud name de la cuenta de Cloudinary para almacenamiento y entrega CDN de imágenes',
        type: 'string',
        required: false,
        secret: false,
        exampleValue: 'hospeda',
        apps: ['api', 'seed'],
        category: 'integrations',
        helpUrl: 'https://console.cloudinary.com/settings/api-keys',
        howToObtain:
            'Cloudinary Console → top-right account info, or Settings → API Keys → "Cloud name". This is the unique slug of your account, NOT a secret.',
        howToObtainEs:
            'Consola de Cloudinary → info de cuenta arriba a la derecha, o Settings → API Keys → "Cloud name". Es el slug único de tu cuenta; NO es un secreto.'
    },
    {
        name: 'HOSPEDA_CLOUDINARY_API_KEY',
        description: 'Cloudinary API key for server-side image upload and management',
        descriptionEs: 'API key de Cloudinary para upload y manejo de imágenes del lado servidor',
        type: 'string',
        required: false,
        secret: true,
        exampleValue: '123456789012345',
        apps: ['api', 'seed'],
        category: 'integrations',
        helpUrl: 'https://console.cloudinary.com/settings/api-keys',
        howToObtain:
            'Cloudinary Console → Settings → API Keys → copy the "API Key" (typically a 15-digit number). Used together with API secret for server-side uploads.',
        howToObtainEs:
            'Consola de Cloudinary → Settings → API Keys → copiá la "API Key" (típicamente un número de 15 dígitos). Se usa junto con el API secret para uploads del lado servidor.'
    },
    {
        name: 'HOSPEDA_CLOUDINARY_API_SECRET',
        description: 'Cloudinary API secret for server-side authentication',
        descriptionEs: 'API secret de Cloudinary para autenticación del lado servidor',
        type: 'string',
        required: false,
        secret: true,
        exampleValue: 'your-cloudinary-api-secret',
        apps: ['api', 'seed'],
        category: 'integrations',
        helpUrl: 'https://console.cloudinary.com/settings/api-keys',
        howToObtain:
            'Cloudinary Console → Settings → API Keys → click "Reveal" next to the API Secret → copy. Server-only — never expose to the browser.',
        howToObtainEs:
            'Consola de Cloudinary → Settings → API Keys → clickeá "Reveal" al lado del API Secret → copiá. Solo del lado servidor; nunca lo expongas al navegador.'
    },
    {
        name: 'HOSPEDA_CLOUDINARY_USAGE_ALERT_THRESHOLD_PCT',
        description:
            'Percentage of the Cloudinary credit limit at which the cloudinary-usage-watch cron raises the usage alert (HOS-2952): Sentry event on crossing, email to HOSPEDA_ADMIN_NOTIFICATION_EMAILS (once on crossing, then at most once per 24h while above), and the alert state on the admin page Operations → Cloudinary. Integer 1-100. Default 80.',
        descriptionEs:
            'Porcentaje del límite de créditos de Cloudinary a partir del cual el cron cloudinary-usage-watch levanta la alerta de uso (HOS-2952): evento en Sentry al cruzarlo, email a HOSPEDA_ADMIN_NOTIFICATION_EMAILS (una vez al cruzar y después como mucho una vez cada 24 h mientras siga arriba) y el estado de alerta en la página del admin Operaciones → Cloudinary. Entero de 1 a 100. Por defecto 80.',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '80',
        exampleValue: '80',
        apps: ['api'],
        category: 'integrations',
        howToObtain:
            'Leave unset in production (80, because the Free plan only sends its own notices at 90 % and 100 %). To rehearse the alert on staging while real usage is low, set it below the current usage (e.g. 10) and trigger the cron with `hops cron-trigger cloudinary-usage-watch`; put it back afterwards.',
        howToObtainEs:
            'Dejala sin setear en producción (80, porque el plan Free solo manda sus propios avisos al 90 % y al 100 %). Para ensayar la alerta en staging con el uso real todavía bajo, setéala por debajo del uso actual (ej: 10) y dispará el cron con `hops cron-trigger cloudinary-usage-watch`; después volvela a su valor.'
    },
    {
        name: 'HOSPEDA_ALLOW_PROD_CLEANUP',
        description:
            'Safety flag required to allow destructive cleanup operations (e.g. seed --clean-images) in production environments. Must be exactly "true".',
        descriptionEs:
            'Flag de seguridad requerido para permitir operaciones destructivas de cleanup (ej: seed --clean-images) en entornos de producción. Debe ser exactamente "true".',
        type: 'boolean',
        required: false,
        secret: false,
        defaultValue: 'false',
        exampleValue: 'false',
        apps: ['seed'],
        category: 'integrations',
        howToObtain:
            'Hard guard. Keep "false". Set to "true" ONLY for the duration of an authorized one-shot cleanup script run in production, then revert to false immediately.',
        howToObtainEs:
            'Guarda dura. Dejalo en "false". Ponelo en "true" SOLO durante una corrida autorizada y puntual de un script de cleanup en producción; después volvelo a false inmediatamente.'
    },
    {
        name: 'HOSPEDA_MEDIA_MAX_FILE_SIZE_MB',
        description: 'Maximum size in megabytes of a single entity photo',
        descriptionEs: 'Tamaño máximo en megabytes de una foto de entidad',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '10',
        exampleValue: '10',
        apps: ['api', 'seed'],
        category: 'integrations',
        howToObtain:
            'Cap on a single entity photo (accommodation, destination, event, post, venue or experience listing) in MB. Default 10, which is also the hard maximum the schema accepts: Cloudinary rejects a larger image outright on the current plan, so a higher value would let an upload burn the full transfer time and only then fail as a generic upstream error. The upload routes carry their own body-size ceiling derived from this value, so a photo exactly at the cap is not killed by the multipart envelope pushing it past the global body limit (HOS-322). Keep it in sync with DEFAULT_ENTITY_MAX_FILE_SIZE_MB in @repo/media, which is what the web and admin clients pre-validate against. Raising it requires a Cloudinary plan change first.',
        howToObtainEs:
            'Tope en MB para una foto de entidad (alojamiento, destino, evento, post, listado de comercio). Por defecto 10, que además es el máximo que acepta el schema: Cloudinary rechaza una imagen más grande en el plan actual, así que un valor mayor haría que la subida consuma todo el tiempo de transferencia y recién ahí falle con un error genérico de upstream. Las rutas de subida tienen su propio techo de body derivado de este valor, para que una foto justo en el tope no muera porque el sobre multipart la pasa del límite global (HOS-322). Mantenelo sincronizado con DEFAULT_ENTITY_MAX_FILE_SIZE_MB en @repo/media, que es lo que validan los clientes de web y admin antes de subir. Subirlo requiere primero cambiar el plan de Cloudinary.'
    },
    {
        name: 'HOSPEDA_AVATAR_MAX_FILE_SIZE_MB',
        description: 'Maximum size in megabytes of a user avatar',
        descriptionEs: 'Tamaño máximo en megabytes de un avatar de usuario',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '5',
        exampleValue: '5',
        apps: ['api'],
        category: 'integrations',
        howToObtain:
            'Cap on a user avatar in MB. Default 5 — deliberately lower than the entity-photo cap because avatars are cropped to a thumbnail, so a larger original is bandwidth and storage spent on discarded pixels. Keep it in sync with DEFAULT_AVATAR_MAX_FILE_SIZE_MB in @repo/media.',
        howToObtainEs:
            'Tope en MB para un avatar de usuario. Por defecto 5, a propósito más bajo que el de fotos de entidad: el avatar se recorta a un thumbnail, así que un original más grande es ancho de banda y storage gastados en píxeles que se descartan. Mantenelo sincronizado con DEFAULT_AVATAR_MAX_FILE_SIZE_MB en @repo/media.'
    },

    // -------------------------------------------------------------------------
    // Features / User limits
    // -------------------------------------------------------------------------
    {
        name: 'HOSPEDA_ALERT_PRICE_DROP_THRESHOLD_PCT',
        description:
            "Platform-wide default minimum price-drop percentage that triggers a tourist's price-drop alert when the alert's own targetPercentDrop is null ('notify on any drop'). Default 5 (a 5% or larger drop qualifies).",
        descriptionEs:
            "Porcentaje mínimo de baja de precio (por defecto de la plataforma) que dispara una alerta de precio de un turista cuando el targetPercentDrop propio de la alerta es null ('avisame ante cualquier baja'). Por defecto 5 (una baja de 5% o más califica).",
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '5',
        exampleValue: '5',
        apps: ['api'],
        category: 'features',
        howToObtain:
            'Product/business tuning value for SPEC-286 price-drop alerts (PriceDropEvaluatorService). Raise it to reduce notification noise, lower it to notify on smaller drops. No external provider — set directly.',
        howToObtainEs:
            'Valor de negocio/producto para las alertas de baja de precio de SPEC-286 (PriceDropEvaluatorService). Subilo para reducir el ruido de notificaciones, bajalo para avisar ante bajas más chicas. No depende de ningún proveedor externo — se configura directamente.'
    },

    // -------------------------------------------------------------------------
    // Messaging
    // -------------------------------------------------------------------------
    {
        name: 'HOSPEDA_MESSAGING_BLOCKED_WORDS',
        description: 'Comma-separated list of blocked words for conversation content moderation',
        descriptionEs:
            'Lista de palabras bloqueadas (separadas por comas) para moderación de contenido en conversaciones',
        type: 'string',
        required: false,
        secret: false,
        deprecated: true,
        exampleValue: 'spam,scam,phishing',
        apps: ['api'],
        category: 'messaging',
        howToObtain:
            'Comma-separated list (no spaces) of words that trigger soft moderation on guest↔host messages. Case-insensitive. Example: "spam,scam,phishing,viagra".',
        howToObtainEs:
            'Lista separada por comas (sin espacios) de palabras que disparan moderación blanda en mensajes huésped↔host. No distingue mayúsculas. Ejemplo: "spam,scam,phishing,viagra".'
    },
    {
        name: 'HOSPEDA_MESSAGING_BLOCKED_DOMAINS',
        description: 'Comma-separated list of email domains blocked from initiating conversations',
        descriptionEs:
            'Lista de dominios de email (separados por comas) bloqueados para iniciar conversaciones',
        type: 'string',
        required: false,
        secret: false,
        deprecated: true,
        exampleValue: 'mailinator.com,guerrillamail.com',
        apps: ['api'],
        category: 'messaging',
        howToObtain:
            'Comma-separated list (no spaces) of email-domain blacklist used to reject signup/inquiry from disposable email providers. Example: "mailinator.com,guerrillamail.com,tempmail.com".',
        howToObtainEs:
            'Lista separada por comas (sin espacios) de dominios bloqueados para rechazar signups/consultas desde proveedores de email descartables. Ejemplo: "mailinator.com,guerrillamail.com,tempmail.com".'
    },

    // -------------------------------------------------------------------------
    // Content auto-moderation (SPEC-195)
    // -------------------------------------------------------------------------
    {
        name: 'HOSPEDA_MODERATION_PROVIDER',
        description:
            'Content moderation engine provider. "openai" uses OpenAI Moderation API, "local" uses DB word-list, "stub" uses the v1 binary blocklist (kill-switch).',
        descriptionEs:
            'Proveedor del motor de moderación de contenido. "openai" usa la API de Moderación de OpenAI, "local" usa la lista de palabras de la DB, "stub" usa la blocklist binaria v1 (kill-switch).',
        type: 'enum',
        required: false,
        secret: false,
        defaultValue: 'stub',
        exampleValue: 'stub',
        enumValues: ['openai', 'local', 'stub'] as const,
        apps: ['api'],
        category: 'moderation'
    },
    {
        name: 'HOSPEDA_MODERATION_OPENAI_API_KEY',
        description:
            'OpenAI API key for the content-moderation engine. Required when HOSPEDA_MODERATION_PROVIDER=openai.',
        descriptionEs:
            'API key de OpenAI para el motor de moderación de contenido. Obligatoria cuando HOSPEDA_MODERATION_PROVIDER=openai.',
        type: 'string',
        required: false,
        requiredScope: 'conditional',
        requiredWhen: 'HOSPEDA_MODERATION_PROVIDER=openai',
        secret: true,
        exampleValue: 'sk-...',
        apps: ['api'],
        category: 'moderation',
        helpUrl: 'https://platform.openai.com/api-keys',
        howToObtain:
            'OpenAI Platform → API keys → Create new secret key. Copy the value starting with "sk-". The Moderation API is free-tier; no billing setup required.',
        howToObtainEs:
            'OpenAI Platform → API keys → Create new secret key. Copiá el valor que empieza con "sk-". La API de Moderación es free-tier; no requiere setup de billing.'
    },
    {
        name: 'HOSPEDA_MODERATION_CACHE_TTL_SECONDS',
        description:
            'TTL in seconds for the in-memory LRU moderation cache. Identical text within this window returns the cached result without calling the provider.',
        descriptionEs:
            'TTL en segundos para la cache LRU en memoria de moderación. Texto idéntico dentro de esta ventana devuelve el resultado cacheado sin llamar al proveedor.',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '300',
        exampleValue: '300',
        apps: ['api'],
        category: 'moderation'
    },
    {
        name: 'HOSPEDA_MODERATION_TIMEOUT_MS',
        description:
            'Timeout in milliseconds for the OpenAI Moderation API call. If the provider does not respond within this window, the engine falls back to the local word-list path.',
        descriptionEs:
            'Timeout en milisegundos para la llamada a la API de Moderación de OpenAI. Si el proveedor no responde dentro de esta ventana, el motor cae al path de lista de palabras local.',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '1500',
        exampleValue: '1500',
        apps: ['api'],
        category: 'moderation'
    },
    {
        name: 'HOSPEDA_AI_MODERATION_REQUIRED',
        description:
            'Gates the startup moderation-credential healthcheck (SPEC-198). When "true", the API refuses to start if no resolvable OpenAI credential exists in the AI vault (HOSPEDA_AI_VAULT_MASTER_KEY + a stored credential). Default "false" so envs without AI moderation boot normally. Set to "true" in production once the vault credential is provisioned.',
        descriptionEs:
            'Controla el healthcheck de credencial de moderación al arranque (SPEC-198). Cuando es "true", la API se niega a arrancar si no hay credencial de OpenAI resoluble en el vault de IA (HOSPEDA_AI_VAULT_MASTER_KEY + una credencial almacenada). Por defecto "false" para que los entornos sin moderación por IA arranquen normalmente. Poné "true" en producción una vez aprovisionada la credencial del vault.',
        type: 'boolean',
        required: false,
        secret: false,
        defaultValue: 'false',
        exampleValue: 'false',
        apps: ['api'],
        category: 'moderation'
    },

    // -------------------------------------------------------------------------
    // Monitoring
    // -------------------------------------------------------------------------
    {
        name: 'HOSPEDA_SENTRY_DSN',
        description: 'Sentry DSN for API error tracking',
        descriptionEs: 'DSN de Sentry para tracking de errores de la API',
        type: 'url',
        required: false,
        requiredScope: 'production',
        secret: false,
        exampleValue: 'https://xxxx@sentry.io/xxxx',
        apps: ['api'],
        category: 'monitoring',
        helpUrl: 'https://sentry.io/settings/projects/',
        howToObtain:
            'Sentry → your project → Settings → Client Keys (DSN) → copy the DSN URL. NOTE: Sentry DSNs are write-only ingestion keys, intentionally public per Sentry design (https://docs.sentry.io/concepts/key-terms/dsn-explainer/) — they are not secrets. Each environment should still use a project-specific DSN. Leave blank to disable error tracking.',
        howToObtainEs:
            'Sentry → tu proyecto → Settings → Client Keys (DSN) → copiá la URL del DSN. OJO: los DSN de Sentry son keys write-only de ingestión, intencionalmente públicas por diseño (https://docs.sentry.io/concepts/key-terms/dsn-explainer/) — no son secretos. Igual conviene que cada entorno use un DSN distinto. Dejala vacía para desactivar el tracking.'
    },
    {
        name: 'HOSPEDA_SENTRY_RELEASE',
        description: 'Sentry release identifier',
        descriptionEs: 'Identificador de release de Sentry',
        type: 'string',
        required: false,
        secret: false,
        exampleValue: 'abc123def456',
        apps: ['api'],
        category: 'monitoring',
        howToObtain:
            'Free-text version label that groups errors per deploy. Recommended: wire it to HOSPEDA_COMMIT_SHA in CI/CD so each deploy gets a unique release identifier ("abc123def456"). Avoid semver "1.0.0" — every preview/staging deploy would collide on the same release.',
        howToObtainEs:
            'Etiqueta de versión en texto libre que agrupa errores por deploy. Recomendado: conectala a HOSPEDA_COMMIT_SHA en CI/CD así cada deploy es un release único ("abc123def456"). Evitá semver "1.0.0" — cada preview/staging tendría colisión en el mismo release.'
    },
    {
        name: 'HOSPEDA_SENTRY_PROJECT',
        description: 'Sentry project name',
        descriptionEs: 'Nombre del proyecto de Sentry',
        type: 'string',
        required: false,
        secret: false,
        exampleValue: 'hospeda-api',
        apps: ['api'],
        category: 'monitoring',
        howToObtain:
            'The project slug shown in your Sentry URL: sentry.io/organizations/<org>/projects/<this-value>/. Used by source map upload tooling.',
        howToObtainEs:
            'El slug del proyecto que aparece en la URL de Sentry: sentry.io/organizations/<org>/projects/<este-valor>/. Lo usa la herramienta de upload de source maps.'
    },
    {
        name: 'HOSPEDA_SENTRY_API_TOKEN',
        description: 'Sentry API token the API uses to read errors for the admin panel (HOS-3796)',
        descriptionEs:
            'Token de la API de Sentry con el que la API lee errores para el panel (HOS-3796)',
        type: 'string',
        required: false,
        secret: true,
        exampleValue: 'sntryu_xxxxxxxxxxxxxxxxxxxx',
        apps: ['api'],
        category: 'monitoring',
        helpUrl: 'https://docs.sentry.io/account/auth-tokens/',
        howToObtain:
            'Sentry → Settings → Custom Integrations → create an internal integration with the single permission `event:read` and copy its token. Do NOT reuse SENTRY_AUTH_TOKEN: that one belongs to the build and carries other permissions. Optional: without it the API starts and the panel says Sentry is not configured.',
        howToObtainEs:
            'Sentry → Settings → Custom Integrations → creá una integración interna con el único permiso `event:read` y copiá su token. NO reutilices SENTRY_AUTH_TOKEN: ese es del build y tiene otros permisos. Opcional: sin él la API arranca y el panel avisa que Sentry no está configurado.'
    },
    {
        name: 'HOSPEDA_SENTRY_ORG_SLUG',
        description: 'Sentry organization slug the admin panel reads errors from (HOS-3796)',
        descriptionEs:
            'Slug de la organización de Sentry de la que el panel lee errores (HOS-3796)',
        type: 'string',
        required: false,
        secret: false,
        exampleValue: 'hospeda',
        apps: ['api'],
        category: 'monitoring',
        howToObtain:
            'The organization slug shown in your Sentry URL: https://<this-value>.sentry.io/. Optional: used together with HOSPEDA_SENTRY_API_TOKEN.',
        howToObtainEs:
            'El slug de la organización que aparece en la URL de Sentry: https://<este-valor>.sentry.io/. Opcional: se usa junto con HOSPEDA_SENTRY_API_TOKEN.'
    },
    {
        name: 'HOSPEDA_SENTRY_PROJECT_SLUGS',
        description: 'Comma-separated Sentry project slugs the admin panel reads (HOS-3796)',
        descriptionEs:
            'Slugs de los proyectos de Sentry que lee el panel, separados por comas (HOS-3796)',
        type: 'string',
        required: false,
        secret: false,
        exampleValue: 'hospeda-api,hospeda-web,hospeda-admin',
        apps: ['api'],
        category: 'monitoring',
        howToObtain:
            'The slug of each project to read, as shown in Sentry → Projects, separated by commas. Spaces and empty entries are ignored. Set the projects of the environment the container runs in. Optional.',
        howToObtainEs:
            'El slug de cada proyecto a leer, como figura en Sentry → Projects, separados por comas. Se ignoran los espacios y las entradas vacías. Poné los proyectos del entorno en el que corre el contenedor. Opcional.'
    },
    {
        name: 'HOSPEDA_HEALTHCHECKS_PING_KEY',
        description: 'Healthchecks.io project ping key for free cron monitors',
        descriptionEs:
            'Ping key del proyecto de Healthchecks.io para los monitores de cron gratuitos',
        type: 'string',
        required: false,
        secret: true,
        exampleValue: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
        apps: ['api'],
        category: 'monitoring',
        helpUrl: 'https://healthchecks.io/docs/http_api/',
        howToObtain:
            'Healthchecks.io → the single free-plan project → Settings → Ping Key. Optional (HOS-1742): with no key the cron ping is a no-op. Staging and prod share the same project and key, so the environment lives in HOSPEDA_HEALTHCHECKS_SLUG_PREFIX instead.',
        howToObtainEs:
            'Healthchecks.io → el único proyecto del plan gratuito → Settings → Ping Key. Opcional (HOS-1742): sin la clave el ping de cron es un no-op. Staging y prod comparten el mismo proyecto y la misma clave, así que el entorno va en HOSPEDA_HEALTHCHECKS_SLUG_PREFIX.'
    },
    {
        name: 'HOSPEDA_HEALTHCHECKS_SLUG_PREFIX',
        description: 'Healthchecks.io check slug prefix (staging | prod)',
        descriptionEs:
            'Prefijo del slug de los checks de Healthchecks.io (staging | prod) — separa staging y prod dentro del único proyecto gratuito.',
        type: 'enum',
        required: false,
        secret: false,
        enumValues: ['staging', 'prod'] as const,
        exampleValue: 'staging',
        apps: ['api'],
        category: 'monitoring',
        helpUrl: 'https://healthchecks.io/docs/http_api/',
        howToObtain:
            'Set to `staging` on the staging container and `prod` on the prod container. The check slug is `<prefix>-<job>` (for example `staging-billing-reconciliation-sweep`), which keeps the two environments apart inside the one free-plan project. Optional (HOS-1742): without a prefix the ping is a no-op, so staging can never feed the prod checks.',
        howToObtainEs:
            'Poné `staging` en el contenedor de staging y `prod` en el de prod. El slug del check es `<prefijo>-<job>` (por ejemplo `staging-billing-reconciliation-sweep`), que separa los dos entornos dentro del único proyecto gratuito. Opcional (HOS-1742): sin prefijo el ping es un no-op, así staging nunca alimenta los checks de prod.'
    },
    {
        name: 'HOSPEDA_PROVIDER_WATCH_PAYER_EMAIL',
        description:
            'Payer email of the pending preapprovals the provider watch battery creates and cancels (HOS-1512)',
        descriptionEs:
            'Email del pagador de las preaprobaciones pendientes que la batería de vigilancia del proveedor crea y cancela (HOS-1512)',
        type: 'string',
        required: false,
        secret: false,
        exampleValue: 'provider-watch@hospeda.com.ar',
        apps: ['api'],
        category: 'billing',
        howToObtain:
            'Mercado Pago refuses a preapproval without `payer_email`. The battery creates one pending preapproval per measurement, with no card token, and cancels it in the same run, so nobody is ever charged. On staging use the email of the sandbox TEST buyer; on prod use an inbox Hospeda owns. Optional: without it the creating measurements fail (and the run alerts) while the read-only measurements still run.',
        howToObtainEs:
            'Mercado Pago rechaza una preaprobación sin `payer_email`. La batería crea una preaprobación pendiente por medición, sin token de tarjeta, y la cancela en la misma corrida, así que nunca se le cobra a nadie. En staging usá el email del comprador de PRUEBA del sandbox; en prod, una casilla de Hospeda. Opcional: sin ella fallan las mediciones que crean (y la corrida alerta), mientras las de solo lectura siguen corriendo.'
    },
    {
        name: 'HOSPEDA_SENTRY_ENVIRONMENT',
        description: 'Sentry environment tag (production | staging)',
        descriptionEs:
            'Tag de entorno en Sentry (production | staging) — separa eventos prod y staging cuando ambos corren con NODE_ENV=production.',
        type: 'enum',
        required: false,
        secret: false,
        enumValues: ['production', 'staging'],
        exampleValue: 'staging',
        apps: ['api'],
        category: 'monitoring',
        howToObtain:
            'Free-text label applied to all Sentry events. Set to `production` on the prod container and `staging` on the staging container. Takes precedence over NODE_ENV in the Sentry init — lets both deployments run with NODE_ENV=production (preserving prod-like trace/profile sampling) while remaining separable in the Sentry dashboard.',
        howToObtainEs:
            'Etiqueta libre que se aplica a todos los eventos de Sentry. Poné `production` en el contenedor prod y `staging` en el de staging. Tiene precedencia sobre NODE_ENV en el init de Sentry — permite que ambos deploys corran con NODE_ENV=production (preservando el sampling de traces/profiles tipo prod) pero queden separables en el dashboard de Sentry.'
    },
    {
        name: 'HOSPEDA_UMAMI_URL',
        description:
            'Base URL of the self-hosted Umami instance (server-side event ingestion via POST /api/batch and the read API). Required in production, optional elsewhere',
        descriptionEs:
            'URL base de la instancia self-hosted de Umami (ingesta server-side de eventos vía POST /api/batch y API de lectura). Requerida en producción, opcional en el resto',
        type: 'url',
        required: false,
        requiredScope: 'production',
        secret: false,
        exampleValue: 'https://umami.example.com',
        apps: ['api'],
        category: 'monitoring',
        helpUrl: 'https://umami.is/docs',
        howToObtain:
            'Base URL where the self-hosted Umami is deployed, without a trailing slash. Required in production (the API refuses to boot without it); in other environments leave unset or empty to disable server-side Umami events and stats reads.',
        howToObtainEs:
            'URL base donde está deployado el Umami self-hosted, sin barra final. Requerida en producción (la API no arranca sin ella); en el resto de los entornos dejala sin setear o vacía para deshabilitar los eventos server-side y las lecturas de stats de Umami.'
    },
    {
        name: 'HOSPEDA_UMAMI_WEBSITE_ID_WEB',
        description:
            'Umami website id (UUID) of the hospeda-web website; server events that describe the public web surface are sent to it. Required in production, optional elsewhere',
        descriptionEs:
            'Id de website de Umami (UUID) de hospeda-web; los eventos server-side que describen la superficie web pública se envían ahí. Requerido en producción, opcional en el resto',
        type: 'string',
        required: false,
        requiredScope: 'production',
        secret: false,
        exampleValue: '00000000-0000-0000-0000-000000000000',
        apps: ['api'],
        category: 'monitoring',
        helpUrl: 'https://umami.is/docs',
        howToObtain: 'Umami → Settings → Websites → hospeda-web → copy the Website ID (a UUID).',
        howToObtainEs: 'Umami → Settings → Websites → hospeda-web → copiá el Website ID (un UUID).'
    },
    {
        name: 'HOSPEDA_UMAMI_WEBSITE_ID_ADMIN',
        description:
            'Umami website id (UUID) of the hospeda-admin website; server events that describe the admin surface are sent to it',
        descriptionEs:
            'Id de website de Umami (UUID) de hospeda-admin; los eventos server-side que describen la superficie admin se envían ahí',
        type: 'string',
        required: false,
        secret: false,
        exampleValue: '00000000-0000-0000-0000-000000000000',
        apps: ['api'],
        category: 'monitoring',
        helpUrl: 'https://umami.is/docs',
        howToObtain: 'Umami → Settings → Websites → hospeda-admin → copy the Website ID (a UUID).',
        howToObtainEs:
            'Umami → Settings → Websites → hospeda-admin → copiá el Website ID (un UUID).'
    },
    {
        name: 'HOSPEDA_UMAMI_API_KEY',
        description:
            'Umami API key of a view-only user, sent as `Authorization: Bearer`; used only for reading stats',
        descriptionEs:
            'API key de Umami de un usuario view-only, enviada como `Authorization: Bearer`; se usa solo para leer stats',
        type: 'string',
        required: false,
        secret: true,
        exampleValue: 'umami_xxx',
        apps: ['api'],
        category: 'monitoring',
        helpUrl: 'https://umami.is/docs',
        howToObtain:
            'Create a view-only Umami user, then mint an API key for it (format `umami_...`). Never use an admin user key: this key only reads stats. It must NOT be widened to write: the api holds no Umami write credential.',
        howToObtainEs:
            'Creá un usuario view-only en Umami y generá una API key para él (formato `umami_...`). Nunca uses la key de un admin: esta key solo lee stats. NO se amplía para escribir: la api no tiene ninguna credencial de escritura de Umami.'
    },
    {
        name: 'HOSPEDA_UMAMI_DATABASE_URL',
        description:
            'Postgres connection string of the Umami database, for a dedicated role that can only SELECT and DELETE on session_replay, heatmap_event and session_replay_saved. Used only by the recording retention purge (HOS-2347). Unset: the manual purge answers 503, and the daily purge skips with a warning (a failed run in production)',
        descriptionEs:
            'Connection string de Postgres de la base de Umami, para un rol dedicado que solo puede hacer SELECT y DELETE sobre session_replay, heatmap_event y session_replay_saved. Lo usa solo la purga de retencion de grabaciones (HOS-2347). Sin setear: la purga manual responde 503 y el cron diario se saltea con un aviso (falla la corrida en produccion)',
        type: 'string',
        required: false,
        secret: true,
        exampleValue: 'postgresql://umami_retention:CHANGE_ME@umami-db:5432/umami',
        apps: ['api'],
        category: 'monitoring',
        helpUrl: 'https://umami.is/docs',
        howToObtain:
            'Create the restricted role on the Umami Postgres with the SQL in docs/analytics/session-replay-privacy.md (CONNECT, USAGE on public, SELECT and DELETE on session_replay, heatmap_event and session_replay_saved only), then build the URL with that role. This is the only Umami DATABASE write path the api holds.',
        howToObtainEs:
            'Crea el rol restringido en el Postgres de Umami con el SQL de docs/analytics/session-replay-privacy.md (CONNECT, USAGE sobre public, SELECT y DELETE solo sobre session_replay, heatmap_event y session_replay_saved) y arma la URL con ese rol. Es el unico camino de escritura a la BASE de Umami que tiene la api.'
    },
    {
        name: 'SENTRY_AUTH_TOKEN',
        description: 'Sentry auth token used at build time to upload source maps (web, admin, api)',
        descriptionEs:
            'Token de autenticación de Sentry usado en build-time para subir source maps (web, admin, api)',
        type: 'string',
        required: false,
        secret: true,
        exampleValue: 'sntrys_xxxxxxxxxxxxxxxxxxxx',
        apps: ['web', 'admin', 'api'],
        category: 'monitoring',
        stage: 'build',
        helpUrl: 'https://docs.sentry.io/account/auth-tokens/',
        howToObtain:
            'Sentry → Settings → Account → User Auth Tokens → Create New Token. Required scopes: `project:releases`, `org:read`, `project:read`. Used by @sentry/astro (web), @sentry/vite-plugin (admin), and @sentry/esbuild-plugin (api) at build time to upload source maps so production stack traces are symbolicated. Build skips upload silently if missing. Org slug `qazuor` and per-app project slugs (`hospeda-web`, `hospeda-admin`, `hospeda-api`) are hardcoded in each app build config — the same org-scoped token works for all three.',
        howToObtainEs:
            'Sentry → Settings → Account → User Auth Tokens → Create New Token. Scopes mínimos: `project:releases`, `org:read`, `project:read`. Lo usan @sentry/astro (web), @sentry/vite-plugin (admin) y @sentry/esbuild-plugin (api) en build-time para subir los source maps y así los stack traces en producción salgan simbolicados. Si falta, el upload se saltea en silencio. El org slug `qazuor` y los project slugs por app (`hospeda-web`, `hospeda-admin`, `hospeda-api`) están hardcoded en cada config de build — el mismo token (org-scoped) sirve para los tres.'
    },
    {
        name: 'ASTRO_KEY',
        description:
            'Stable encryption key for the props Astro passes to server islands (web, build time)',
        descriptionEs:
            'Clave de cifrado estable para las props que Astro pasa a los server islands (web, build time)',
        type: 'string',
        required: false,
        secret: true,
        exampleValue: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx=',
        apps: ['web'],
        category: 'system',
        stage: 'build',
        helpUrl: 'https://docs.astro.build/en/guides/server-islands/#reusing-the-encryption-key',
        howToObtain:
            'Run `pnpm astro create-key` inside apps/web and copy the printed value. Use a DIFFERENT key per environment (staging vs production) — it is cryptographic material. Without it Astro generates a fresh key on every build; because the HTML is edge-cached (s-maxage=300, stale-while-revalidate=600) and nothing purges the cache on deploy, for up to ~15 minutes after a release a visitor can receive cached HTML whose `/_server-islands/...?e=` payload was encrypted with the key of the previous build, which the new origin cannot decrypt. Symptom: the "próximos eventos" section on the home fails or hangs on its skeleton. Build-time only — it is baked into the server bundle and never read at runtime, so it must be set as a BUILD variable in Coolify, and `apps/web/Dockerfile` must keep declaring `ARG ASTRO_KEY` or Coolify drops it silently.',
        howToObtainEs:
            'Corré `pnpm astro create-key` dentro de apps/web y copiá el valor que imprime. Usá una clave DISTINTA por entorno (staging y producción) — es material criptográfico. Sin ella Astro genera una clave nueva en cada build; como el HTML se cachea en el edge (s-maxage=300, stale-while-revalidate=600) y nada purga el caché en el deploy, hasta ~15 minutos después de una release un visitante puede recibir HTML cacheado cuyo payload `/_server-islands/...?e=` fue cifrado con la clave del build anterior, que el origen nuevo no puede descifrar. Síntoma: la sección "próximos eventos" de la home falla o se queda colgada en su skeleton. Es build-time únicamente — se hornea en el server bundle y nunca se lee en runtime, así que hay que setearla como variable de BUILD en Coolify, y `apps/web/Dockerfile` tiene que seguir declarando `ARG ASTRO_KEY` o Coolify la descarta en silencio.'
    },
    {
        name: 'WEEKLY_RESTART_HEARTBEAT_URL',
        description:
            "Optional heartbeat-ping URL (e.g. healthchecks.io / Cronitor) hit by scripts/server-tools/weekly-restart.sh after a successful weekly app-restart + Docker prune cycle, so an external monitor can alert if the cron stops firing. NOT read by any Node app process — read directly by the bash script from the crontab environment on the VPS host. Setting it in a Coolify app's env vars panel has no effect for this purpose; it must be exported in the operator's crontab (or a sourced env file the cron job loads) on the host.",
        descriptionEs:
            'URL opcional de heartbeat (ej. healthchecks.io / Cronitor) que pingea scripts/server-tools/weekly-restart.sh tras un ciclo semanal exitoso de restart de apps + prune de Docker, para que un monitor externo alerte si el cron deja de correr. NO la lee ningún proceso Node — la lee directamente el script bash desde el entorno del crontab en el host del VPS. Setearla en el panel de env vars de una app de Coolify no tiene efecto para este propósito; debe exportarse en el crontab del operador (o un archivo de env que el cron cargue) en el host.',
        type: 'url',
        required: false,
        secret: false,
        exampleValue: 'https://hc-ping.com/00000000-0000-0000-0000-000000000000',
        apps: ['api'],
        category: 'monitoring',
        howToObtain:
            'Create a check at healthchecks.io (or Cronitor) for "hospeda weekly restart", copy its ping URL, and export WEEKLY_RESTART_HEARTBEAT_URL in the crontab entry (or a file it sources) that runs weekly-restart.sh on the VPS host — NOT in Coolify. Leave unset to skip the heartbeat ping (the restart itself still runs and is logged).',
        howToObtainEs:
            'Creá un check en healthchecks.io (o Cronitor) para "hospeda weekly restart", copiá su ping URL, y exportá WEEKLY_RESTART_HEARTBEAT_URL en la entrada de crontab (o un archivo que esta cargue) que corre weekly-restart.sh en el host del VPS — NO en Coolify. Dejala sin setear para saltear el ping de heartbeat (el restart en sí igual corre y queda logueado).'
    },

    // -------------------------------------------------------------------------
    // Testing
    // -------------------------------------------------------------------------
    {
        name: 'HOSPEDA_USE_LOCAL_MEDIA_PLACEHOLDERS',
        description:
            'CI cost guard (HOS-1144). When enabled, every REMOTE media URL is replaced by a placeholder the site serves itself (/assets/images/placeholder.svg), so a run makes zero requests to res.cloudinary.com or any other image CDN. Set ONLY in the CI workflows that boot apps/web (a11y-sweep, e2e-pr, e2e-nightly, lighthouse). MUST stay unset in staging and production: enabling it there would serve grey placeholders instead of real photographs to visitors.',
        descriptionEs:
            'Guarda de costo de CI (HOS-1144). Cuando está activa, toda URL de medios REMOTA se reemplaza por un placeholder que sirve el propio sitio (/assets/images/placeholder.svg), de modo que una corrida no hace ni un request a res.cloudinary.com ni a ningún otro CDN de imágenes. Se setea SOLO en los workflows de CI que levantan apps/web (a11y-sweep, e2e-pr, e2e-nightly, lighthouse). DEBE quedar sin setear en staging y producción: activarla ahí serviría placeholders grises en vez de fotos reales a los visitantes.',
        type: 'boolean',
        required: false,
        secret: false,
        defaultValue: 'false',
        exampleValue: 'false',
        apps: ['web'],
        category: 'testing',
        // `stage` is deliberately left at its 'runtime' default even though CI
        // also exports it for `astro build`: marking it 'build'/'both' tells the
        // deploy tooling it must be supplied as a Coolify build-arg, and this
        // variable must never be set on a deployment at all.
        howToObtain:
            'Leave unset everywhere except CI. Set to "true" (the only accepted values are "true" and "1"; anything else — including "false" — leaves it off) in a workflow-level env block so it reaches BOTH the `astro build` and the web server process: the URL rewrite happens at resolution time in @repo/media getMediaUrl and apps/web/src/lib/media.ts, and both stages resolve URLs. Playwright and the a11y sweep additionally read it to make res.cloudinary.com unresolvable for Chromium, as a second layer. Deliberately NOT keyed off CI, which production build pipelines also set.',
        howToObtainEs:
            'Dejala sin setear en todos lados salvo CI. Poné "true" (los únicos valores aceptados son "true" y "1"; cualquier otro — incluido "false" — la deja apagada) en el bloque env del workflow para que llegue TANTO al `astro build` como al proceso del server web: la reescritura de URLs ocurre en tiempo de resolución, en getMediaUrl de @repo/media y en apps/web/src/lib/media.ts, y ambas etapas resuelven URLs. Playwright y el a11y sweep además la leen para que res.cloudinary.com no resuelva en Chromium, como segunda capa. A propósito NO se apoya en CI, que los pipelines de build de producción también setean.'
    },
    {
        name: 'HOSPEDA_DISABLE_AUTH',
        description: 'Bypass auth in tests',
        descriptionEs: 'Saltea la autenticación en tests',
        type: 'boolean',
        required: false,
        secret: false,
        exampleValue: 'false',
        apps: ['api'],
        category: 'testing',
        howToObtain:
            'Set "true" ONLY in test environments to skip authentication checks. NEVER true in dev/preview/prod (would expose admin endpoints). Default: false.',
        howToObtainEs:
            'Poné "true" SOLO en entornos de testing para saltear los checks de autenticación. NUNCA true en dev/preview/prod (expondría endpoints de admin). Por defecto: false.'
    },
    {
        name: 'HOSPEDA_ALLOW_MOCK_ACTOR',
        description: 'Allow mock actors in tests',
        descriptionEs: 'Permite actores mock en tests',
        type: 'boolean',
        required: false,
        secret: false,
        exampleValue: 'false',
        apps: ['api'],
        category: 'testing',
        howToObtain:
            'Set "true" in CI/test env to let tests inject fake "actor" users via x-actor-id header. NEVER true in prod.',
        howToObtainEs:
            'Poné "true" en CI/tests para permitir que los tests inyecten usuarios "actor" falsos vía header x-actor-id. NUNCA true en prod.'
    },
    {
        name: 'HOSPEDA_TESTING_RATE_LIMIT',
        description: 'Enable rate limit in tests',
        descriptionEs: 'Activa el rate limit en tests',
        type: 'boolean',
        required: false,
        secret: false,
        exampleValue: 'false',
        apps: ['api'],
        category: 'testing',
        howToObtain:
            'Default false (rate limit disabled in tests for speed). Set true only when explicitly testing rate-limit behavior.',
        howToObtainEs:
            'Por defecto false (rate limit desactivado en tests para ir más rápido). Ponelo en true solo cuando estés testeando explícitamente el comportamiento de rate limit.'
    },
    {
        name: 'HOSPEDA_TESTING_ORIGIN_VERIFICATION',
        description: 'Enable origin check in tests',
        descriptionEs: 'Activa el check de origin en tests',
        type: 'boolean',
        required: false,
        secret: false,
        exampleValue: 'false',
        apps: ['api'],
        category: 'testing',
        howToObtain:
            'Default false (CSRF origin verification skipped in tests). Set true only when testing CSRF protections specifically.',
        howToObtainEs:
            'Por defecto false (verificación de origin de CSRF salteada en tests). Ponelo en true solo cuando estés testeando específicamente las protecciones CSRF.'
    },
    {
        name: 'HOSPEDA_DEBUG_TESTS',
        description: 'Verbose test logging',
        descriptionEs: 'Logging verboso en tests',
        type: 'boolean',
        required: false,
        secret: false,
        exampleValue: 'false',
        apps: ['api'],
        category: 'testing',
        howToObtain: 'Set true to print verbose logs while running the test suite. Default: false.',
        howToObtainEs:
            'Poné true para imprimir logs verbosos mientras corre la suite de tests. Por defecto: false.'
    },

    // -------------------------------------------------------------------------
    // Debugging
    // -------------------------------------------------------------------------
    {
        name: 'HOSPEDA_API_DEBUG_ERRORS',
        description: 'Show error details in responses',
        descriptionEs: 'Muestra detalles de error en las respuestas',
        type: 'boolean',
        required: false,
        secret: false,
        exampleValue: 'false',
        apps: ['api'],
        category: 'debugging',
        howToObtain:
            'Set true in dev/staging to leak full error stack traces in API responses (handy when debugging). NEVER true in prod (info disclosure).',
        howToObtainEs:
            'Poné true en dev/staging para filtrar los stack traces completos en las respuestas de la API (útil cuando debuggeás). NUNCA true en prod (info disclosure).'
    },

    // -------------------------------------------------------------------------
    // Build
    // -------------------------------------------------------------------------
    {
        name: 'HOSPEDA_COMMIT_SHA',
        description: 'Build commit SHA',
        descriptionEs: 'SHA del commit del build',
        type: 'string',
        required: false,
        secret: false,
        exampleValue: 'abc123',
        apps: ['api'],
        category: 'build',
        stage: 'build',
        howToObtain:
            'In CI/CD set this to the deployed git SHA (Coolify on the VPS does this automatically when wired up). Local: leave blank. Used to tie API responses to a specific commit so "which version was running?" is answerable from any error report.',
        howToObtainEs:
            'En CI/CD seteala al SHA del commit deployado (Coolify lo hace solo en el VPS si está conectado). En local: dejala vacía. Sirve para atar las respuestas de la API a un commit específico, así "qué versión estaba corriendo" se puede responder desde cualquier reporte de error.'
    },
    {
        name: 'HOSPEDA_GIT_SHA',
        description:
            'Git commit SHA baked into the image at build time (Docker ARG, derived from SOURCE_COMMIT). Feeds the Sentry release identifiers (HOSPEDA_/VITE_/PUBLIC_SENTRY_RELEASE).',
        descriptionEs:
            'SHA del commit baked en la imagen en build time (ARG de Docker, derivado de SOURCE_COMMIT). Alimenta los identificadores de release de Sentry (HOSPEDA_/VITE_/PUBLIC_SENTRY_RELEASE).',
        type: 'string',
        required: false,
        secret: false,
        exampleValue: 'abc123def456',
        apps: ['docker'],
        category: 'build',
        // 'both': set as a build arg, but the api runner stage re-declares it as
        // ENV and sentry.ts reads it from the process environment at runtime. It
        // is read via the raw process env (not a Zod schema key), so it stays
        // apps: ['docker'] to avoid the runtime cross-validation.
        stage: 'both',
        howToObtain:
            'Pass as a Coolify build argument, or let it derive from SOURCE_COMMIT automatically (enable "Include Source Commit in Build"). Local builds can leave it blank.',
        howToObtainEs:
            'Pasala como build argument en Coolify, o dejá que se derive de SOURCE_COMMIT automáticamente (activá "Include Source Commit in Build"). En builds locales podés dejarla vacía.'
    },
    {
        name: 'SOURCE_COMMIT',
        description:
            'Commit SHA auto-injected by Coolify into the Docker build when "Include Source Commit in Build" is enabled. Source value for HOSPEDA_GIT_SHA.',
        descriptionEs:
            'SHA del commit auto-inyectado por Coolify en el build de Docker cuando "Include Source Commit in Build" está activado. Valor de origen de HOSPEDA_GIT_SHA.',
        type: 'string',
        required: false,
        platformInjected: true,
        secret: false,
        exampleValue: 'abc123def456',
        apps: ['docker'],
        category: 'build',
        stage: 'build',
        howToObtain:
            'Injected automatically by Coolify — do not set manually. Enable the "Include Source Commit in Build" toggle on the app in Coolify.',
        howToObtainEs:
            'Lo inyecta Coolify automáticamente — no la setees a mano. Activá el toggle "Include Source Commit in Build" en la app en Coolify.'
    },
    {
        name: 'ALLOW_PLACEHOLDER_ENV_URLS',
        description:
            'CI-only build flag that lets placeholder (.invalid) URLs pass the admin env validation during the Docker build. Never set in production.',
        descriptionEs:
            'Flag de build solo-CI que permite que URLs placeholder (.invalid) pasen la validación de env del admin durante el build de Docker. Nunca se setea en producción.',
        type: 'boolean',
        required: false,
        secret: false,
        exampleValue: 'true',
        // NOT a Docker ARG: read via the raw process env in the admin vite build
        // (and the env guard) and passed by the CI `env:` block, so the Dockerfile
        // ARG gate does not enforce it. `apps: ['docker']` = consumed in the build
        // context (keeps it out of the runtime cross-validation).
        apps: ['docker'],
        category: 'build',
        stage: 'build',
        howToObtain:
            'Set to "true" only in CI build steps that build the admin image with placeholder URLs. Read at build time (admin vite config + env guard); not a runtime variable.',
        howToObtainEs:
            'Poné "true" solo en pasos de build de CI que construyen la imagen del admin con URLs placeholder. Se lee en build time (vite config + guard de env del admin); no es una variable de runtime.'
    },
    {
        name: 'ANALYZE',
        description:
            'Developer build flag that enables bundle analysis (rollup-plugin-visualizer) in the web/admin builds.',
        descriptionEs:
            'Flag de build de developer que activa el análisis de bundle (rollup-plugin-visualizer) en los builds de web/admin.',
        type: 'boolean',
        required: false,
        secret: false,
        exampleValue: '1',
        // NOT a Docker ARG: read via the raw process env in the web/admin vite
        // builds; the Dockerfile ARG gate does not enforce it. `apps: ['docker']`
        // = consumed in the build context (keeps it out of runtime cross-validation).
        apps: ['docker'],
        category: 'build',
        stage: 'build',
        howToObtain:
            'Set to "1" locally to emit a bundle treemap (e.g. `pnpm build:analyze`). Not used in production builds.',
        howToObtainEs:
            'Poné "1" en local para emitir un treemap del bundle (ej. `pnpm build:analyze`). No se usa en builds de producción.'
    },
    {
        name: 'HOSPEDA_SUPPORTED_LOCALES',
        description: 'Supported locales (mapped to VITE_SUPPORTED_LOCALES at build)',
        descriptionEs: 'Locales soportados (se mapea a VITE_SUPPORTED_LOCALES en build)',
        type: 'string',
        required: false,
        secret: false,
        defaultValue: 'es,en,pt',
        exampleValue: 'es,en,pt',
        apps: ['admin'],
        category: 'i18n',
        howToObtain:
            'Comma-separated list of locale codes the admin UI offers (e.g. "es,en,pt"). Must be a subset of what @repo/i18n actually has translations for. Order does not matter for routing but tooling may use the first as a tie-breaker.',
        howToObtainEs:
            'Lista separada por comas con los códigos de locale que ofrece la UI del admin (ej: "es,en,pt"). Tiene que ser un subconjunto de lo que @repo/i18n realmente tiene traducido. El orden no afecta el routing pero algunas herramientas usan el primero como desempate.'
    },
    {
        name: 'HOSPEDA_DEFAULT_LOCALE',
        description: 'Default locale (mapped to VITE_DEFAULT_LOCALE at build)',
        descriptionEs: 'Locale por defecto (se mapea a VITE_DEFAULT_LOCALE en build)',
        type: 'string',
        required: false,
        secret: false,
        defaultValue: 'es',
        exampleValue: 'es',
        apps: ['admin'],
        category: 'i18n',
        howToObtain:
            'Locale used when no preference is set (e.g. "es" for Argentina). Must be one of HOSPEDA_SUPPORTED_LOCALES.',
        howToObtainEs:
            'Locale que se usa cuando no hay preferencia (ej: "es" para Argentina). Tiene que ser uno de HOSPEDA_SUPPORTED_LOCALES.'
    },
    // -------------------------------------------------------------------------
    // Accommodation import (SPEC-222)
    // -------------------------------------------------------------------------
    {
        name: 'HOSPEDA_APIFY_TOKEN',
        description:
            'Apify API token used by the Airbnb scraper actor (and the Booking.com fallback adapter). Required to call any Apify actor run via the Apify REST API.',
        descriptionEs:
            'Token de la API de Apify que usan el actor scraper de Airbnb (y el adaptador de Booking.com como fallback). Necesario para ejecutar cualquier actor de Apify vía la REST API.',
        type: 'string',
        required: false,
        requiredScope: 'production',
        secret: true,
        exampleValue: 'your-apify-api-token',
        apps: ['api'],
        category: 'integrations',
        helpUrl: 'https://console.apify.com/settings/integrations',
        howToObtain:
            'Apify Console → Settings → Integrations → Personal API tokens → "Create new token". Copy the generated value (starts with "apify_api_"). Never commit this value.',
        howToObtainEs:
            'Consola de Apify → Settings → Integrations → Personal API tokens → "Create new token". Copiá el valor generado (empieza con "apify_api_"). Nunca lo commitees.'
    },
    {
        name: 'HOSPEDA_APIFY_AIRBNB_ACTOR',
        description:
            'Apify actor ID or slug for the Airbnb rooms/detail scraper. Allows swapping the scraper provider without a code deploy. The default "tri_angle/airbnb-rooms-urls-scraper" accepts /rooms/ detail URLs and returns full listing data including grouped amenities.',
        descriptionEs:
            'ID o slug del actor de Apify para el scraper de rooms/detalle de Airbnb. Permite cambiar el proveedor del scraper sin redesplegar código. El default "tri_angle/airbnb-rooms-urls-scraper" acepta URLs de detalle /rooms/ y devuelve datos completos del listing incluyendo amenidades agrupadas.',
        type: 'string',
        required: false,
        secret: false,
        defaultValue: 'tri_angle/airbnb-rooms-urls-scraper',
        exampleValue: 'tri_angle/airbnb-rooms-urls-scraper',
        apps: ['api'],
        category: 'integrations',
        helpUrl: 'https://console.apify.com/actors',
        howToObtain:
            'Find the actor on the Apify Store (https://apify.com/store) and copy its slug shown as "username/actor-name". The default "tri_angle/airbnb-rooms-urls-scraper" works for Airbnb /rooms/ detail URLs (NOT the search scraper tri_angle/airbnb-scraper, which rejects detail URLs).',
        howToObtainEs:
            'Buscá el actor en el Apify Store (https://apify.com/store) y copiá su slug que aparece como "usuario/nombre-actor". El default "tri_angle/airbnb-rooms-urls-scraper" funciona para URLs de detalle /rooms/ de Airbnb (NO usar tri_angle/airbnb-scraper, que rechaza URLs de detalle).'
    },
    {
        name: 'HOSPEDA_APIFY_BOOKING_ACTOR',
        description:
            'Apify actor ID or slug for the Booking.com scraper. Used as a fallback when the direct JSON-LD fetch is blocked or yields too few fields. Allows swapping the scraper provider without a code deploy (e.g. "voyager/booking-scraper").',
        descriptionEs:
            'ID o slug del actor de Apify para el scraper de Booking.com. Se usa como fallback cuando el fetch directo JSON-LD es bloqueado o produce pocos campos. Permite cambiar el proveedor del scraper sin redesplegar código (ej: "voyager/booking-scraper").',
        type: 'string',
        required: false,
        secret: false,
        defaultValue: 'voyager/booking-scraper',
        exampleValue: 'voyager/booking-scraper',
        apps: ['api'],
        category: 'integrations',
        helpUrl: 'https://console.apify.com/actors',
        howToObtain:
            'Find the actor on the Apify Store (https://apify.com/store) and copy its slug shown as "username/actor-name". The default "voyager/booking-scraper" works for Booking.com listings.',
        howToObtainEs:
            'Buscá el actor en el Apify Store (https://apify.com/store) y copiá su slug que aparece como "usuario/nombre-actor". El default "voyager/booking-scraper" funciona para listings de Booking.com.'
    },
    {
        name: 'HOSPEDA_GOOGLE_PLACES_API_KEY',
        description:
            'Google Places API (New) key for the Google Maps import tier. Used to look up place details and extract accommodation metadata from Google Maps listings.',
        descriptionEs:
            'API key de la Google Places API (New) para el tier de importación desde Google Maps. Se usa para buscar detalles de lugares y extraer metadatos de alojamiento de listings en Google Maps.',
        type: 'string',
        required: false,
        requiredScope: 'production',
        secret: true,
        exampleValue: 'your-google-places-api-key',
        apps: ['api'],
        category: 'integrations',
        helpUrl: 'https://console.cloud.google.com/apis/credentials',
        howToObtain:
            'Google Cloud Console → APIs & Services → Credentials → "Create Credentials" → "API key". Then restrict the key to the "Places API (New)" under "API restrictions". Billing must be enabled on the project.',
        howToObtainEs:
            'Google Cloud Console → APIs & Services → Credentials → "Create Credentials" → "API key". Luego restringí la key a la "Places API (New)" en "API restrictions". El proyecto debe tener billing habilitado.'
    },
    {
        name: 'HOSPEDA_MERCADOLIBRE_CLIENT_ID',
        description:
            'MercadoLibre OAuth app client ID (HOS-45 OAuth refresh-token flow). Used together with HOSPEDA_MERCADOLIBRE_CLIENT_SECRET to exchange authorization codes and refresh tokens against the ML OAuth API. Optional until the ML import tier is enabled in an environment.',
        descriptionEs:
            'Client ID de la app OAuth de MercadoLibre (flujo de refresh de OAuth de HOS-45). Se usa junto con HOSPEDA_MERCADOLIBRE_CLIENT_SECRET para intercambiar authorization codes y refresh tokens contra la API OAuth de ML. Opcional hasta que el tier de importación de ML esté habilitado en un entorno.',
        type: 'string',
        required: false,
        secret: false,
        defaultValue: '',
        exampleValue: '1234567890123456',
        apps: ['api'],
        category: 'integrations',
        helpUrl: 'https://developers.mercadolibre.com.ar/devcenter',
        howToObtain:
            'MercadoLibre Developers → "Mis aplicaciones" → select the app → copy the "Client ID" from the app credentials panel.',
        howToObtainEs:
            'MercadoLibre Developers → "Mis aplicaciones" → seleccioná la app → copiá el "Client ID" del panel de credenciales de la app.'
    },
    {
        name: 'HOSPEDA_MERCADOLIBRE_CLIENT_SECRET',
        description:
            'MercadoLibre OAuth app client secret (HOS-45 OAuth refresh-token flow). Paired with HOSPEDA_MERCADOLIBRE_CLIENT_ID to authenticate token-exchange and refresh-token requests. Never expose to the client.',
        descriptionEs:
            'Client secret de la app OAuth de MercadoLibre (flujo de refresh de OAuth de HOS-45). Se combina con HOSPEDA_MERCADOLIBRE_CLIENT_ID para autenticar los pedidos de intercambio de token y de refresh. Nunca exponer al cliente.',
        type: 'string',
        required: false,
        secret: true,
        exampleValue: 'your-mercadolibre-oauth-client-secret',
        apps: ['api'],
        category: 'integrations',
        helpUrl: 'https://developers.mercadolibre.com.ar/devcenter',
        howToObtain:
            'MercadoLibre Developers → "Mis aplicaciones" → select the app → copy the "Client Secret" from the app credentials panel. Rotate it if it leaks; keep it out of source control.',
        howToObtainEs:
            'MercadoLibre Developers → "Mis aplicaciones" → seleccioná la app → copiá el "Client Secret" del panel de credenciales de la app. Rotalo si se filtra; nunca lo commitees.'
    },
    {
        name: 'HOSPEDA_MERCADOLIBRE_REDIRECT_URI',
        description:
            'OAuth redirect URI registered on the MercadoLibre app (HOS-45), used as the callback target after the user authorizes the app. Must exactly match the URI configured in the ML Developers panel for the app.',
        descriptionEs:
            'URI de redirect OAuth registrada en la app de MercadoLibre (HOS-45), usada como destino del callback luego de que el usuario autoriza la app. Debe coincidir exactamente con la URI configurada en el panel de MercadoLibre Developers para la app.',
        type: 'string',
        required: false,
        secret: false,
        defaultValue: '',
        exampleValue: 'https://api.hospeda.com.ar/api/v1/admin/mercadolibre-oauth/callback',
        apps: ['api'],
        category: 'integrations',
        helpUrl: 'https://developers.mercadolibre.com.ar/devcenter',
        howToObtain:
            'MercadoLibre Developers → "Mis aplicaciones" → select the app → "Redirect URI" field. Must match exactly (protocol, host, path) what is registered there for the app to accept authorization requests. Use the environment-specific API host (staging vs prod).',
        howToObtainEs:
            'MercadoLibre Developers → "Mis aplicaciones" → seleccioná la app → campo "Redirect URI". Tiene que coincidir exactamente (protocolo, host, path) con lo registrado ahí para que la app acepte pedidos de autorización. Usá el host de API específico del entorno (staging vs prod).'
    },
    {
        name: 'HOSPEDA_GOOGLE_CALENDAR_CLIENT_ID',
        description:
            'Google OAuth app client ID for the Google Calendar occupancy sync (HOS-157 Phase 2). Used together with HOSPEDA_GOOGLE_CALENDAR_CLIENT_SECRET to exchange authorization codes and refresh tokens against the Google OAuth API. SEPARATE from any Google login client — this client only requests the read-only Calendar scope. Optional until the Google Calendar sync tier is enabled in an environment.',
        descriptionEs:
            'Client ID de la app OAuth de Google para la sincronización de ocupación con Google Calendar (HOS-157 Fase 2). Se usa junto con HOSPEDA_GOOGLE_CALENDAR_CLIENT_SECRET para intercambiar authorization codes y refresh tokens contra la API OAuth de Google. SEPARADO de cualquier client de login con Google: este client solo pide el scope de solo-lectura de Calendar. Opcional hasta que el tier de sync de Google Calendar esté habilitado en un entorno.',
        type: 'string',
        required: false,
        secret: false,
        defaultValue: '',
        exampleValue: '1234567890-abcdefg.apps.googleusercontent.com',
        apps: ['api'],
        category: 'integrations',
        helpUrl: 'https://console.cloud.google.com/apis/credentials',
        howToObtain:
            'Google Cloud Console → APIs & Services → Credentials → "Create Credentials" → "OAuth client ID" → application type "Web application". Enable the "Google Calendar API" under "Enabled APIs & services". Copy the generated "Client ID". Use a DEDICATED client for calendar sync, distinct from the login client.',
        howToObtainEs:
            'Google Cloud Console → APIs & Services → Credentials → "Create Credentials" → "OAuth client ID" → tipo de aplicación "Web application". Habilitá la "Google Calendar API" en "Enabled APIs & services". Copiá el "Client ID" generado. Usá un client DEDICADO para el sync de calendario, distinto del client de login.'
    },
    {
        name: 'HOSPEDA_GOOGLE_CALENDAR_CLIENT_SECRET',
        description:
            'Google OAuth app client secret for the Google Calendar occupancy sync (HOS-157 Phase 2). Paired with HOSPEDA_GOOGLE_CALENDAR_CLIENT_ID to authenticate token-exchange and refresh-token requests. Never expose to the client.',
        descriptionEs:
            'Client secret de la app OAuth de Google para la sincronización de ocupación con Google Calendar (HOS-157 Fase 2). Se combina con HOSPEDA_GOOGLE_CALENDAR_CLIENT_ID para autenticar los pedidos de intercambio de token y de refresh. Nunca exponer al cliente.',
        type: 'string',
        required: false,
        secret: true,
        exampleValue: 'your-google-calendar-oauth-client-secret',
        apps: ['api'],
        category: 'integrations',
        helpUrl: 'https://console.cloud.google.com/apis/credentials',
        howToObtain:
            'Google Cloud Console → APIs & Services → Credentials → select the calendar-sync OAuth client → copy the "Client secret". Rotate it if it leaks; keep it out of source control.',
        howToObtainEs:
            'Google Cloud Console → APIs & Services → Credentials → seleccioná el client OAuth de sync de calendario → copiá el "Client secret". Rotalo si se filtra; nunca lo commitees.'
    },
    {
        name: 'HOSPEDA_GOOGLE_CALENDAR_REDIRECT_URI',
        description:
            'OAuth redirect URI registered on the Google Calendar sync OAuth client (HOS-157), used as the callback target after the host authorizes calendar access. Must exactly match one of the "Authorized redirect URIs" configured on the OAuth client in Google Cloud Console. The accommodation being connected is carried in the OAuth `state` parameter, not the URI, so this is a single fixed path per environment.',
        descriptionEs:
            'URI de redirect OAuth registrada en el client OAuth de sync de Google Calendar (HOS-157), usada como destino del callback luego de que el host autoriza el acceso al calendario. Debe coincidir exactamente con una de las "Authorized redirect URIs" configuradas en el client OAuth en Google Cloud Console. El alojamiento que se está conectando viaja en el parámetro `state` de OAuth, no en la URI, así que es un único path fijo por entorno.',
        type: 'string',
        required: false,
        secret: false,
        defaultValue: '',
        exampleValue:
            'https://api.hospeda.com.ar/api/v1/protected/accommodations/calendar-sync/google/callback',
        apps: ['api'],
        category: 'integrations',
        helpUrl: 'https://console.cloud.google.com/apis/credentials',
        howToObtain:
            'Google Cloud Console → APIs & Services → Credentials → select the calendar-sync OAuth client → "Authorized redirect URIs" → add the environment-specific API callback URL. Must match exactly (protocol, host, path). Use the environment-specific API host (staging vs prod).',
        howToObtainEs:
            'Google Cloud Console → APIs & Services → Credentials → seleccioná el client OAuth de sync de calendario → "Authorized redirect URIs" → agregá la URL de callback de la API específica del entorno. Tiene que coincidir exactamente (protocolo, host, path). Usá el host de API específico del entorno (staging vs prod).'
    },
    {
        name: 'HOSPEDA_IMPORT_FETCH_TIMEOUT_MS',
        description:
            'Timeout in milliseconds for the safeExternalFetch utility used in accommodation import adapters. Requests that exceed this limit are aborted.',
        descriptionEs:
            'Timeout en milisegundos para el utilitario safeExternalFetch usado en los adaptadores de importación de alojamientos. Las solicitudes que superen este límite se abortan.',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '8000',
        exampleValue: '8000',
        apps: ['api'],
        category: 'integrations'
    },
    {
        name: 'HOSPEDA_IMPORT_APIFY_TIMEOUT_MS',
        description:
            'Timeout in milliseconds for synchronous Apify actor runs in accommodation import adapters (Airbnb, Booking fallback). Apify actors run server-side and routinely take 8-120s, far longer than the JSON-LD/OpenGraph fetch timeout, so they get their own longer budget. Distinct from HOSPEDA_IMPORT_FETCH_TIMEOUT_MS, which stays short for fast structured-data fetches.',
        descriptionEs:
            'Timeout en milisegundos para las corridas sincrónicas de actores de Apify en los adaptadores de importación de alojamientos (Airbnb, fallback de Booking). Los actores de Apify corren del lado del servidor y suelen tardar 8-120s, mucho más que el timeout de fetch de JSON-LD/OpenGraph, por eso tienen su propio presupuesto más largo. Distinto de HOSPEDA_IMPORT_FETCH_TIMEOUT_MS, que se mantiene corto para los fetches rápidos de datos estructurados.',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '120000',
        exampleValue: '120000',
        apps: ['api'],
        category: 'integrations'
    },
    {
        name: 'HOSPEDA_IMPORT_FETCH_MAX_BYTES',
        description:
            'Maximum response body size in bytes for the safeExternalFetch utility used in accommodation import adapters. Responses exceeding this limit are rejected.',
        descriptionEs:
            'Tamaño máximo del cuerpo de respuesta en bytes para el utilitario safeExternalFetch usado en los adaptadores de importación de alojamientos. Las respuestas que superen este límite son rechazadas.',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '3000000',
        exampleValue: '3000000',
        apps: ['api'],
        category: 'integrations'
    },
    {
        name: 'HOSPEDA_IMPORT_RATE_LIMIT_RPH',
        description:
            'Per-user rate limit (requests per hour) for the accommodation import endpoint. Prevents abuse and excessive external API consumption.',
        descriptionEs:
            'Límite de tasa por usuario (solicitudes por hora) para el endpoint de importación de alojamientos. Previene abuso y consumo excesivo de APIs externas.',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '10',
        exampleValue: '10',
        apps: ['api'],
        category: 'integrations'
    },
    {
        name: 'HOSPEDA_IMPORT_AI_MAX_CHARS',
        description:
            'Maximum number of characters of scraped page text sent to the AI Strategy B enrichment step. Limits token consumption and cost.',
        descriptionEs:
            'Número máximo de caracteres del texto de la página scrapeada que se envían al paso de enriquecimiento por IA (Estrategia B). Limita el consumo de tokens y el costo.',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '12000',
        exampleValue: '12000',
        apps: ['api'],
        category: 'integrations'
    },

    // Stock image search (SPEC-274)
    {
        name: 'HOSPEDA_UNSPLASH_ACCESS_KEY',
        description:
            'Unsplash API access key (Client-ID) for the stock image search proxy. Used to authenticate search requests and trigger download tracking on import (TOS requirement).',
        descriptionEs:
            'Clave de acceso (Client-ID) de la API de Unsplash para el proxy de búsqueda de imágenes stock. Se usa para autenticar búsquedas y activar el tracking de descarga al importar (requerimiento TOS).',
        type: 'string',
        required: false,
        requiredScope: 'production',
        secret: true,
        exampleValue: 'your-unsplash-access-key',
        apps: ['api'],
        category: 'integrations',
        helpUrl: 'https://unsplash.com/developers',
        howToObtain:
            'Unsplash Developer → Your apps → Create a new application → copy the "Access Key". The key is used as Client-ID in the Authorization header. Rate limit: 50 req/hr (demo), 5000 req/hr (production approved).',
        howToObtainEs:
            'Unsplash Developer → Your apps → Create a new application → copiá la "Access Key". La clave se usa como Client-ID en el header Authorization. Límite: 50 req/hr (demo), 5000 req/hr (producción aprobada).'
    },
    {
        name: 'HOSPEDA_PEXELS_API_KEY',
        description:
            'Pexels API key for the stock image search proxy. Used to authenticate search requests via the Authorization header.',
        descriptionEs:
            'Clave de API de Pexels para el proxy de búsqueda de imágenes stock. Se usa para autenticar búsquedas vía el header Authorization.',
        type: 'string',
        required: false,
        requiredScope: 'production',
        secret: true,
        exampleValue: 'your-pexels-api-key',
        apps: ['api'],
        category: 'integrations',
        helpUrl: 'https://www.pexels.com/api/',
        howToObtain:
            'Pexels API → https://www.pexels.com/api/ → click "Your API Key" → sign up / log in → copy the key. Rate limit: 200 req/hr.',
        howToObtainEs:
            'Pexels API → https://www.pexels.com/api/ → hacé click en "Your API Key" → registrate / iniciá sesión → copiá la clave. Límite: 200 req/hr.'
    },

    // -------------------------------------------------------------------------
    // External reputation / review aggregation (SPEC-237)
    // -------------------------------------------------------------------------
    {
        name: 'HOSPEDA_EXTREP_GOOGLE_SNIPPET_TTL_DAYS',
        description:
            'How many days a cached Google Places snippet (rating + review count) is considered fresh before the background refresh cron re-fetches it. Lower values mean more API quota usage; higher values risk stale data.',
        descriptionEs:
            'Cuántos días se considera fresco un snippet de Google Places cacheado (rating + conteo de reseñas) antes de que el cron de actualización lo vuelva a buscar. Valores más bajos implican mayor consumo de cuota de API; valores más altos pueden traer datos desactualizados.',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '30',
        exampleValue: '30',
        apps: ['api'],
        category: 'integrations',
        howToObtain:
            'Number of days between Google Places snippet refreshes per accommodation. Default 30. Lower to keep ratings fresher (more quota); raise to reduce API calls.',
        howToObtainEs:
            'Cantidad de días entre actualizaciones del snippet de Google Places por alojamiento. Por defecto 30. Bajalo para tener ratings más frescos (más cuota); subilo para reducir llamadas a la API.'
    },
    {
        name: 'HOSPEDA_EXTREP_REFRESH_RATE_LIMIT',
        description:
            'Per-accommodation rate limit for the manual snippet refresh endpoint, expressed as "N/S" where N is the number of allowed refreshes and S is the window in seconds. Default "1/600" allows one refresh per accommodation every 10 minutes.',
        descriptionEs:
            'Límite de tasa por alojamiento para el endpoint de refresco manual de snippet, expresado como "N/S" donde N es la cantidad de refrescos permitidos y S es la ventana en segundos. Por defecto "1/600" permite un refresco por alojamiento cada 10 minutos.',
        type: 'string',
        required: false,
        secret: false,
        defaultValue: '1/600',
        exampleValue: '1/600',
        apps: ['api'],
        category: 'integrations',
        howToObtain:
            'Rate-limit string in "N/S" format (N refreshes per S seconds per accommodation). Default "1/600" (1 refresh per 10 min). Lower the window to allow faster re-fetches; raise it to protect Google Places API quota.',
        howToObtainEs:
            'String de rate-limit en formato "N/S" (N refrescos por S segundos por alojamiento). Por defecto "1/600" (1 refresco cada 10 min). Bajá la ventana para permitir refrescos más rápidos; subila para proteger la cuota de la API de Google Places.'
    },
    {
        name: 'HOSPEDA_EXTREP_CRON_SCHEDULE',
        description:
            'Cron expression for the background job that refreshes stale Google Places snippets across all accommodations. Default "0 2 * * 1" runs every Monday at 02:00 UTC.',
        descriptionEs:
            'Expresión cron para el job en segundo plano que actualiza los snippets de Google Places desactualizados en todos los alojamientos. Por defecto "0 2 * * 1" corre todos los lunes a las 02:00 UTC.',
        type: 'string',
        required: false,
        secret: false,
        defaultValue: '0 2 * * 1',
        exampleValue: '0 2 * * 1',
        apps: ['api'],
        category: 'integrations',
        howToObtain:
            'Standard 5-field cron expression for the external-reputation snippet refresh job. Default "0 2 * * 1" (weekly, Monday 02:00 UTC). Adjust frequency based on Google Places quota and accommodation count.',
        howToObtainEs:
            'Expresión cron estándar de 5 campos para el job de actualización de snippets de reputación externa. Por defecto "0 2 * * 1" (semanal, lunes 02:00 UTC). Ajustá la frecuencia según la cuota de Google Places y la cantidad de alojamientos.'
    },

    // -------------------------------------------------------------------------
    // Social Automation (SPEC-254)
    // -------------------------------------------------------------------------
    {
        name: 'HOSPEDA_SOCIAL_VAULT_MASTER_KEY',
        description:
            'AES-256-GCM master key for the social credentials vault (apps/api only). Encrypts/decrypts make_webhook_url, make_api_key, ai_social_key, and operator_pin at rest. Min 32 chars (Zod). Separate blast radius from HOSPEDA_AI_VAULT_MASTER_KEY — do not reuse. REQUIRED in production (enforced by the env.ts superRefine): without it the API boots but every social credential save/rotate fails with a 500. Optional only in local/test.',
        descriptionEs:
            'Clave maestra AES-256-GCM para el vault de credenciales sociales (solo apps/api). Cifra/descifra make_webhook_url, make_api_key, ai_social_key y operator_pin en reposo. Mínimo 32 caracteres (Zod). Radio de impacto separado de HOSPEDA_AI_VAULT_MASTER_KEY — no reutilizar. REQUERIDA en producción (la impone el superRefine de env.ts): sin ella la API arranca pero todo guardado/rotación de credencial social falla con un 500. Opcional solo en local/test.',
        type: 'string',
        required: false,
        requiredScope: 'production',
        secret: true,
        exampleValue: 'your-aes-256-gcm-master-key-min-32-chars-yyyyyyyy',
        apps: ['api'],
        category: 'social-automation',
        howToObtain:
            'Generate a random 32+ char base64 key with:  openssl rand -base64 32  — keep it STABLE across deploys (rotating it invalidates all vault-encrypted credentials). Each environment (dev/staging/prod) MUST have its own value, set in Coolify.',
        howToObtainEs:
            'Generá una clave aleatoria de 32+ chars en base64 con:  openssl rand -base64 32  — mantenela ESTABLE entre deploys (si la rotás, invalidás todas las credenciales cifradas del vault). Cada entorno (dev/staging/prod) DEBE tener la suya, seteada en Coolify.'
    },
    // -------------------------------------------------------------------------
    // Outbound integrations (HOS-2780)
    // -------------------------------------------------------------------------
    {
        name: 'HOSPEDA_INTEGRATION_VAULT_MASTER_KEY',
        description:
            'Master key of the outbound integrations vault (apps/api only, HOS-2780). Encrypts the signing secret of each integration client (AES-256-GCM, same helper as the AI and social vaults) and derives the pepper of the client API key hashes. Min 32 chars (Zod). Separate blast radius from HOSPEDA_AI_VAULT_MASTER_KEY and HOSPEDA_SOCIAL_VAULT_MASTER_KEY: never reuse either. Needed in staging and production as soon as any integration client exists: without it creating or rotating a client fails and the relay cannot sign deliveries. Rotating it invalidates every client key and secret.',
        descriptionEs:
            'Clave maestra del vault de integraciones salientes (solo apps/api, HOS-2780). Cifra el secreto de firma de cada cliente de integración (AES-256-GCM, el mismo helper que los vaults de IA y social) y deriva el pepper de los hashes de las API keys de los clientes. Mínimo 32 caracteres (Zod). Radio de impacto separado de HOSPEDA_AI_VAULT_MASTER_KEY y HOSPEDA_SOCIAL_VAULT_MASTER_KEY: no reutilizar ninguna. Hace falta en staging y producción apenas exista un cliente de integración: sin ella crear o rotar un cliente falla y el relay no puede firmar las entregas. Rotarla invalida la key y el secreto de todos los clientes.',
        type: 'string',
        required: false,
        secret: true,
        exampleValue: 'your-integration-vault-master-key-min-32-chars-zzzz',
        apps: ['api'],
        category: 'integrations',
        howToObtain:
            'Generate a random 32+ char base64 key with:  openssl rand -base64 32  — keep it STABLE across deploys (rotating it invalidates every integration client key and secret, which then have to be rotated and handed to the consumer again). Each environment (dev/staging/prod) MUST have its own value, set in Coolify.',
        howToObtainEs:
            'Generá una clave aleatoria de 32+ chars en base64 con:  openssl rand -base64 32  — mantenela ESTABLE entre deploys (si la rotás, invalidás la key y el secreto de todos los clientes de integración, que hay que rotar y volver a entregar al consumidor). Cada entorno (dev/staging/prod) DEBE tener la suya, seteada en Coolify.'
    },
    {
        name: 'HOSPEDA_INTEGRATIONS_RELAY_ENABLED',
        description:
            'Kill switch of outbound integration push (HOS-2780). When "false" the integration-relay cron stops creating and sending webhook deliveries; translating facts into events and the pull feed keep working, and push resumes where it stopped once it is "true" again. Default true.',
        descriptionEs:
            'Interruptor de apagado del push de integraciones salientes (HOS-2780). En "false" el cron integration-relay deja de crear y enviar entregas de webhook; la traducción de hechos a eventos y el feed de lectura siguen funcionando, y el push retoma donde quedó cuando vuelve a "true". Por defecto true.',
        type: 'boolean',
        required: false,
        secret: false,
        defaultValue: 'true',
        exampleValue: 'true',
        apps: ['api'],
        category: 'integrations',
        howToObtain:
            'Leave unset (true). Set "false" only to stop webhook pushes during an incident on the consumer side; the consumer can still read the feed.',
        howToObtainEs:
            'Dejala sin setear (true). Poné "false" solo para frenar los pushes de webhook durante un incidente del lado del consumidor; el consumidor puede seguir leyendo el feed.'
    },
    // External reputation async polling (SPEC-250)
    {
        name: 'HOSPEDA_EXTREP_POLL_SCHEDULE',
        description:
            'Cron expression for the poll-apify-reputation-runs background job that checks the status of pending/running Apify actor runs and persists results. Default "*/2 * * * *" runs every 2 minutes.',
        descriptionEs:
            'Expresión cron para el job poll-apify-reputation-runs que verifica el estado de los runs de Apify pendientes/en curso y persiste los resultados. Por defecto "*/2 * * * *" corre cada 2 minutos.',
        type: 'string',
        required: false,
        secret: false,
        defaultValue: '*/2 * * * *',
        exampleValue: '*/2 * * * *',
        apps: ['api'],
        category: 'integrations',
        howToObtain:
            'Standard 5-field cron expression for the Apify reputation polling job. Default "*/2 * * * *" (every 2 minutes). Adjust based on how quickly you want async run results to propagate; lower intervals reduce latency at the cost of more Apify status-check calls.',
        howToObtainEs:
            'Expresión cron estándar de 5 campos para el job de polling de reputación de Apify. Por defecto "*/2 * * * *" (cada 2 minutos). Ajustá según la velocidad deseada de propagación de resultados; intervalos más bajos reducen la latencia a costa de más llamadas de status check a Apify.'
    },
    {
        name: 'HOSPEDA_EXTREP_APIFY_RUN_TIMEOUT_MS',
        description:
            'Milliseconds before the poll-apify-reputation-runs job sweeps a pending/running Apify actor run as timed out and marks it with fetch_status="error". Default 600000 (10 minutes).',
        descriptionEs:
            'Milisegundos antes de que el job poll-apify-reputation-runs marque un run de Apify pendiente/en curso como timed-out y lo registre con fetch_status="error". Por defecto 600000 (10 minutos).',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '600000',
        exampleValue: '600000',
        apps: ['api'],
        category: 'integrations',
        howToObtain:
            'Integer number of milliseconds. Default 600000 (10 min). Raise it if your Apify actors regularly take longer; lower it if you want stuck runs to fail fast. Must be a positive integer.',
        howToObtainEs:
            'Número entero de milisegundos. Por defecto 600000 (10 min). Subilo si tus actores de Apify tardan más; bajalo si querés que los runs trabados fallen rápido. Debe ser un entero positivo.'
    },

    {
        name: 'HOSPEDA_MCP_ENABLED',
        description:
            'Master switch for the Model Context Protocol (MCP) server and its OAuth surface. When false (default) the MCP endpoints are not mounted.',
        descriptionEs:
            'Interruptor general del servidor Model Context Protocol (MCP) y su superficie OAuth. En false (por defecto) los endpoints MCP no se montan.',
        type: 'boolean',
        required: false,
        secret: false,
        defaultValue: 'false',
        exampleValue: 'false',
        apps: ['api'],
        category: 'features',
        howToObtain:
            'Set "true" to expose the MCP server. Requires HOSPEDA_MCP_RESOURCE_URL. Leave unset or "false" to keep the feature off.',
        howToObtainEs:
            'Poné "true" para exponer el servidor MCP. Requiere HOSPEDA_MCP_RESOURCE_URL. Dejalo sin setear o en "false" para mantener la feature apagada.'
    },
    {
        name: 'HOSPEDA_MCP_RESOURCE_URL',
        description:
            'Canonical public URL of the MCP server (the OAuth protected-resource identifier / token audience). Optional while HOSPEDA_MCP_ENABLED is false; required when it is true.',
        descriptionEs:
            'URL pública canónica del servidor MCP (el identificador del recurso protegido OAuth / audience del token). Opcional mientras HOSPEDA_MCP_ENABLED sea false; obligatoria cuando es true.',
        type: 'url',
        required: false,
        secret: false,
        exampleValue: 'https://api.hospeda.com.ar/mcp',
        apps: ['api'],
        category: 'features',
        howToObtain:
            'The externally reachable URL of the MCP endpoint, e.g. https://api.hospeda.com.ar/mcp. Must be a valid absolute URL.',
        howToObtainEs:
            'La URL accesible desde afuera del endpoint MCP, ej: https://api.hospeda.com.ar/mcp. Debe ser una URL absoluta válida.'
    },
    {
        name: 'HOSPEDA_WHATSAPP_ASSISTANT_ENABLED',
        description:
            'Master switch for the WhatsApp assistant (HOS-2185). When false (default) the webhook still answers Meta (GET handshake, 200 to POSTs) but no inbound message is processed and nothing is sent.',
        descriptionEs:
            'Interruptor general del asistente de WhatsApp (HOS-2185). En false (por defecto) el webhook le sigue respondiendo a Meta (handshake GET, 200 a los POST) pero no se procesa ningún mensaje entrante ni se envía nada.',
        type: 'boolean',
        required: false,
        secret: false,
        defaultValue: 'false',
        exampleValue: 'false',
        apps: ['api'],
        category: 'features',
        howToObtain:
            'Set "true" to turn the assistant on. Requires the other HOSPEDA_WHATSAPP_* variables. Leave unset or "false" to keep it off.',
        howToObtainEs:
            'Poné "true" para prender el asistente. Requiere las demás variables HOSPEDA_WHATSAPP_*. Dejalo sin setear o en "false" para mantenerlo apagado.'
    },
    {
        name: 'HOSPEDA_WHATSAPP_ACCESS_TOKEN',
        description:
            'Permanent System User access token of the Meta app, used to send messages through the WhatsApp Cloud API.',
        descriptionEs:
            'Token de acceso permanente del System User de la app de Meta, usado para enviar mensajes por la WhatsApp Cloud API.',
        type: 'string',
        required: false,
        secret: true,
        exampleValue: 'EAAG...',
        apps: ['api'],
        category: 'features',
        howToObtain:
            'Meta Business Settings → System users → generate a token for the app with whatsapp_business_messaging and whatsapp_business_management. Never use the 24h temporary token.',
        howToObtainEs:
            'Meta Business Settings → Usuarios del sistema → generá un token para la app con whatsapp_business_messaging y whatsapp_business_management. Nunca uses el token temporal de 24h.'
    },
    {
        name: 'HOSPEDA_WHATSAPP_PHONE_NUMBER_ID',
        description:
            'Phone number id (not the phone number) of the WhatsApp Business number that sends and receives messages.',
        descriptionEs:
            'Id del número (no el número en sí) del número de WhatsApp Business que envía y recibe mensajes.',
        type: 'string',
        required: false,
        secret: false,
        exampleValue: '123456789012345',
        apps: ['api'],
        category: 'features',
        howToObtain: 'Meta app dashboard → WhatsApp → API Setup → "Phone number ID".',
        howToObtainEs: 'Panel de la app de Meta → WhatsApp → API Setup → "Phone number ID".'
    },
    {
        name: 'HOSPEDA_WHATSAPP_APP_SECRET',
        description:
            'Meta app secret, used to verify the X-Hub-Signature-256 header of every webhook POST. When unset the webhook answers 500.',
        descriptionEs:
            'App secret de Meta, usado para verificar el header X-Hub-Signature-256 de cada POST del webhook. Sin setear, el webhook responde 500.',
        type: 'string',
        required: false,
        secret: true,
        exampleValue: '0123456789abcdef0123456789abcdef',
        apps: ['api'],
        category: 'features',
        howToObtain: 'Meta app dashboard → App settings → Basic → "App secret".',
        howToObtainEs:
            'Panel de la app de Meta → Configuración → Básica → "Clave secreta de la app".'
    },
    {
        name: 'HOSPEDA_WHATSAPP_VERIFY_TOKEN',
        description:
            'Arbitrary token Meta echoes in the webhook verification GET (hub.verify_token); the API answers the challenge only when it matches.',
        descriptionEs:
            'Token arbitrario que Meta repite en el GET de verificación del webhook (hub.verify_token); la API responde el challenge solo si coincide.',
        type: 'string',
        required: false,
        secret: true,
        exampleValue: 'a-long-random-string',
        apps: ['api'],
        category: 'features',
        howToObtain:
            'Generate a long random string (e.g. openssl rand -hex 32) and paste the same value in Meta app dashboard → WhatsApp → Configuration → Webhook → "Verify token".',
        howToObtainEs:
            'Generá un string aleatorio largo (ej: openssl rand -hex 32) y pegá el mismo valor en el panel de la app de Meta → WhatsApp → Configuration → Webhook → "Verify token".'
    },
    {
        name: 'HOSPEDA_WHATSAPP_GRAPH_API_VERSION',
        description:
            'Graph API version the WhatsApp client calls (e.g. v27.0). Pinned so a Meta version bump is a deliberate change.',
        descriptionEs:
            'Versión de la Graph API que llama el cliente de WhatsApp (ej: v27.0). Fijada para que un cambio de versión de Meta sea deliberado.',
        type: 'string',
        required: false,
        secret: false,
        defaultValue: 'v27.0',
        exampleValue: 'v27.0',
        apps: ['api'],
        category: 'features',
        howToObtain:
            'Use a supported version from the Graph API changelog (developers.facebook.com/docs/graph-api/changelog). Format vNN.N.',
        howToObtainEs:
            'Usá una versión soportada del changelog de la Graph API (developers.facebook.com/docs/graph-api/changelog). Formato vNN.N.'
    },
    {
        name: 'HOSPEDA_WHATSAPP_DISPLAY_PHONE',
        description:
            'Public phone number of the WhatsApp assistant in E.164 format (e.g. +5493442000000). The panel builds the https://wa.me link that opens the chat with the link code prefilled. When unset the link endpoint still answers the code, without the wa.me link.',
        descriptionEs:
            'Número público del asistente de WhatsApp en formato E.164 (ej: +5493442000000). El panel arma con él el link https://wa.me que abre el chat con el código de vinculación prellenado. Sin setear, el endpoint igual devuelve el código, pero sin el link wa.me.',
        type: 'string',
        required: false,
        secret: false,
        exampleValue: '+5493442000000',
        apps: ['api'],
        category: 'features',
        howToObtain:
            'The phone number of the WhatsApp Business number, written with country code and a leading + (Meta app dashboard → WhatsApp → API Setup → the "From" number). It is NOT the phone number id.',
        howToObtainEs:
            'El número de teléfono del número de WhatsApp Business, con código de país y un + adelante (panel de la app de Meta → WhatsApp → API Setup → número "From"). NO es el phone number id.'
    },
    {
        name: 'HOSPEDA_WHATSAPP_PILOT_USER_IDS',
        description:
            'Pilot allowlist of the WhatsApp assistant: comma-separated user UUIDs. When set and non-empty, only the listed users are answered; everyone else gets silence. When unset or empty, every user with the whatsapp_assistant_access entitlement is answered. It only narrows access: a listed user without the entitlement still gets the not-in-plan reply.',
        descriptionEs:
            'Lista de usuarios del piloto del asistente de WhatsApp: UUIDs de usuario separados por coma. Con valor, solo se responde a los listados y al resto no se le contesta. Sin setear o vacía, se responde a todo usuario con el entitlement whatsapp_assistant_access. Solo restringe: un usuario listado sin el entitlement igual recibe el aviso de que no está en su plan.',
        type: 'string',
        required: false,
        secret: false,
        exampleValue: '8f0c7b6e-1d2a-4c3b-9e4f-5a6b7c8d9e0f,3b2a1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d',
        apps: ['api'],
        category: 'features',
        howToObtain:
            'The ids of the pilot users in the users table (admin panel → Users → the id column). Separate several with commas. Leave it unset to open the assistant to everyone whose plan includes it.',
        howToObtainEs:
            'Los ids de los usuarios del piloto en la tabla de usuarios (panel de admin → Usuarios → columna id). Si son varios, separalos con comas. Dejala sin setear para abrir el asistente a todos los que tengan un plan que lo incluya.'
    },
    {
        name: 'HOSPEDA_OPENAI_APPS_CHALLENGE_TOKEN',
        description:
            'Domain-verification token the OpenAI portal shows when submitting the MCP server to the ChatGPT directory. Served verbatim as plain text at GET /.well-known/openai-apps-challenge; the route answers 404 while it is unset or empty. It is a public token, not a secret.',
        descriptionEs:
            'Token de verificación de dominio que muestra el portal de OpenAI al enviar el servidor MCP al directorio de ChatGPT. Se sirve tal cual, como texto plano, en GET /.well-known/openai-apps-challenge; la ruta responde 404 mientras no esté seteado o esté vacío. Es un token público, no un secreto.',
        type: 'string',
        required: false,
        secret: false,
        exampleValue: 'paste-the-token-shown-in-the-openai-portal',
        apps: ['api'],
        category: 'features',
        howToObtain:
            'Copy the exact token string from the OpenAI apps portal domain-verification step. Leave unset when not submitting to the ChatGPT directory.',
        howToObtainEs:
            'Copiá el token exacto del paso de verificación de dominio del portal de apps de OpenAI. Dejalo sin setear si no se está enviando al directorio de ChatGPT.'
    },
    {
        name: 'HOSPEDA_MCP_RATE_LIMIT_WINDOW_MS',
        description: 'MCP endpoint rate-limit window duration in milliseconds',
        descriptionEs: 'Duración de la ventana del rate-limit del endpoint MCP, en milisegundos',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '60000',
        exampleValue: '60000',
        apps: ['api'],
        category: 'features',
        howToObtain: 'Window in ms over which MCP requests are counted. Default 60000 (1 min).',
        howToObtainEs:
            'Ventana en ms sobre la que se cuentan los requests MCP. Por defecto 60000 (1 min).'
    },
    {
        name: 'HOSPEDA_MCP_RATE_LIMIT_MAX',
        description: 'Maximum MCP requests allowed per rate-limit window',
        descriptionEs: 'Máximo de requests MCP permitidos por ventana de rate-limit',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '60',
        exampleValue: '60',
        apps: ['api'],
        category: 'features',
        howToObtain: 'Requests allowed per window for the MCP endpoint. Default 60.',
        howToObtainEs: 'Requests permitidos por ventana para el endpoint MCP. Por defecto 60.'
    },
    {
        name: 'HOSPEDA_MCP_IP_RATE_LIMIT_WINDOW_MS',
        description:
            'Per-IP safety-ceiling window for the MCP endpoint (and the /.well-known discovery documents), in milliseconds. Claude and ChatGPT call from a few shared server IPs, so this is a ceiling, not the governor: the per-client, per-user limiter is HOSPEDA_MCP_RATE_LIMIT_*.',
        descriptionEs:
            'Ventana, en milisegundos, del techo de seguridad por IP del endpoint MCP (y de los documentos de discovery /.well-known). Claude y ChatGPT llaman desde pocas IPs de servidor compartidas, así que es un techo y no el regulador: el limiter por cliente y por usuario es HOSPEDA_MCP_RATE_LIMIT_*.',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '900000',
        exampleValue: '900000',
        apps: ['api'],
        category: 'features',
        howToObtain:
            'Window in ms over which requests per IP are counted. Default 900000 (15 min). Must be a positive integer.',
        howToObtainEs:
            'Ventana en ms sobre la que se cuentan los requests por IP. Por defecto 900000 (15 min). Debe ser un entero positivo.'
    },
    {
        name: 'HOSPEDA_MCP_IP_RATE_LIMIT_MAX',
        description:
            'Maximum requests per IP and window to the MCP endpoint (and the /.well-known discovery documents). A high safety ceiling shared by every user of an AI assistant behind the same egress IP.',
        descriptionEs:
            'Máximo de requests por IP y ventana al endpoint MCP (y a los documentos de discovery /.well-known). Un techo de seguridad alto compartido por todos los usuarios de un asistente de IA detrás de la misma IP de salida.',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '10000',
        exampleValue: '10000',
        apps: ['api'],
        category: 'features',
        howToObtain:
            'Requests allowed per IP per window. Default 10000. Raise it only if a legitimate assistant fleet hits 429 on /mcp. Must be a positive integer.',
        howToObtainEs:
            'Requests permitidos por IP por ventana. Por defecto 10000. Subilo solo si una flota legítima de asistentes recibe 429 en /mcp. Debe ser un entero positivo.'
    },
    {
        name: 'HOSPEDA_MCP_OAUTH_RATE_LIMIT_WINDOW_MS',
        description:
            'Per-IP window of the OAuth token, revoke and introspect endpoints, in milliseconds. These are machine calls from the AI assistants, kept out of the stricter login (auth) tier.',
        descriptionEs:
            'Ventana por IP, en milisegundos, de los endpoints OAuth token, revoke e introspect. Son llamadas de máquina de los asistentes de IA, separadas del tier más estricto de login (auth).',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '300000',
        exampleValue: '300000',
        apps: ['api'],
        category: 'features',
        howToObtain: 'Window in ms. Default 300000 (5 min). Must be a positive integer.',
        howToObtainEs: 'Ventana en ms. Por defecto 300000 (5 min). Debe ser un entero positivo.'
    },
    {
        name: 'HOSPEDA_MCP_OAUTH_RATE_LIMIT_MAX',
        description:
            'Maximum requests per IP and window to the OAuth token, revoke and introspect endpoints. Deliberately far above the login tier (50 per 5 minutes) because assistants share a few server IPs.',
        descriptionEs:
            'Máximo de requests por IP y ventana a los endpoints OAuth token, revoke e introspect. Deliberadamente muy por encima del tier de login (50 cada 5 minutos) porque los asistentes comparten pocas IPs de servidor.',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '1000',
        exampleValue: '1000',
        apps: ['api'],
        category: 'features',
        howToObtain:
            'Requests allowed per IP per window. Default 1000. Must be a positive integer.',
        howToObtainEs:
            'Requests permitidos por IP por ventana. Por defecto 1000. Debe ser un entero positivo.'
    },
    {
        name: 'HOSPEDA_MCP_OAUTH_REGISTER_RATE_LIMIT_WINDOW_MS',
        description:
            'Per-IP window of the OAuth dynamic client registration endpoint, in milliseconds. Registration is open (no login) and writes a row per call, so it has its own strict tier.',
        descriptionEs:
            'Ventana por IP, en milisegundos, del endpoint OAuth de registro dinámico de clientes. El registro es abierto (sin login) y escribe una fila por llamada, por eso tiene su propio tier estricto.',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '3600000',
        exampleValue: '3600000',
        apps: ['api'],
        category: 'features',
        howToObtain: 'Window in ms. Default 3600000 (60 min). Must be a positive integer.',
        howToObtainEs: 'Ventana en ms. Por defecto 3600000 (60 min). Debe ser un entero positivo.'
    },
    {
        name: 'HOSPEDA_MCP_OAUTH_REGISTER_RATE_LIMIT_MAX',
        description:
            'Maximum dynamic client registrations per IP and window. Open registration is an abuse vector (one database row per call), so it stays strict.',
        descriptionEs:
            'Máximo de registros dinámicos de clientes por IP y ventana. El registro abierto es un vector de abuso (una fila de base de datos por llamada), por eso se mantiene estricto.',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '100',
        exampleValue: '100',
        apps: ['api'],
        category: 'features',
        howToObtain:
            'Registrations allowed per IP per window. Default 100. Must be a positive integer.',
        howToObtainEs:
            'Registros permitidos por IP por ventana. Por defecto 100. Debe ser un entero positivo.'
    },
    {
        name: 'HOSPEDA_ACCOUNT_KIT_GALLERY',
        description:
            'Gate for the Mi Cuenta component kit gallery page (/mi-cuenta/kit/). When false (default) the page answers 404. Turn it on only for local development and the E2E visual-regression suite.',
        descriptionEs:
            'Compuerta de la página galería del kit de componentes de Mi Cuenta (/mi-cuenta/kit/). En false (por defecto) la página responde 404. Activala sólo en desarrollo local y en la suite E2E de regresión visual.',
        type: 'boolean',
        required: false,
        secret: false,
        defaultValue: 'false',
        exampleValue: 'false',
        apps: ['web'],
        category: 'features',
        howToObtain:
            'Leave unset (or "false") everywhere except local development and the E2E environment, which set it to "true". Nothing to set in Coolify: the default keeps staging and production answering 404 (HOS-2413, owner decision OD-6).',
        howToObtainEs:
            'Dejala sin setear (o en "false") en todos lados salvo en desarrollo local y en el entorno E2E, que la ponen en "true". No hay nada que setear en Coolify: el default mantiene staging y producción respondiendo 404 (HOS-2413, decisión del dueño OD-6).'
    },
    {
        name: 'HOSPEDA_NOINDEX_HOSTS',
        description:
            'Comma-separated hostnames that must receive a restrictive robots policy (Disallow: /) and X-Robots-Tag: noindex, nofollow header. Used to keep staging hostnames out of search engines.',
        descriptionEs:
            'Lista de hostnames separados por coma que deben recibir una policy restrictiva de robots (Disallow: /) y el header X-Robots-Tag: noindex, nofollow. Sirve para mantener los hostnames de staging fuera de los buscadores.',
        type: 'string',
        required: false,
        secret: false,
        defaultValue: 'staging.hospeda.com.ar',
        exampleValue: 'staging.hospeda.com.ar,beta.hospeda.com.ar',
        apps: ['web'],
        category: 'features',
        howToObtain:
            'Set in Coolify for hospeda-web-staging to keep search engines from indexing the staging mirror. Production (hospeda.com.ar) should leave it unset (which falls back to the staging default — also acceptable since the prod host is not in that list).',
        howToObtainEs:
            'Configurar en Coolify para hospeda-web-staging así los buscadores no indexan el mirror de staging. En producción (hospeda.com.ar) dejarla sin setear (cae al default de staging, lo cual también está OK porque el host de prod no está en esa lista).'
    },
    {
        name: 'HOSPEDA_INDEXNOW_KEY',
        description:
            'IndexNow API key. The web app serves it as /<key>.txt and signs every search-engine change notification with it. One submission reaches Bing, Yandex, Seznam, Naver and Yep. When unset the notification is off regardless of the admin toggle — an unset key is the hard kill switch.',
        descriptionEs:
            'Clave de API de IndexNow. El web la sirve como /<clave>.txt y firma con ella cada aviso de contenido nuevo a los buscadores. Un solo envío llega a Bing, Yandex, Seznam, Naver y Yep. Si no está seteada el aviso queda apagado sin importar el toggle del admin — la ausencia de la clave es el corte duro.',
        type: 'string',
        required: false,
        secret: true,
        exampleValue: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4',
        apps: ['web'],
        category: 'features',
        howToObtain:
            'Generate 8-128 hexadecimal characters (e.g. `openssl rand -hex 16`) — the key is self-issued, Bing Webmaster Tools is NOT required to mint one. Set it in Coolify for hospeda-web-prod only: staging must never notify search engines, and the endpoint refuses on any host listed in HOSPEDA_NOINDEX_HOSTS. To rotate, generate a new value and redeploy; the key file follows the env var.',
        howToObtainEs:
            'Generar 8-128 caracteres hexadecimales (por ejemplo `openssl rand -hex 16`) — la clave se emite uno mismo, NO hace falta Bing Webmaster Tools para obtenerla. Setearla en Coolify sólo para hospeda-web-prod: staging nunca debe avisar a los buscadores, y el endpoint rechaza cualquier host que esté en HOSPEDA_NOINDEX_HOSTS. Para rotarla, generar un valor nuevo y redeployar; el archivo de la clave sigue a la env var.'
    },
    {
        name: 'HOSPEDA_TAG_USER_QUOTA_PER_USER',
        description:
            'Maximum number of tags a single user may create (service-core tag service). Optional — falls back to a built-in default of 50 when unset or not a finite positive integer.',
        descriptionEs:
            'Cantidad máxima de tags que puede crear un mismo usuario (tag service de service-core). Opcional — si no se setea o no es un entero positivo finito, cae a un default interno de 50.',
        type: 'number',
        required: false,
        secret: false,
        defaultValue: '50',
        exampleValue: '50',
        apps: ['api'],
        category: 'features',
        howToObtain:
            'Set only to override the default per-user tag quota of 50. Leave unset to use the default.',
        howToObtainEs:
            'Setear solo para sobrescribir el quota por defecto de 50 tags por usuario. Dejar sin setear para usar el default.'
    },
    {
        name: 'HOSPEDA_DEPLOY_ENV',
        description:
            'Explicit deploy-environment identifier with THREE consumers: @repo/media server-side environment resolution (Cloudinary folder isolation), the Cloudflare cache-tag namespace (HOS-369) prefixed to every tag the web app emits and the API purges (prod:list-accom, preview:home), and the Better Auth session-cookie name (HOS-955: preview uses its own, so staging cannot overwrite the production session on the shared hospeda.com.ar cookie domain). Staging and production share ONE Cloudflare zone, so the API and the web app of the same deployment MUST carry the identical value — a mismatch makes every purge match nothing while reporting success. Only inferable for local runs (NODE_ENV=test→test, development/unset→dev); on any deployment running NODE_ENV=production (staging AND production both do) it is required, because guessing prod would make staging evict production.',
        descriptionEs:
            'Identificador explícito del entorno de deploy con TRES consumidores: la resolución de entorno server-side de @repo/media (aislamiento de carpetas en Cloudinary), el namespace de cache-tags de Cloudflare (HOS-369) que prefija cada tag que emite la web y que purga la API (prod:list-accom, preview:home), y el nombre de la cookie de sesión de Better Auth (HOS-955: preview usa uno propio, así staging no pisa la sesión de producción en el dominio de cookie compartido hospeda.com.ar). Staging y producción comparten UNA zona de Cloudflare, así que la API y la web del mismo deploy DEBEN tener el mismo valor — si no coinciden, cada purga no matchea nada pero reporta éxito. Solo se infiere en local (NODE_ENV=test→test, development/sin setear→dev); en cualquier deploy con NODE_ENV=production (staging Y producción lo usan) es obligatoria, porque adivinar prod haría que staging borre el cache de producción.',
        type: 'enum',
        required: false,
        secret: false,
        enumValues: ['dev', 'test', 'preview', 'prod'],
        exampleValue: 'dev',
        apps: ['api', 'web'],
        category: 'core',
        howToObtain:
            'Set on EVERY deployment, and set the SAME value on that deployment\'s API and web resources: "prod" on hospeda-api-prod + hospeda-web-prod, "preview" on hospeda-api-staging + hospeda-web-staging. Valid values: dev, test, preview, prod.',
        howToObtainEs:
            'Setear en TODOS los deploys, y con el MISMO valor en los recursos API y web de ese deploy: "prod" en hospeda-api-prod + hospeda-web-prod, "preview" en hospeda-api-staging + hospeda-web-staging. Valores válidos: dev, test, preview, prod.'
    },
    {
        name: 'CLOUDFLARE_ZONE_ID',
        description:
            'Cloudflare Zone ID for the hospeda.com.ar zone. Used by the web ISR revalidation endpoint (/api/revalidate) to target the Cloudflare cache-purge API. Required in production for on-demand cache revalidation; unused locally (no Cloudflare cache in front of dev).',
        descriptionEs:
            'Zone ID de Cloudflare de la zona hospeda.com.ar. Lo usa el endpoint de revalidación ISR de la web (/api/revalidate) para apuntar a la API de purga de cache de Cloudflare. Requerido en producción para la revalidación on-demand; sin uso en local (no hay cache de Cloudflare delante del dev).',
        type: 'string',
        required: false,
        requiredScope: 'production',
        secret: false,
        exampleValue: 'your-cloudflare-zone-id',
        apps: ['web'],
        category: 'integrations',
        helpUrl: 'https://dash.cloudflare.com/',
        howToObtain:
            'Cloudflare Dashboard → select the hospeda.com.ar zone → the Zone ID is shown in the right-hand "API" panel of the Overview page.',
        howToObtainEs:
            'Cloudflare Dashboard → elegí la zona hospeda.com.ar → el Zone ID aparece en el panel "API" a la derecha de la página Overview.'
    },
    {
        name: 'CLOUDFLARE_API_TOKEN',
        description:
            'Cloudflare API token with cache-purge permission on the hospeda.com.ar zone. Used by the web ISR revalidation endpoint (/api/revalidate) to authenticate cache-purge calls. Required in production for on-demand cache revalidation; unused locally.',
        descriptionEs:
            'Token de API de Cloudflare con permiso de purga de cache sobre la zona hospeda.com.ar. Lo usa el endpoint de revalidación ISR de la web (/api/revalidate) para autenticar las llamadas de purga. Requerido en producción para la revalidación on-demand; sin uso en local.',
        type: 'string',
        required: false,
        requiredScope: 'production',
        secret: true,
        exampleValue: 'your-cloudflare-api-token',
        apps: ['web'],
        category: 'integrations',
        helpUrl: 'https://dash.cloudflare.com/profile/api-tokens',
        howToObtain:
            'Cloudflare Dashboard → My Profile → API Tokens → Create Token → grant "Zone.Cache Purge" on the hospeda.com.ar zone. Set in Coolify for hospeda-web-prod as a secret.',
        howToObtainEs:
            'Cloudflare Dashboard → My Profile → API Tokens → Create Token → otorgá "Zone.Cache Purge" sobre la zona hospeda.com.ar. Configurar en Coolify para hospeda-web-prod como secreto.'
    },
    {
        name: 'HOSPEDA_SEED_SUPER_ADMIN_EMAIL',
        description:
            'Super admin email for seeding. Overrides the JSON default email of the bootstrapped super-admin user during db:seed. Optional — falls back to the seed JSON default when unset.',
        descriptionEs:
            'Email del super admin para el seed. Sobrescribe el email por defecto del JSON para el usuario super-admin que crea db:seed. Opcional — si no se setea, cae al default del JSON de seed.',
        type: 'string',
        required: false,
        secret: false,
        exampleValue: 'admin@hospeda.com.ar',
        apps: ['seed'],
        category: 'database',
        howToObtain:
            'Set to override the default super-admin email used at db:seed time. Used only at seed time; you can change it later via the admin UI.',
        howToObtainEs:
            'Setear para sobrescribir el email por defecto del super-admin que se usa al correr db:seed. Solo se usa al sembrar; después lo podés cambiar desde la UI del admin.'
    }
] as const satisfies readonly EnvVarDefinition[];
