/** HOS-4542 (A8.2, AC-8.15): replacing a pending offer warns about titles as offering does. */
import { asc, eq, manualPayments, subscriptions } from '@repo/db';
import { type AgreementVersionTerms, VerticalEnum as V } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { previewAgreementVersion } from '../../../src/services/billing/agreement/preview-agreement-offer.service.js';
import { publishAgreementVersion } from '../../../src/services/billing/agreement/publish-agreement-version.service.js';
import { agreementFixtureNow } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { offerRequest, seedPrivatePlanVersion } from './support/agreement-offer-fixtures.js';
import {
    cleanOffers,
    lineOf,
    offer,
    people,
    untouchedProvider,
    written
} from './support/agreement-offer-harness.js';
import { seedTitleSubscription, WARNING_TITLES } from './support/agreement-title-fixtures.js';
import { seedBillingDeadlines } from './support/billing-deadline-fixtures.js';

beforeAll(seedBillingDeadlines);
afterEach(cleanOffers);
afterAll(closeServiceTestPool);

const ports = {
    clock: { now: () => agreementFixtureNow },
    provider: untouchedProvider,
    beforeCancelNotice: { beforeCancel: async () => 'SENT' as const }
};

/** An offer over venues, and the terms a replacement would publish. */
async function offered(method: 'CARD' | 'MANUAL' = 'CARD') {
    const { userId, actor } = await people();
    const {
        customer,
        tradeName,
        internalNotes: _,
        ...terms
    } = offerRequest({
        userId,
        paymentMethod: method,
        graceDays: method === 'CARD' ? 5 : null,
        lines: [await lineOf(V.VENUE)]
    });
    const { agreementId } = await offer(actor, { customer, tradeName, ...terms });
    const act = (changes: Partial<AgreementVersionTerms> = {}) => ({
        actor,
        agreementId,
        terms: { ...terms, amountMinor: 60_000, ...changes }
    });
    return {
        userId,
        actor,
        preview: (changes?: Partial<AgreementVersionTerms>) =>
            previewAgreementVersion(act(changes)),
        publish: (changes?: Partial<AgreementVersionTerms>) =>
            publishAgreementVersion(act(changes), ports)
    };
}

const statuses = async (userId: string) =>
    (await written(userId)).versions
        .sort((a, b) => a.versionNumber - b.versionNumber)
        .map(({ status }) => status);

const familyOf = (userId: string) =>
    getServiceTestDb()
        .select({ class: subscriptions.class, status: subscriptions.status })
        .from(subscriptions)
        .where(eq(subscriptions.userId, userId))
        .orderBy(asc(subscriptions.class), asc(subscriptions.status));

describe.each(WARNING_TITLES)('AC-8.15 replacing over %s', (_name, seed) => {
    it('lists the same warning in the preview and replaces the offer', async () => {
        const o = await offered();
        const title = await seed({ userId: o.userId, grantedBy: o.actor.id });

        await expect(o.preview()).resolves.toMatchObject({
            valid: true,
            problems: [],
            blocking: [],
            warnings: [{ row: { id: title.id, kind: title.kind } }]
        });
        await expect(o.publish()).resolves.toMatchObject({ applied: true, status: 'OFFERED' });
        expect(await statuses(o.userId)).toEqual(['WITHDRAWN', 'OFFERED']);
    });
});

describe('AC-8.15 replacing a pending offer', () => {
    it('closes the MANUAL family and opens none while a title is left', async () => {
        const o = await offered('MANUAL');
        await seedTitleSubscription({ userId: o.userId, vertical: 'experience' });
        const lines = [await lineOf(V.VENUE), await lineOf(V.EXPERIENCE)];

        await o.publish({ lines });

        expect(await familyOf(o.userId)).toEqual([
            { class: 'ACUERDO', status: 'ABANDONED' },
            { class: 'PRINCIPAL', status: 'ABANDONED' },
            { class: 'PRINCIPAL', status: 'ACTIVE' }
        ]);
        const installments = await getServiceTestDb()
            .select({ status: manualPayments.status })
            .from(manualPayments)
            .innerJoin(subscriptions, eq(subscriptions.id, manualPayments.subscriptionId))
            .where(eq(subscriptions.userId, o.userId));
        expect(installments).toEqual([{ status: 'DECLARED_UNPAID' }]);
    });

    it('refuses the hard VIP case and keeps the previous offer', async () => {
        const o = await offered();
        await seedTitleSubscription({ userId: o.userId, vertical: 'tourist' });
        const planVersionId = await seedPrivatePlanVersion(getServiceTestDb(), {
            vertical: 'venue',
            inheritsTouristVip: true
        });
        const lines = [{ vertical: V.VENUE, planVersionId }];

        await expect(o.publish({ lines })).rejects.toMatchObject({
            reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION'
        });
        expect(await statuses(o.userId)).toEqual(['OFFERED']);
    });
});
