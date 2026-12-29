/**
 * HOS-3365 (AC-3.14) — the shared own-subscriptions reader excludes the payer
 * and the agreement children with an explicit `ne(payment_method, 'AGREEMENT')`
 * next to its `class = 'PRINCIPAL'` filters, so the generic list shows only the
 * non-agreement principal and keeps parsing against the UNCHANGED response schema.
 */

import { eq, subscriptions } from '@repo/db';
import { OwnSubscriptionsResponseSchema } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { readOwnSubscriptions } from '../../../src/services/billing/subscription/read-own-plan-state.js';
import { seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { providerHarness } from './support/complement-fixtures.js';
import { retirePauseRows, seedPausePrincipal } from './support/pause-fixtures.js';

afterEach(retirePauseRows);
afterAll(closeServiceTestPool);

/** Serializes dates exactly as the `read-mine.ts` route does before it responds. */
function serializeForResponse(rows: Awaited<ReturnType<typeof readOwnSubscriptions>>) {
    return rows.map((row) => ({
        ...row,
        serviceEndsAt: row.serviceEndsAt?.toISOString() ?? null,
        graceEndsAt: row.graceEndsAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
        nextCharge: row.nextCharge
            ? { ...row.nextCharge, at: row.nextCharge.at.toISOString() }
            : null
    }));
}

describe('readOwnSubscriptions agreement exclusion (HOS-3365, AC-3.14)', () => {
    it.each([
        { state: 'ACTIVE', includeUnsettled: false },
        { state: 'ACTIVE', includeUnsettled: true },
        { state: 'PENDING', includeUnsettled: false },
        { state: 'PENDING', includeUnsettled: true }
    ] as const)('returns only the non-agreement PRINCIPAL with $state and unsettled=$includeUnsettled', async ({
        state,
        includeUnsettled
    }) => {
        // Arrange: one customer with a live payer, its three children and a
        // paying CARD principal in a fourth vertical (so the commitment-origin
        // unique index does not collide with a child's vertical).
        const harness = providerHarness();
        const agreement = await getServiceTestDb().transaction(async (tx) =>
            seedAgreement({
                tx,
                state,
                lines: [
                    { vertical: 'venue' },
                    { vertical: 'experience' },
                    { vertical: 'accommodation' }
                ]
            })
        );
        const principal = await seedPausePrincipal({
            harness,
            userId: agreement.userId,
            vertical: 'tourist'
        });
        const now = new Date();

        // Act
        const rows = await readOwnSubscriptions({
            userId: agreement.userId,
            now,
            includeUnsettled
        });

        // Assert: only the non-agreement principal comes out, and the response
        // still parses against the unchanged schema (paymentMethod is CARD|MANUAL).
        expect(rows.map((row) => row.id)).toEqual([principal.subscriptionId]);
        expect(rows.map((row) => row.id)).not.toContain(agreement.payerId);
        for (const childId of agreement.childIds) {
            expect(rows.map((row) => row.id)).not.toContain(childId);
        }
        expect(
            rows.every((row) => row.paymentMethod === 'CARD' || row.paymentMethod === 'MANUAL')
        ).toBe(true);
        const parsed = OwnSubscriptionsResponseSchema.shape.subscriptions.safeParse(
            serializeForResponse(rows)
        );
        expect(parsed.success).toBe(true);
    });

    it('the database forbids NULL payment methods on a legitimate PRINCIPAL', async () => {
        const principal = await seedPausePrincipal({
            harness: providerHarness(),
            vertical: 'tourist'
        });
        await expect(
            getServiceTestDb().transaction(async (tx) => {
                await tx
                    .update(subscriptions)
                    .set({ paymentMethod: null })
                    .where(eq(subscriptions.id, principal.subscriptionId));
            })
        ).rejects.toMatchObject({
            cause: { code: '23514', constraint: 'ck_subscription_identity_not_null' }
        });
    });
});
