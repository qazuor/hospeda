/**
 * @file auth-mcp-oauth.ts
 * @description Better Auth plugins that turn the API into the OAuth 2.1
 * authorization server for the Hospeda MCP server (HOS-2184 T-004).
 *
 * Four plugins, registered together or not at all:
 *
 * - `jwt({ disableSettingJwtHeader: true })` signs RFC 9068 access tokens and
 *   serves `/api/auth/jwks`. The header flag stops it from adding a
 *   `set-auth-jwt` header to every session response, and its own `/token`
 *   endpoint is disabled (see {@link McpOAuthConfig.disabledPaths}) because the
 *   OAuth token endpoint is `/oauth2/token`.
 * - `oauthProvider(...)` from `@better-auth/oauth-provider` — the OAuth 2.1 /
 *   OIDC provider. Not `mcp()`: the Hono API is the resource server and uses
 *   the provider's resource-server helpers directly (spec §6.3).
 * - `cimd(...)` from `@better-auth/cimd` — Client ID Metadata Documents, the
 *   registration path the MCP 2026-07-28 revision recommends (Claude and
 *   ChatGPT send a metadata-document URL as their `client_id`).
 *
 * - `mcpRegistrationRedirectGuard` — the redirect allowlist at DCR.
 * - `createMcpRealClientGuard` — HOS-2562: only a real client (a person with a
 *   business vertical) may authorize or consent; `customAccessTokenClaims`
 *   refuses to issue a token for anybody else (`auth-mcp-client-guard.ts`).
 *
 * Everything is gated by `HOSPEDA_MCP_ENABLED`. The plugin list is built once
 * when `getAuth()` first runs, so flipping the flag needs an API redeploy. With the flag off
 * {@link buildMcpOAuthConfig} constructs nothing and returns empty lists, so
 * `auth.ts` passes Better Auth exactly the options it passed before HOS-2184.
 *
 * What the provider does by default and is therefore NOT configured here:
 * - PKCE: always required for public clients and for any request carrying
 *   `offline_access`; `plain` is not supported, so the method is S256.
 * - RFC 9207 `iss` on every authorization response (success and error),
 *   which ChatGPT requires.
 * - Refresh-token rotation: a refresh token is single-use
 *   (`refreshTokenReuseInterval` defaults to 0).
 *
 * Runtime prerequisite: the plugins declare tables (`oauthClient`,
 * `oauthAccessToken`, `oauthRefreshToken`, `oauthConsent`,
 * `oauthClientAssertion`, `oauthResource`, `oauthClientResource`, `jwks`)
 * that the Drizzle adapter must map. Better Auth validates the schema at
 * runtime, so enabling the flag before those tables exist fails every auth
 * request. The tables are migration `0227_hos2184_oauth_provider_tables`
 * (HOS-2184 T-005); `auth-mcp-oauth-schema.ts` maps them for the adapter.
 */

import { cimd } from '@better-auth/cimd';
import {
    type GrantType,
    type OAuthOptions,
    oauthProvider,
    type Scope
} from '@better-auth/oauth-provider';
import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { jwt } from 'better-auth/plugins';
import { mcpCimdFetch } from './auth-mcp-cimd-fetch';
import {
    assertMcpRealClientForToken,
    createMcpRealClientGuard,
    type IsRealClientForUser
} from './auth-mcp-client-guard';
import { logRefusedMcpRedirect } from './auth-mcp-redirect-log';

/**
 * Scopes the provider accepts. `offline_access` is what makes the provider
 * issue a (rotating) refresh token, so connected clients stay linked past the
 * one-hour access-token lifetime.
 */
export const MCP_OAUTH_SCOPES: readonly Scope[] = ['openid', 'profile', 'email', 'offline_access'];

/**
 * Grants the token endpoint serves. `client_credentials` (the provider's
 * default third grant) is left out on purpose: every MCP token acts for a
 * user, never for a machine.
 */
export const MCP_OAUTH_GRANT_TYPES: readonly GrantType[] = ['authorization_code', 'refresh_token'];

/**
 * Exact redirect URIs of the hosted AI clients.
 *
 * - Claude custom connectors: `claude.ai` and `claude.com` (spec §6.3).
 * - ChatGPT apps: the stable callback, used when the authorization server
 *   meets ChatGPT's issuer-identification requirements (RFC 9207 `iss`),
 *   which the provider does (developers.openai.com/plugins/build/auth).
 * - Perplexity custom remote connectors: the documented callback, plus the
 *   `enterprise.` host used by enterprise organizations
 *   (perplexity.ai/help-center, "Adding custom remote connectors").
 * - Grok connectors (grok.com/connectors): `connectors-oauth-exchange-code/`
 *   on `grok.com` and `console.x.ai`. Not in xAI's docs; taken from Grok's own
 *   client metadata as quoted by integrators, so it is confirmed by the staging
 *   smoke, not by documentation (HOS-2184).
 */
export const MCP_ALLOWED_REDIRECT_URIS = [
    'https://claude.ai/api/mcp/auth_callback',
    'https://claude.com/api/mcp/auth_callback',
    'https://chatgpt.com/connector_platform_oauth_redirect',
    'https://www.perplexity.ai/rest/connections/oauth_callback',
    'https://enterprise.perplexity.ai/rest/connections/oauth_callback',
    'https://grok.com/connectors-oauth-exchange-code/',
    'https://console.x.ai/connectors-oauth-exchange-code/'
] as const;

/**
 * ChatGPT's callback-ID-specific redirect (`/connector/oauth/{callback_id}`).
 * ChatGPT only falls back to it for servers that miss its issuer requirements;
 * it is accepted so a connection is not lost if ChatGPT classifies us that way.
 */
const CHATGPT_CALLBACK_ID_REDIRECT = /^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]+$/;

/**
 * Gemini's redirect (Google connected apps). Google publishes three hosts
 * (production, sandbox, test), each with `/r/*` and `/a/*`, and the Gemini app
 * registers through DCR with every one of them, so all six must pass or the
 * whole registration is refused
 * (developers.google.com/connected-apps/mcp/oauth, HOS-2184). The id is one
 * path segment, e.g. `/r/user_bound_custom-mcp-<google user id>-<server>`,
 * and may not start with a dot (no `.`/`..` segments).
 *
 * Threat model: any Google project can own a redirect id on these hosts, just
 * as any ChatGPT or Claude user owns a connector callback. The allowlist only
 * pins the code to the hosted client's own redirect service. What stops a
 * hostile registrant is the consent page, which names the account and the
 * capabilities, the same as for Claude and ChatGPT. The `-sandbox`/`-test`
 * hosts stay because Gemini registers all six at once.
 */
const GEMINI_GOOGLE_REDIRECT =
    /^https:\/\/oauth-redirect(?:-sandbox|-test)?\.googleusercontent\.com\/[ra]\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;

/**
 * Hosts whose CIMD metadata documents are fetched: the hosts of the hosted-client
 * redirect URIs ({@link MCP_ALLOWED_REDIRECT_URIS}). Exact match, no subdomains.
 * Grok publishes its CIMD document on `grok.com` (`/oauth/mcp-client.json`).
 */
export const MCP_ALLOWED_CIMD_HOSTS: ReadonlySet<string> = new Set(
    MCP_ALLOWED_REDIRECT_URIS.map((uri) => new URL(uri).hostname)
);

/**
 * Whether a CIMD `client_id` URL may be fetched at all. A CIMD client id is an
 * attacker-chosen URL, so anything but `https` on an allowlisted host (no
 * credentials, default port) is refused before any network call.
 *
 * @param clientIdUrl - The `client_id` URL
 * @returns `true` when the metadata document may be fetched
 */
export function isMcpCimdUrlAllowed(clientIdUrl: string | URL): boolean {
    let url: URL;
    try {
        url = new URL(String(clientIdUrl));
    } catch {
        return false;
    }
    return (
        url.protocol === 'https:' &&
        url.username === '' &&
        url.password === '' &&
        url.port === '' &&
        MCP_ALLOWED_CIMD_HOSTS.has(url.hostname)
    );
}

/** Loopback hosts accepted for CLI clients (Claude Code and similar). */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1']);

/** Path of the web sign-in page the provider sends unauthenticated users to. */
export const MCP_OAUTH_LOGIN_PATH = '/es/auth/signin/';

/**
 * Path of the web consent page (`/es/auth/consent/`). The provider redirects
 * here when a client has no stored consent; the page shows the account and the
 * capabilities the connection grants.
 */
export const MCP_OAUTH_CONSENT_PATH = '/es/auth/consent/';

/**
 * Arguments for {@link isAllowedMcpRedirectUri}. RO-RO.
 */
export interface IsAllowedMcpRedirectUriArgs {
    /** The `redirect_uri` of an authorization request. */
    readonly redirectUri: string;
}

/**
 * Whether a redirect URI belongs to a client the MCP server is meant for.
 *
 * Accepts the exact hosted-client callbacks in
 * {@link MCP_ALLOWED_REDIRECT_URIS}, ChatGPT's callback-ID form, Gemini's
 * Google redirects (`oauth-redirect[-sandbox|-test].googleusercontent.com`
 * under `/r/` or `/a/`), and plain
 * `http` loopback (`localhost` / `127.0.0.1`) on any port and path. Anything
 * with credentials or a fragment is rejected.
 *
 * @param args - The redirect URI to check
 * @returns `true` when the URI is on the allowlist
 *
 * @example
 * ```typescript
 * isAllowedMcpRedirectUri({ redirectUri: 'http://127.0.0.1:53682/callback' }); // true
 * isAllowedMcpRedirectUri({ redirectUri: 'https://evil.example/cb' }); // false
 * ```
 */
export function isAllowedMcpRedirectUri({ redirectUri }: IsAllowedMcpRedirectUriArgs): boolean {
    if ((MCP_ALLOWED_REDIRECT_URIS as readonly string[]).includes(redirectUri)) {
        return true;
    }
    if (CHATGPT_CALLBACK_ID_REDIRECT.test(redirectUri)) {
        return true;
    }
    if (GEMINI_GOOGLE_REDIRECT.test(redirectUri)) {
        return true;
    }

    let url: URL;
    try {
        url = new URL(redirectUri);
    } catch {
        return false;
    }
    return (
        url.protocol === 'http:' &&
        LOOPBACK_HOSTS.has(url.hostname) &&
        url.username === '' &&
        url.password === '' &&
        url.hash === '' &&
        !redirectUri.includes('#')
    );
}

/**
 * Better Auth paths disabled while the MCP authorization server is on.
 *
 * - `/token`: the `jwt()` plugin's own endpoint; the OAuth token endpoint is
 *   `/oauth2/token`.
 * - `/oauth2/create-client`, `/oauth2/update-client`, `/oauth2/delete-client`,
 *   `/oauth2/client/rotate-secret`, `/oauth2/client/rotate-keys`: the provider's
 *   client management for signed-in users. Any user could mint a confidential
 *   client (with a secret) bypassing the registration policy. Clients come in
 *   only through DCR (`/oauth2/register`) and CIMD; the account panel manages
 *   consents, not clients.
 *
 * Kept on purpose: `/oauth2/register`, `/oauth2/public-client` (consent page),
 * `/oauth2/get-client(s)` (read only), and the consent endpoints the consent
 * page and the connections panel use. The provider's `/admin/oauth2/*`
 * endpoints are server-only and not served over HTTP.
 */
export const MCP_DISABLED_AUTH_PATHS: readonly string[] = [
    '/token',
    '/oauth2/create-client',
    '/oauth2/update-client',
    '/oauth2/delete-client',
    '/oauth2/client/rotate-secret',
    '/oauth2/client/rotate-keys'
];

/** Path of Dynamic Client Registration. */
const REGISTER_PATH = '/oauth2/register';

/**
 * Better Auth plugin that applies the MCP redirect allowlist at Dynamic Client
 * Registration, which `oauthProvider`'s `validateRedirectUri` does not cover
 * ("Client registration is unchanged"). A request naming any redirect URI off
 * the allowlist ({@link isAllowedMcpRedirectUri}) is refused with the RFC 7591
 * error `invalid_redirect_uri` before anything is stored.
 *
 * CIMD has no equivalent pre-persist hook; its redirect URIs are checked at
 * `/oauth2/authorize` by `validateRedirectUri`.
 */
export const mcpRegistrationRedirectGuard: BetterAuthPlugin = {
    id: 'hospeda-mcp-registration-redirect-guard',
    hooks: {
        before: [
            {
                matcher: (context) => context.path === REGISTER_PATH,
                handler: createAuthMiddleware(async (ctx) => {
                    const body = ctx.body as
                        | { redirect_uris?: unknown; client_name?: unknown }
                        | undefined;
                    const uris = body?.redirect_uris;
                    if (!Array.isArray(uris)) {
                        return; // the provider answers its own validation error
                    }
                    const refused = uris.find(
                        (uri) =>
                            typeof uri !== 'string' ||
                            !isAllowedMcpRedirectUri({ redirectUri: uri })
                    );
                    if (refused !== undefined) {
                        logRefusedMcpRedirect({
                            stage: 'registration',
                            redirectUris: uris,
                            clientName: body?.client_name
                        });
                        throw new APIError('BAD_REQUEST', {
                            error: 'invalid_redirect_uri',
                            error_description:
                                'redirect_uris must be on the Hospeda MCP allowlist (Claude, ChatGPT, Gemini, Perplexity, Grok or loopback)'
                        });
                    }
                })
            }
        ]
    }
};

/**
 * Arguments for {@link buildMcpOAuthProviderOptions}. RO-RO.
 */
export interface BuildMcpOAuthProviderOptionsArgs {
    /** Canonical public MCP URL (`HOSPEDA_MCP_RESOURCE_URL`), the token audience. */
    readonly resourceUrl: string;
    /** Public web origin (`HOSPEDA_SITE_URL`), where login and consent live. */
    readonly siteUrl: string;
    /** The «real client» check behind the token-issuance gate (HOS-2562). */
    readonly isRealClientForUser: IsRealClientForUser;
}

/**
 * Builds the `oauthProvider()` options for the MCP authorization server.
 *
 * - `resources` holds only the MCP URL, so every access token is bound to it
 *   (`aud`). In Better Auth 1.7 `resources` replaces `validAudiences`.
 * - Dynamic Client Registration is the fallback to CIMD and is open
 *   (unauthenticated), because Claude registers before the user logs in.
 *   Dynamic clients are linked to no resource, hence
 *   `enforcePerClientResources: false` (otherwise `/oauth2/token` answers
 *   `invalid_target`).
 * - `clientRegistrationDefaultApplicationType: 'infer'` lets CLI clients that
 *   omit `application_type` register a loopback callback.
 * - `validateRedirectUri` narrows the provider's own matching: a URI must
 *   match the client's registration AND be on the MCP allowlist.
 * - `customAccessTokenClaims` adds no claim: it is the HOS-2562 issuance
 *   gate. It throws for a user who is not a real client. The provider runs it
 *   only when minting a JWT (a `resource` was bound at authorize or named on
 *   the token request), which covers the code exchange and the refresh of
 *   every MCP-audience token. An authorization that never names a resource
 *   gets an opaque token without running it; `/mcp` refuses that token (401).
 *   The authoritative gate is the per-request «real client» check in
 *   `mcpAuthMiddleware` (`middlewares/mcp-auth.ts`).
 *
 * @param args - Resource URL and web origin
 * @returns Options to pass to `oauthProvider()`
 */
export function buildMcpOAuthProviderOptions({
    resourceUrl,
    siteUrl,
    isRealClientForUser
}: BuildMcpOAuthProviderOptionsArgs): OAuthOptions<Scope[]> {
    const siteOrigin = siteUrl.replace(/\/+$/, '');

    return {
        loginPage: `${siteOrigin}${MCP_OAUTH_LOGIN_PATH}`,
        consentPage: `${siteOrigin}${MCP_OAUTH_CONSENT_PATH}`,
        scopes: [...MCP_OAUTH_SCOPES],
        grantTypes: [...MCP_OAUTH_GRANT_TYPES],
        resources: [resourceUrl],
        enforcePerClientResources: false,
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationRequirePKCE: true,
        clientRegistrationDefaultApplicationType: 'infer',
        validateRedirectUri: (redirectUri, _registeredUris, defaultResult) => {
            if (!defaultResult) {
                return false;
            }
            const allowed = isAllowedMcpRedirectUri({ redirectUri });
            if (!allowed) {
                logRefusedMcpRedirect({ stage: 'authorize', redirectUris: [redirectUri] });
            }
            return allowed;
        },
        customAccessTokenClaims: async ({ user }) => {
            await assertMcpRealClientForToken({ user, isRealClientForUser });
            return {};
        }
    };
}

/**
 * Arguments for {@link buildMcpOAuthConfig}. RO-RO.
 */
export interface BuildMcpOAuthConfigArgs {
    /** `HOSPEDA_MCP_ENABLED`. Anything but `true` means off. */
    readonly enabled: boolean | undefined;
    /** `HOSPEDA_MCP_RESOURCE_URL`. Required when `enabled` is `true`. */
    readonly resourceUrl: string | undefined;
    /** `HOSPEDA_SITE_URL`. */
    readonly siteUrl: string;
    /**
     * The «real client» check (HOS-2562). Defaults to `isUserRealClient`
     * (loaded lazily); tests replace it.
     */
    readonly isRealClientForUser?: IsRealClientForUser;
}

/**
 * Production «real client» check, imported on first use: `mcp-real-client`
 * pulls the actor builder and its permission caches, which read `@repo/db`
 * models at module load. Loading it lazily keeps this builder importable on
 * its own (and by tests that never authorize anybody).
 */
const isUserRealClientLazily: IsRealClientForUser = async (input) => {
    const { isUserRealClient } = await import('./mcp-real-client');
    return isUserRealClient(input);
};

/**
 * What `auth.ts` merges into its Better Auth options.
 */
export interface McpOAuthConfig {
    /** Whether the MCP authorization server is on. */
    readonly enabled: boolean;
    /** Plugins to append after the existing ones. Empty when off. */
    readonly plugins: readonly BetterAuthPlugin[];
    /** Better Auth paths to disable. Empty when off. */
    readonly disabledPaths: readonly string[];
    /** The `oauthProvider()` options in use, or `null` when off. */
    readonly oauthProviderOptions: OAuthOptions<Scope[]> | null;
}

/**
 * Builds the Better Auth additions for the MCP authorization server.
 *
 * With the flag off nothing is constructed: no plugin, no disabled path.
 * With it on, returns `jwt`, `oauthProvider` and `cimd` (in that order; `cimd`
 * extends the provider from its `init` hook), then the registration guard and
 * the real-client guard, and disables the JWT plugin's
 * `/token` endpoint, as the provider docs require.
 *
 * @param args - Flag, resource URL and web origin
 * @returns Plugins and disabled paths to merge into the Better Auth options
 * @throws Error if the flag is on and `resourceUrl` is missing (the env
 *   schema already refuses that combination; this keeps the builder safe on
 *   its own)
 *
 * @example
 * ```typescript
 * const mcpOAuth = buildMcpOAuthConfig({
 *     enabled: env.HOSPEDA_MCP_ENABLED,
 *     resourceUrl: env.HOSPEDA_MCP_RESOURCE_URL,
 *     siteUrl: env.HOSPEDA_SITE_URL
 * });
 * ```
 */
export function buildMcpOAuthConfig({
    enabled,
    resourceUrl,
    siteUrl,
    isRealClientForUser = isUserRealClientLazily
}: BuildMcpOAuthConfigArgs): McpOAuthConfig {
    if (enabled !== true) {
        return { enabled: false, plugins: [], disabledPaths: [], oauthProviderOptions: null };
    }
    if (!resourceUrl) {
        throw new Error('HOSPEDA_MCP_RESOURCE_URL is required when HOSPEDA_MCP_ENABLED is true');
    }

    const oauthProviderOptions = buildMcpOAuthProviderOptions({
        resourceUrl,
        siteUrl,
        isRealClientForUser
    });

    return {
        enabled: true,
        plugins: [
            jwt({ disableSettingJwtHeader: true }),
            oauthProvider(oauthProviderOptions),
            cimd({
                fetchClientMetadataResource: mcpCimdFetch,
                isMetadataDocumentUrlAllowed: (clientIdUrl) => isMcpCimdUrlAllowed(clientIdUrl),
                metadataProfile: 'mcp-2026-07-28'
            }),
            mcpRegistrationRedirectGuard,
            createMcpRealClientGuard({ isRealClientForUser })
        ],
        disabledPaths: [...MCP_DISABLED_AUTH_PATHS],
        oauthProviderOptions
    };
}
