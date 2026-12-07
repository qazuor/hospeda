/**
 * HOS-2728: the creations sweep searches several payer emails for one row. A search that fails
 * is never an answer: it must not discard a hit from another email, and with no verified
 * candidate (none at all, or only stale ones) the row fails and stays due instead of being
 * recreated or recording a clean attempt.
 */
import { eq, providerLinks } from '@repo/db';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    rejectedCreationResult,
    throttledCreationResult
} from '../../../src/services/billing/subscription/resolve-live-commitment.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    createReconciliationFake,
    resetSeededReconciliationInventory,
    seedPendingCreation
} from './reconciliation-sweep-fixtures.js';
import {
    attemptOf,
    authorizeFor,
    clockAt,
    creationKeysOf,
    incompleteList,
    setOnlyKey,
    sweep
} from './support/creations-sweep-fixtures';

afterAll(closeServiceTestPool);
beforeEach(resetSeededReconciliationInventory);

describe('HOS-2728 one failed email search never discards or fakes an answer', () => {
    it('links the hit under A even though the search under B failed', async () => {
        // Arrange
        const time = clockAt(30);
        const { fake } = createReconciliationFake(time);
        const emailA = `first-${crypto.randomUUID()}@example.test`;
        const emailB = `second-${crypto.randomUUID()}@example.test`;
        const row = await seedPendingCreation({ declaredPayerEmail: emailB });
        await setOnlyKey(row, rejectedCreationResult({ payerEmail: emailA }));
        const loose = await authorizeFor(fake, row, { payerEmail: emailA });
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
        const stale = await authorizeFor(fake, row, { payerEmail: emailB });
        const search = fake.searchAuthorizations.bind(fake);
        vi.spyOn(fake, 'searchAuthorizations').mockImplementation(async (input) => {
            if (input.payerEmail === emailA) throw incompleteList();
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
