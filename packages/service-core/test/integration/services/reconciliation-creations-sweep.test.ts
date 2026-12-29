import {
    creationSweepModel,
    emailOutbox,
    eq,
    idempotencyKeys,
    providerLinks,
    reconciliationMarks,
    subscriptionModel,
    subscriptions
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdjustableClock } from '../../../../test-clock/src/adjustable-clock.js';
import {
    CREATION_GRACE_MS,
    CREATION_RECREATE_AFTER_MS,
    runCreationsSweep
} from '../../../src/services/billing/reconciliation/creations/creations-sweep.service.js';
import { resolveLiveCommitmentReuse } from '../../../src/services/billing/subscription/resolve-live-commitment.js';
import { closeServiceTestPool, getServiceTestDb, getServiceTestPool } from './helpers.js';
import {
    createReconciliationFake,
    resetSeededReconciliationInventory,
    seedPendingCreation,
    seedSubscription,
    withSeededPendingCreations
} from './reconciliation-sweep-fixtures.js';

afterAll(closeServiceTestPool);
beforeEach(resetSeededReconciliationInventory);

describe('TEST:B11:23 creations sweep over the fake', () => {
    it('retries searches on cadence, resets for a new create key, and retries a failed search immediately', async () => {
        const createdAt = new Date('2026-10-20T12:00:00.000Z');
        const time = createAdjustableClock({ start: new Date(createdAt.getTime() + 4 * 60_000) });
        const { fake } = createReconciliationFake(time);
        const row = await seedPendingCreation({ declaredPayerEmail: 'cadence@example.test' });
        await getServiceTestDb()
            .update(idempotencyKeys)
            .set({ createdAt })
            .where(eq(idempotencyKeys.key, row.key!));
        const search = vi.spyOn(fake, 'searchAuthorizations').mockResolvedValue({
            authorizations: [
                {
                    authorizationId: 'cancelled-cadence-result',
                    createdAt: createdAt.toISOString(),
                    reference: row.subscription.id,
                    status: 'cancelled'
                }
            ]
        });
        const run = () =>
            withSeededPendingCreations(() =>
                runCreationsSweep(
                    {},
                    {
                        provider: fake,
                        clock: time,
                        returnUrl: 'https://example.test',
                        random: () => 0
                    }
                )
            );

        await run();
        expect(search).toHaveBeenCalledTimes(0);
        time.advance({ ms: 60_000 });
        await run();
        expect(search).toHaveBeenCalledTimes(1);
        time.advance({ ms: 14 * 60_000 });
        await run();
        expect(search).toHaveBeenCalledTimes(1);
        time.advance({ ms: 60_000 });
        await run();
        expect(search).toHaveBeenCalledTimes(2);
        time.advance({ ms: 59 * 60_000 });
        await run();
        expect(search).toHaveBeenCalledTimes(2);
        time.advance({ ms: 60_000 });
        await run();
        expect(search).toHaveBeenCalledTimes(3);

        time.advance({ ms: 60_000 });
        const newKey = await creationSweepModel.mintCreateKeyIfUnlinked({
            subscriptionId: row.subscription.id,
            createdAt: time.now(),
            expectedNewestKey: row.key
        });
        expect(newKey).not.toBeNull();
        await run();
        expect(search).toHaveBeenCalledTimes(3);
        time.advance({ ms: 5 * 60_000 });
        await run();
        expect(search).toHaveBeenCalledTimes(4);
        time.advance({ ms: 14 * 60_000 });
        await run();
        expect(search).toHaveBeenCalledTimes(4);
        time.advance({ ms: 60_000 });
        await run();
        expect(search).toHaveBeenCalledTimes(5);

        const failingTime = createAdjustableClock({
            start: new Date(createdAt.getTime() + 5 * 60_000)
        });
        const failingProvider = createReconciliationFake(failingTime).fake;
        const failingRow = await seedPendingCreation({
            declaredPayerEmail: 'failure@example.test'
        });
        await getServiceTestDb()
            .update(idempotencyKeys)
            .set({ createdAt })
            .where(eq(idempotencyKeys.key, failingRow.key!));
        const failingSearch = vi
            .spyOn(failingProvider, 'searchAuthorizations')
            .mockRejectedValueOnce(new Error('temporary provider failure'))
            .mockResolvedValue({ authorizations: [] });
        const retry = () =>
            withSeededPendingCreations(() =>
                runCreationsSweep(
                    {},
                    {
                        provider: failingProvider,
                        clock: failingTime,
                        returnUrl: 'https://example.test',
                        random: () => 0
                    }
                )
            );
        await retry();
        await retry();
        expect(failingSearch).toHaveBeenCalledTimes(2);
    });

    it('shares one provider search across due rows with the same payer email', async () => {
        const time = createAdjustableClock({ start: new Date(Date.now() + 10 * 60_000) });
        const { fake } = createReconciliationFake(time);
        await seedPendingCreation({ declaredPayerEmail: 'shared@example.test' });
        await seedPendingCreation({ declaredPayerEmail: 'shared@example.test' });
        const search = vi.spyOn(fake, 'searchAuthorizations');
        await withSeededPendingCreations(() =>
            runCreationsSweep(
                {},
                { provider: fake, clock: time, returnUrl: 'https://example.test', random: () => 0 }
            )
        );
        expect(search).toHaveBeenCalledExactlyOnceWith({ payerEmail: 'shared@example.test' });
    });

    it('stops before searching the next creation row when its budget signal aborts', async () => {
        const time = createAdjustableClock({ start: new Date(Date.now() + 6 * 60_000) });
        const { fake } = createReconciliationFake(time);
        await seedPendingCreation({ declaredPayerEmail: 'first@example.test' });
        await seedPendingCreation({ declaredPayerEmail: 'second@example.test' });
        const controller = new AbortController();
        const search = fake.searchAuthorizations.bind(fake);
        const searchSpy = vi
            .spyOn(fake, 'searchAuthorizations')
            .mockImplementation(async (input) => {
                const result = await search(input);
                controller.abort();
                return result;
            });
        const summary = await withSeededPendingCreations(() =>
            runCreationsSweep(
                { signal: controller.signal },
                { provider: fake, clock: time, returnUrl: 'https://example.test', random: () => 0 }
            )
        );
        expect(summary).toMatchObject({ rowsExamined: 1, stoppedOnBudget: true });
        expect(searchSpy).toHaveBeenCalledTimes(1);
    });

    it('TEST:1730:4 finds a loose preapproval only under the declared email', async () => {
        const time = createAdjustableClock({ start: new Date(Date.now() + 20 * 60_000) });
        const { fake } = createReconciliationFake(time);
        const row = await seedPendingCreation({ declaredPayerEmail: 'declared@example.test' });
        const created = await fake.authorize({
            reference: row.subscription.id,
            amount: { amountMinor: 250000, currency: 'ARS' },
            cadence: { everyMonths: 1 },
            reason: 'test',
            returnUrl: 'https://example.test',
            payerEmail: 'declared@example.test'
        });
        const search = vi.spyOn(fake, 'searchAuthorizations');
        const summary = await withSeededPendingCreations(() =>
            runCreationsSweep(
                {},
                { provider: fake, clock: time, returnUrl: 'https://example.test', random: () => 0 }
            )
        );
        expect(search).toHaveBeenCalledWith({ payerEmail: 'declared@example.test' });
        expect(
            search.mock.calls.every(([filters]) => Object.keys(filters).join(',') === 'payerEmail')
        ).toBe(true);
        expect(summary.linked).toBe(1);
        expect(
            (
                await getServiceTestDb()
                    .select()
                    .from(providerLinks)
                    .where(eq(providerLinks.subscriptionId, row.subscription.id))
            )[0]?.providerId
        ).toBe(created.authorizationId);
    });

    it('TEST:1730:4 recreates with the declared email after an empty search', async () => {
        const time = createAdjustableClock({
            start: new Date(Date.now() + CREATION_RECREATE_AFTER_MS + 60_000)
        });
        const { fake } = createReconciliationFake(time);
        const row = await seedPendingCreation({ declaredPayerEmail: 'declared@example.test' });
        const authorize = vi.spyOn(fake, 'authorize');
        const search = vi.spyOn(fake, 'searchAuthorizations');
        await withSeededPendingCreations(() =>
            runCreationsSweep(
                {},
                { provider: fake, clock: time, returnUrl: 'https://example.test', random: () => 0 }
            )
        );
        expect(search).toHaveBeenCalledWith({ payerEmail: 'declared@example.test' });
        expect(authorize).toHaveBeenCalledWith(
            expect.objectContaining({ payerEmail: 'declared@example.test' })
        );
        expect(row.subscription.userId).toBeTruthy();
    });

    it('TEST:1730:4 legacy NULL rows search by the account email; links only matching pending creations', async () => {
        const time = createAdjustableClock({ start: new Date(Date.now() + 20 * 60_000) });
        const { fake } = createReconciliationFake(time);
        const row = await seedPendingCreation();
        const other = await seedPendingCreation();
        const input = {
            reference: row.subscription.id,
            amount: { amountMinor: 250000, currency: 'ARS' as const },
            cadence: { everyMonths: 1 },
            reason: 'test',
            returnUrl: 'https://example.test',
            payerEmail: row.userEmail!
        };
        const old = await fake.authorize(input);
        time.advance({ ms: 1000 });
        const newest = await fake.authorize(input);
        const foreign = await fake.authorize({ ...input, reference: other.subscription.id });
        const cancel = vi.spyOn(fake, 'cancel');
        const search = vi.spyOn(fake, 'searchAuthorizations');
        const summary = await withSeededPendingCreations(() =>
            runCreationsSweep(
                {},
                { provider: fake, clock: time, returnUrl: 'https://example.test' }
            )
        );
        const [link] = await getServiceTestDb()
            .select()
            .from(providerLinks)
            .where(eq(providerLinks.subscriptionId, row.subscription.id));
        expect(link?.providerId).toBe(newest.authorizationId);
        expect(cancel).toHaveBeenCalledExactlyOnceWith({ authorizationId: old.authorizationId });
        expect(
            (await fake.readAuthorization({ authorizationId: foreign.authorizationId })).snapshot
                .status
        ).toBe('pending');
        expect(search).toHaveBeenCalledWith({ payerEmail: row.userEmail });
        expect(summary.rowsFailed).toBe(0);
        expect(
            (
                await getServiceTestDb()
                    .select()
                    .from(subscriptions)
                    .where(eq(subscriptions.id, row.subscription.id))
            )[0]?.status
        ).toBe('PENDING_AUTHORIZATION');
        expect(
            await getServiceTestDb()
                .select()
                .from(emailOutbox)
                .where(eq(emailOutbox.recipientUserId, row.subscription.userId!))
        ).toHaveLength(0);
        expect(
            await getServiceTestDb()
                .select()
                .from(reconciliationMarks)
                .where(eq(reconciliationMarks.subscriptionId, row.subscription.id))
        ).toHaveLength(0);
    });

    it('HOS-1999: a failed action leaves the row due on the next tick; a clean one backs off', async () => {
        const time = createAdjustableClock({ start: new Date(Date.now() + 20 * 60_000) });
        const { fake } = createReconciliationFake(time);
        const row = await seedPendingCreation();
        const input = {
            reference: row.subscription.id,
            amount: { amountMinor: 250000, currency: 'ARS' as const },
            cadence: { everyMonths: 1 },
            reason: 'test',
            returnUrl: 'https://example.test',
            payerEmail: row.userEmail!
        };
        await fake.authorize(input);
        time.advance({ ms: 1_000 });
        await fake.authorize({ ...input, reason: 'second' });
        const search = vi.spyOn(fake, 'searchAuthorizations');
        const cancel = vi
            .spyOn(fake, 'cancel')
            .mockRejectedValueOnce(new Error('temporary cancel failure'));
        const run = () =>
            withSeededPendingCreations(() =>
                runCreationsSweep(
                    {},
                    {
                        provider: fake,
                        clock: time,
                        returnUrl: 'https://example.test',
                        random: () => 0
                    }
                )
            );

        const failed = await run();
        expect(failed.rowsFailed).toBe(1);
        expect(search).toHaveBeenCalledTimes(1);
        expect(
            await creationSweepModel.listAttempts({ subscriptionIds: [row.subscription.id] })
        ).toEqual([]);

        // No time passes: the failed cancel did not advance the backoff.
        const retried = await run();
        expect(retried.rowsFailed).toBe(0);
        expect(search).toHaveBeenCalledTimes(2);
        expect(cancel).toHaveBeenCalledTimes(2);
        const [attempt] = await creationSweepModel.listAttempts({
            subscriptionIds: [row.subscription.id]
        });
        expect(attempt?.attempts).toBe(1);

        // The clean run recorded its attempt, so the next tick is not due.
        await run();
        expect(search).toHaveBeenCalledTimes(2);
    });

    it('uses only payerEmail and cancels a late pending on later runs once', async () => {
        const time = createAdjustableClock({ start: new Date(Date.now() + 20 * 60_000) });
        const { fake } = createReconciliationFake(time);
        const row = await seedPendingCreation();
        const input = {
            reference: row.subscription.id,
            amount: { amountMinor: 250000, currency: 'ARS' as const },
            cadence: { everyMonths: 1 },
            reason: 'test',
            returnUrl: 'https://example.test',
            payerEmail: row.userEmail!
        };
        const original = await fake.authorize(input);
        await withSeededPendingCreations(() =>
            runCreationsSweep(
                {},
                { provider: fake, clock: time, returnUrl: 'https://example.test', random: () => 0 }
            )
        );
        const late = await fake.authorize({ ...input, reason: 'late' });
        time.advance({ ms: 15 * 60_000 + 1 });
        const cancel = vi.spyOn(fake, 'cancel');
        const search = vi.spyOn(fake, 'searchAuthorizations');
        await withSeededPendingCreations(() =>
            runCreationsSweep(
                {},
                { provider: fake, clock: time, returnUrl: 'https://example.test', random: () => 0 }
            )
        );
        expect(cancel).toHaveBeenCalledExactlyOnceWith({ authorizationId: late.authorizationId });
        search.mockResolvedValueOnce({
            authorizations: [
                {
                    authorizationId: late.authorizationId,
                    createdAt: time.now().toISOString(),
                    reference: row.subscription.id,
                    status: 'pending'
                }
            ]
        });
        time.advance({ ms: 60 * 60_000 + 1 });
        const repeated = await withSeededPendingCreations(() =>
            runCreationsSweep(
                {},
                { provider: fake, clock: time, returnUrl: 'https://example.test', random: () => 0 }
            )
        );
        expect(repeated.alreadyCancelled).toBe(1);
        expect(cancel).toHaveBeenCalledTimes(1);
        expect(search).toHaveBeenCalledWith({ payerEmail: row.userEmail });
        expect(
            search.mock.calls.every(([arg]) => Object.keys(arg).join(',') === 'payerEmail')
        ).toBe(true);
        expect(original.authorizationId).toBeDefined();
    });

    it('waits through the creation grace period and skips rows without a usable email', async () => {
        const time = createAdjustableClock({ start: new Date(Date.now() + 60_000) });
        const { fake } = createReconciliationFake(time);
        const fresh = await seedPendingCreation();
        const search = vi.spyOn(fake, 'searchAuthorizations');
        const summary = await withSeededPendingCreations(() =>
            runCreationsSweep(
                {},
                { provider: fake, clock: time, returnUrl: 'https://example.test' }
            )
        );
        expect(summary.skippedTooFresh).toBe(1);
        expect(search).not.toHaveBeenCalled();
        time.advance({ ms: CREATION_GRACE_MS + 1 });
        const { userId } = fresh.subscription;
        await getServiceTestPool().query("UPDATE users SET email = '' WHERE id = $1", [userId]);
        const noEmail = await withSeededPendingCreations(() =>
            runCreationsSweep(
                {},
                { provider: fake, clock: time, returnUrl: 'https://example.test' }
            )
        ).finally(() =>
            // The row is committed and the email is unique: another file may need the empty one.
            getServiceTestPool().query('UPDATE users SET email = $2 WHERE id = $1', [
                userId,
                fresh.userEmail
            ])
        );
        expect(noEmail.skippedNoEmail).toBe(1);
        expect(search).not.toHaveBeenCalled();
    });

    it('does not cancel when an id re-read no longer names the searched row', async () => {
        const time = createAdjustableClock({ start: new Date(Date.now() + 20 * 60_000) });
        const { fake } = createReconciliationFake(time);
        const row = await seedPendingCreation();
        const linked = await fake.authorize({
            reference: row.subscription.id,
            amount: { amountMinor: 250000, currency: 'ARS' },
            cadence: { everyMonths: 1 },
            reason: 'test linked creation',
            returnUrl: 'https://example.test',
            payerEmail: row.userEmail!
        });
        await getServiceTestDb().insert(providerLinks).values({
            subscriptionId: row.subscription.id,
            provider: 'MERCADO_PAGO',
            providerId: linked.authorizationId
        });
        time.advance({ ms: CREATION_GRACE_MS + 1 });
        const unrelated = await seedSubscription({ status: 'ACTIVE', withLink: true, fake });
        const authId = unrelated.providerId!;
        vi.spyOn(fake, 'searchAuthorizations').mockResolvedValue({
            authorizations: [
                {
                    authorizationId: authId,
                    createdAt: time.now().toISOString(),
                    reference: row.subscription.id,
                    status: 'pending'
                }
            ]
        });
        const cancel = vi.spyOn(fake, 'cancel');
        const summary = await withSeededPendingCreations(() =>
            runCreationsSweep(
                {},
                { provider: fake, clock: time, returnUrl: 'https://example.test' }
            )
        );
        expect(cancel).not.toHaveBeenCalled();
        expect(summary).toMatchObject({ linked: 0, skippedRaced: 1 });
    });

    it('does not recreate while a different live provider state names the row', async () => {
        const time = createAdjustableClock({ start: new Date(Date.now() + 20 * 60_000) });
        const { fake } = createReconciliationFake(time);
        const row = await seedPendingCreation();
        const pending = await fake.authorize({
            reference: row.subscription.id,
            amount: { amountMinor: 250000, currency: 'ARS' },
            cadence: { everyMonths: 1 },
            reason: 'test',
            returnUrl: 'https://example.test',
            payerEmail: row.userEmail!
        });
        await fake.approve({ authorizationId: pending.authorizationId });
        const authorize = vi.spyOn(fake, 'authorize');
        const cancel = vi.spyOn(fake, 'cancel');
        const summary = await withSeededPendingCreations(() =>
            runCreationsSweep(
                {},
                { provider: fake, clock: time, returnUrl: 'https://example.test' }
            )
        );
        expect(summary.skippedLiveElsewhere).toBe(1);
        expect(authorize).not.toHaveBeenCalled();
        expect(cancel).not.toHaveBeenCalled();
        expect(
            await getServiceTestDb()
                .select()
                .from(providerLinks)
                .where(eq(providerLinks.subscriptionId, row.subscription.id))
        ).toHaveLength(0);
    });

    it('falls back to the next newest candidate when the first is cancelled on re-read', async () => {
        const time = createAdjustableClock({ start: new Date(Date.now() + 20 * 60_000) });
        const { fake } = createReconciliationFake(time);
        const row = await seedPendingCreation();
        const input = {
            reference: row.subscription.id,
            amount: { amountMinor: 250000, currency: 'ARS' as const },
            cadence: { everyMonths: 1 },
            reason: 'test',
            returnUrl: 'https://example.test',
            payerEmail: row.userEmail!
        };
        const older = await fake.authorize(input);
        time.advance({ ms: 1000 });
        const newer = await fake.authorize(input);
        await fake.cancel({ authorizationId: newer.authorizationId });
        vi.spyOn(fake, 'searchAuthorizations').mockResolvedValue({
            authorizations: [
                {
                    authorizationId: older.authorizationId,
                    createdAt: new Date(time.now().getTime() - 1000).toISOString(),
                    reference: row.subscription.id,
                    status: 'pending'
                },
                {
                    authorizationId: newer.authorizationId,
                    createdAt: time.now().toISOString(),
                    reference: row.subscription.id,
                    status: 'pending'
                }
            ]
        });
        const summary = await withSeededPendingCreations(() =>
            runCreationsSweep(
                {},
                { provider: fake, clock: time, returnUrl: 'https://example.test' }
            )
        );
        const [link] = await getServiceTestDb()
            .select()
            .from(providerLinks)
            .where(eq(providerLinks.subscriptionId, row.subscription.id));
        expect(link?.providerId).toBe(older.authorizationId);
        expect(summary.linked).toBe(1);
    });

    it('recreates only after the latest key ages past the retry threshold', async () => {
        const time = createAdjustableClock({ start: new Date(Date.now() + 60_000) });
        const { fake } = createReconciliationFake(time);
        const row = await seedPendingCreation();
        vi.spyOn(fake, 'searchAuthorizations').mockResolvedValue({ authorizations: [] });
        const recent = await withSeededPendingCreations(() =>
            runCreationsSweep(
                {},
                { provider: fake, clock: time, returnUrl: 'https://example.test' }
            )
        );
        expect(recent.recreated).toBe(0);
        await getServiceTestPool().query(
            "UPDATE idempotency_key SET created_at = $1 WHERE subject_id = $2 AND operation = 'PREAPPROVAL_CREATE'",
            [new Date(time.now().getTime() - CREATION_RECREATE_AFTER_MS), row.subscription.id]
        );
        time.advance({ ms: CREATION_RECREATE_AFTER_MS + 1 });
        let durableBeforeCall = false;
        const authorize = fake.authorize.bind(fake);
        vi.spyOn(fake, 'authorize').mockImplementation(async (input) => {
            const keys = await getServiceTestDb()
                .select()
                .from(idempotencyKeys)
                .where(eq(idempotencyKeys.subjectId, row.subscription.id));
            durableBeforeCall = keys.some((key) => key.key !== row.key && key.completedAt === null);
            return authorize(input);
        });
        const result = await withSeededPendingCreations(() =>
            runCreationsSweep(
                {},
                { provider: fake, clock: time, returnUrl: 'https://example.test' }
            )
        );
        expect(result.recreated).toBe(1);
        expect(
            (
                await getServiceTestDb()
                    .select()
                    .from(providerLinks)
                    .where(eq(providerLinks.subscriptionId, row.subscription.id))
            ).length
        ).toBe(1);
        expect(durableBeforeCall).toBe(true);
        const keys = await getServiceTestDb()
            .select()
            .from(idempotencyKeys)
            .where(eq(idempotencyKeys.subjectId, row.subscription.id));
        expect(keys).toHaveLength(2);
        expect(keys.find((key) => key.key === row.key)?.completedAt).toBeNull();
        const newest = keys.find((key) => key.key !== row.key);
        expect(newest?.completedAt).toBeInstanceOf(Date);
        const commitment = await subscriptionModel.findLiveCommitment({
            userId: row.subscription.userId!,
            vertical: 'accommodation'
        });
        expect(commitment?.idempotencyKey?.key).toBe(newest?.key);
        // HOS-1725: the recreated creation is reusable by S1's retry, not a 409.
        const reused = await resolveLiveCommitmentReuse({
            commitment: commitment!,
            billingOptionId: row.subscription.billingOptionId!,
            clock: time
        });
        expect(reused.checkoutUrl).toMatch(/^https:\/\//);
        expect(reused.authorizationId).toBe(
            (
                await getServiceTestDb()
                    .select()
                    .from(providerLinks)
                    .where(eq(providerLinks.subscriptionId, row.subscription.id))
            )[0]?.providerId
        );
    });

    it('recreates a principal with its own first charge date and plan reason', async () => {
        const time = createAdjustableClock({ start: new Date(Date.now() + 60_000) });
        const fake = new FakePaymentProvider({
            clock: time,
            idNamespace: crypto.randomUUID(),
            honestAbout: [
                { lie: 'M1', why: 'the creation must keep the first charge date it was sent' }
            ]
        });
        const row = await seedPendingCreation();
        // Whole seconds, as the provider keeps it: it drops the milliseconds.
        const firstChargeAt = new Date(time.now().getTime() + 5 * 86_400_000);
        firstChargeAt.setMilliseconds(0);
        await getServiceTestDb()
            .update(subscriptions)
            .set({ firstChargeAt })
            .where(eq(subscriptions.id, row.subscription.id));
        vi.spyOn(fake, 'searchAuthorizations').mockResolvedValue({ authorizations: [] });
        const authorize = vi.spyOn(fake, 'authorize');
        await getServiceTestPool().query(
            "UPDATE idempotency_key SET created_at = $1 WHERE subject_id = $2 AND operation = 'PREAPPROVAL_CREATE'",
            [new Date(time.now().getTime() - CREATION_RECREATE_AFTER_MS), row.subscription.id]
        );

        const result = await withSeededPendingCreations(() =>
            runCreationsSweep(
                {},
                { provider: fake, clock: time, returnUrl: 'https://example.test' }
            )
        );

        expect(result).toMatchObject({ recreated: 1, failures: [] });
        expect(authorize).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                reference: row.subscription.id,
                reason: 'Hospeda · Alojamiento Reconciliation',
                firstChargeAt: firstChargeAt.toISOString()
            })
        );
    });
});
