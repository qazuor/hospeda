/** HOS-3375: competing acts use separate PostgreSQL connections and explicit lock barriers. */
import {
    agreementLinks,
    agreements,
    eq,
    permanentGrants,
    platformSettings,
    providerLinks,
    subscriptions
} from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { issueAgreementLink } from '../../../src/services/billing/agreement/agreement-link.service.js';
import * as customerLock from '../../../src/services/billing/agreement/lock-customer-row.js';
import { grantPermanentGrant } from '../../../src/services/billing/grant/permanent-grant.service.js';
import { startSubscription } from '../../../src/services/billing/subscription/start-subscription.service.js';
import { agreementFixtureNow } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { FROZEN, ordinary, setting } from './support/agreement-dry-run-fixtures.js';
import { holdTransaction, waitForLockWaiters } from './support/agreement-lifecycle-fixtures.js';
import {
    type LinkAuthorizeFixture,
    linkAuthorizeFixture
} from './support/agreement-link-authorize-fixtures.js';
import {
    agreementStaff,
    offerRequest,
    seedPrivatePlanVersion
} from './support/agreement-offer-fixtures.js';
import { offer } from './support/agreement-offer-harness.js';
import { seedBillingDeadlines } from './support/billing-deadline-fixtures.js';
import {
    addonPolicyFromTx,
    seedCoveragePlanVersion,
    seedCoverageUser
} from './support/coverage-fixtures.js';
import {
    currentFloorPolicy,
    grantSignerActor,
    seedGrantPlan
} from './support/permanent-grant-fixtures.js';
import { noTouristVip } from './support/tourist-vip.js';

const customers: string[] = [];
afterAll(closeServiceTestPool);
afterEach(async () => {
    vi.restoreAllMocks();
    const db = getServiceTestDb();
    await db.delete(platformSettings).where(eq(platformSettings.key, FROZEN));
    for (const id of customers.splice(0)) {
        await db
            .update(subscriptions)
            .set({
                status: 'CANCELLED',
                graceStartedAt: null,
                graceEndsAt: null,
                serviceEndsAt: null
            })
            .where(eq(subscriptions.userId, id));
        await db
            .update(agreements)
            .set({ status: 'WITHDRAWN', endReason: 'WITHDRAWN', endedAt: agreementFixtureNow })
            .where(eq(agreements.customerUserId, id));
        await db
            .update(permanentGrants)
            .set({
                revokedAt: agreementFixtureNow,
                revokedBy: id,
                revocationReason: 'Test finished'
            })
            .where(eq(permanentGrants.beneficiaryUserId, id));
    }
});

async function fixture(options: Parameters<typeof linkAuthorizeFixture>[0] = {}) {
    const f = await linkAuthorizeFixture(options);
    customers.push(f.userId);
    return f;
}

/** Pause the first real transaction after its customer lock, then observe the second waiting. */
async function race(userId: string, first: () => Promise<unknown>, second: () => Promise<unknown>) {
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    const ready = new Promise<void>((resolve) => {
        entered = resolve;
    });
    const lock = customerLock.lockCustomerRow;
    let paused = false;
    const spy = vi.spyOn(customerLock, 'lockCustomerRow').mockImplementation(async (input) => {
        await lock(input);
        if (input.userId === userId && !paused) {
            paused = true;
            entered();
            await gate;
        }
    });
    const a = Promise.allSettled([first()]);
    let b: Promise<PromiseSettledResult<unknown>[]> = Promise.resolve([]);
    try {
        await Promise.race([
            ready,
            a.then(([result]) => {
                if (result?.status === 'rejected') throw result.reason;
                throw new Error('First act completed without taking the customer lock');
            })
        ]);
        b = Promise.allSettled([second()]);
        await waitForLockWaiters();
    } finally {
        release();
        await Promise.all([a, b]);
        spy.mockRestore();
    }
    return [...(await a), ...(await b)];
}

async function grant(f: LinkAuthorizeFixture) {
    const { userId: signerId } = await seedCoverageUser(f.db);
    const anchor = { vertical: 'venue', ...(await seedGrantPlan(f.db, 'venue')) };
    return () =>
        grantPermanentGrant(
            {
                beneficiaryUserId: f.userId,
                actor: grantSignerActor(signerId),
                reason: 'Concurrent grant',
                includesAddons: false,
                anchors: [anchor]
            },
            {
                ...f.ports,
                planPolicy: currentFloorPolicy,
                billingFacts: { emit: () => undefined },
                coverageNotices: { emitCoverageChanged: async () => undefined },
                orphanhood: {
                    addonPolicy: addonPolicyFromTx(f.db),
                    listing: async () => {
                        throw new Error('No listing in this fixture');
                    }
                }
            }
        );
}

describe('A3.33 real connection races', () => {
    it.each([
        'SESSION',
        'LINK'
    ] as const)('AC-3.10 %s refuses a genuine tourist blocker after the first claim', async (via) => {
        const f = await fixture({ inheritsTouristVip: true });
        await f.viaSession();
        const tourist = await ordinary(f.db, { userId: f.userId, vertical: 'tourist' });
        const before = await f.rows();
        const retry = via === 'SESSION' ? f.viaSession() : f.viaLink();
        await expect(retry).rejects.toMatchObject({
            reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
            ...(via === 'SESSION'
                ? {
                      details: {
                          blocking: [
                              expect.objectContaining({
                                  id: tourist.subscriptionId,
                                  vertical: 'tourist'
                              })
                          ]
                      }
                  }
                : { details: undefined })
        });
        expect(await f.rows()).toEqual(before);
        expect(f.authorize).toHaveBeenCalledOnce();
    });
    it.each([
        true,
        false
    ])('AC-9.4 MANUAL offer and S13 leave one title (grant first=%s)', async (grantFirst) => {
        const f = await fixture();
        await seedBillingDeadlines();
        await f.db
            .update(agreements)
            .set({ status: 'WITHDRAWN', endReason: 'WITHDRAWN', endedAt: f.clock.now() })
            .where(eq(agreements.id, f.agreementId));
        const give = await grant(f);
        const { userId: staffId } = await seedCoverageUser(f.db);
        const planVersionId = await seedPrivatePlanVersion(f.db, { vertical: 'venue' });
        const request = offerRequest({
            userId: f.userId,
            paymentMethod: 'MANUAL',
            graceDays: null,
            lines: [{ vertical: VerticalEnum.VENUE, planVersionId }]
        });
        const manual = () => offer(agreementStaff(staffId), request, f.clock, f.ports);
        const results = await race(
            f.userId,
            grantFirst ? give : manual,
            grantFirst ? manual : give
        );
        if (results[0]?.status === 'rejected') throw results[0].reason;
        expect(results[0]?.status).toBe('fulfilled');
        // D52: the offer may wait for a live title, but creates no payer or children.
        if (grantFirst) expect(results[1]?.status).toBe('fulfilled');
        else
            expect(results[1]).toMatchObject({
                status: 'rejected',
                reason: { reason: 'PERMANENT_GRANT_VERTICAL_IN_AGREEMENT' }
            });
        expect(await f.rows()).toHaveLength(grantFirst ? 0 : 2);
        expect(
            await f.db
                .select()
                .from(permanentGrants)
                .where(eq(permanentGrants.beneficiaryUserId, f.userId))
        ).toHaveLength(grantFirst ? 1 : 0);
        expect(f.authorize).not.toHaveBeenCalled();
    });
    it.each([
        'SESSION',
        'LINK'
    ] as const)('AC-9.4 grant first refuses %s authorization with no partial payer', async (via) => {
        const f = await fixture();
        const give = await grant(f);
        const results = await race(f.userId, give, via === 'SESSION' ? f.viaSession : f.viaLink);
        if (results[0]?.status === 'rejected') throw results[0].reason;
        expect(results[0]).toMatchObject({ status: 'fulfilled' });
        // HTTP maps the LINK refusal to AGREEMENT_NOT_AVAILABLE; the domain keeps its reason.
        expect(results[1]).toMatchObject({
            status: 'rejected',
            reason: { reason: 'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT' }
        });
        if (via === 'LINK' && results[1]?.status === 'rejected')
            expect(results[1].reason.details).toBeUndefined();
        expect(await f.rows()).toEqual([]);
        expect(
            await f.db
                .select()
                .from(permanentGrants)
                .where(eq(permanentGrants.beneficiaryUserId, f.userId))
        ).toHaveLength(1);
        expect(f.authorize).not.toHaveBeenCalled();
    });

    it.each([
        'SESSION',
        'LINK'
    ] as const)('AC-9.4 %s authorization first refuses S13 with no partial grant', async (via) => {
        const f = await fixture();
        const give = await grant(f);
        const results = await race(f.userId, via === 'SESSION' ? f.viaSession : f.viaLink, give);
        if (results[0]?.status === 'rejected') throw results[0].reason;
        expect(results[0]).toMatchObject({ status: 'fulfilled' });
        expect(results[1]).toMatchObject({
            status: 'rejected',
            reason: { reason: 'PERMANENT_GRANT_VERTICAL_IN_AGREEMENT' }
        });
        expect(await f.rows()).toHaveLength(2);
        expect(await f.payers()).toHaveLength(1);
        expect(
            await f.db
                .select()
                .from(permanentGrants)
                .where(eq(permanentGrants.beneficiaryUserId, f.userId))
        ).toEqual([]);
        expect(f.authorize).toHaveBeenCalledOnce();
    });

    it.each([
        'SESSION',
        'LINK'
    ] as const)('AC-3.3/AC-3.10 %s first: the other path sees the open key and later reuses checkout', async (first) => {
        const f = await fixture();
        let release!: () => void;
        let entered!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        const ready = new Promise<void>((resolve) => {
            entered = resolve;
        });
        f.authorize.mockImplementation(async (input) => {
            entered();
            await gate;
            return f.create(input);
        });
        const a = first === 'SESSION' ? f.viaSession : f.viaLink;
        const b = first === 'SESSION' ? f.viaLink : f.viaSession;
        const winner = a();
        await ready;
        try {
            await expect(b()).rejects.toMatchObject({ reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS' });
        } finally {
            release();
        }
        const result = await winner;
        await expect(b()).resolves.toMatchObject({ reused: true, checkoutUrl: result.checkoutUrl });
        await expect(f.viaLink(null)).resolves.toMatchObject({
            reused: true,
            checkoutUrl: result.checkoutUrl
        });
        expect(f.authorize).toHaveBeenCalledOnce();
        const payers = await f.payers();
        expect(payers).toHaveLength(1);
        expect(await f.rows()).toHaveLength(2);
        expect(
            await f.db
                .select()
                .from(providerLinks)
                .where(eq(providerLinks.subscriptionId, payers[0]!.id))
        ).toHaveLength(1);
    });

    it.each([
        'SESSION',
        'LINK'
    ] as const)('AC-12.7 frozen CARD refuses %s without partial rows', async (via) => {
        const f = await fixture();
        await setting(f.db, f.userId, FROZEN, { frozen: true });
        await expect(via === 'SESSION' ? f.viaSession() : f.viaLink()).rejects.toMatchObject({
            reason: 'NEW_PAID_SIGNUPS_FROZEN'
        });
        expect(await f.rows()).toEqual([]);
        expect(f.authorize).not.toHaveBeenCalled();
    });

    it.each([
        true,
        false
    ])('S1 and authorize serialize in the same vertical (S1 first=%s)', async (signupFirst) => {
        const f = await fixture();
        const plan = await seedCoveragePlanVersion(f.db, 'venue');
        const signup = () =>
            startSubscription(
                {
                    userId: f.userId,
                    billingOptionId: plan.billingOptionId,
                    payerEmail: 'Payer@example.test',
                    returnUrl: 'https://example.test'
                },
                {
                    ...f.ports,
                    touristVipInheritance: noTouristVip,
                    planPolicy: async () => ({
                        graceDays: 0,
                        allowsPause: false,
                        current: true,
                        sellable: true
                    })
                }
            );
        let release!: () => void;
        let entered!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        const ready = new Promise<void>((resolve) => {
            entered = resolve;
        });
        f.authorize.mockImplementation(async (input) => {
            entered();
            await gate;
            return f.create(input);
        });
        const first = signupFirst ? signup : f.viaSession;
        const second = signupFirst ? f.viaSession : signup;
        const a = Promise.allSettled([first()]);
        await ready;
        let b: PromiseSettledResult<unknown>[];
        try {
            b = await Promise.allSettled([second()]);
        } finally {
            release();
        }
        const results = [...(await a), ...b];
        expect(results[0]?.status).toBe('fulfilled');
        expect(results[1]).toMatchObject({
            status: 'rejected',
            reason: {
                reason: signupFirst
                    ? 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION'
                    : 'VERTICAL_IN_AGREEMENT'
            }
        });
        expect(await f.rows()).toHaveLength(signupFirst ? 1 : 2);
        expect(f.authorize).toHaveBeenCalledOnce();
    });

    it('regenerating a link ahead of authorization refuses the old token without partial rows', async () => {
        const f = await fixture();
        const { userId: staffId } = await seedCoverageUser(f.db);
        const held = holdTransaction(async (tx) => {
            await tx
                .select()
                .from(agreements)
                .where(eq(agreements.id, f.agreementId))
                .for('update');
        });
        await held.ready;
        const issue = Promise.allSettled([
            issueAgreementLink({
                actor: agreementStaff(staffId),
                agreementId: f.agreementId,
                now: f.clock.now(),
                siteUrl: f.ports.siteUrl
            })
        ]);
        let auth: Promise<PromiseSettledResult<unknown>[]> = Promise.resolve([]);
        try {
            await waitForLockWaiters();
            auth = Promise.allSettled([f.viaLink()]);
            await waitForLockWaiters(2);
        } finally {
            await held.release();
        }
        expect((await issue)[0]?.status).toBe('fulfilled');
        expect((await auth)[0]).toMatchObject({
            status: 'rejected',
            reason: { reason: 'AGREEMENT_LINK_NO_LONGER_VALID' }
        });
        expect(await f.rows()).toEqual([]);
        const [old] = await f.db
            .select()
            .from(agreementLinks)
            .where(eq(agreementLinks.id, f.link.id));
        expect(old?.revokeReason).toBe('REGENERATED');
    });

    it('regenerating after the claim preserves the in-flight payer and the new link reuses it', async () => {
        const f = await fixture();
        const { userId: staffId } = await seedCoverageUser(f.db);
        let release!: () => void;
        let entered!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        const ready = new Promise<void>((resolve) => {
            entered = resolve;
        });
        f.authorize.mockImplementation(async (input) => {
            entered();
            await gate;
            return f.create(input);
        });
        const winner = f.viaLink();
        await ready;
        let token: string;
        try {
            const issued = await issueAgreementLink({
                actor: agreementStaff(staffId),
                agreementId: f.agreementId,
                now: f.clock.now(),
                siteUrl: f.ports.siteUrl
            });
            token = new URLSearchParams(new URL(issued.url).hash.slice(1)).get('t') ?? '';
            expect(token).not.toBe('');
        } finally {
            release();
        }
        const result = await winner;
        await expect(f.viaLink(null, token)).resolves.toMatchObject({
            reused: true,
            checkoutUrl: result.checkoutUrl
        });
        await expect(f.viaLink()).rejects.toMatchObject({
            reason: 'AGREEMENT_LINK_NO_LONGER_VALID'
        });
        expect(await f.payers()).toHaveLength(1);
        expect(await f.rows()).toHaveLength(2);
        expect(f.authorize).toHaveBeenCalledOnce();
    });
});
