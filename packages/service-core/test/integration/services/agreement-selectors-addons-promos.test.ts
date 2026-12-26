import { addons, addonVersions } from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { previewAddonPurchaseUnderScheduledDowngrade } from '../../../src/services/billing/addon/scheduled-downgrade-addon-notice.js';
import { seedAgreement } from './agreement-fixtures.ts';
import { closeServiceTestPool, getServiceTestDb } from './helpers.ts';
import {
    seedCoveragePlanVersion,
    seedCoverageSubscription,
    seedCoverageUser
} from './support/coverage-fixtures.js';

afterAll(closeServiceTestPool);

async function seedAddonVersion() {
    const [addon] = await getServiceTestDb()
        .insert(addons)
        .values({ slug: crypto.randomUUID(), name: 'Scheduled downgrade addon' })
        .returning({ id: addons.id });
    const [version] = await getServiceTestDb()
        .insert(addonVersions)
        .values({
            addonId: addon!.id,
            validity: 'WHILE_SUBSCRIPTION_ALIVE',
            scopeType: 'USER'
        })
        .returning({ id: addonVersions.id });
    return version!.id;
}

describe('agreement addon and promo selectors exclude children (AC-6.6)', () => {
    it('scheduled downgrade notice refuses a child and serves a principal', async () => {
        const agreement = await getServiceTestDb().transaction(async (tx) =>
            seedAgreement({ tx, state: 'ACTIVE', lines: [{ vertical: 'venue' }] })
        );
        const childId = agreement.childIds[0];
        if (!childId) throw new Error('Fixture has no child');
        await expect(
            previewAddonPurchaseUnderScheduledDowngrade({
                subscriptionId: childId,
                addonVersionId: crypto.randomUUID()
            })
        ).rejects.toMatchObject({ code: ServiceErrorCode.NOT_FOUND });

        const principal = await getServiceTestDb().transaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const { planVersionId, billingOptionId } = await seedCoveragePlanVersion(tx, 'venue');
            const { subscriptionId } = await seedCoverageSubscription(tx, {
                userId,
                vertical: 'venue',
                planVersionId,
                billingOptionId,
                status: 'ACTIVE'
            });
            return { userId, subscriptionId };
        });
        const addonVersionId = await seedAddonVersion();
        const notice = await previewAddonPurchaseUnderScheduledDowngrade({
            subscriptionId: principal.subscriptionId,
            addonVersionId
        });
        expect(notice).toEqual({ notice: 'NONE' });
    });
});
