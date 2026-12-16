import { PermissionEnum, PublicationStatusEnum, type VerticalEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { protectedProposeVenueMenuTranslationRoute } from '../../../../src/routes/venue/protected/proposeMenuTranslation';
import type { AppBindings } from '../../../../src/types';
import { createGuestActor } from '../../../../src/utils/actor';

const OWNER = '11111111-1111-4111-8111-111111111111';
const VENUE = '22222222-2222-4222-8222-222222222222';
const FOREIGN = '33333333-3333-4333-8333-333333333333';
const MISSING = '44444444-4444-4444-8444-444444444444';
const OPERATION = '55555555-5555-4555-8555-555555555555';
const mocks = vi.hoisted(() => ({
    admit: vi.fn<typeof import('@repo/db').admitVenueMenuTranslationBatch>(),
    release: vi.fn(),
    loadFacts: vi.fn(),
    count: vi.fn(),
    usage: vi.fn(),
    meter: vi.fn(),
    translate: vi.fn(),
    persist: vi.fn(),
    replace: vi.fn()
}));
let planKeys: string[];

vi.mock('@repo/db', async (original) => ({
    ...(await original<typeof import('@repo/db')>()),
    admitVenueMenuTranslationBatch: mocks.admit,
    releaseVenueMenuTranslationBatch: mocks.release
}));
vi.mock('@repo/service-core', async (original) => ({
    ...(await original<typeof import('@repo/service-core')>()),
    replaceVenueMenu: mocks.replace
}));
vi.mock('@repo/ai-core', async (original) => ({
    ...(await original<typeof import('@repo/ai-core')>()),
    getMonthlyCallCount: mocks.count,
    recordAiUsage: mocks.usage
}));
vi.mock('../../../../src/utils/ai-usage-metering', () => ({ meterAiUsage: mocks.meter }));
vi.mock('../../../../src/services/ai-translate.service', () => ({
    translateEntity: mocks.translate,
    persistTranslations: mocks.persist
}));
vi.mock('../../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        loadFacts: mocks.loadFacts,
        billing: { coverage: async () => ({ covered: false, sources: [{ type: 'BASE' }] }) },
        effectiveSet: async ({ userId, vertical }: { userId: string; vertical: VerticalEnum }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: [
                    ...planKeys.map((key) => ({ key, value: 1, strategy: 'MAX' as const })),
                    { key: 'max_ai_translate_per_month', value: 1, strategy: 'MAX' }
                ]
            })
    })
}));

const rows = [{ kind: 'dish', name: 'Merluza', description: 'A la plancha' }];

function propose({
    id = VENUE,
    body = { rows },
    signedIn = true,
    permissions = [PermissionEnum.VENUE_EDIT_OWN]
}: {
    readonly id?: string;
    readonly body?: unknown;
    readonly signedIn?: boolean;
    readonly permissions?: PermissionEnum[];
} = {}) {
    const app = new Hono<AppBindings>();
    app.use((ctx, next) => {
        ctx.set(
            'actor',
            signedIn
                ? ({ ...createGuestActor(), id: OWNER, roles: [], permissions } as Actor)
                : createGuestActor()
        );
        return next();
    });
    app.route('/', protectedProposeVenueMenuTranslationRoute);
    return app.request(`/${id}/menu/translations/ai`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
    });
}

beforeEach(() => {
    vi.clearAllMocks();
    planKeys = ['edit_venue_info', 'manage_venue_menu', 'multilingual_venue_menu', 'ai_translate'];
    mocks.count.mockResolvedValue(0);
    mocks.admit.mockImplementation(async ({ checkQuota }) => {
        await checkQuota({ tx: {} as import('@repo/db').DrizzleClient, now: new Date() });
        return { outcome: 'admitted' };
    });
    mocks.loadFacts.mockImplementation(async ({ listingId }: { listingId: string }) => {
        if (listingId === MISSING) return { facts: null, ownerId: null };
        const ownerId = listingId === FOREIGN ? FOREIGN : OWNER;
        return {
            ownerId,
            facts: {
                ownerId,
                publicationStatus: PublicationStatusEnum.PUBLISHED,
                businessLines: ['food']
            }
        };
    });
});

describe('POST /venues/:id/menu/translations/ai', () => {
    it('returns draft proposals and meters success without invoking either writer', async () => {
        mocks.translate.mockResolvedValue({
            provider: 'test',
            model: 'test',
            promptTokens: 20,
            completionTokens: 10,
            translations: [
                ['menu.name.0', 'en', 'Hake'],
                ['menu.name.0', 'pt', 'Merluza'],
                ['menu.description.0', 'en', 'Griddled'],
                ['menu.description.0', 'pt', 'Na chapa'],
                ['menu.name.1', 'en', 'Artisan bread'],
                ['menu.name.1', 'pt', 'Pães artesanais'],
                ['menu.description.1', 'en', 'To share'],
                ['menu.description.1', 'pt', 'Para compartilhar']
            ].map(([fieldType, locale, translatedText]) => ({
                fieldType,
                locale,
                translatedText,
                success: true
            }))
        });

        const res = await propose({
            body: {
                operationId: OPERATION,
                rows: [
                    ...rows,
                    { kind: 'section', name: 'Panificados', description: 'Para compartir' }
                ]
            }
        });

        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({
            data: {
                rows: [
                    {
                        nameI18n: { es: 'Merluza', en: 'Hake', pt: 'Merluza' },
                        descriptionI18n: { es: 'A la plancha', en: 'Griddled', pt: 'Na chapa' }
                    },
                    {
                        nameI18n: { es: 'Panificados', en: 'Artisan bread', pt: 'Pães artesanais' },
                        descriptionI18n: {
                            es: 'Para compartir',
                            en: 'To share',
                            pt: 'Para compartilhar'
                        }
                    }
                ]
            }
        });
        expect(mocks.translate).toHaveBeenCalledOnce();
        expect(mocks.admit).toHaveBeenCalledWith(
            expect.objectContaining({
                ownerId: OWNER,
                venueId: VENUE,
                operationId: OPERATION,
                rows: 2
            })
        );
        expect(mocks.meter).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                userId: OWNER,
                feature: 'translate',
                status: 'success',
                countsTowardQuota: false,
                promptTokens: 20,
                completionTokens: 10
            })
        );
        expect(mocks.persist).not.toHaveBeenCalled();
        expect(mocks.replace).not.toHaveBeenCalled();
        expect(mocks.release).not.toHaveBeenCalled();
    });

    it('orders authentication, permission and validation before lookup', async () => {
        expect((await propose({ signedIn: false, id: 'invalid', body: {} })).status).toBe(401);
        expect((await propose({ permissions: [], id: 'invalid', body: {} })).status).toBe(403);
        expect((await propose({ id: 'invalid', body: {} })).status).toBe(400);
        expect((await propose({ body: { rows: [] } })).status).toBe(400);
        expect((await propose({ body: { operationId: 'not-uuid', rows } })).status).toBe(400);
        expect(mocks.loadFacts).not.toHaveBeenCalled();
    });

    it('answers identically for foreign and missing venues before applying the plan gate', async () => {
        planKeys = [];
        vi.useFakeTimers({ toFake: ['Date'] });
        try {
            const foreign = await propose({
                id: FOREIGN,
                permissions: Object.values(PermissionEnum)
            });
            const missing = await propose({ id: MISSING });
            expect(foreign.status).toBe(404);
            expect(missing.status).toBe(404);
            expect(await foreign.json()).toEqual(await missing.json());
        } finally {
            vi.useRealTimers();
        }
        expect(mocks.count).not.toHaveBeenCalled();
        expect(mocks.translate).not.toHaveBeenCalled();
    });

    it('refuses the owner without the same menu translation capability as PUT', async () => {
        planKeys = planKeys.filter((key) => key !== 'multilingual_venue_menu');

        const res = await propose();

        expect(res.status).toBe(403);
        expect(await res.json()).toMatchObject({
            error: {
                code: 'ENTITLEMENT_REQUIRED',
                details: { entitlementKey: 'multilingual_venue_menu' }
            }
        });
        expect(mocks.count).not.toHaveBeenCalled();
        expect(mocks.translate).not.toHaveBeenCalled();
    });

    it('refuses an owner whose plan lacks ai_translate before calling the provider', async () => {
        planKeys = planKeys.filter((key) => key !== 'ai_translate');

        const res = await propose();

        expect(res.status).toBe(403);
        expect(await res.json()).toMatchObject({
            error: { code: 'ENTITLEMENT_REQUIRED' }
        });
        expect(mocks.translate).not.toHaveBeenCalled();
        expect(mocks.meter).not.toHaveBeenCalled();
    });

    it('refuses exhausted listing translation quota before calling the provider', async () => {
        mocks.count.mockResolvedValue(1);

        const res = await propose();

        expect(res.status).toBe(403);
        expect(await res.json()).toMatchObject({
            error: {
                code: 'LIMIT_REACHED',
                message: 'Limit reached',
                details: { limitKey: 'max_ai_translate_per_month' }
            }
        });
        expect(mocks.translate).not.toHaveBeenCalled();
    });

    it.each([
        { outcome: 'expired', status: 409, code: 'ALREADY_EXISTS' },
        { outcome: 'row-limit', status: 400, code: 'VALIDATION_ERROR' }
    ] as const)('maps $outcome to $status without provider work', async ({
        outcome,
        status,
        code
    }) => {
        mocks.admit.mockResolvedValue({ outcome });

        const res = await propose({ body: { operationId: OPERATION, rows } });

        expect(res.status).toBe(status);
        expect(await res.json()).toMatchObject({ error: { code } });
        expect(mocks.translate).not.toHaveBeenCalled();
    });

    it('releases the reserved unit when the AI is unavailable and nothing was spent', async () => {
        mocks.translate.mockResolvedValue(null);

        const res = await propose({ body: { operationId: OPERATION, rows } });

        expect(res.status).toBe(503);
        expect(mocks.release).toHaveBeenCalledWith({
            ownerId: OWNER,
            venueId: VENUE,
            operationId: OPERATION,
            rows: rows.length
        });
    });

    it('keeps the unit and records the spend when a paid response is rejected', async () => {
        mocks.translate.mockResolvedValue({
            provider: 'test',
            model: 'test',
            promptTokens: 0,
            completionTokens: 0,
            failedSpend: {
                provider: 'test',
                model: 'test',
                promptTokens: 30,
                completionTokens: 12
            },
            translations: [
                { fieldType: 'menu.name.0', locale: 'en', translatedText: '', success: false }
            ]
        });

        const res = await propose({ body: { operationId: OPERATION, rows } });

        expect(res.status).toBeGreaterThanOrEqual(400);
        expect(mocks.meter).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                status: 'error',
                countsTowardQuota: false,
                promptTokens: 30,
                completionTokens: 12
            })
        );
        expect(mocks.release).not.toHaveBeenCalled();
    });
});
