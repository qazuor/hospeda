/**
 * HOS-3367 (A3.28: AC-4.5, AC-4.12, AC-4.13, AC-4.14, AC-4.18, AC-3.19, AC-3.7, AC-3.9):
 * authorize from the signed link, its limits and what it never tells the holder.
 */
import { createHash, randomBytes } from 'node:crypto';
import {
    agreementLinks,
    agreements,
    eq,
    getDb,
    inArray,
    platformSettings,
    subscriptions
} from '@repo/db';
import { PaymentProviderError } from '@repo/payments';
import { FakePaymentProvider } from '@repo/payments/fake';
import { AgreementLinkAuthorizeResponseSchema } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAgreement } from '../../../../../packages/service-core/test/integration/services/agreement-fixtures';
import {
    capAt,
    FROZEN,
    offered,
    ordinary,
    setting
} from '../../../../../packages/service-core/test/integration/services/support/agreement-dry-run-fixtures';
import { seedPermanentGrant } from '../../../../../packages/service-core/test/integration/services/support/permanent-grant-fixtures';
import { initApp } from '../../../src/app';
import { resetRateLimitStore } from '../../../src/middlewares/rate-limit';
import { injectClock, systemClock } from '../../../src/utils/clock';
import { validateApiEnv } from '../../../src/utils/env';
import { apiLogger } from '../../../src/utils/logger';
import { injectPaymentProvider } from '../../../src/utils/payment-provider';
import { testDb } from '../../e2e/setup/test-database';

const PATH = '/api/v1/public/billing/agreement-links/authorize';
const EMAIL = 'juan@mail.com';
const now = new Date('2026-12-26T12:00:00Z');
const clock = { now: () => new Date(now) };
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
let app: ReturnType<typeof initApp>;
let provider: FakePaymentProvider;

beforeAll(async () => {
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
    vi.unstubAllEnvs();
    validateApiEnv();
    await getDb()
        .delete(platformSettings)
        .where(inArray(platformSettings.key, ['billing.agreementDefaults', FROZEN]));
});
afterAll(async () => {
    injectClock({ clock: systemClock });
    await testDb.teardown();
});

async function fixture(options: Parameters<typeof offered>[1] = {}) {
    const offer = await getDb().transaction((tx) => offered(tx, options));
    const token = randomBytes(32).toString('base64url');
    const [link] = await getDb()
        .insert(agreementLinks)
        .values({
            tokenHash: createHash('sha256').update(token).digest('hex'),
            customerUserId: offer.userId,
            agreementVersionId: offer.versionId,
            expiresAt: new Date(now.getTime() + 86_400_000),
            locale: 'es',
            createdBy: offer.userId
        })
        .returning();
    if (!link) throw new Error('Fixture link missing');
    const rows = () =>
        getDb().select().from(subscriptions).where(eq(subscriptions.userId, offer.userId));
    return { ...offer, token, link, rows };
}

async function post(body: unknown) {
    const response = await app.request(PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
        body: typeof body === 'string' ? body : JSON.stringify(body)
    });
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    const json = await response.json();
    return { status: response.status, data: json.data, error: json.error, json, response };
}

/** No id of any kind, no email and no token in what the holder of the link receives. */
function expectNothingLeaks(body: unknown, token: string) {
    const text = JSON.stringify({ ...(body as object), metadata: undefined });
    expect(text).not.toMatch(UUID);
    expect(text).not.toContain('@');
    expect(text).not.toContain(token);
    expect(text).not.toContain('blocking');
}

const limiting = () => {
    vi.stubEnv('HOSPEDA_TESTING_RATE_LIMIT', 'true');
    validateApiEnv();
    vi.spyOn(Date, 'now').mockReturnValue(now.getTime());
};

describe('success', () => {
    it('AC-4.5/4.18 answers only the checkout, reuses it and stores the trimmed email', async () => {
        const f = await fixture();
        const create = vi.spyOn(provider, 'authorize');
        const first = await post({ token: f.token, payerEmail: `  ${EMAIL}  ` });
        expect(first.status).toBe(200);
        expect(AgreementLinkAuthorizeResponseSchema.parse(first.data).reused).toBe(false);
        expect(Object.keys(first.data).sort()).toEqual(['checkoutUrl', 'reused']);
        // The checkout URL is the provider's own; it must carry nothing of ours.
        expectNothingLeaks({ ...first.json, data: undefined }, f.token);
        for (const id of [f.userId, f.agreementId, f.versionId, f.link.id])
            expect(first.data.checkoutUrl).not.toContain(id);
        expect(create.mock.calls[0]?.[0]).toMatchObject({ payerEmail: EMAIL });
        const payer = (await f.rows()).find(({ class: kind }) => kind === 'ACUERDO');
        expect(payer?.declaredPayerEmail).toBe(EMAIL);

        for (const body of [{ token: f.token }, { token: f.token, payerEmail: EMAIL }]) {
            const again = await post(body);
            expect(again.status).toBe(200);
            expect(again.data).toEqual({ checkoutUrl: first.data.checkoutUrl, reused: true });
        }
        expect(create).toHaveBeenCalledOnce();
    });

    it('answers 422 PAYER_EMAIL_REQUIRED with nothing written', async () => {
        const f = await fixture();
        const refused = await post({ token: f.token });
        expect(refused.status).toBe(422);
        expect(refused.error.reason).toBe('PAYER_EMAIL_REQUIRED');
        expect(await f.rows()).toEqual([]);
        expectNothingLeaks(refused.json, f.token);
    });
});

describe('refusals', () => {
    async function expectHidden(f: Awaited<ReturnType<typeof fixture>>, rows = 0) {
        const create = vi.spyOn(provider, 'authorize');
        const refused = await post({ token: f.token, payerEmail: EMAIL });
        expect(refused.status).toBe(409);
        expect(refused.error).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_NOT_AVAILABLE'
        });
        expect(refused.error.details).toBeUndefined();
        expectNothingLeaks(refused.json, f.token);
        expect((await f.rows()).length).toBe(rows);
        expect(create).not.toHaveBeenCalled();
    }

    it('AC-3.7 hides a live subscription on a line vertical', async () => {
        const f = await fixture();
        await ordinary(getDb(), { userId: f.userId, vertical: 'venue' });
        await expectHidden(f, 1);
    });

    it('AC-3.7 hides a permanent grant', async () => {
        const f = await fixture();
        await getDb().transaction((tx) =>
            seedPermanentGrant(tx, {
                beneficiaryUserId: f.userId,
                grantedBy: f.userId,
                anchors: [{ vertical: 'venue' }]
            })
        );
        await expectHidden(f);
    });

    it('AC-3.9 hides another agreement that has not ended', async () => {
        const f = await fixture();
        await getDb().transaction((tx) =>
            seedAgreement({
                tx,
                userId: f.userId,
                state: 'CANCEL_SCHEDULED',
                lines: [{ vertical: 'partner' }]
            })
        );
        const before = (await f.rows()).length;
        await expectHidden(f, before);
    });

    it('hides an amount above what may be charged', async () => {
        const f = await fixture();
        await getDb().transaction((tx) => capAt(tx, f.userId, 40_000));
        await expectHidden(f);
    });

    it('hides a redundant Tourist VIP line', async () => {
        const f = await fixture({ verticals: ['tourist'] });
        await ordinary(getDb(), {
            userId: f.userId,
            vertical: 'accommodation',
            inheritsTouristVip: true
        });
        await expectHidden(f, 1);
    });

    it('AC-3.5 keeps the paid-signups freeze as its own answer', async () => {
        const f = await fixture();
        await setting(getDb(), f.userId, FROZEN, { frozen: true });
        const refused = await post({ token: f.token, payerEmail: EMAIL });
        expect(refused.error.reason).toBe('NEW_PAID_SIGNUPS_FROZEN');
        expect(await f.rows()).toEqual([]);
        expectNothingLeaks(refused.json, f.token);
    });

    it.each([
        ['with an email', EMAIL],
        ['without one', undefined]
    ])('AC-4.14 MANUAL answers AGREEMENT_NOT_CARD %s and writes nothing', async (_, payerEmail) => {
        const f = await fixture({ paymentMethod: 'MANUAL' });
        const refused = await post({ token: f.token, payerEmail });
        expect(refused.status).toBe(409);
        expect(refused.error.reason).toBe('AGREEMENT_NOT_CARD');
        expect(await f.rows()).toEqual([]);
    });

    it('AC-4.14 answers 404 for an unknown token and 410 with only the cause', async () => {
        const unknown = randomBytes(32).toString('base64url');
        const missing = await post({ token: unknown, payerEmail: EMAIL });
        expect(missing.status).toBe(404);
        expectNothingLeaks(missing.json, unknown);
        const f = await fixture();
        await getDb()
            .update(agreementLinks)
            .set({ revokedAt: now, revokeReason: 'REGENERATED' })
            .where(eq(agreementLinks.id, f.link.id));
        const gone = await post({ token: f.token, payerEmail: EMAIL });
        expect(gone.status).toBe(410);
        expect(gone.error.details).toEqual({ cause: 'REPLACED' });
        expectNothingLeaks(gone.json, f.token);
        expect(await f.rows()).toEqual([]);
    });

    it('AC-3.8 a closed offer answers the link precedence, not the service reason', async () => {
        const f = await fixture();
        await getDb()
            .update(agreements)
            .set({ status: 'WITHDRAWN', endedAt: now, endReason: 'WITHDRAWN' })
            .where(eq(agreements.id, f.agreementId));
        const gone = await post({ token: f.token, payerEmail: EMAIL });
        expect(gone.status).toBe(410);
        expect(gone.error.details).toEqual({ cause: 'VERSION_CLOSED' });
    });
});

describe('provider and unexpected errors', () => {
    it('AC-3.19 answers 422 PROVIDER_REJECTED with its cause', async () => {
        const f = await fixture();
        vi.spyOn(provider, 'authorize').mockRejectedValueOnce(
            new PaymentProviderError({
                code: 'REJECTED',
                capability: 'authorize',
                message: 'refused',
                authorizationRefusal: 'PAYER_EMAIL_NOT_ACCEPTED'
            })
        );
        const refused = await post({ token: f.token, payerEmail: EMAIL });
        expect(refused.status).toBe(422);
        expect(refused.error).toMatchObject({
            reason: 'PROVIDER_REJECTED',
            details: { cause: 'PAYER_EMAIL_NOT_ACCEPTED' }
        });
        expectNothingLeaks(refused.json, f.token);
    });

    it('AC-3.19 answers a deferred 503 with Retry-After, logged as a warning', async () => {
        const f = await fixture();
        const warn = vi.spyOn(apiLogger, 'warn');
        const error = vi.spyOn(apiLogger, 'error');
        vi.spyOn(provider, 'authorize').mockRejectedValueOnce(
            new PaymentProviderError({
                code: 'UNAVAILABLE',
                capability: 'authorize',
                message: 'busy',
                transient: { kind: 'RATE_LIMITED', retryAfterSeconds: 30 }
            })
        );
        const refused = await post({ token: f.token, payerEmail: EMAIL });
        expect(refused.status).toBe(503);
        expect(refused.error.reason).toBe('PROVIDER_BUSY');
        expect(refused.response.headers.get('Retry-After')).toBe('30');
        expect(JSON.stringify(warn.mock.calls)).toContain('HTTP DEFERRED');
        expect(JSON.stringify(error.mock.calls)).not.toContain('HTTP ERROR');
    });

    it('AC-3.19 a transient read of a replaced attempt is the same 503', async () => {
        const f = await fixture();
        expect((await post({ token: f.token, payerEmail: EMAIL })).status).toBe(200);
        vi.spyOn(provider, 'readAuthorization').mockRejectedValueOnce(new Error('socket hang up'));
        const refused = await post({ token: f.token, payerEmail: 'other@mail.com' });
        expect(refused.status).toBe(503);
        expect(refused.error.reason).toBe('PROVIDER_UNAVAILABLE');
    });

    it('AC-3.19 answers 502 CREATION_NOT_APPLIED', async () => {
        const f = await fixture({ cycle: 'annual' });
        const refused = await post({ token: f.token, payerEmail: EMAIL });
        expect(refused.status).toBe(502);
        expect(refused.error).toMatchObject({
            code: 'PROVIDER_ERROR',
            reason: 'CREATION_NOT_APPLIED'
        });
        expectNothingLeaks(refused.json, f.token);
    });

    it('an unexpected error is a 500 that repeats nothing of it', async () => {
        vi.stubEnv('HOSPEDA_API_DEBUG_ERRORS', 'true');
        validateApiEnv();
        const f = await fixture();
        vi.spyOn(provider, 'authorize').mockRejectedValueOnce(
            new Error(`Invalid ${EMAIL} ${f.userId} ${f.token}`)
        );
        const refused = await post({ token: f.token, payerEmail: EMAIL });
        expect(refused.status).toBe(500);
        expect(refused.error.code).toBe('INTERNAL_ERROR');
        expectNothingLeaks(refused.json, f.token);
    });

    it('never logs the token, on success or on refusal', async () => {
        const f = await fixture();
        const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
            vi.spyOn(console, level)
        );
        expect((await post({ token: f.token, payerEmail: EMAIL })).status).toBe(200);
        const other = await fixture();
        await ordinary(getDb(), { userId: other.userId, vertical: 'venue' });
        expect((await post({ token: other.token, payerEmail: EMAIL })).status).toBe(409);
        const text = JSON.stringify(logs.flatMap((spy) => spy.mock.calls));
        expect(text).not.toContain(f.token);
        expect(text).not.toContain(other.token);
    });
});

describe('AC-4.13 limits', () => {
    it('the 6th request of one token answers 429 and the store holds only its hash', async () => {
        limiting();
        const f = await fixture();
        const written = vi.spyOn(Map.prototype, 'set');
        for (let i = 0; i < 5; i++)
            expect((await post({ token: f.token, payerEmail: EMAIL })).status).toBe(200);
        const limited = await post({ token: f.token, payerEmail: EMAIL });
        expect(limited.status).toBe(429);
        expect(limited.error.code).toBe('RATE_LIMIT_EXCEEDED');
        expect(Number(limited.response.headers.get('Retry-After'))).toBeGreaterThan(0);
        const keys = written.mock.calls.map(([key]) => String(key));
        const hash = createHash('sha256').update(f.token).digest('hex');
        expect(keys).toContain(`ratelimit:agreement-link:authorize:${hash}`);
        expect(keys.filter((key) => key.includes(f.token))).toEqual([]);
        // Another token is not affected.
        const other = await fixture();
        expect((await post({ token: other.token, payerEmail: EMAIL })).status).toBe(200);
    });

    it('an invalid body answers 400 and does not spend the token quota', async () => {
        limiting();
        const f = await fixture();
        for (const body of [
            { token: f.token, payerEmail: 'nope' },
            { token: f.token, payerEmail: '' },
            { token: f.token, extra: 1 },
            { payerEmail: EMAIL }
        ]) {
            const refused = await post(body);
            expect(refused.status).toBe(400);
            expect(refused.error.code).toBe('VALIDATION_ERROR');
            expectNothingLeaks(refused.json, f.token);
        }
        for (let i = 0; i < 5; i++)
            expect((await post({ token: f.token, payerEmail: EMAIL })).status).toBe(200);
        expect((await post({ token: f.token })).status).toBe(429);
        expect(await f.rows()).toHaveLength(2);
    });

    it('six simultaneous requests of one token let at most five through', async () => {
        limiting();
        const token = randomBytes(32).toString('base64url');
        const answers = await Promise.all(Array.from({ length: 6 }, () => post({ token })));
        expect(answers.map(({ status }) => status).sort()).toEqual([404, 404, 404, 404, 404, 429]);
    });

    it('the 11th request of one IP answers 429 before validating the body', async () => {
        limiting();
        for (let i = 0; i < 10; i++) expect((await post('not json')).status).toBe(400);
        const limited = await post('not json');
        expect(limited.status).toBe(429);
        expect(limited.response.headers.get('Retry-After')).not.toBeNull();
    });
});
