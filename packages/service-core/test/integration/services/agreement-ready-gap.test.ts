/**
 * HOS-4547 (AC-21.5): the readiness mail states the coverage gap only when an offered vertical had
 * a title that ended AND billing's `coverage()` says it is not covered when the mail leaves.
 */
import type { CoverageResponse, CoverageSource } from '@repo/billing-verticals-contract';
import * as db from '@repo/db';
import { VerticalEnum as V } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { hasAgreementReadyCoverageGap } from '../../../src/services/billing/agreement/agreement-ready-notice.js';
import { endAgreement } from '../../../src/services/billing/agreement/end-agreement.service.js';
import { createBillingCoverage } from '../../../src/services/billing/coverage/billing-coverage.js';
import { creditedPaymentsFromLedger } from '../../../src/services/billing/payment/payment-ledger.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { endableAgreement, staffActor } from './support/agreement-cancel-fixtures.js';
import { day, title } from './support/agreement-expiry-fixtures.js';
import { retireAgreements } from './support/agreement-lifecycle-fixtures.js';
import { offerRequest } from './support/agreement-offer-fixtures.js';
import { cleanOffers, lineOf, offer, people } from './support/agreement-offer-harness.js';
import { seedBillingDeadlines } from './support/billing-deadline-fixtures.js';
import { seedPermanentGrant } from './support/permanent-grant-fixtures.js';

beforeAll(seedBillingDeadlines);
afterEach(async () => {
    await cleanOffers();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

const PLAN_VERSION = '00000000-0000-4000-8000-000000000001';

/** The free plan every account keeps: class BASE, so it never covers. */
const BASE: CoverageSource = {
    type: 'BASE',
    reference: { kind: 'PLAN_VERSION', planVersionId: PLAN_VERSION },
    scope: 'VERTICAL',
    target: null,
    since: day(-30),
    until: 'NEVER_EXPIRES',
    charged: null,
    floor: null
};

const TRIAL: CoverageSource = { ...BASE, type: 'TRIAL', since: day(-1), until: day(30) };

/** Billing's real `coverage()`, with verticals answering BASE plus a trial where asked. */
const coverageWith = (trialIn: readonly string[] = []) =>
    createBillingCoverage({
        ports: {
            clock: { now: () => day(2) },
            payments: creditedPaymentsFromLedger,
            addonPolicy: async () => {
                throw new Error('No addon is seeded');
            },
            listing: async () => {
                throw new Error('No listing is seeded');
            },
            trialAndBase: async ({ vertical }): Promise<CoverageResponse> =>
                trialIn.includes(vertical)
                    ? { covered: true, sources: [TRIAL, BASE] }
                    : { covered: false, sources: [BASE] }
        }
    }).coverage;

const gap = (versionId: string, trialIn: readonly string[] = []) =>
    hasAgreementReadyCoverageGap({
        payload: { versionId },
        now: day(2),
        coverage: coverageWith(trialIn)
    });

async function offeredOver(userId: string, verticals: readonly V[]) {
    const { actor } = await people();
    const lines = await Promise.all(verticals.map((vertical) => lineOf(vertical)));
    return offer(actor, offerRequest({ userId, lines }));
}

/** An offer over venue and accommodation made while the customer holds a venue title. */
async function withVenueTitle() {
    const { userId } = await people();
    const titleId = await title(userId, day(-1));
    const { versionId } = await offeredOver(userId, [V.VENUE, V.ACCOMMODATION]);
    const close = (serviceEndsAt: Date | null) =>
        getServiceTestDb()
            .update(db.subscriptions)
            .set({ status: 'CANCELLED', serviceEndsAt })
            .where(db.eq(db.subscriptions.id, titleId));
    return { userId, versionId, close };
}

describe('AC-21.5 the coverage gap of the readiness mail', () => {
    it('is stated for an ended plan that only the free plan replaces', async () => {
        const o = await withVenueTitle();
        await o.close(day(1));

        expect(await gap(o.versionId)).toBe(true);
    });

    it('is not stated while the title is live, or for one that never had service', async () => {
        const o = await withVenueTitle();
        expect(await gap(o.versionId)).toBe(false);
        await o.close(null);
        expect(await gap(o.versionId)).toBe(false);
    });

    it('is silenced by a live trial of the vertical whose plan ended, not of another', async () => {
        const o = await withVenueTitle();
        await o.close(day(1));

        expect(await gap(o.versionId, ['venue'])).toBe(false);
        expect(await gap(o.versionId, ['accommodation'])).toBe(true);
    });

    it('is stated for a revoked permanent grant, unless a trial covers it today', async () => {
        const { userId, actor } = await people();
        const { grantId } = await seedPermanentGrant(getServiceTestDb(), {
            beneficiaryUserId: userId,
            grantedBy: actor.id,
            anchors: [{ vertical: 'venue' }]
        });
        const { versionId } = await offeredOver(userId, [V.VENUE]);
        expect(await gap(versionId)).toBe(false);
        await getServiceTestDb()
            .update(db.permanentGrants)
            .set({ revokedAt: day(1), revokedBy: actor.id, revocationReason: 'withdrawn' })
            .where(db.eq(db.permanentGrants.id, grantId));

        expect(await gap(versionId)).toBe(true);
        expect(await gap(versionId, ['venue'])).toBe(false);
    });

    it('is stated for the children of an agreement ended before its service date', async () => {
        const { f, ports } = await endableAgreement({ state: 'CANCEL_SCHEDULED' });
        const { versionId } = await offeredOver(f.userId, [V.VENUE]);
        await getServiceTestDb()
            .update(db.subscriptions)
            .set({ serviceEndsAt: day(30) })
            .where(
                db.and(
                    db.eq(db.subscriptions.userId, f.userId),
                    db.eq(db.subscriptions.status, 'CANCEL_SCHEDULED')
                )
            );
        await endAgreement(
            { actor: await staffActor(), agreementId: f.agreementId, mode: 'IMMEDIATE' },
            ports
        );

        expect(await gap(versionId)).toBe(true);
    });
});
