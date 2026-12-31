/**
 * HOS-4545 (A8.7, AC-19.3): the real trial start, composed with the publication unit of work,
 * waits for an offer being written and is refused by it.
 */
import { agreements, agreementVersions, eq, getDb, trials } from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import { lockCustomerRow } from '@repo/service-core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { waitForLockWaiters } from '../../../../../packages/service-core/test/integration/services/support/agreement-lifecycle-fixtures';
import { startTrial } from '../../../../../packages/verticals/src/trial/trial-start';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { getListingPublicationPorts } from '../../../src/utils/listing-publication/ports';
import { testDb } from '../../e2e/setup/test-database';
import {
    createOwner,
    ensurePublicationCatalog,
    MATRIX_NOW
} from '../listing-publication/publication-routes.helpers';

const VERTICAL = VerticalEnum.VENUE;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    initApp({ clock: { now: () => MATRIX_NOW } });
});
afterAll(async () => testDb.teardown());

const emit = vi.fn(async () => undefined);

function start(userId: string) {
    const { unitOfWork, billing, clock } = getListingPublicationPorts();
    return startTrial({
        unitOfWork,
        billing,
        clock,
        emitCoverageChanged: emit,
        input: {
            userId,
            vertical: VERTICAL,
            event: 'listing_published',
            emailPseudonym: userId.replaceAll('-', '').padEnd(64, '0')
        }
    });
}

const trialsOf = (userId: string) => getDb().select().from(trials).where(eq(trials.userId, userId));

async function offerTo(ownerId: string, tx: ReturnType<typeof getDb>) {
    const [agreement] = await tx
        .insert(agreements)
        .values({
            customerUserId: ownerId,
            tradeName: 'Pending proposal',
            status: 'OFFERED',
            createdBy: ownerId
        })
        .returning();
    if (!agreement) throw new Error('Missing agreement fixture');
    await tx.insert(agreementVersions).values({
        agreementId: agreement.id,
        versionNumber: 1,
        paymentMethod: 'CARD',
        amountMinor: 10000,
        cycle: 'monthly',
        graceDays: 0,
        changeKind: 'INITIAL',
        status: 'OFFERED',
        createdBy: ownerId
    });
}

describe('AC-19.3 a trial start against an offer', () => {
    it('starts for a customer without an offer', async () => {
        await ensurePublicationCatalog(VERTICAL);
        const owner = await createOwner();

        await expect(start(owner.id)).resolves.toMatchObject({ started: true });
    });

    it('waits for the offer being written and then starts nothing', async () => {
        await ensurePublicationCatalog(VERTICAL);
        const owner = await createOwner();
        emit.mockClear();
        let pending: ReturnType<typeof start> | undefined;
        let settled = false;

        await getDb().transaction(async (tx) => {
            await lockCustomerRow({ tx, userId: owner.id });
            await offerTo(owner.id, tx);
            pending = start(owner.id).finally(() => {
                settled = true;
            });
            await waitForLockWaiters();
            expect(settled).toBe(false);
        });

        await expect(pending).resolves.toEqual({
            started: false,
            reason: 'AGREEMENT_RESPONSE_REQUIRED'
        });
        expect(await trialsOf(owner.id)).toEqual([]);
        expect(emit).not.toHaveBeenCalled();
    });
});
