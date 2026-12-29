import { eq, idempotencyKeys, providerLinks, subscriptions, users } from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCreationsSweep } from '../../../src/services/billing/reconciliation/creations/creations-sweep.service';
import { seedAgreement } from './agreement-fixtures';
import { closeServiceTestPool, getServiceTestDb } from './helpers';
import {
    resetSeededReconciliationInventory,
    seedPendingCreation,
    trackPendingCreation,
    withSeededPendingCreations
} from './reconciliation-sweep-fixtures';

afterAll(closeServiceTestPool);
afterEach(() => vi.restoreAllMocks());
beforeEach(resetSeededReconciliationInventory);
const now = new Date('2026-12-26T13:00:00Z');
const old = new Date('2026-12-26T12:00:00Z');

async function fixture(kind: 'ACUERDO' | 'PRINCIPAL' = 'ACUERDO') {
    const db = getServiceTestDb();
    const clock = { now: () => new Date(now) };
    const provider = new FakePaymentProvider({ clock, idNamespace: crypto.randomUUID() });
    const email = `${crypto.randomUUID()}@example.test`;
    let id: string;
    let userId: string;
    if (kind === 'ACUERDO') {
        const agreement = await db.transaction((tx) => seedAgreement({ tx, state: 'PENDING' }));
        id = agreement.payerId;
        userId = agreement.userId;
        await db.insert(idempotencyKeys).values({
            key: crypto.randomUUID(),
            subjectId: id,
            operation: 'PREAPPROVAL_CREATE',
            createdAt: old
        });
        await db
            .update(subscriptions)
            .set({ declaredPayerEmail: email })
            .where(eq(subscriptions.id, id));
        trackPendingCreation(id);
    } else {
        const pending = await seedPendingCreation({ declaredPayerEmail: email });
        id = pending.subscription.id;
        userId = pending.subscription.userId ?? '';
        await db
            .update(idempotencyKeys)
            .set({ createdAt: old })
            .where(eq(idempotencyKeys.subjectId, id));
    }
    const ports = { provider, clock, returnUrl: 'https://example.test', random: () => 0 };
    const sweep = () => withSeededPendingCreations(() => runCreationsSweep({}, ports));
    const keys = () => db.select().from(idempotencyKeys).where(eq(idempotencyKeys.subjectId, id));
    const amountMinor = kind === 'ACUERDO' ? 1500 : 250000;
    const createLoose = () =>
        provider.authorize({
            reference: id,
            amount: { amountMinor, currency: 'ARS' },
            cadence: { everyMonths: 1 },
            reason: 'Recovered checkout',
            returnUrl: ports.returnUrl,
            payerEmail: email
        });
    return { db, id, userId, provider, ports, sweep, keys, createLoose };
}

describe.each([
    'ACUERDO',
    'PRINCIPAL'
] as const)('recovered %s terms match direct authorization', (kind) => {
    it.each([
        'amount',
        'currency',
        'cadence'
    ] as const)('links but never serves a checkout with a mismatched %s', async (field) => {
        const f = await fixture(kind);
        const created = await f.createLoose();
        const read = f.provider.readAuthorization.bind(f.provider);
        vi.spyOn(f.provider, 'readAuthorization').mockImplementation(async (input) => {
            const result = await read(input);
            return {
                ...result,
                snapshot: {
                    ...result.snapshot,
                    ...(field === 'cadence'
                        ? { cadence: { everyMonths: 12 } }
                        : {
                              amount: {
                                  ...result.snapshot.amount,
                                  ...(field === 'currency'
                                      ? { currency: 'USD' }
                                      : { amountMinor: 1 })
                              }
                          })
                }
            };
        });
        expect(await f.sweep()).toMatchObject({ linked: 1, keysCompleted: 1, rowsFailed: 0 });
        const [link] = await f.db
            .select()
            .from(providerLinks)
            .where(eq(providerLinks.subscriptionId, f.id));
        expect(link?.providerId).toBe(created.authorizationId);
        const [key] = await f.keys();
        expect(key?.completedAt).not.toBeNull();
        expect(key?.result).toEqual({
            authorizationId: created.authorizationId,
            applied: false,
            fields: [field === 'currency' ? 'amount' : field]
        });
        expect(key?.result).not.toHaveProperty('checkoutUrl');
    });

    it('also refuses mismatched terms when healing an already linked open key', async () => {
        const f = await fixture(kind);
        const created = await f.createLoose();
        await f.db.insert(providerLinks).values({
            subscriptionId: f.id,
            provider: 'MERCADO_PAGO',
            providerId: created.authorizationId
        });
        const read = f.provider.readAuthorization.bind(f.provider);
        vi.spyOn(f.provider, 'readAuthorization').mockImplementation(async (input) => {
            const result = await read(input);
            return {
                ...result,
                snapshot: { ...result.snapshot, amount: { amountMinor: 1, currency: 'ARS' } }
            };
        });
        expect(await f.sweep()).toMatchObject({ linked: 0, keysCompleted: 1, rowsFailed: 0 });
        expect((await f.keys())[0]?.result).toMatchObject({ applied: false, fields: ['amount'] });
    });

    it('completes matching terms with a reusable checkout', async () => {
        const f = await fixture(kind);
        const created = await f.createLoose();
        expect(await f.sweep()).toMatchObject({ linked: 1, keysCompleted: 1, rowsFailed: 0 });
        expect((await f.keys())[0]?.result).toMatchObject({
            authorizationId: created.authorizationId,
            applied: true,
            checkoutUrl: expect.stringMatching(/^https:/)
        });
    });
});

describe('agreement recreation context', () => {
    it.each(['pt', 'en', 'unsupported', null])('AC-3.13 uses account locale %s', async (locale) => {
        const f = await fixture();
        await f.db
            .update(users)
            .set({ settings: { language: locale ?? undefined } })
            .where(eq(users.id, f.userId));
        const create = vi.spyOn(f.provider, 'authorize');
        expect(await f.sweep()).toMatchObject({ recreated: 1, rowsFailed: 0 });
        expect(create.mock.calls[0]?.[0]).toMatchObject({
            reference: f.id,
            returnUrl: `https://example.test/${locale === 'pt' || locale === 'en' ? locale : 'es'}/acuerdo/resultado/`
        });
    });

    it('a failed row leaves the other row recoverable in the same sweep', async () => {
        const f = await fixture();
        const other = await fixture();
        const created = await other.provider.authorize({
            reference: f.id,
            amount: { amountMinor: 1500, currency: 'ARS' },
            cadence: { everyMonths: 1 },
            reason: 'Failure fixture',
            returnUrl: other.ports.returnUrl,
            payerEmail: 'failure@example.test'
        });
        await f.db
            .update(subscriptions)
            .set({ declaredPayerEmail: 'failure@example.test' })
            .where(eq(subscriptions.id, f.id));
        const read = other.provider.readAuthorization.bind(other.provider);
        vi.spyOn(other.provider, 'readAuthorization').mockImplementation(async (input) => {
            if (input.authorizationId === created.authorizationId)
                throw new Error('Temporary read failure');
            return read(input);
        });
        const summary = await other.sweep();
        expect(summary).toMatchObject({ rowsFailed: 1, recreated: 1 });
        expect(summary.failures).toMatchObject([{ subscriptionId: f.id }]);
        expect((await other.keys()).some(({ completedAt }) => completedAt !== null)).toBe(true);
    });
});
