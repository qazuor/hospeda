/**
 * HOS-2184 regression: a sandbox (demo) account must be able to CONNECT an
 * assistant, end to end, over a real Better Auth instance served by the real
 * `initApp()`.
 *
 * Found in production on 2026-12-03: accepting on the consent page answered
 * 403. `POST /api/auth/oauth2/consent` is allowlisted, but the provider then
 * resumes the authorization by calling its own `/oauth2/authorize` endpoint
 * INTERNALLY, with the incoming POST request still attached. The Better Auth
 * sandbox hook runs on that internal call too, saw `POST /oauth2/authorize`
 * outside the allowlist, and refused it. The consent page renders every 403
 * as «not a business account», which hid the cause.
 *
 * Both sandbox layers are live here: the HTTP guard (the mocked actor carries
 * `isSandboxAccount: true`) and the Better Auth hook (the flag read answers
 * `true`).
 */

import type { Actor } from '@repo/service-core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const { subject } = vi.hoisted(() => ({
    subject: { userId: '', isSandbox: true }
}));

vi.mock('better-auth/adapters/drizzle', async () => {
    const { createMemoryDrizzleAdapter } = await import('../helpers/mcp-real-auth');
    return { drizzleAdapter: createMemoryDrizzleAdapter };
});
vi.mock('../../src/lib/auth-mcp-oauth-schema', () => ({ getMcpOAuthAdapterSchema: () => ({}) }));
vi.mock('../../src/lib/auth-deleted-user-guard', async () => {
    const { deletedUserGuardMock } = await import('../helpers/mcp-real-auth');
    return deletedUserGuardMock;
});
vi.mock('../../src/lib/auth-signup-baseline-role', async () => {
    const { baselineRoleMock } = await import('../helpers/mcp-real-auth');
    return baselineRoleMock;
});
vi.mock('@repo/db', async () => {
    const { createRealAuthDbMock } = await import('../helpers/mcp-real-auth');
    return createRealAuthDbMock();
});
vi.mock('../../src/middlewares/actor', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../src/middlewares/actor')>()),
    buildActorForUser: vi.fn(
        async () =>
            ({
                id: subject.userId,
                roles: ['USER', 'HOST'],
                permissions: ['accommodation.create'],
                emailVerified: true,
                isSandboxAccount: subject.isSandbox
            }) as unknown as Actor
    )
}));
vi.mock('../../src/utils/business-ownership', () => ({
    probeBusinessOwnership: vi.fn(async () => ({ ownsHostTradeListing: false, ownsPartner: false }))
}));
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    getUserRoles: vi.fn(async () => ['USER', 'HOST'])
}));
vi.mock('../../src/lib/sandbox-account', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../src/lib/sandbox-account')>()),
    resolveSandboxAccountFlag: async () => subject.isSandbox,
    readSandboxAccountFlag: async () => subject.isSandbox
}));

import { initApp } from '../../src/app';
import { getAuth, resetAuth } from '../../src/lib/auth';
import { env, validateApiEnv } from '../../src/utils/env';
import {
    authMemoryStore,
    createPkcePair,
    dbLiveUser,
    resetAuthMemoryStore,
    toCookieHeader
} from '../helpers/mcp-real-auth';

const API = 'http://localhost:3001';
const RESOURCE = `${API}/mcp`;
const ISSUER = `${API}/api/auth`;
const REDIRECT_URI = 'http://127.0.0.1:5556/callback';
const EMAIL = 'demo.host@example.com';
const PASSWORD = ['Password', '123!'].join('');

const state = { cookie: '', clientId: '' };

const postJson = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    initApp().request(`${API}${path}`, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            'user-agent': 'vitest',
            origin: API,
            ...headers
        },
        body: JSON.stringify(body)
    });

/** Runs authorize up to the consent page and returns the signed `oauth_query`. */
async function reachConsentPage(challenge: string): Promise<string> {
    const query = new URLSearchParams({
        response_type: 'code',
        client_id: state.clientId,
        redirect_uri: REDIRECT_URI,
        scope: 'openid offline_access',
        state: 'state-1',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        resource: RESOURCE
    });
    const res = await initApp().request(`${ISSUER}/oauth2/authorize?${query}`, {
        headers: { cookie: state.cookie, 'user-agent': 'vitest' }
    });
    expect(res.status, await res.clone().text()).toBe(302);
    const location = new URL(res.headers.get('location') as string);
    expect(`${location.origin}${location.pathname}`).toBe(
        `${env.HOSPEDA_SITE_URL}/es/auth/consent/`
    );
    return location.search.slice(1);
}

describe('Sandbox account connects an assistant (HOS-2184 regression)', () => {
    const original = {
        enabled: undefined as boolean | undefined,
        resourceUrl: undefined as string | undefined,
        disableAuth: undefined as boolean | undefined,
        allowMockActor: undefined as boolean | undefined
    };

    beforeAll(async () => {
        validateApiEnv();
        original.enabled = env.HOSPEDA_MCP_ENABLED;
        original.resourceUrl = env.HOSPEDA_MCP_RESOURCE_URL;
        original.disableAuth = env.HOSPEDA_DISABLE_AUTH;
        original.allowMockActor = env.HOSPEDA_ALLOW_MOCK_ACTOR;
        env.HOSPEDA_MCP_ENABLED = true;
        env.HOSPEDA_MCP_RESOURCE_URL = RESOURCE;
        env.HOSPEDA_DISABLE_AUTH = false;
        env.HOSPEDA_ALLOW_MOCK_ACTOR = false;
        resetAuth();
        resetAuthMemoryStore();
        await getAuth().$context;

        // Sign-up and sign-in happen before the account is flagged, as in production.
        subject.isSandbox = false;
        const signUp = await postJson('/api/auth/sign-up/email', {
            email: EMAIL,
            password: PASSWORD,
            name: 'Demo Host'
        });
        expect(signUp.status, await signUp.clone().text()).toBe(200);
        const user = (authMemoryStore.user as Record<string, unknown>[])[0] as Record<
            string,
            unknown
        >;
        user.emailVerified = true;
        subject.userId = user.id as string;
        dbLiveUser.current = {
            id: subject.userId,
            name: 'Demo Host',
            email: EMAIL,
            image: null,
            emailVerified: true,
            mustChangePassword: false,
            deletedAt: null,
            banned: false,
            banExpires: null
        };
        const signIn = await postJson('/api/auth/sign-in/email', {
            email: EMAIL,
            password: PASSWORD
        });
        expect(signIn.status).toBe(200);
        state.cookie = toCookieHeader(signIn);

        const register = await postJson('/api/auth/oauth2/register', {
            client_name: 'ChatGPT',
            redirect_uris: [REDIRECT_URI],
            token_endpoint_auth_method: 'none',
            grant_types: ['authorization_code', 'refresh_token'],
            response_types: ['code'],
            scope: 'openid offline_access'
        });
        expect(register.status).toBe(201);
        state.clientId = ((await register.json()) as { client_id: string }).client_id;
        subject.isSandbox = true;
    });

    afterAll(() => {
        env.HOSPEDA_MCP_ENABLED = original.enabled as boolean;
        env.HOSPEDA_MCP_RESOURCE_URL = original.resourceUrl;
        env.HOSPEDA_DISABLE_AUTH = original.disableAuth as boolean;
        env.HOSPEDA_ALLOW_MOCK_ACTOR = original.allowMockActor as boolean;
        dbLiveUser.current = null;
        resetAuth();
    });

    it('accepts the consent and returns a code to the assistant', async () => {
        // Arrange
        const { challenge } = createPkcePair();
        const oauthQuery = await reachConsentPage(challenge);

        // Act
        const consent = await postJson(
            '/api/auth/oauth2/consent',
            { accept: true, oauth_query: oauthQuery },
            { cookie: state.cookie }
        );

        // Assert
        expect(consent.status, await consent.clone().text()).toBe(200);
        const callback = new URL(((await consent.json()) as { url: string }).url);
        expect(`${callback.origin}${callback.pathname}`).toBe(REDIRECT_URI);
        expect(callback.searchParams.get('code')).toBeTruthy();
    });

    it('still refuses an account mutation for the same sandbox session', async () => {
        // Act
        const res = await postJson(
            '/api/auth/update-user',
            { name: 'Renamed by reviewer' },
            { cookie: state.cookie }
        );

        // Assert
        expect(res.status).toBe(403);
    });
});
