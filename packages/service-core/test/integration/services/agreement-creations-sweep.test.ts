/**
 * HOS-3361 (AC-5.10, AC-3.13) — the creations sweep admits the agreement payer (`ACUERDO`):
 * it links a loose preapproval by reference, re-creates it from the version's terms, refuses
 * a rejected creation, and builds the agreement result return URL in the account locale.
 */

import { creationSweepModel, eq, idempotencyKeys, providerLinks } from '@repo/db';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdjustableClock } from '../../../../test-clock/src/adjustable-clock.js';
import {
    CREATION_RECREATE_AFTER_MS,
    runCreationsSweep
} from '../../../src/services/billing/reconciliation/creations/creations-sweep.service.js';
import { seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    createReconciliationFake,
    resetSeededReconciliationInventory,
    trackPendingCreation,
    withSeededPendingCreations
} from './reconciliation-sweep-fixtures.js';

afterAll(closeServiceTestPool);
beforeEach(resetSeededReconciliationInventory);

const SITE_URL = 'https://example.test';

/** Seeds a committed `PENDING` agreement payer and a `PREAPPROVAL_CREATE` key for it. */
async function seedAgreementPayer(options: {
    readonly keyResult?: unknown;
    readonly keyCreatedAt?: Date;
}): Promise<{ readonly payerId: string; readonly userId: string; readonly versionId: string }> {
    const agreement = await getServiceTestDb().transaction(async (tx) =>
        seedAgreement({ tx, state: 'PENDING' })
    );
    await getServiceTestDb()
        .insert(idempotencyKeys)
        .values({
            key: crypto.randomUUID(),
            operation: 'PREAPPROVAL_CREATE',
            subjectId: agreement.payerId,
            result: options.keyResult ?? null,
            completedAt:
                options.keyResult === undefined ? null : new Date('2026-12-26T12:00:00.000Z'),
            createdAt: options.keyCreatedAt ?? new Date('2026-12-26T12:00:00.000Z')
        });
    trackPendingCreation(agreement.payerId);
    return { payerId: agreement.payerId, userId: agreement.userId, versionId: agreement.versionId };
}

describe('agreement creations sweep (HOS-3361)', () => {
    it('admits the agreement payer in the pending page, with no plan name or slug', async () => {
        const { payerId } = await seedAgreementPayer({});

        const [row] = await creationSweepModel.listPendingCreationPage({
            now: new Date('2026-12-26T13:00:00.000Z'),
            limit: 10
        });
        expect(row?.subscription.id).toBe(payerId);
        expect(row?.subscription.class).toBe('ACUERDO');
        expect(row?.planName).toBeNull();
        expect(row?.planSlug).toBeNull();
        expect(row?.payerEmail).toBeTruthy();
    });

    it('links a loose preapproval found by reference = payer id', async () => {
        const time = createAdjustableClock({ start: new Date('2026-12-26T13:00:00.000Z') });
        const { fake } = createReconciliationFake(time);
        const { payerId, userId } = await seedAgreementPayer({});
        const created = await fake.authorize({
            reference: payerId,
            amount: { amountMinor: 1500, currency: 'ARS' },
            cadence: { everyMonths: 1 },
            reason: 'agreement test',
            returnUrl: 'https://example.test/return',
            payerEmail: `${userId}@example.test`
        });

        const summary = await withSeededPendingCreations(() =>
            runCreationsSweep(
                {},
                { provider: fake, clock: time, returnUrl: SITE_URL, random: () => 0 }
            )
        );

        expect(summary.linked).toBe(1);
        const [link] = await getServiceTestDb()
            .select()
            .from(providerLinks)
            .where(eq(providerLinks.subscriptionId, payerId));
        expect(link?.providerId).toBe(created.authorizationId);
    });

    it('re-creates from the version terms and points the return URL at the account locale', async () => {
        const time = createAdjustableClock({ start: new Date('2026-12-26T12:00:00.000Z') });
        const { fake } = createReconciliationFake(time);
        const { payerId } = await seedAgreementPayer({});
        vi.spyOn(fake, 'searchAuthorizations').mockResolvedValue({ authorizations: [] });
        const authorize = vi.spyOn(fake, 'authorize');

        const first = await withSeededPendingCreations(() =>
            runCreationsSweep(
                {},
                { provider: fake, clock: time, returnUrl: SITE_URL, random: () => 0 }
            )
        );
        expect(first.recreated).toBe(0);

        await getServiceTestDb()
            .update(idempotencyKeys)
            .set({ createdAt: new Date('2026-12-26T11:00:00.000Z') })
            .where(eq(idempotencyKeys.subjectId, payerId));
        time.advance({ ms: CREATION_RECREATE_AFTER_MS + 1 });

        const recreated = await withSeededPendingCreations(() =>
            runCreationsSweep(
                {},
                { provider: fake, clock: time, returnUrl: SITE_URL, random: () => 0 }
            )
        );

        expect(recreated.recreated).toBe(1);
        expect(authorize).toHaveBeenCalledWith(
            expect.objectContaining({
                reference: payerId,
                amount: { amountMinor: 1500, currency: 'ARS' },
                cadence: { everyMonths: 1 },
                returnUrl: `${SITE_URL}/es/acuerdo/resultado/`
            })
        );
    });

    it('does not re-create after a rejected creation', async () => {
        const time = createAdjustableClock({ start: new Date('2026-12-26T13:00:00.000Z') });
        const { fake } = createReconciliationFake(time);
        await seedAgreementPayer({
            keyResult: { outcome: 'REJECTED_BY_PROVIDER', code: 'REJECTED' },
            keyCreatedAt: new Date('2026-12-26T11:00:00.000Z')
        });
        vi.spyOn(fake, 'searchAuthorizations').mockResolvedValue({ authorizations: [] });
        const authorize = vi.spyOn(fake, 'authorize');

        time.advance({ ms: CREATION_RECREATE_AFTER_MS + 1 });
        const summary = await withSeededPendingCreations(() =>
            runCreationsSweep(
                {},
                { provider: fake, clock: time, returnUrl: SITE_URL, random: () => 0 }
            )
        );

        expect(summary.skippedRejected).toBe(1);
        expect(summary.recreated).toBe(0);
        expect(authorize).not.toHaveBeenCalled();
    });
});
