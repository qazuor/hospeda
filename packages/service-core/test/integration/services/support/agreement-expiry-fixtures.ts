/**
 * Shared fixtures of the offer-expiry suites (HOS-4543): a committed offer with the hourly job on
 * a movable clock, its readers and the window sweep scoped to one customer.
 */
import * as db from '@repo/db';
import { VerticalEnum as V } from '@repo/schemas';
import { expect, vi } from 'vitest';
import { readAgreementPublicationBlock } from '../../../../src/services/billing/agreement/agreement-publication-policy.js';
import { expireAgreementOffers } from '../../../../src/services/billing/agreement/expire-agreement-offers.service.js';
import { expireAuthorizationWindows } from '../../../../src/services/billing/subscription/expire-authorization-windows.service.js';
import { agreementFixtureNow } from '../agreement-fixtures.js';
import { getServiceTestDb } from '../helpers.js';
import { agreementClock } from './agreement-lifecycle-fixtures.js';
import { offerRequest } from './agreement-offer-fixtures.js';
import { lineOf, offer, people, untouchedProvider } from './agreement-offer-harness.js';
import { seedTitleSubscription } from './agreement-title-fixtures.js';
import { noTouristVip } from './tourist-vip.js';

const DAY_MS = 86_400_000;
export const day = (n: number) => new Date(agreementFixtureNow.getTime() + n * DAY_MS);
export const MANUAL = { paymentMethod: 'MANUAL', graceDays: null } as const;

/** A committed offer over venues, with the hourly job on a movable clock. */
export async function offered(over: Partial<Parameters<typeof offerRequest>[0]> = {}) {
    const { userId, actor } = await people();
    const request = offerRequest({ userId, lines: [await lineOf(V.VENUE)], ...over });
    const { agreementId, versionId } = await offer(actor, request);
    return { userId, actor, agreementId, versionId, ...jobFor(agreementId) };
}

/**
 * The hourly job walks every offer of the database, and the files of one worker share it: closes
 * what earlier files left offered or half closed, so a suite only sees its own.
 */
export async function closeLeftoverOffers(): Promise<void> {
    const states = db.agreementResponseStates;
    await getServiceTestDb()
        .update(states)
        .set({ exitCompletedAt: states.exitRequestedAt })
        .where(db.and(db.isNotNull(states.exitRequestedAt), db.isNull(states.exitCompletedAt)));
    await getServiceTestDb()
        .update(db.agreements)
        .set({ status: 'WITHDRAWN', endReason: 'WITHDRAWN', endedAt: agreementFixtureNow })
        .where(db.eq(db.agreements.status, 'OFFERED'));
}

export function jobFor(agreementId: string) {
    const clock = agreementClock();
    const provider = untouchedProvider;
    const ports = {
        provider,
        clock,
        beforeCancelNotice: { beforeCancel: async () => 'SENT' as const }
    };
    return {
        clock,
        ports,
        async run(at: Date) {
            clock.set({ at });
            const result = await expireAgreementOffers({ dryRun: false }, ports);
            expect(result.failedAgreementIds).not.toContain(agreementId);
            return result.agreementIds.includes(agreementId);
        }
    };
}

export const stateOf = async (versionId: string) => {
    const [state] = await getServiceTestDb()
        .select()
        .from(db.agreementResponseStates)
        .where(db.eq(db.agreementResponseStates.agreementVersionId, versionId));
    return state;
};
export const agreementOf = async (agreementId: string) => {
    const [row] = await getServiceTestDb()
        .select()
        .from(db.agreements)
        .where(db.eq(db.agreements.id, agreementId));
    return row;
};
export const blockOf = (userId: string, now: Date) =>
    readAgreementPublicationBlock({ tx: getServiceTestDb(), userId, now });

/** A venue title of the customer, created at a chosen instant. */
export async function title(userId: string, createdAt: Date) {
    const seeded = await seedTitleSubscription({ userId, vertical: 'venue' });
    await getServiceTestDb()
        .update(db.subscriptions)
        .set({ createdAt })
        .where(db.eq(db.subscriptions.id, seeded.id));
    return seeded.id;
}
export const endTitle = (id: string) =>
    getServiceTestDb()
        .update(db.subscriptions)
        .set({ status: 'CANCELLED' })
        .where(db.eq(db.subscriptions.id, id));

export const liveRows = async (userId: string) => {
    const rows = await getServiceTestDb()
        .select()
        .from(db.subscriptions)
        .where(db.eq(db.subscriptions.userId, userId));
    return rows.map((row) => row.status);
};

/** S3 over this customer's rows only. */
export async function sweepWindows(o: Awaited<ReturnType<typeof offered>>, at: Date) {
    const original = db.subscriptionModel.findExpiredAuthorizationWindows.bind(
        db.subscriptionModel
    );
    vi.spyOn(db.subscriptionModel, 'findExpiredAuthorizationWindows').mockImplementation(
        async (query) =>
            (await original({ ...query, limit: 10_000 })).filter(
                (row) => row.subscription.userId === o.userId
            )
    );
    o.clock.set({ at });
    const swept = await expireAuthorizationWindows(100, {
        ...o.ports,
        touristVipInheritance: noTouristVip
    });
    expect(swept).toMatchObject({ abandoned: 1 });
}
