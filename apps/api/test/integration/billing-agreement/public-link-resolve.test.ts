import { createHash, randomBytes } from 'node:crypto';
import {
    addons,
    addonVersions,
    agreementLinks,
    agreementModel,
    agreements,
    agreementVersions,
    eq,
    getDb,
    idempotencyKeys,
    privatePlanComplements,
    subscriptions
} from '@repo/db';
import { AgreementLinkResolveResponseSchema } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    offered,
    ordinary
} from '../../../../../packages/service-core/test/integration/services/support/agreement-dry-run-fixtures';
import { initApp } from '../../../src/app';
import { resetRateLimitStore } from '../../../src/middlewares/rate-limit';
import { injectClock, systemClock } from '../../../src/utils/clock';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';

const PATH = '/api/v1/public/billing/agreement-links/resolve';
const now = new Date('2026-12-26T12:00:00Z');
const future = new Date(now.getTime() + 86_400_000);
let app: ReturnType<typeof initApp>;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    app = initApp();
    injectClock({ clock: { now: () => new Date(now) } });
});
beforeEach(() => resetRateLimitStore());
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    validateApiEnv();
});
afterAll(async () => {
    injectClock({ clock: systemClock });
    await testDb.teardown();
});

async function fixture(
    options: { readonly manual?: boolean; readonly complements?: boolean } = {}
) {
    const db = getDb();
    const offer = await db.transaction(async (tx) => {
        const row = await offered(tx, { paymentMethod: options.manual ? 'MANUAL' : 'CARD' });
        if (options.complements) {
            const terms = await agreementModel.findVersionWithLines({
                tx,
                versionId: row.versionId
            });
            const line = terms?.lines[0];
            if (!line) throw new Error('Fixture line missing');
            const addonId = crypto.randomUUID();
            const addonVersionId = crypto.randomUUID();
            await tx
                .insert(addons)
                .values({ id: addonId, slug: `photos-${addonId}`, name: 'Professional photos' });
            await tx.insert(addonVersions).values({
                id: addonVersionId,
                addonId,
                validity: 'WHILE_SUBSCRIPTION_ALIVE',
                scopeType: 'VERTICAL_SUBSCRIPTION'
            });
            await tx
                .insert(privatePlanComplements)
                .values({ planVersionId: line.planVersionId, addonVersionId, quantity: 3 });
        }
        return row;
    });
    const token = randomBytes(32).toString('base64url');
    const [link] = await db
        .insert(agreementLinks)
        .values({
            tokenHash: createHash('sha256').update(token).digest('hex'),
            customerUserId: offer.userId,
            agreementVersionId: offer.versionId,
            expiresAt: future,
            locale: 'pt',
            createdBy: offer.userId
        })
        .returning();
    if (!link) throw new Error('Fixture link missing');
    return { ...offer, db, token, link };
}

async function call(body: unknown) {
    const response = await app.request(PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'vitest' },
        body: JSON.stringify(body)
    });
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    return { response, json: await response.json() };
}

async function pending(f: Awaited<ReturnType<typeof fixture>>) {
    const [payer] = await f.db
        .insert(subscriptions)
        .values({
            userId: f.userId,
            class: 'ACUERDO',
            paymentMethod: 'CARD',
            status: 'PENDING_AUTHORIZATION',
            agreementVersionId: f.versionId,
            authorizationWindowEndsAt: future,
            authorizationWindowDeadlineVersion: 1,
            declaredPayerEmail: 'private@example.test'
        })
        .returning();
    if (!payer) throw new Error('Fixture payer missing');
    await f.db.insert(idempotencyKeys).values({
        key: crypto.randomUUID(),
        subjectId: payer.id,
        operation: 'PREAPPROVAL_CREATE',
        completedAt: now,
        result: {
            applied: true,
            authorizationId: 'fixture-preapproval',
            checkoutUrl: 'https://example.test/checkout'
        }
    });
    return payer;
}

function privateBody(json: unknown, f: Awaited<ReturnType<typeof fixture>>) {
    const body = JSON.stringify(json);
    for (const secret of [
        f.token,
        f.userId,
        f.agreementId,
        f.versionId,
        f.link.id,
        'Costa Group',
        'amountMinor',
        'private@example.test',
        'blocking',
        'vertical'
    ])
        expect(body).not.toContain(secret);
}

describe('public agreement link resolve', () => {
    it('AC-4.12/14.9 returns only named terms and does not consume the link', async () => {
        const f = await fixture({ complements: true });
        const { response, json } = await call({ token: f.token });
        expect(response.status).toBe(200);
        expect(AgreementLinkResolveResponseSchema.parse(json.data)).toMatchObject({
            state: 'AUTHORIZABLE',
            customerTradeName: 'Costa Group',
            amountMinor: 50_000,
            currency: 'ARS',
            cycle: 'monthly',
            items: ['Photo session'],
            linkExpiresAt: future.toISOString(),
            lines: [
                { vertical: 'venue', complements: [{ name: 'Professional photos', quantity: 3 }] }
            ]
        });
        const [after] = await f.db
            .select()
            .from(agreementLinks)
            .where(eq(agreementLinks.id, f.link.id));
        expect(after).toEqual(f.link);
        for (const value of [f.token, f.userId, f.agreementId, f.versionId, f.link.id])
            expect(JSON.stringify(json)).not.toContain(value);
    });

    it('AC-4.12/4.14 BLOCKED wins over checkout and preserves only the offered terms', async () => {
        const f = await fixture();
        await pending(f);
        const first = await call({ token: f.token });
        expect(first.response.status).toBe(200);
        expect(first.json.data.state).toBe('CHECKOUT_PENDING');
        await ordinary(f.db, { userId: f.userId, vertical: 'venue' });
        const blocked = await call({ token: f.token });
        expect(blocked.response.status).toBe(200);
        expect(blocked.json.data).toEqual({ ...first.json.data, state: 'BLOCKED' });
        expect(AgreementLinkResolveResponseSchema.parse(blocked.json.data)).toEqual({
            ...first.json.data,
            state: 'BLOCKED'
        });
        for (const value of [
            f.token,
            f.userId,
            f.agreementId,
            f.versionId,
            'blocking',
            'reason',
            'private@example.test'
        ])
            expect(JSON.stringify(blocked.json)).not.toContain(value);
    });

    it.each([
        ['REGENERATED', 'REPLACED'],
        ['STAFF_REVOKED', 'REVOKED'],
        ['VERSION_CLOSED', 'VERSION_CLOSED'],
        ['ACTIVATED', 'USED']
    ] as const)('AC-4.10/4.14 revoked %s wins over expiry and returns %s', async (revokeReason, cause) => {
        const f = await fixture();
        await f.db
            .update(agreementLinks)
            .set({ revokedAt: now, revokeReason, expiresAt: now })
            .where(eq(agreementLinks.id, f.link.id));
        const { response, json } = await call({ token: f.token });
        expect(response.status).toBe(410);
        expect(json.error).toMatchObject({
            code: 'GONE',
            reason: 'AGREEMENT_LINK_NO_LONGER_VALID',
            details: { cause }
        });
        privateBody(json, f);
    });

    it('AC-4.14 expires at the exact clock instant', async () => {
        const f = await fixture();
        await f.db
            .update(agreementLinks)
            .set({ expiresAt: now })
            .where(eq(agreementLinks.id, f.link.id));
        const { response, json } = await call({ token: f.token });
        expect(response.status).toBe(410);
        expect(json.error.details).toEqual({ cause: 'EXPIRED' });
        privateBody(json, f);
    });

    it.each([
        'ACTIVE',
        'ABANDONED'
    ] as const)('AC-4.14 consumed link with %s payer answers USED', async (status) => {
        const f = await fixture();
        const payer = await pending(f);
        await f.db
            .update(agreementLinks)
            .set({ consumedAt: now, consumedSubscriptionId: payer.id })
            .where(eq(agreementLinks.id, f.link.id));
        await f.db.update(subscriptions).set({ status }).where(eq(subscriptions.id, payer.id));
        if (status === 'ACTIVE') {
            // Row 4 must win even when row 5 would also match.
            await f.db
                .update(agreementVersions)
                .set({ status: 'WITHDRAWN', closedAt: now })
                .where(eq(agreementVersions.id, f.versionId));
        }
        const { response, json } = await call({ token: f.token });
        expect(response.status).toBe(410);
        expect(json.error.details).toEqual({ cause: 'USED' });
        privateBody(json, f);
    });

    it.each([
        'version',
        'agreement'
    ] as const)('AC-4.14 closed %s answers VERSION_CLOSED', async (subject) => {
        const f = await fixture();
        if (subject === 'version')
            await f.db
                .update(agreementVersions)
                .set({ status: 'WITHDRAWN', closedAt: now })
                .where(eq(agreementVersions.id, f.versionId));
        else
            await f.db
                .update(agreements)
                .set({ status: 'WITHDRAWN', endedAt: now, endReason: 'WITHDRAWN' })
                .where(eq(agreements.id, f.agreementId));
        const { response, json } = await call({ token: f.token });
        expect(response.status).toBe(410);
        expect(json.error.details).toEqual({ cause: 'VERSION_CLOSED' });
        privateBody(json, f);
    });

    it('AC-21.6 a MANUAL offer with nothing issued yet answers BLOCKED, not EXPIRED', async () => {
        const f = await fixture({ manual: true });
        const { response, json } = await call({ token: f.token });
        expect(response.status).toBe(200);
        expect(json.data.state).toBe('BLOCKED');
        // The offered terms are shown; no id, private cause or subscription title is.
        for (const secret of [f.userId, f.versionId, f.agreementId]) {
            expect(JSON.stringify(json)).not.toContain(secret);
        }
        expect(json.data).not.toHaveProperty('existingTitles');
    });

    it.each([
        'unknown',
        'nul',
        'huge'
    ] as const)('AC-4.10 malformed or %s token never answers 500 or reveals data', async (kind) => {
        const token =
            kind === 'unknown'
                ? randomBytes(32).toString('base64url')
                : kind === 'nul'
                  ? 'bad\u0000token'
                  : 'x'.repeat(100_000);
        const { response, json } = await call({ token });
        expect(response.status).toBe(404);
        expect(json.error.code).toBe('NOT_FOUND');
        expect(json.error.details).toBeUndefined();
        expect(JSON.stringify(json)).not.toContain(token);
    });

    it('AC-4.6 accepts the token only in a closed POST body', async () => {
        for (const body of [{}, { token: '' }, { token: 1 }, { token: 'x', other: 'secret' }]) {
            const { response, json } = await call(body);
            expect(response.status).toBe(400);
            expect(json.error.code).toBe('VALIDATION_ERROR');
        }
        const response = await app.request(PATH, {
            method: 'GET',
            headers: { 'User-Agent': 'vitest' }
        });
        expect(response.status).toBe(404);
    });

    it('AC-4.13 the 11th request is limited with Retry-After, before validating the body', async () => {
        vi.stubEnv('HOSPEDA_TESTING_RATE_LIMIT', 'true');
        validateApiEnv();
        vi.spyOn(Date, 'now').mockReturnValue(now.getTime());
        for (let i = 0; i < 10; i++) expect((await call({})).response.status).toBe(400);
        const { response, json } = await call({});
        expect(response.status).toBe(429);
        expect(json.error.code).toBe('RATE_LIMIT_EXCEEDED');
        expect(Number(response.headers.get('Retry-After'))).toBeGreaterThan(0);
    });

    it('AC-4.6 never logs the plaintext token on success, block or expiry', async () => {
        const f = await fixture();
        const logs = [
            vi.spyOn(console, 'log'),
            vi.spyOn(console, 'info'),
            vi.spyOn(console, 'warn'),
            vi.spyOn(console, 'error'),
            vi.spyOn(console, 'debug')
        ];
        expect((await call({ token: f.token })).response.status).toBe(200);
        await ordinary(f.db, { userId: f.userId, vertical: 'venue' });
        expect((await call({ token: f.token })).json.data).toMatchObject({ state: 'BLOCKED' });
        await f.db
            .update(agreementLinks)
            .set({ expiresAt: now })
            .where(eq(agreementLinks.id, f.link.id));
        expect((await call({ token: f.token })).response.status).toBe(410);
        expect(JSON.stringify(logs.flatMap((spy) => spy.mock.calls))).not.toContain(f.token);
    });

    it('expires a manual link without installment data instead of fabricating MANUAL_PAYMENT_DUE', async () => {
        const f = await fixture({ manual: true });
        await f.db.insert(subscriptions).values({
            userId: f.userId,
            class: 'ACUERDO',
            paymentMethod: 'MANUAL',
            status: 'PENDING_AUTHORIZATION',
            agreementVersionId: f.versionId
        });
        const { response, json } = await call({ token: f.token });
        expect(response.status).toBe(410);
        expect(json.error.code).toBe('GONE');
        expect(json.error.details).toEqual({ cause: 'EXPIRED' });
        expect(json.data).toBeUndefined();
    });

    it('does not turn an internal dry-run failure into BLOCKED', async () => {
        const f = await fixture();
        vi.spyOn(agreementModel, 'findVersionWithLines').mockRejectedValueOnce(
            new Error('Fixture storage failure')
        );
        const { response, json } = await call({ token: f.token });
        expect(response.status).toBe(500);
        expect(json.error.code).toBe('INTERNAL_ERROR');
        expect(json.data).toBeUndefined();
        expect(JSON.stringify(json)).not.toContain(f.token);
    });

    it('keeps public precedence when the offer closes between the facts and dry run', async () => {
        const f = await fixture();
        const read = agreementModel.findVersionWithLines.bind(agreementModel);
        vi.spyOn(agreementModel, 'findVersionWithLines').mockImplementationOnce(async (input) => {
            await f.db
                .update(agreementVersions)
                .set({ status: 'WITHDRAWN', closedAt: now })
                .where(eq(agreementVersions.id, f.versionId));
            return read(input);
        });
        const { response, json } = await call({ token: f.token });
        expect(response.status).toBe(410);
        expect(json.error.details).toEqual({ cause: 'VERSION_CLOSED' });
        privateBody(json, f);
    });
});
