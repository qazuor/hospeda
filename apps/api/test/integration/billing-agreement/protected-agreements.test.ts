/**
 * HOS-3363 (A3.26: AC-3.2, AC-3.4, AC-3.6, AC-3.8, AC-3.11, AC-3.19): the protected tier lists
 * the account's agreements and authorizes one, with the error contract of each refusal.
 */
import {
    agreements,
    agreementVersions,
    eq,
    getDb,
    platformSettings,
    providerLinks,
    subscriptions
} from '@repo/db';
import { PaymentProviderError } from '@repo/payments';
import { FakePaymentProvider } from '@repo/payments/fake';
import {
    AgreementAuthorizeResponseSchema,
    AgreementsMineResponseSchema,
    PermissionEnum
} from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAgreement } from '../../../../../packages/service-core/test/integration/services/agreement-fixtures';
import {
    capAt,
    offered,
    ordinary
} from '../../../../../packages/service-core/test/integration/services/support/agreement-dry-run-fixtures';
import { initApp } from '../../../src/app';
import { resetRateLimitStore } from '../../../src/middlewares/rate-limit';
import { injectClock, systemClock } from '../../../src/utils/clock';
import { validateApiEnv } from '../../../src/utils/env';
import { injectPaymentProvider } from '../../../src/utils/payment-provider';
import { testDb } from '../../e2e/setup/test-database';

const BASE = '/api/v1/protected/billing/agreements';
const EMAIL = 'Declared@example.test';
const now = new Date('2026-12-26T12:00:00Z');
const clock = { now: () => new Date(now) };
let app: ReturnType<typeof initApp>;
let provider: FakePaymentProvider;

beforeAll(async () => {
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
    await testDb.setup();
    validateApiEnv();
    app = initApp();
    injectClock({ clock });
});
beforeEach(() => {
    resetRateLimitStore();
    provider = new FakePaymentProvider({ clock, idNamespace: crypto.randomUUID() });
    injectPaymentProvider({ provider });
});
afterEach(async () => {
    vi.restoreAllMocks();
    await getDb()
        .delete(platformSettings)
        .where(eq(platformSettings.key, 'billing.agreementDefaults'));
});
afterAll(async () => {
    injectClock({ clock: systemClock });
    vi.unstubAllEnvs();
    await testDb.teardown();
});

async function call(input: {
    readonly path: string;
    readonly userId?: string;
    readonly body?: unknown;
    readonly permissions?: readonly PermissionEnum[];
}) {
    const response = await app.request(`${BASE}${input.path}`, {
        method: input.body === undefined ? 'GET' : 'POST',
        headers: {
            'content-type': 'application/json',
            'user-agent': 'vitest',
            ...(input.userId
                ? {
                      'x-mock-actor-id': input.userId,
                      'x-mock-actor-role': 'USER',
                      'x-mock-actor-permissions': JSON.stringify(
                          input.permissions ?? [PermissionEnum.BILLING_VIEW_OWN]
                      )
                  }
                : {})
        },
        ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) })
    });
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    const json = await response.json();
    return { status: response.status, data: json.data, error: json.error, response };
}

async function fixture(options: Parameters<typeof offered>[1] = {}) {
    const offer = await getDb().transaction((tx) => offered(tx, options));
    const authorize = (
        body: object = { versionId: offer.versionId, payerEmail: EMAIL },
        userId: string = offer.userId,
        agreementId: string = offer.agreementId
    ) => call({ path: `/${agreementId}/authorize`, userId, body });
    const rows = () =>
        getDb().select().from(subscriptions).where(eq(subscriptions.userId, offer.userId));
    return { ...offer, authorize, rows };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

const mine = (userId: string) => call({ path: '/mine', userId });

describe('authentication, permission and input shape', () => {
    it('answers 401 to a guest on both routes', async () => {
        const f = await fixture();
        expect((await call({ path: '/mine' })).status).toBe(401);
        const posted = await call({
            path: `/${f.agreementId}/authorize`,
            body: { versionId: f.versionId, payerEmail: EMAIL }
        });
        expect(posted.status).toBe(401);
        expect(await f.rows()).toEqual([]);
    });

    it('answers 403 to mine without BILLING_VIEW_OWN', async () => {
        const f = await fixture();
        const refused = await call({ path: '/mine', userId: f.userId, permissions: [] });
        expect(refused.status).toBe(403);
    });

    it.each([
        ['a malformed email', (f: Fixture) => ({ versionId: f.versionId, payerEmail: 'nope' })],
        ['a malformed version id', () => ({ versionId: 'abc', payerEmail: EMAIL })],
        ['an unknown key', (f: Fixture) => ({ versionId: f.versionId, returnUrl: 'https://x.y' })]
    ] as const)('answers 400 to %s, before looking at whose agreement it is', async (...row) => {
        const [, body] = row;
        const f = await fixture();
        const other = await fixture();
        for (const userId of [f.userId, other.userId]) {
            const refused = await f.authorize(body(f), userId);
            expect(refused.status).toBe(400);
            expect(refused.error.code).toBe('VALIDATION_ERROR');
        }
        expect(await f.rows()).toEqual([]);
    });

    it('answers 400 to a malformed agreement id', async () => {
        const f = await fixture();
        const refused = await f.authorize(undefined, f.userId, 'undefined');
        expect(refused.status).toBe(400);
        expect(refused.error.code).toBe('VALIDATION_ERROR');
    });

    it('AC-3.6 answers the same 404 for somebody else’s agreement and an unknown one', async () => {
        const f = await fixture();
        const other = await fixture();
        const foreign = await f.authorize(undefined, other.userId);
        const unknown = await f.authorize(undefined, other.userId, crypto.randomUUID());
        for (const refused of [foreign, unknown]) {
            expect(refused.status).toBe(404);
            expect(refused.error.code).toBe('NOT_FOUND');
        }
        expect(foreign.error.message).toBe(unknown.error.message);
        expect(await f.rows()).toEqual([]);
    });
});

describe('POST /:agreementId/authorize', () => {
    it('AC-3.2 commits the payer and its children and returns the checkout', async () => {
        const f = await fixture({ verticals: ['venue', 'partner'] });
        const create = vi.spyOn(provider, 'authorize');
        const result = await f.authorize();
        expect(result.status).toBe(201);
        const data = AgreementAuthorizeResponseSchema.parse(result.data);
        expect(data).toMatchObject({ reused: false, declaredPayerEmailMasked: 'D***@e***.test' });
        expect(JSON.stringify(result.data)).not.toContain(EMAIL);
        expect(await f.rows()).toHaveLength(3);
        expect(create).toHaveBeenCalledOnce();
        expect(create.mock.calls[0]?.[0]).toMatchObject({
            reference: data.payerSubscriptionId,
            payerEmail: EMAIL,
            cadence: { everyMonths: 1 },
            returnUrl: 'http://localhost:4321/es/acuerdo/resultado/'
        });
        const again = await f.authorize({ versionId: f.versionId });
        expect(again.data).toMatchObject({ reused: true, checkoutUrl: data.checkoutUrl });
    });

    it('answers 422 PAYER_EMAIL_REQUIRED with nothing written', async () => {
        const f = await fixture();
        const refused = await f.authorize({ versionId: f.versionId });
        expect(refused.status).toBe(422);
        expect(refused.error).toMatchObject({
            code: 'VALIDATION_ERROR',
            reason: 'PAYER_EMAIL_REQUIRED'
        });
        expect(await f.rows()).toEqual([]);
    });

    it('answers 422 when the amount is above what may be charged now', async () => {
        const f = await fixture();
        await getDb().transaction((tx) => capAt(tx, f.userId, 40_000));
        const refused = await f.authorize();
        expect(refused.status).toBe(422);
        expect(refused.error.reason).toBe('AGREEMENT_AMOUNT_OUT_OF_RANGE');
    });

    it.each([
        'a newer version',
        'no version'
    ] as const)('AC-3.4 answers 409 naming %s on offer', async (kind) => {
        const f = await fixture();
        const [old] = await getDb()
            .select()
            .from(agreementVersions)
            .where(eq(agreementVersions.id, f.versionId));
        if (!old) throw new Error('Fixture version missing');
        await getDb()
            .update(agreementVersions)
            .set({ status: 'WITHDRAWN', closedAt: now })
            .where(eq(agreementVersions.id, f.versionId));
        const newer = crypto.randomUUID();
        if (kind === 'a newer version')
            await getDb()
                .insert(agreementVersions)
                .values({ ...old, id: newer, versionNumber: 2 });
        const refused = await f.authorize();
        expect(refused.status).toBe(409);
        expect(refused.error).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_VERSION_NOT_OFFERED',
            details: { offeredVersionId: kind === 'a newer version' ? newer : null }
        });
        expect(await f.rows()).toEqual([]);
    });

    it.each([
        ['ENDED', 'STAFF_CANCELLED'],
        ['WITHDRAWN', 'WITHDRAWN']
    ] as const)('AC-3.8 answers 409 AGREEMENT_NOT_LIVE for an %s agreement', async (...row) => {
        const [status, endReason] = row;
        const f = await fixture();
        await getDb()
            .update(agreements)
            .set({ status, endReason, endedAt: now })
            .where(eq(agreements.id, f.agreementId));
        const refused = await f.authorize();
        expect(refused.status).toBe(409);
        expect(refused.error.reason).toBe('AGREEMENT_NOT_LIVE');
    });

    it('answers 409 with the rows that block a line', async () => {
        const f = await fixture();
        await ordinary(getDb(), { userId: f.userId, vertical: 'venue' });
        const refused = await f.authorize();
        expect(refused.status).toBe(409);
        expect(refused.error.reason).toBe('AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION');
        expect(refused.error.details.blocking).toHaveLength(1);
    });

    it('answers 409 AGREEMENT_NOT_CARD for a MANUAL version', async () => {
        const f = await fixture({ paymentMethod: 'MANUAL' });
        const refused = await f.authorize();
        expect(refused.status).toBe(409);
        expect(refused.error.reason).toBe('AGREEMENT_NOT_CARD');
    });

    it.each([
        ['RATE_LIMITED', 'PROVIDER_RATE_LIMITED', 'PROVIDER_BUSY'],
        ['UNAVAILABLE', 'SERVICE_UNAVAILABLE', 'PROVIDER_UNAVAILABLE']
    ] as const)('AC-3.19 answers 503 with Retry-After when %s', async (kind, code, reason) => {
        const f = await fixture();
        vi.spyOn(provider, 'authorize').mockRejectedValueOnce(
            new PaymentProviderError({
                code: 'UNAVAILABLE',
                capability: 'authorize',
                message: 'busy',
                transient: { kind, retryAfterSeconds: 30 }
            })
        );
        const refused = await f.authorize();
        expect(refused.status).toBe(503);
        expect(refused.error).toMatchObject({ code, reason });
        expect(refused.response.headers.get('Retry-After')).toBe('30');
    });

    it('AC-3.19 answers 422 PROVIDER_REJECTED and mine reads the cause back', async () => {
        const f = await fixture();
        vi.spyOn(provider, 'authorize').mockRejectedValueOnce(
            new PaymentProviderError({
                code: 'REJECTED',
                capability: 'authorize',
                message: 'refused',
                authorizationRefusal: 'PAYER_EMAIL_NOT_ACCEPTED'
            })
        );
        const refused = await f.authorize();
        expect(refused.status).toBe(422);
        expect(refused.error).toMatchObject({
            code: 'VALIDATION_ERROR',
            reason: 'PROVIDER_REJECTED',
            details: { cause: 'PAYER_EMAIL_NOT_ACCEPTED' }
        });
        const listed = await mine(f.userId);
        expect(listed.data.agreements[0].payer.rejectionCause).toBe('PAYER_EMAIL_NOT_ACCEPTED');
    });

    it('AC-3.19 answers 502 CREATION_NOT_APPLIED', async () => {
        const f = await fixture({ cycle: 'annual' });
        const refused = await f.authorize();
        expect(refused.status).toBe(502);
        expect(refused.error).toMatchObject({
            code: 'PROVIDER_ERROR',
            reason: 'CREATION_NOT_APPLIED'
        });
    });
});

describe('GET /mine', () => {
    it('AC-3.11 lists the ending and the offered agreement, then only the offered one', async () => {
        const f = await fixture();
        const old = await getDb().transaction((tx) =>
            seedAgreement({
                tx,
                userId: f.userId,
                state: 'CANCEL_SCHEDULED',
                lines: [{ vertical: 'partner' }]
            })
        );
        await fixture();

        const first = await mine(f.userId);

        expect(first.status).toBe(200);
        const listed = AgreementsMineResponseSchema.parse(first.data).agreements;
        expect(listed.map(({ agreementId }) => agreementId)).toEqual([
            old.agreementId,
            f.agreementId
        ]);
        expect(listed[0]).toMatchObject({
            status: 'ACTIVE',
            authorize: null,
            payer: { status: 'CANCEL_SCHEDULED', serviceEndsAt: expect.any(String) }
        });
        expect(listed[1]).toMatchObject({
            status: 'OFFERED',
            authorize: {
                allowed: false,
                reason: 'AGREEMENT_PREVIOUS_NOT_ENDED',
                previousAgreementId: old.agreementId
            }
        });
        const refused = await f.authorize();
        expect(refused.status).toBe(409);
        expect(refused.error).toMatchObject({
            reason: 'AGREEMENT_PREVIOUS_NOT_ENDED',
            details: { previousAgreementId: old.agreementId }
        });

        for (const id of [old.payerId, ...old.childIds])
            await getDb()
                .update(subscriptions)
                .set({ status: 'CANCELLED' })
                .where(eq(subscriptions.id, id));
        await getDb()
            .update(agreementVersions)
            .set({ status: 'ENDED', closedAt: now })
            .where(eq(agreementVersions.id, old.versionId));
        await getDb()
            .update(agreements)
            .set({ status: 'ENDED', endedAt: now, endReason: 'STAFF_CANCELLED' })
            .where(eq(agreements.id, old.agreementId));

        const later = await mine(f.userId);
        expect(later.data.agreements).toMatchObject([
            { agreementId: f.agreementId, authorize: { allowed: true } }
        ]);
    });

    it('answers only the account’s own agreements, with a masked email', async () => {
        const f = await fixture();
        await f.authorize();
        const other = await fixture();
        const listed = await mine(f.userId);
        expect(listed.data.agreements).toHaveLength(1);
        expect(listed.data.agreements[0].payer.declaredPayerEmailMasked).toBe('D***@e***.test');
        expect(JSON.stringify(listed.data)).not.toContain(EMAIL);
        expect(JSON.stringify(listed.data)).not.toContain(other.agreementId);
    });
});

describe('a previous attempt that cannot be read answers a retryable 503', () => {
    const busy = () =>
        new PaymentProviderError({
            code: 'UNAVAILABLE',
            capability: 'read',
            message: 'busy',
            transient: { kind: 'RATE_LIMITED', retryAfterSeconds: 30 }
        });

    it('step 2b: a declined attempt', async () => {
        const f = await fixture();
        const declined = await ordinary(getDb(), {
            userId: f.userId,
            vertical: 'venue',
            status: 'CHARGE_DECLINED'
        });
        await getDb().insert(providerLinks).values({
            subscriptionId: declined.subscriptionId,
            provider: 'MERCADO_PAGO',
            providerId: crypto.randomUUID()
        });
        vi.spyOn(provider, 'readAuthorization').mockRejectedValueOnce(busy());
        const refused = await f.authorize();
        expect(refused.status).toBe(503);
        expect(refused.error).toMatchObject({
            code: 'PROVIDER_RATE_LIMITED',
            reason: 'PROVIDER_BUSY'
        });
        expect(refused.response.headers.get('Retry-After')).toBe('30');
    });

    it.each([
        ['a provider error', busy, 'PROVIDER_RATE_LIMITED', '30'],
        ['a bare transport cut', () => new Error('socket hang up'), 'SERVICE_UNAVAILABLE', null]
    ] as const)('step 2c: a replaced attempt, %s', async (...row) => {
        const [, failure, code, retryAfter] = row;
        const f = await fixture();
        expect((await f.authorize()).status).toBe(201);
        vi.spyOn(provider, 'readAuthorization').mockRejectedValueOnce(failure());
        const refused = await f.authorize({
            versionId: f.versionId,
            payerEmail: 'other@example.test'
        });
        expect(refused.status).toBe(503);
        expect(refused.error.code).toBe(code);
        expect(refused.response.headers.get('Retry-After')).toBe(retryAfter);
    });
});
