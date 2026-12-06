/**
 * HOS-2726: the creations sweep must not recreate a creation the provider REJECTED.
 *
 * A 4xx from the provider is deterministic (e.g. "Both payer and collector must be real or
 * test users"): minting a new key and calling `authorize` again only repeats the same
 * rejection. On staging the sweep did exactly that every 30 minutes, 116 times, because the
 * recreate branch read the newest key's age but never its stored result, and a rejected
 * recreation never recorded its attempt, so the HOS-1999 backoff never escalated.
 *
 * A throttled (429, HOS-1976) or incomplete key still recreates, and the search step still
 * runs for a rejected row so a pending preapproval naming it is linked.
 */
import {
    creationSweepModel,
    eq,
    idempotencyKeys,
    providerLinks,
    subscriptionModel
} from '@repo/db';
import { type LogEntry, registerHook, unregisterHook } from '@repo/logger';
import { PaymentProviderError } from '@repo/payments';
import type { FakePaymentProvider } from '@repo/payments/fake';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdjustableClock } from '../../../../test-clock/src/adjustable-clock.js';
import {
    CREATION_GRACE_MS,
    runCreationsSweep
} from '../../../src/services/billing/reconciliation/creations/creations-sweep.service.js';
import {
    rejectedCreationResult,
    throttledCreationResult
} from '../../../src/services/billing/subscription/resolve-live-commitment.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    createReconciliationFake,
    resetSeededReconciliationInventory,
    seedPendingCreation,
    withSeededPendingCreations
} from './reconciliation-sweep-fixtures.js';
import {
    exposed,
    LEAK_PROBE_EMAIL,
    LEAK_PROBE_FRAGMENTS,
    leakyKeyWriteError
} from './support/leaky-write-error';

afterAll(closeServiceTestPool);
beforeEach(resetSeededReconciliationInventory);

type Clock = ReturnType<typeof createAdjustableClock>;
type Row = Awaited<ReturnType<typeof seedPendingCreation>>;

const MINUTE = 60_000;
const KEY_CREATED_AT = new Date('2026-11-20T12:00:00.000Z');

/** A clock `minutes` after the row's only creation key was written. */
function clockAt(minutes: number): Clock {
    return createAdjustableClock({ start: new Date(KEY_CREATED_AT.getTime() + minutes * MINUTE) });
}

function sweep(fake: FakePaymentProvider, time: Clock) {
    return withSeededPendingCreations(() =>
        runCreationsSweep(
            {},
            { provider: fake, clock: time, returnUrl: 'https://example.test', random: () => 0 }
        )
    );
}

/** Rewrites the row's only creation key: its age and, when given, its completed result. */
async function setOnlyKey(row: Row, result: Record<string, unknown> | null): Promise<void> {
    await getServiceTestDb()
        .update(idempotencyKeys)
        .set({
            createdAt: KEY_CREATED_AT,
            result,
            completedAt: result ? KEY_CREATED_AT : null
        })
        .where(eq(idempotencyKeys.key, row.key!));
}

function creationKeysOf(row: Row) {
    return getServiceTestDb()
        .select()
        .from(idempotencyKeys)
        .where(eq(idempotencyKeys.subjectId, row.subscription.id));
}

async function attemptOf(row: Row) {
    const [attempt] = await creationSweepModel.listAttempts({
        subscriptionIds: [row.subscription.id]
    });
    return attempt;
}

function authorizeFor(fake: FakePaymentProvider, row: Row, reason = 'test') {
    return fake.authorize({
        reference: row.subscription.id,
        amount: { amountMinor: 250000, currency: 'ARS' },
        cadence: { everyMonths: 1 },
        reason,
        returnUrl: 'https://example.test',
        payerEmail: row.userEmail!
    });
}

function rejection(): PaymentProviderError {
    return new PaymentProviderError({
        code: 'REJECTED',
        capability: 'authorize',
        message: 'Both payer and collector must be real or test users'
    });
}

describe('HOS-2726 creations sweep never recreates a rejected creation', () => {
    it('skips a rejected row on every due tick, records the attempt and backs off to 60 minutes', async () => {
        const time = clockAt(30);
        const { fake } = createReconciliationFake(time);
        const row = await seedPendingCreation();
        await setOnlyKey(row, rejectedCreationResult());
        const authorize = vi.spyOn(fake, 'authorize');
        const search = vi.spyOn(fake, 'searchAuthorizations');

        const first = await sweep(fake, time);
        expect(first).toMatchObject({ recreated: 0, skippedRejected: 1, rowsFailed: 0 });
        expect(await attemptOf(row)).toMatchObject({
            attempts: 1,
            nextSearchAt: new Date(KEY_CREATED_AT.getTime() + 45 * MINUTE),
            resetMarker: row.key
        });

        time.advance({ ms: 30 * MINUTE });
        const second = await sweep(fake, time);
        expect(second).toMatchObject({ recreated: 0, skippedRejected: 1 });
        expect(await attemptOf(row)).toMatchObject({
            attempts: 2,
            nextSearchAt: new Date(KEY_CREATED_AT.getTime() + 120 * MINUTE)
        });

        time.advance({ ms: 30 * MINUTE });
        const notDue = await sweep(fake, time);
        expect(notDue).toMatchObject({ skippedNotDue: 1, skippedRejected: 0, recreated: 0 });

        time.advance({ ms: 30 * MINUTE });
        const third = await sweep(fake, time);
        expect(third).toMatchObject({ recreated: 0, skippedRejected: 1 });
        const attempt = await attemptOf(row);
        expect(attempt?.attempts).toBe(3);
        expect(attempt!.nextSearchAt.getTime() - time.now().getTime()).toBeGreaterThanOrEqual(
            60 * MINUTE
        );

        expect(search).toHaveBeenCalledTimes(3);
        expect(authorize).not.toHaveBeenCalled();
        expect(await creationKeysOf(row)).toHaveLength(1);
    });

    it('records the attempt when its own recreation ends rejected, then stops recreating', async () => {
        const time = clockAt(30);
        const { fake } = createReconciliationFake(time);
        const row = await seedPendingCreation();
        await setOnlyKey(row, null);
        const authorize = vi.spyOn(fake, 'authorize').mockRejectedValue(rejection());

        const rejected = await sweep(fake, time);
        expect(rejected).toMatchObject({ recreated: 0, rowsFailed: 1 });
        expect(authorize).toHaveBeenCalledTimes(1);
        const keys = await creationKeysOf(row);
        expect(keys).toHaveLength(2);
        const minted = keys.find((key) => key.key !== row.key);
        // HOS-2728: the sweep sent the row's lookup email, kept on the key for a later search.
        expect(minted?.result).toEqual(rejectedCreationResult({ payerEmail: row.userEmail! }));
        expect(await attemptOf(row)).toMatchObject({
            attempts: 1,
            nextSearchAt: new Date(time.now().getTime() + 15 * MINUTE),
            resetMarker: minted?.key
        });

        // Past the minted key's grace period, the rejected recreation still backed the row off
        // instead of leaving it due on the next tick.
        time.advance({ ms: CREATION_GRACE_MS + MINUTE });
        expect(await sweep(fake, time)).toMatchObject({ skippedNotDue: 1, recreated: 0 });

        time.advance({ ms: 15 * MINUTE });
        expect(await sweep(fake, time)).toMatchObject({ skippedRejected: 1, recreated: 0 });
        expect(await attemptOf(row)).toMatchObject({ attempts: 2, resetMarker: minted?.key });
        expect(authorize).toHaveBeenCalledTimes(1);
        expect(await creationKeysOf(row)).toHaveLength(2);
    });

    it('still recreates a throttled creation (HOS-1976)', async () => {
        const time = clockAt(30);
        const { fake } = createReconciliationFake(time);
        const row = await seedPendingCreation();
        await setOnlyKey(row, throttledCreationResult());
        const authorize = vi.spyOn(fake, 'authorize');

        const summary = await sweep(fake, time);
        expect(summary).toMatchObject({ recreated: 1, skippedRejected: 0, rowsFailed: 0 });
        expect(authorize).toHaveBeenCalledTimes(1);
        expect(await creationKeysOf(row)).toHaveLength(2);
    });

    it('leaves the row due when its own recreation is throttled (429), with the key completed as throttled', async () => {
        const time = clockAt(30);
        const { fake } = createReconciliationFake(time);
        const row = await seedPendingCreation();
        await setOnlyKey(row, null);
        const authorize = vi.spyOn(fake, 'authorize').mockRejectedValue(
            new PaymentProviderError({
                code: 'UNAVAILABLE',
                capability: 'authorize',
                message: 'Mercado Pago request failed (429)',
                transient: { kind: 'RATE_LIMITED' }
            })
        );

        const summary = await sweep(fake, time);

        expect(summary).toMatchObject({ recreated: 0, skippedRejected: 0, rowsFailed: 1 });
        expect(authorize).toHaveBeenCalledTimes(1);
        expect(await attemptOf(row)).toBeUndefined();
        const minted = (await creationKeysOf(row)).find((key) => key.key !== row.key);
        expect(minted?.result).toEqual(throttledCreationResult({ payerEmail: row.userEmail! }));
        expect(minted?.completedAt).toBeInstanceOf(Date);
    });

    it('does not recreate on a stale snapshot when S1 minted a newer key meanwhile', async () => {
        const time = clockAt(30);
        const { fake } = createReconciliationFake(time);
        const row = await seedPendingCreation();
        await setOnlyKey(row, throttledCreationResult());
        const s1RetryKey = crypto.randomUUID();
        const search = fake.searchAuthorizations.bind(fake);
        // The page was already read; S1's retry mints a key the provider rejects before the mint.
        vi.spyOn(fake, 'searchAuthorizations').mockImplementation(async (input) => {
            await getServiceTestDb().insert(idempotencyKeys).values({
                key: s1RetryKey,
                operation: 'PREAPPROVAL_CREATE',
                subjectId: row.subscription.id,
                createdAt: time.now(),
                result: rejectedCreationResult(),
                completedAt: time.now()
            });
            return search(input);
        });
        const authorize = vi.spyOn(fake, 'authorize');

        const summary = await sweep(fake, time);

        expect(summary).toMatchObject({ recreated: 0, skippedRaced: 1, rowsFailed: 0 });
        expect(authorize).not.toHaveBeenCalled();
        expect((await creationKeysOf(row)).map(({ key }) => key).sort()).toEqual(
            [row.key!, s1RetryKey].sort()
        );
    });

    it('still recreates an incomplete creation', async () => {
        const time = clockAt(30);
        const { fake } = createReconciliationFake(time);
        const row = await seedPendingCreation();
        await setOnlyKey(row, null);
        const authorize = vi.spyOn(fake, 'authorize');

        const summary = await sweep(fake, time);
        expect(summary).toMatchObject({ recreated: 1, skippedRejected: 0, rowsFailed: 0 });
        expect(authorize).toHaveBeenCalledTimes(1);
    });

    it('still links a pending preapproval naming a rejected row and cancels the late duplicate', async () => {
        const time = clockAt(30);
        const { fake } = createReconciliationFake(time);
        const row = await seedPendingCreation();
        await setOnlyKey(row, rejectedCreationResult());
        const older = await authorizeFor(fake, row);
        time.advance({ ms: 1_000 });
        const newer = await authorizeFor(fake, row, 'late duplicate');
        const authorize = vi.spyOn(fake, 'authorize');
        const cancel = vi.spyOn(fake, 'cancel');

        const summary = await sweep(fake, time);
        expect(summary).toMatchObject({
            linked: 1,
            duplicatesCancelled: 1,
            recreated: 0,
            skippedRejected: 0
        });
        const [link] = await getServiceTestDb()
            .select()
            .from(providerLinks)
            .where(eq(providerLinks.subscriptionId, row.subscription.id));
        expect(link?.providerId).toBe(newer.authorizationId);
        expect(cancel).toHaveBeenCalledExactlyOnceWith({ authorizationId: older.authorizationId });
        expect(authorize).not.toHaveBeenCalled();
    });
});

describe('HOS-2728 the sweep searches every unresolved creation, not only the current email', () => {
    it('409 under email A, then RP21 under email B: finds and links the preapproval under A', async () => {
        // Arrange: the first creation was sent with A and answered an ambiguous 409, but the
        // provider kept a preapproval under A. The same-row retry used B and got the measured RP21,
        // which overwrote the row's declared email with B.
        const time = clockAt(30);
        const { fake } = createReconciliationFake(time);
        const emailA = `first-${crypto.randomUUID()}@example.test`;
        const emailB = `second-${crypto.randomUUID()}@example.test`;
        const row = await seedPendingCreation({ declaredPayerEmail: emailB });
        await setOnlyKey(row, rejectedCreationResult({ payerEmail: emailA }));
        await getServiceTestDb()
            .insert(idempotencyKeys)
            .values({
                key: crypto.randomUUID(),
                operation: 'PREAPPROVAL_CREATE',
                subjectId: row.subscription.id,
                createdAt: new Date(KEY_CREATED_AT.getTime() + MINUTE),
                completedAt: new Date(KEY_CREATED_AT.getTime() + MINUTE),
                result: rejectedCreationResult({
                    refusal: 'PAYER_EMAIL_NOT_ACCEPTED',
                    ambiguousEarlier: true,
                    payerEmail: emailB
                })
            });
        const loose = await fake.authorize({
            reference: row.subscription.id,
            amount: { amountMinor: 250000, currency: 'ARS' },
            cadence: { everyMonths: 1 },
            reason: 'test',
            returnUrl: 'https://example.test',
            payerEmail: emailA
        });
        const search = vi.spyOn(fake, 'searchAuthorizations');
        const read = vi.spyOn(fake, 'readAuthorization');
        const authorize = vi.spyOn(fake, 'authorize');

        // Act
        const summary = await sweep(fake, time);

        // Assert: both emails searched, the candidate re-read by id, then linked
        expect(summary).toMatchObject({ linked: 1, recreated: 0, rowsFailed: 0 });
        expect(search).toHaveBeenCalledWith({ payerEmail: emailB });
        expect(search).toHaveBeenCalledWith({ payerEmail: emailA });
        expect(read).toHaveBeenCalledWith({ authorizationId: loose.authorizationId });
        const [link] = await getServiceTestDb()
            .select()
            .from(providerLinks)
            .where(eq(providerLinks.subscriptionId, row.subscription.id));
        expect(link?.providerId).toBe(loose.authorizationId);
        expect(authorize).not.toHaveBeenCalled();
    });

    it('does not search the email of a measured refusal, which created nothing', async () => {
        // Arrange
        const time = clockAt(30);
        const { fake } = createReconciliationFake(time);
        const measuredEmail = `measured-${crypto.randomUUID()}@example.test`;
        const row = await seedPendingCreation();
        await setOnlyKey(
            row,
            rejectedCreationResult({ refusal: 'NOT_CREATED', payerEmail: measuredEmail })
        );
        const search = vi.spyOn(fake, 'searchAuthorizations');

        // Act
        await sweep(fake, time);

        // Assert
        expect(search).not.toHaveBeenCalledWith({ payerEmail: measuredEmail });
        expect(search).toHaveBeenCalledTimes(1);
    });
});

describe('HOS-2728 one failed email search never discards or fakes an answer', () => {
    function incompleteList(): PaymentProviderError {
        return new PaymentProviderError({
            code: 'UNAVAILABLE',
            capability: 'read',
            message: 'Mercado Pago search returned an incomplete list'
        });
    }

    it('links the hit under A even though the search under B failed', async () => {
        // Arrange
        const time = clockAt(30);
        const { fake } = createReconciliationFake(time);
        const emailA = `first-${crypto.randomUUID()}@example.test`;
        const emailB = `second-${crypto.randomUUID()}@example.test`;
        const row = await seedPendingCreation({ declaredPayerEmail: emailB });
        await setOnlyKey(row, rejectedCreationResult({ payerEmail: emailA }));
        const loose = await fake.authorize({
            reference: row.subscription.id,
            amount: { amountMinor: 250000, currency: 'ARS' },
            cadence: { everyMonths: 1 },
            reason: 'test',
            returnUrl: 'https://example.test',
            payerEmail: emailA
        });
        const search = fake.searchAuthorizations.bind(fake);
        vi.spyOn(fake, 'searchAuthorizations').mockImplementation(async (input) => {
            if (input.payerEmail === emailB) throw incompleteList();
            return search(input);
        });
        const read = vi.spyOn(fake, 'readAuthorization');

        // Act
        const summary = await sweep(fake, time);

        // Assert
        expect(summary).toMatchObject({ linked: 1, recreated: 0, rowsFailed: 0 });
        expect(read).toHaveBeenCalledWith({ authorizationId: loose.authorizationId });
        const [link] = await getServiceTestDb()
            .select()
            .from(providerLinks)
            .where(eq(providerLinks.subscriptionId, row.subscription.id));
        expect(link?.providerId).toBe(loose.authorizationId);
    });

    it('with no hit and a failed search, retries the row instead of recreating it', async () => {
        // Arrange: a throttled creation the sweep would otherwise recreate, sent with A; the
        // row now declares B. The search under A fails, the one under B finds nothing.
        const time = clockAt(30);
        const { fake } = createReconciliationFake(time);
        const emailA = `first-${crypto.randomUUID()}@example.test`;
        const emailB = `second-${crypto.randomUUID()}@example.test`;
        const row = await seedPendingCreation({ declaredPayerEmail: emailB });
        await setOnlyKey(row, throttledCreationResult({ payerEmail: emailA }));
        const search = fake.searchAuthorizations.bind(fake);
        vi.spyOn(fake, 'searchAuthorizations').mockImplementation(async (input) => {
            if (input.payerEmail === emailA) throw incompleteList();
            return search(input);
        });
        const authorize = vi.spyOn(fake, 'authorize');

        // Act
        const summary = await sweep(fake, time);

        // Assert: failed and still due, nothing recreated, no clean attempt recorded
        expect(summary).toMatchObject({ recreated: 0, rowsFailed: 1, linked: 0 });
        expect(authorize).not.toHaveBeenCalled();
        expect(await attemptOf(row)).toBeUndefined();
        expect(await creationKeysOf(row)).toHaveLength(1);
    });
});

describe('HOS-2728 a failed key-result write in the sweep never logs the payer email', () => {
    it('logs the sanitized failure and leaves the row due', async () => {
        // Arrange: the sweep recreates a throttled creation; the provider refuses it and the
        // key update that records the refusal times out
        const time = clockAt(30);
        const { fake } = createReconciliationFake(time);
        const row = await seedPendingCreation({ declaredPayerEmail: LEAK_PROBE_EMAIL });
        await setOnlyKey(row, throttledCreationResult());
        vi.spyOn(fake, 'authorize').mockRejectedValueOnce(rejection());
        vi.spyOn(subscriptionModel, 'recordCreationRejected').mockRejectedValueOnce(
            leakyKeyWriteError({ payerEmail: LEAK_PROBE_EMAIL })
        );
        const entries: LogEntry[] = [];
        registerHook('hos-2728-sweep-key-write-leak', (entry) => {
            entries.push(entry);
        });

        // Act
        const summary = await sweep(fake, time).finally(() =>
            unregisterHook('hos-2728-sweep-key-write-leak')
        );

        // Assert
        expect(summary).toMatchObject({ recreated: 0, rowsFailed: 1 });
        expect(summary.failures).toEqual([
            {
                subscriptionId: row.subscription.id,
                message:
                    'Creation key write failed (operation: recordCreationRejected, sqlstate: 57014)'
            }
        ]);
        const sweepErrors = entries.filter(
            (entry) => entry.level === 'ERROR' && entry.category === 'billing-creations-sweep'
        );
        expect(sweepErrors.length).toBeGreaterThan(0);
        const seen = exposed({ summary, entries });
        for (const fragment of LEAK_PROBE_FRAGMENTS) expect(seen).not.toContain(fragment);
    });
});

describe('HOS-2728 a stale hit is no answer while another search failed', () => {
    it('A fails, B finds a pending authorization that reads cancelled by id: the row retries', async () => {
        // Arrange: a throttled creation the sweep would otherwise recreate, sent with A; the row
        // declares B. The search under A fails; the one under B lists an authorization as
        // pending that its read by id already sees cancelled.
        const time = clockAt(30);
        const { fake } = createReconciliationFake(time);
        const emailA = `first-${crypto.randomUUID()}@example.test`;
        const emailB = `second-${crypto.randomUUID()}@example.test`;
        const row = await seedPendingCreation({ declaredPayerEmail: emailB });
        await setOnlyKey(row, throttledCreationResult({ payerEmail: emailA }));
        const stale = await fake.authorize({
            reference: row.subscription.id,
            amount: { amountMinor: 250000, currency: 'ARS' },
            cadence: { everyMonths: 1 },
            reason: 'test',
            returnUrl: 'https://example.test',
            payerEmail: emailB
        });
        const search = fake.searchAuthorizations.bind(fake);
        vi.spyOn(fake, 'searchAuthorizations').mockImplementation(async (input) => {
            if (input.payerEmail === emailA)
                throw new PaymentProviderError({
                    code: 'UNAVAILABLE',
                    capability: 'read',
                    message: 'Mercado Pago search returned an incomplete list'
                });
            return search(input);
        });
        const readAuthorization = fake.readAuthorization.bind(fake);
        vi.spyOn(fake, 'readAuthorization').mockImplementation(async (input) => {
            const read = await readAuthorization(input);
            return input.authorizationId === stale.authorizationId
                ? { ...read, snapshot: { ...read.snapshot, status: 'cancelled' } }
                : read;
        });
        const authorize = vi.spyOn(fake, 'authorize');

        // Act
        const summary = await sweep(fake, time);

        // Assert
        expect(summary).toMatchObject({ rowsFailed: 1, recreated: 0, linked: 0 });
        expect(authorize).not.toHaveBeenCalled();
        expect(await attemptOf(row)).toBeUndefined();
        expect(await creationKeysOf(row)).toHaveLength(1);
    });
});
