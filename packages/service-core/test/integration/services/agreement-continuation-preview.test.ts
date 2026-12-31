/**
 * HOS-4550 (A8.11: AC-19.6, AC-19.9, AC-21.6, AC-21.7): what the owner reads about an unanswered
 * offer and what continuing without it means, and what a signed link shows while it waits.
 */
import { createHash, randomBytes } from 'node:crypto';
import * as db from '@repo/db';
import { VerticalEnum as V } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { readAgreementContinuationPreview } from '../../../src/services/billing/agreement/agreement-continuation-preview.service.js';
import { readOwnAgreements } from '../../../src/services/billing/agreement/read-own-agreements.service.js';
import { recordAgreementInterest } from '../../../src/services/billing/agreement/record-agreement-interest.service.js';
import { replaceAgreementOffer } from '../../../src/services/billing/agreement/replace-agreement-offer.service.js';
import { requestAgreementAdjustment } from '../../../src/services/billing/agreement/request-agreement-adjustment.service.js';
import { resolveAgreementLink } from '../../../src/services/billing/agreement/resolve-agreement-link.service.js';
import { agreementFixtureNow } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    day,
    endTitle,
    jobFor,
    MANUAL,
    offered,
    sweepWindows,
    title
} from './support/agreement-expiry-fixtures.js';
import { retireAgreements } from './support/agreement-lifecycle-fixtures.js';
import { offerRequest } from './support/agreement-offer-fixtures.js';
import { cleanOffers, lineOf, offer, people } from './support/agreement-offer-harness.js';
import { termsOf } from './support/agreement-publish-fixtures.js';
import { seedTitleSubscription } from './support/agreement-title-fixtures.js';
import { seedBillingDeadlines } from './support/billing-deadline-fixtures.js';
import { seedPermanentGrant } from './support/permanent-grant-fixtures.js';

beforeAll(seedBillingDeadlines);
afterEach(async () => {
    await cleanOffers();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

/** An offer made while the customer already holds a venue title. */
async function waiting(over: Partial<Parameters<typeof offerRequest>[0]> = {}) {
    const { userId, actor } = await people();
    const titleId = await title(userId, day(-1));
    const request = offerRequest({ userId, lines: [await lineOf(V.VENUE)], ...over });
    const { agreementId, versionId } = await offer(actor, request);
    return { userId, actor, agreementId, versionId, titleId, ...jobFor(agreementId) };
}

const card = async (o: { userId: string; agreementId: string }, at = day(1)) =>
    (await readOwnAgreements({ userId: o.userId, now: at })).agreements.find(
        (entry) => entry.agreementId === o.agreementId
    );

const preview = (o: { userId: string; agreementId: string; versionId: string }, at = day(1)) =>
    readAgreementContinuationPreview({
        userId: o.userId,
        agreementId: o.agreementId,
        versionId: o.versionId,
        now: at
    });

async function linkFor(o: { userId: string; versionId: string; actor: { id: string } }) {
    const token = randomBytes(32).toString('base64url');
    await getServiceTestDb()
        .insert(db.agreementLinks)
        .values({
            tokenHash: createHash('sha256').update(token).digest('hex'),
            customerUserId: o.userId,
            agreementVersionId: o.versionId,
            expiresAt: day(60),
            locale: 'es',
            createdBy: o.actor.id
        });
    return token;
}

describe('AC-19.6 the continuation preview lists the offer and only certain consequences', () => {
    it('returns the offered plans and free items with a null comparison', async () => {
        const o = await offered({ items: ['Sesión de fotos'] });

        const result = await preview(o);

        expect(result.versionId).toBe(o.versionId);
        expect(result.itemsForgone.lines.map((line) => line.vertical)).toEqual(['venue']);
        expect(result.itemsForgone.items).toEqual(['Sesión de fotos']);
        expect(result.billingConsequences).toEqual([
            'SEPARATE_SUBSCRIPTIONS',
            'PUBLIC_PRICES_APPLY',
            'BILLING_DATES_MAY_DIFFER'
        ]);
        expect(result.comparison).toBeNull();
    });

    it('states different billing dates only when they are known', async () => {
        const o = await offered();
        const d = getServiceTestDb();
        const first = await title(o.userId, day(-2));
        const { id: second } = await seedTitleSubscription({
            userId: o.userId,
            vertical: 'experience'
        });
        const at = (id: string, when: Date) =>
            d
                .update(db.subscriptions)
                .set({ nextChargeAt: when })
                .where(db.eq(db.subscriptions.id, id));
        await at(first, day(3));
        expect((await preview(o)).billingConsequences).toContain('BILLING_DATES_MAY_DIFFER');

        // Two subscriptions charged the same day are not evidence of different dates.
        await at(second, day(3));
        expect((await preview(o)).billingConsequences).toContain('BILLING_DATES_MAY_DIFFER');

        await at(second, day(9));
        expect((await preview(o)).billingConsequences).toContain('BILLING_DATES_DIFFER');
    });

    it('answers 404 to a foreign account and 409 to a stale, expired or closing version', async () => {
        const o = await offered();
        await expect(preview({ ...o, userId: crypto.randomUUID() })).rejects.toMatchObject({
            code: 'NOT_FOUND'
        });
        await expect(preview({ ...o, versionId: crypto.randomUUID() })).rejects.toMatchObject({
            reason: 'AGREEMENT_VERSION_NOT_OFFERED'
        });
        await expect(preview(o, day(30))).rejects.toMatchObject({
            reason: 'AGREEMENT_OFFER_EXPIRED'
        });

        const terms = await termsOf(o.versionId, { amountMinor: 60_000 });
        await replaceAgreementOffer(
            { actor: o.actor, agreementId: o.agreementId, terms },
            { ...o.ports, clock: o.clock }
        );
        await expect(preview(o)).rejects.toMatchObject({
            reason: 'AGREEMENT_VERSION_NOT_OFFERED'
        });

        await getServiceTestDb()
            .insert(db.agreementResponseStates)
            .values({
                agreementVersionId: o.versionId,
                waitingForTitles: false,
                exitRequestId: crypto.randomUUID(),
                exitRequestedAt: day(1),
                exitKind: 'CUSTOMER'
            })
            .onConflictDoUpdate({
                target: db.agreementResponseStates.agreementVersionId,
                set: {
                    exitRequestId: crypto.randomUUID(),
                    exitRequestedAt: day(1),
                    exitKind: 'CUSTOMER'
                }
            });
        await expect(preview(o)).rejects.toMatchObject({ reason: 'AGREEMENT_RESPONSE_CLOSING' });
    });
});

describe('the own read of an unanswered offer', () => {
    it('tells waiting titles from a free offer and keeps the history per version', async () => {
        const o = await waiting();
        const at = { now: () => day(1), recipients: async () => [] };
        const actor = { userId: o.userId, impersonated: false };
        await recordAgreementInterest(
            {
                agreementId: o.agreementId,
                actor,
                request: { versionId: o.versionId, requestId: crypto.randomUUID() }
            },
            at
        );
        await requestAgreementAdjustment(
            {
                agreementId: o.agreementId,
                actor,
                request: {
                    versionId: o.versionId,
                    requestId: crypto.randomUUID(),
                    message: 'Otro plan'
                }
            },
            at
        );

        expect(await card(o)).toMatchObject({
            responseState: 'WAITING_FOR_TITLES',
            responseExpiresAt: null,
            interestRecorded: true,
            adjustmentRequests: [{ message: 'Otro plan' }],
            existingTitles: [{ vertical: 'venue', kind: 'SUBSCRIPTION', status: 'ACTIVE' }],
            canRespond: true,
            installmentLapsed: false
        });
        const read = await readOwnAgreements({
            userId: o.userId,
            now: day(1),
            impersonated: true
        });
        expect(read.agreements[0]?.canRespond).toBe(false);

        await endTitle(o.titleId);
        await o.run(day(2));
        expect(await card(o, day(2))).toMatchObject({
            responseState: 'READY',
            responseExpiresAt: day(16).toISOString(),
            existingTitles: []
        });
        expect(await card(o, day(30))).toMatchObject({
            responseState: 'EXPIRED',
            canRespond: false
        });

        const terms = await termsOf(o.versionId, { amountMinor: 60_000 });
        await replaceAgreementOffer(
            { actor: o.actor, agreementId: o.agreementId, terms },
            { ...o.ports, clock: o.clock }
        );
        expect(await card(o, day(3))).toMatchObject({
            interestRecorded: false,
            adjustmentRequests: []
        });
    });

    it('keeps a withdrawn offer visible while its payment attempt is closing', async () => {
        const o = await offered();
        const d = getServiceTestDb();
        await d
            .update(db.agreements)
            .set({ status: 'WITHDRAWN', endReason: 'WITHDRAWN', endedAt: day(1) })
            .where(db.eq(db.agreements.id, o.agreementId));
        await d
            .update(db.agreementVersions)
            .set({ status: 'WITHDRAWN', closedAt: day(1) })
            .where(db.eq(db.agreementVersions.id, o.versionId));
        expect(await card(o)).toBeUndefined();

        await d
            .update(db.agreementResponseStates)
            .set({
                exitRequestId: crypto.randomUUID(),
                exitRequestedAt: day(1),
                exitKind: 'CUSTOMER'
            })
            .where(db.eq(db.agreementResponseStates.agreementVersionId, o.versionId));
        expect(await card(o)).toMatchObject({
            status: 'WITHDRAWN',
            responseState: 'CLOSING',
            canRespond: false
        });
    });

    it('keeps a free MANUAL offer waiting until its installment is issued', async () => {
        const o = await waiting(MANUAL);
        await endTitle(o.titleId);

        expect(await card(o)).toMatchObject({
            responseState: 'WAITING_FOR_TITLES',
            existingTitles: []
        });
    });

    it('marks a lapsed installment apart from a waiting one', async () => {
        const free = await offered(MANUAL);
        await sweepWindows(free, day(9));

        expect(await card(free, day(9))).toMatchObject({
            responseState: 'READY',
            installmentLapsed: true,
            openInstallment: null
        });

        const held = await waiting(MANUAL);
        expect(await card(held)).toMatchObject({
            responseState: 'WAITING_FOR_TITLES',
            installmentLapsed: false
        });
    });
});

describe('AC-21.6 the signed link of a waiting offer stays generic', () => {
    const resolve = (token: string, at = agreementFixtureNow) =>
        resolveAgreementLink({ token, now: at });

    it.each([
        ['CARD', {}],
        ['MANUAL', MANUAL]
    ] as const)('answers BLOCKED with the offered terms only for %s', async (_m, terms) => {
        const o = await waiting(terms);
        const result = await resolve(await linkFor(o));

        expect(result.state).toBe('BLOCKED');
        expect(Object.keys(result).sort()).toEqual([
            'amountMinor',
            'currency',
            'customerTradeName',
            'cycle',
            'items',
            'lines',
            'linkExpiresAt',
            'state'
        ]);
    });

    it('stays BLOCKED for a free MANUAL offer that was not issued yet', async () => {
        const o = await waiting(MANUAL);
        const token = await linkFor(o);
        await endTitle(o.titleId);

        expect((await resolve(token)).state).toBe('BLOCKED');

        await o.run(day(1));
        expect((await resolve(token, day(1))).state).toBe('MANUAL_PAYMENT_DUE');
    });

    it('blocks an issued installment a new title would refuse, and 410s a lapsed one', async () => {
        const o = await offered(MANUAL);
        const token = await linkFor(o);
        // The issued children occupy the venue, so the new blocker is a grant.
        const d = getServiceTestDb();
        await seedPermanentGrant(d, {
            beneficiaryUserId: o.userId,
            grantedBy: o.actor.id,
            anchors: [{ vertical: 'venue' }]
        });
        expect((await resolve(token, day(1))).state).toBe('BLOCKED');

        await sweepWindows(o, day(9));
        await expect(resolve(token, day(9))).rejects.toMatchObject({ code: 'GONE' });
    });
});
