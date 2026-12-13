/**
 * Shared fixtures for the creations-sweep suites that rewrite a row's creation key (HOS-2726,
 * HOS-2728): a clock anchored to the key, the scoped sweep run, and readers of what it wrote.
 */
import { creationSweepModel, eq, idempotencyKeys } from '@repo/db';
import { PaymentProviderError } from '@repo/payments';
import type { FakePaymentProvider } from '@repo/payments/fake';
import { createAdjustableClock } from '../../../../../test-clock/src/adjustable-clock.js';
import { runCreationsSweep } from '../../../../src/services/billing/reconciliation/creations/creations-sweep.service.js';
import { getServiceTestDb } from '../helpers.js';
import {
    type seedPendingCreation,
    withSeededPendingCreations
} from '../reconciliation-sweep-fixtures.js';

export type Clock = ReturnType<typeof createAdjustableClock>;
export type Row = Awaited<ReturnType<typeof seedPendingCreation>>;

export const MINUTE = 60_000;
export const KEY_CREATED_AT = new Date('2026-11-20T12:00:00.000Z');

/** A clock `minutes` after the row's only creation key was written. */
export function clockAt(minutes: number): Clock {
    return createAdjustableClock({ start: new Date(KEY_CREATED_AT.getTime() + minutes * MINUTE) });
}

/** Runs the creations sweep over this test's seeded rows only. */
export function sweep(fake: FakePaymentProvider, time: Clock) {
    return withSeededPendingCreations(() =>
        runCreationsSweep(
            {},
            { provider: fake, clock: time, returnUrl: 'https://example.test', random: () => 0 }
        )
    );
}

/** Rewrites the row's only creation key: its age and, when given, its completed result. */
export async function setOnlyKey(row: Row, result: Record<string, unknown> | null): Promise<void> {
    await getServiceTestDb()
        .update(idempotencyKeys)
        .set({
            createdAt: KEY_CREATED_AT,
            result,
            completedAt: result ? KEY_CREATED_AT : null
        })
        .where(eq(idempotencyKeys.key, row.key!));
}

/** Every creation key of the row. */
export function creationKeysOf(row: Row) {
    return getServiceTestDb()
        .select()
        .from(idempotencyKeys)
        .where(eq(idempotencyKeys.subjectId, row.subscription.id));
}

/** The row's recorded sweep attempt, if any. */
export async function attemptOf(row: Row) {
    const [attempt] = await creationSweepModel.listAttempts({
        subscriptionIds: [row.subscription.id]
    });
    return attempt;
}

/** Creates an authorization at the fake naming the row, sent with `payerEmail`. */
export function authorizeFor(
    fake: FakePaymentProvider,
    row: Row,
    options: { readonly reason?: string; readonly payerEmail?: string } = {}
) {
    return fake.authorize({
        reference: row.subscription.id,
        amount: { amountMinor: 250000, currency: 'ARS' },
        cadence: { everyMonths: 1 },
        reason: options.reason ?? 'test',
        returnUrl: 'https://example.test',
        payerEmail: options.payerEmail ?? row.userEmail!
    });
}

/** The measured RP21 refusal of a creation. */
export function rejection(): PaymentProviderError {
    return new PaymentProviderError({
        code: 'REJECTED',
        capability: 'authorize',
        message: 'Both payer and collector must be real or test users'
    });
}

/** A search the provider answered with an incomplete list. */
export function incompleteList(): PaymentProviderError {
    return new PaymentProviderError({
        code: 'UNAVAILABLE',
        capability: 'read',
        message: 'Mercado Pago search returned an incomplete list'
    });
}
