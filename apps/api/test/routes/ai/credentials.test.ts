/**
 * Tests for admin AI credentials routes (SPEC-173 T-026; sync-models: HOS-94 T-009).
 *
 * Uses the handler-capture-via-mock pattern (matches list.test.ts in app-logs):
 * - Mock `createAdminRoute` / `createAdminListRoute` to capture handlers by path.
 * - Mock `getActorFromContext` as SUPER_ADMIN.
 * - Mock the credential vault service functions and `syncAiProviderModels`.
 * - Assert service is called with the right args; response never contains secrets.
 * - Non-admin actor → the route factory enforces the permission guard (tested via
 *   the route-factory mock asserting `requiredPermissions` config, same pattern as
 *   `apps/api/test/routes/ai/usage.test.ts`).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Type helpers
// ---------------------------------------------------------------------------

type CapturedHandler = (
    ctx: unknown,
    params?: Record<string, unknown>,
    body?: Record<string, unknown>,
    query?: Record<string, unknown>
) => Promise<unknown>;

// ---------------------------------------------------------------------------
// Hoisted mocks
// ---------------------------------------------------------------------------

const { capturedAdminHandlers } = vi.hoisted(() => ({
    capturedAdminHandlers: new Map<string, CapturedHandler>()
}));

const { capturedPatchHandlers } = vi.hoisted(() => ({
    capturedPatchHandlers: new Map<string, CapturedHandler>()
}));

const { capturedListHandlers } = vi.hoisted(() => ({
    capturedListHandlers: new Map<string, CapturedHandler>()
}));

// Capture `requiredPermissions` config to verify permission guard wiring
// (mirrors apps/api/test/routes/ai/usage.test.ts).
const { capturedPermissions } = vi.hoisted(() => ({
    capturedPermissions: new Map<string, string[]>()
}));

const {
    mockListCredentials,
    mockCreateCredential,
    mockRotateCredential,
    mockDeleteCredential,
    mockUpdateCredential,
    mockSyncAiProviderModels,
    mockSyncPreflight
} = vi.hoisted(() => ({
    mockListCredentials: vi.fn(),
    mockCreateCredential: vi.fn(),
    mockRotateCredential: vi.fn(),
    mockDeleteCredential: vi.fn(),
    mockUpdateCredential: vi.fn(),
    mockSyncAiProviderModels: vi.fn(),
    mockSyncPreflight: vi.fn()
}));

const { mockActor } = vi.hoisted(() => ({
    mockActor: {
        id: '11111111-1111-4111-8111-111111111111',
        roles: ['SUPER_ADMIN'],
        permissions: ['ai.settings.manage']
    }
}));

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------

vi.mock('../../../src/utils/route-factory', () => ({
    createAdminRoute: vi.fn(
        (config: {
            method: string;
            path: string;
            handler: CapturedHandler;
            requiredPermissions?: string[];
        }) => {
            capturedAdminHandlers.set(config.path, config.handler);
            if (config.method === 'patch') capturedPatchHandlers.set(config.path, config.handler);
            if (config.requiredPermissions) {
                capturedPermissions.set(config.path, config.requiredPermissions);
            }
            return config.handler;
        }
    ),
    createAdminListRoute: vi.fn((config: { path: string; handler: CapturedHandler }) => {
        capturedListHandlers.set(config.path, config.handler);
        return config.handler;
    })
}));

vi.mock('../../../src/utils/actor', () => ({
    getActorFromContext: () => mockActor
}));

vi.mock('../../../src/utils/create-app', () => ({
    createRouter: () => ({
        route: vi.fn()
    })
}));

vi.mock('../../../src/middlewares/rate-limit', () => ({
    getClientIp: () => '127.0.0.1'
}));

vi.mock('../../../src/services/ai-credential-vault.service', () => ({
    listAiProviderCredentials: mockListCredentials,
    createAiProviderCredential: mockCreateCredential,
    rotateAiProviderCredential: mockRotateCredential,
    deleteAiProviderCredential: mockDeleteCredential,
    updateCredentialMetadata: mockUpdateCredential
}));

vi.mock('../../../src/services/ai-sync-models.service', () => ({
    syncAiProviderModels: mockSyncAiProviderModels,
    syncAiProviderModelsPreflight: mockSyncPreflight
}));

// DNS is not asked: an "internal" name stands for one that resolves to the inside.
vi.mock('@repo/utils/safe-fetch', () => ({
    checkExternalUrl: async ({ url }: { url: string }) =>
        url.startsWith('https://') && !url.includes('internal')
            ? { ok: true }
            : { ok: false, reason: 'PRIVATE_ADDRESS' }
}));

vi.mock('@repo/service-core', () => ({
    ServiceError: class ServiceError extends Error {
        constructor(
            public readonly code: string,
            message: string,
            public readonly details?: unknown,
            public readonly reason?: string
        ) {
            super(message);
            this.name = 'ServiceError';
        }
    }
}));

// Importing the module runs createAdminRoute/createAdminListRoute and captures handlers.
await import('../../../src/routes/ai/credentials/index');

const fakeCtx = {} as unknown;

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const MASKED_CREDENTIAL = {
    id: 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',
    providerId: 'openai',
    label: 'Production key',
    metadata: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('admin AI credentials routes (SPEC-173 T-026)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    // ---- List ---------------------------------------------------------------

    describe('GET / (list)', () => {
        it('registers the list route', () => {
            expect(capturedListHandlers.has('/')).toBe(true);
        });

        it('returns paginated masked items with no secret fields', async () => {
            mockListCredentials.mockResolvedValue({
                data: { items: [MASKED_CREDENTIAL], total: 1 }
            });

            const handler = capturedListHandlers.get('/') as CapturedHandler;
            const res = (await handler(fakeCtx, undefined, undefined, undefined)) as {
                items: (typeof MASKED_CREDENTIAL)[];
                pagination: unknown;
            };

            expect(res.items).toHaveLength(1);
            const item = res.items[0];
            expect(item).toBeDefined();
            if (item) {
                // Verify masked fields are present
                expect(item.id).toBe(MASKED_CREDENTIAL.id);
                expect(item.providerId).toBe('openai');
                // CRITICAL: secret fields must never appear
                expect('ciphertext' in item).toBe(false);
                expect('iv' in item).toBe(false);
                expect('authTag' in item).toBe(false);
                expect('plaintextKey' in item).toBe(false);
            }
        });

        it('passes includeDeleted=true to the service when query param is set', async () => {
            mockListCredentials.mockResolvedValue({ data: { items: [], total: 0 } });

            const handler = capturedListHandlers.get('/') as CapturedHandler;
            await handler(fakeCtx, undefined, undefined, { includeDeleted: 'true' });

            expect(mockListCredentials).toHaveBeenCalledWith({ includeDeleted: true });
        });

        it('throws when the service returns an error', async () => {
            mockListCredentials.mockResolvedValue({
                error: { code: 'INTERNAL_ERROR', message: 'db down' }
            });

            const handler = capturedListHandlers.get('/') as CapturedHandler;
            await expect(handler(fakeCtx, undefined, undefined, undefined)).rejects.toThrow(
                'db down'
            );
        });
    });

    // ---- Create -------------------------------------------------------------

    describe('POST / (create)', () => {
        it('registers the create route', () => {
            expect(capturedAdminHandlers.has('/')).toBe(true);
        });

        it('calls service with actor + ipAddress and returns {id, providerId}', async () => {
            const expectedResult = { id: MASKED_CREDENTIAL.id, providerId: 'openai' };
            mockCreateCredential.mockResolvedValue({ data: expectedResult });

            const handler = capturedAdminHandlers.get('/') as CapturedHandler;
            const res = (await handler(fakeCtx, undefined, {
                providerId: 'openai',
                plaintextKey: 'sk-secret'
            })) as { id: string; providerId: string };

            expect(mockCreateCredential).toHaveBeenCalledWith(
                expect.objectContaining({
                    actor: mockActor,
                    ipAddress: '127.0.0.1',
                    providerId: 'openai',
                    plaintextKey: 'sk-secret'
                })
            );

            // Response must not contain plaintext
            expect(res.id).toBe(MASKED_CREDENTIAL.id);
            expect(res.providerId).toBe('openai');
            expect('plaintextKey' in res).toBe(false);
            expect('ciphertext' in res).toBe(false);
        });

        it('throws when the service returns an error', async () => {
            mockCreateCredential.mockResolvedValue({
                error: { code: 'VALIDATION_ERROR', message: 'already exists' }
            });

            const handler = capturedAdminHandlers.get('/') as CapturedHandler;
            await expect(
                handler(fakeCtx, undefined, { providerId: 'openai', plaintextKey: 'sk-x' })
            ).rejects.toThrow('already exists');
        });
    });

    // ---- Rotate -------------------------------------------------------------

    describe('POST /{providerId}/rotate', () => {
        it('registers the rotate route', () => {
            expect(capturedAdminHandlers.has('/{providerId}/rotate')).toBe(true);
        });

        it('calls rotateAiProviderCredential with the correct args', async () => {
            mockRotateCredential.mockResolvedValue({
                data: { id: 'new-id', providerId: 'openai' }
            });

            const handler = capturedAdminHandlers.get('/{providerId}/rotate') as CapturedHandler;
            const res = (await handler(
                fakeCtx,
                { providerId: 'openai' },
                { newPlaintextKey: 'sk-new' }
            )) as { id: string; providerId: string };

            expect(mockRotateCredential).toHaveBeenCalledWith(
                expect.objectContaining({
                    actor: mockActor,
                    providerId: 'openai',
                    newPlaintextKey: 'sk-new'
                })
            );
            expect(res.id).toBe('new-id');
            expect('newPlaintextKey' in res).toBe(false);
        });
    });

    // ---- Sync models (HOS-94 T-009) -----------------------------------------

    describe('POST /{providerId}/sync-models', () => {
        it('registers the sync-models route', () => {
            expect(capturedAdminHandlers.has('/{providerId}/sync-models')).toBe(true);
        });

        it('requires AI_SETTINGS_MANAGE permission', () => {
            expect(capturedPermissions.get('/{providerId}/sync-models')).toContain(
                'ai.settings.manage'
            );
        });

        it('calls syncAiProviderModels with the providerId and returns the result', async () => {
            const expectedResult = {
                providerId: 'openai',
                models: [
                    { id: 'gpt-4o', source: 'both' },
                    { id: 'gpt-5-preview', source: 'detected' }
                ],
                fetchedAt: '2026-07-05T00:00:00.000Z'
            };
            mockSyncAiProviderModels.mockResolvedValue({ data: expectedResult });

            const handler = capturedAdminHandlers.get(
                '/{providerId}/sync-models'
            ) as CapturedHandler;
            const res = await handler(fakeCtx, { providerId: 'openai' });

            expect(mockSyncAiProviderModels).toHaveBeenCalledWith({ providerId: 'openai' });
            expect(res).toEqual(expectedResult);
        });

        it('throws when the service returns an error (e.g. bad key)', async () => {
            mockSyncAiProviderModels.mockResolvedValue({
                error: {
                    code: 'CONFIGURATION_ERROR',
                    message: 'Provider rejected the stored credential'
                }
            });

            const handler = capturedAdminHandlers.get(
                '/{providerId}/sync-models'
            ) as CapturedHandler;
            await expect(handler(fakeCtx, { providerId: 'openai' })).rejects.toThrow(
                'Provider rejected the stored credential'
            );
        });
    });

    // ---- Delete -------------------------------------------------------------

    describe('DELETE /{providerId}', () => {
        it('registers the delete route', () => {
            expect(capturedAdminHandlers.has('/{providerId}')).toBe(true);
        });

        it('calls deleteAiProviderCredential and returns {providerId}', async () => {
            mockDeleteCredential.mockResolvedValue({ data: { providerId: 'openai' } });

            const handler = capturedAdminHandlers.get('/{providerId}') as CapturedHandler;
            const res = (await handler(fakeCtx, { providerId: 'openai' })) as {
                providerId: string;
            };

            expect(mockDeleteCredential).toHaveBeenCalledWith(
                expect.objectContaining({
                    actor: mockActor,
                    providerId: 'openai'
                })
            );
            expect(res.providerId).toBe('openai');
        });
    });

    // ---- Address of the provider (HOS-4435) ---------------------------------

    describe('the address of the provider (HOS-4435)', () => {
        const KEY = 'sk-invented-not-a-real-key';
        const REFUSED_URLS = ['http://ai.example.com/v1', 'https://internal.example.com/v1'];
        const refusal = {
            code: 'VALIDATION_ERROR',
            message: 'The provider address must be a public HTTPS address',
            details: { field: 'metadata.baseURL', reason: 'AI_PROVIDER_URL_NOT_ALLOWED' },
            reason: 'AI_PROVIDER_URL_NOT_ALLOWED'
        };

        it.each(REFUSED_URLS)('refuses to preview the models of %s without asking', async (url) => {
            const handler = capturedAdminHandlers.get('/sync-models/preview') as CapturedHandler;

            const error = await handler(fakeCtx, undefined, {
                providerId: 'custom',
                plaintextKey: KEY,
                baseURL: url
            }).catch((caught: unknown) => caught);

            expect(error).toMatchObject(refusal);
            expect(JSON.stringify(error)).not.toContain(KEY);
            expect(mockSyncPreflight).not.toHaveBeenCalled();
        });

        it('previews the models of a public address', async () => {
            const models = { providerId: 'custom', models: [] };
            mockSyncPreflight.mockResolvedValue({ data: models });
            const handler = capturedAdminHandlers.get('/sync-models/preview') as CapturedHandler;

            const answer = await handler(fakeCtx, undefined, {
                providerId: 'custom',
                plaintextKey: KEY,
                baseURL: 'https://ai.example.com/v1'
            });

            expect(answer).toEqual(models);
        });

        it.each([
            ['creation', '/', mockCreateCredential, undefined],
            ['edition', '/{providerId}', mockUpdateCredential, { providerId: 'custom' }]
        ])('keeps the reason and the field on %s', async (_label, path, service, params) => {
            service.mockResolvedValue({ error: refusal });
            // PATCH and DELETE share a path, and the map by path keeps the last one.
            const handler = (path === '/' ? capturedAdminHandlers : capturedPatchHandlers).get(
                path
            ) as CapturedHandler;

            const error = await handler(fakeCtx, params, {
                ...(params ? {} : { providerId: 'custom' }),
                plaintextKey: KEY,
                metadata: { baseURL: 'https://internal.example.com/v1' }
            }).catch((caught: unknown) => caught);

            expect(error).toMatchObject(refusal);
        });
    });
});
