/**
 * HOS-3457 (AC-7.11): against the real tables, the add-ons tab offers nothing that only an
 * agreement vertical could use, and an account-wide add-on only while another vertical has a title.
 */
import { randomUUID } from 'node:crypto';
import { type DrizzleClient, getDb, payments, subscriptions } from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { seedAgreement } from '../../../../packages/service-core/test/integration/services/agreement-fixtures';
import {
    seedCoverageAddon,
    seedCoverageAddonProduct,
    seedCoveragePlanVersion
} from '../../../../packages/service-core/test/integration/services/support/coverage-fixtures';
import { readAddonOffers } from '../../src/services/addon-offers/addon-offers.service';
import { injectClock } from '../../src/utils/clock';
import { validateApiEnv } from '../../src/utils/env';
import { testDb } from '../e2e/setup/test-database';
import { ensurePublicationCatalog } from './listing-publication/publication-routes.helpers';

const clock = { now: () => new Date('2026-10-10T12:00:00.000Z') };

type Scope = 'LISTING' | 'VERTICAL_SUBSCRIPTION' | 'USER';

async function product(scopeType: Scope, verticals: readonly string[]): Promise<string> {
    const tx = getDb() as DrizzleClient;
    const { addonId, versionIds } = await seedCoverageAddon(tx, {
        versions: [{ validity: 'FIXED_DAYS', scopeType }]
    });
    const versionId = versionIds[0];
    if (!versionId) throw new Error('Expected an add-on version');
    const { productId } = await seedCoverageAddonProduct(tx, {
        addonId,
        versionId,
        compatibleVerticals: verticals
    });
    return productId;
}

/** A paying principal, the title a purchase accepts. */
async function payingPrincipal(userId: string, vertical: string) {
    const tx = getDb() as DrizzleClient;
    const plan = await seedCoveragePlanVersion(tx, vertical);
    const [row] = await tx
        .insert(subscriptions)
        .values({
            userId,
            vertical,
            planVersionId: plan.planVersionId,
            billingOptionId: plan.billingOptionId,
            paymentMethod: 'CARD',
            class: 'PRINCIPAL',
            status: 'ACTIVE'
        })
        .returning({ id: subscriptions.id });
    if (!row) throw new Error('Expected a subscription');
    await tx.insert(payments).values({
        subscriptionId: row.id,
        amount: 250000,
        currency: 'ARS',
        status: 'SUCCEEDED',
        provider: 'fake',
        providerFactId: `offers-${randomUUID()}`,
        factAt: clock.now()
    });
}

const agreementOnVenue = () =>
    seedAgreement({
        tx: getDb(),
        lines: [{ vertical: 'venue' }],
        state: 'ACTIVE',
        paymentMethod: 'CARD'
    });

async function offered(ownerId: string, productIds: readonly string[]) {
    const { items } = await readAddonOffers({ ownerId });
    return items.filter((item) => productIds.includes(item.productId));
}

describe('HOS-3457 add-on offers of an agreement customer', () => {
    beforeAll(async () => {
        await testDb.setup();
        validateApiEnv();
        injectClock({ clock });
        await ensurePublicationCatalog(VerticalEnum.ACCOMMODATION);
        await ensurePublicationCatalog(VerticalEnum.VENUE);
    });
    afterAll(async () => {
        await testDb.teardown();
    });
    afterEach(async () => {
        await testDb.clean();
        await ensurePublicationCatalog(VerticalEnum.ACCOMMODATION);
        await ensurePublicationCatalog(VerticalEnum.VENUE);
    });

    it('offers nothing only the agreement vertical could use', async () => {
        const { userId } = await agreementOnVenue();
        const ids = [
            await product('VERTICAL_SUBSCRIPTION', ['venue']),
            await product('LISTING', ['venue']),
            await product('USER', ['venue', 'accommodation'])
        ];

        expect(await offered(userId, ids)).toEqual([]);
    });

    it('keeps the other vertical, account-wide too, once a subscription pays there', async () => {
        const { userId } = await agreementOnVenue();
        await payingPrincipal(userId, 'accommodation');
        const user = await product('USER', ['venue', 'accommodation']);
        const listing = await product('LISTING', ['venue', 'accommodation']);
        const venueOnly = await product('VERTICAL_SUBSCRIPTION', ['venue']);

        const items = await offered(userId, [user, listing, venueOnly]);

        expect(items.map((item) => item.productId).sort()).toEqual([user, listing].sort());
        for (const item of items) expect(item.compatibleVerticals).toEqual(['accommodation']);
    });
});
