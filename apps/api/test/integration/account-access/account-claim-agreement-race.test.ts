/**
 * HOS-3347 (AC-18.6) — the offer and the removal race over the same `users` row.
 * `removeUnclaimedAccount` takes the account lock and then checks
 * `accountHasBindingAgreement`, and the offer takes the same lock before creating
 * the agreement (A3.11). Whichever wins, an agreement can never be left on a
 * closed account.
 *
 * HOS-4544 (AC-18.8, AC-19.7, AC-20.3) — what a claimed draft may still publish on its own
 * after it had to wait for an agreement, resolved again on every claim and sign-in.
 */

import {
    accountClaimListings,
    accountClaimModel,
    accountClosureModel,
    agreementResponseStates,
    agreements,
    agreementVersionLines,
    agreementVersions,
    and,
    eq,
    getDb,
    inArray,
    plans,
    planVersions,
    sql,
    subscriptions,
    trials,
    userRole,
    users,
    withTransaction
} from '@repo/db';
import { PublicationStatusEnum, RoleEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { removeUnclaimedAccount } from '../../../src/services/account-claim/account-claim.service';
import { publishClaimedListings } from '../../../src/services/account-claim/account-claim-publication';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    createListing,
    createOwner,
    createVerticalDestination,
    createVerticalListing,
    ensurePublicationCatalog,
    MATRIX_NOW,
    publicationControls,
    readVerticalStatus,
    resetPublicationControls
} from '../listing-publication/publication-routes.helpers';

vi.mock('../../../src/utils/listing-publication/ports', async (importOriginal) => {
    const { buildMatrixPublicationPorts } = await import(
        '../listing-publication/publication-routes.helpers'
    );
    return buildMatrixPublicationPorts(await importOriginal());
});

const BINDING_AGREEMENT_STATUSES = ['OFFERED', 'ACTIVE', 'ENDED'] as const;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    initApp({ clock: { now: () => MATRIX_NOW } });
});
beforeEach(resetPublicationControls);
afterAll(async () => {
    await testDb.teardown();
});

/** Seeds an unclaimed account and the operator who created it. */
async function seedUnclaimedAccount(): Promise<{
    readonly userId: string;
    readonly operatorId: string;
}> {
    const operatorId = crypto.randomUUID();
    const userId = crypto.randomUUID();
    await getDb()
        .insert(users)
        .values({ id: operatorId, slug: operatorId, email: `${operatorId}@example.test` });
    await getDb()
        .insert(users)
        .values({
            id: userId,
            slug: userId,
            email: `${userId}@example.test`,
            provisionedAt: new Date(),
            provisionedById: operatorId
        });
    return { userId, operatorId };
}

/**
 * The offer side of the race (A3.11/A3.12 contract): takes the account lock, re-checks
 * the account is still live and unclaimed, and inserts the agreement in the same
 * transaction. Returns whether the agreement was created.
 */
async function offerAgreement(userId: string, operatorId: string): Promise<boolean> {
    return withTransaction(async (tx) => {
        await accountClosureModel.lockAccount({ tx, userId });
        const [account] = await tx.select().from(users).where(eq(users.id, userId));
        if (!account || account.deletedAt || account.claimedAt) return false;
        await tx.insert(agreements).values({
            id: crypto.randomUUID(),
            customerUserId: userId,
            tradeName: 'Race agreement',
            status: 'OFFERED',
            createdBy: operatorId
        });
        return true;
    });
}

describe('offer and removal race (HOS-3347, AC-18.6)', () => {
    it('never leaves an agreement on a closed account', async () => {
        const { userId, operatorId } = await seedUnclaimedAccount();

        const [removal] = await Promise.all([
            removeUnclaimedAccount({ userId, now: new Date() }),
            offerAgreement(userId, operatorId)
        ]);

        const [account] = await getDb().select().from(users).where(eq(users.id, userId));
        const binding = await getDb()
            .select({ id: agreements.id })
            .from(agreements)
            .where(
                and(
                    eq(agreements.customerUserId, userId),
                    inArray(agreements.status, [...BINDING_AGREEMENT_STATUSES])
                )
            );

        // Either the account was removed (then no agreement may remain), or the removal
        // saw the agreement and backed off (then it reports the AGREEMENT blocker).
        if (account?.deletedAt) {
            expect(binding).toEqual([]);
        } else {
            expect(removal).toEqual({ removed: false, blockedBy: 'AGREEMENT' });
        }
    });

    it('the offer commits first: the removal waits for the account, sees it and stops', async () => {
        const { userId, operatorId } = await seedUnclaimedAccount();
        let removal: Promise<unknown> = Promise.resolve();

        await withTransaction(async (tx) => {
            await accountClosureModel.lockAccount({ tx, userId });
            removal = removeUnclaimedAccount({ userId, now: new Date() });
            await new Promise((resolve) => setTimeout(resolve, 400));
            await tx.insert(agreements).values({
                id: crypto.randomUUID(),
                customerUserId: userId,
                tradeName: 'Race agreement',
                status: 'OFFERED',
                createdBy: operatorId
            });
        });

        expect(await removal).toEqual({ removed: false, blockedBy: 'AGREEMENT' });
        const [account] = await getDb().select().from(users).where(eq(users.id, userId));
        expect(account?.deletedAt).toBeNull();
    });

    it('the removal commits first: the offer finds a closed account and creates nothing', async () => {
        const { userId, operatorId } = await seedUnclaimedAccount();

        expect(await removeUnclaimedAccount({ userId, now: new Date() })).toEqual({
            removed: true,
            blockedBy: null
        });

        expect(await offerAgreement(userId, operatorId)).toBe(false);
    });
});

const DAY_MS = 86_400_000;
const at = (days: number) => new Date(MATRIX_NOW.getTime() + days * DAY_MS);
type EndReason = 'WITHDRAWN' | 'CUSTOMER_CONTINUED_WITHOUT_AGREEMENT' | 'OFFER_EXPIRED';

/** A claimed customer with an accommodation and a venue draft prepared before the offer. */
async function claimedDrafts() {
    await ensurePublicationCatalog(VerticalEnum.ACCOMMODATION);
    await ensurePublicationCatalog(VerticalEnum.VENUE);
    const owner = await createOwner();
    await getDb()
        .update(users)
        .set({ claimedAt: at(-20) })
        .where(eq(users.id, owner.id));
    const destinationId = await createVerticalDestination();
    const accommodationId = await createListing({
        ownerId: owner.id,
        destinationId,
        status: PublicationStatusEnum.DRAFT
    });
    const venueId = await createVerticalListing({
        vertical: VerticalEnum.VENUE,
        ownerId: owner.id,
        destinationId,
        status: PublicationStatusEnum.DRAFT
    });
    await getDb()
        .insert(userRole)
        .values([
            { userId: owner.id, role: RoleEnum.HOST },
            { userId: owner.id, role: RoleEnum.VENUE_OWNER }
        ])
        .onConflictDoNothing();
    await getDb()
        .insert(accountClaimListings)
        .values(
            [
                { vertical: VerticalEnum.ACCOMMODATION as const, listingId: accommodationId },
                { vertical: VerticalEnum.VENUE as const, listingId: venueId }
            ].map((draft) => ({
                ...draft,
                userId: owner.id,
                previewTokenDigest: crypto.randomUUID(),
                createdAt: at(-20)
            }))
        );
    const agreementId = crypto.randomUUID();
    await getDb().insert(agreements).values({
        id: agreementId,
        customerUserId: owner.id,
        tradeName: 'Claim agreement',
        status: 'OFFERED',
        createdBy: owner.id
    });
    const versionId = await addVersion({ agreementId, userId: owner.id, versionNumber: 1 });
    return { userId: owner.id, agreementId, versionId, accommodationId, venueId };
}
type Claimed = Awaited<ReturnType<typeof claimedDrafts>>;

async function addVersion(input: {
    readonly agreementId: string;
    readonly userId: string;
    readonly versionNumber: number;
}): Promise<string> {
    const id = crypto.randomUUID();
    await getDb().insert(agreementVersions).values({
        id,
        agreementId: input.agreementId,
        versionNumber: input.versionNumber,
        paymentMethod: 'CARD',
        amountMinor: 10_000,
        cycle: 'monthly',
        graceDays: 0,
        changeKind: 'INITIAL',
        status: 'OFFERED',
        createdBy: input.userId
    });
    await getDb()
        .insert(agreementVersionLines)
        .values({
            agreementVersionId: id,
            vertical: 'accommodation',
            planVersionId: await privatePlanVersion()
        });
    return id;
}

/** A private plan version of that vertical, what an agreement line points at. */
async function privatePlanVersion(vertical = 'accommodation'): Promise<string> {
    const ids = {
        origin: crypto.randomUUID(),
        plan: crypto.randomUUID(),
        planVersion: crypto.randomUUID()
    };
    const db = getDb();
    await db.insert(plans).values([
        { id: ids.origin, vertical, slug: ids.origin, name: 'Public origin' },
        {
            id: ids.plan,
            vertical,
            slug: ids.plan,
            name: 'Private plan',
            visibility: 'PRIVATE',
            originPlanId: ids.origin
        }
    ]);
    await db.insert(planVersions).values({
        id: ids.planVersion,
        planId: ids.plan,
        vertical,
        visibility: 'PRIVATE',
        rank: 0,
        current: false,
        sellable: false,
        trialDays: 0,
        allowsPause: false
    });
    return ids.planVersion;
}

const closeVersion = (versionId: string) =>
    getDb()
        .update(agreementVersions)
        .set({ status: 'WITHDRAWN', closedAt: at(0) })
        .where(eq(agreementVersions.id, versionId));

async function closeAgreement(c: Claimed, endReason: EndReason) {
    await closeVersion(c.versionId);
    await getDb()
        .update(agreements)
        .set({ status: 'WITHDRAWN', endReason, endedAt: at(0) })
        .where(eq(agreements.id, c.agreementId));
}

/** Activates the version with one child, over accommodation only. */
async function activate(c: Claimed, versionId: string) {
    const vertical = 'accommodation';
    const ids = { payer: crypto.randomUUID(), planVersion: await privatePlanVersion() };
    const db = getDb();
    await db
        .update(agreementVersions)
        .set({ status: 'ACTIVE', activatedAt: at(0) })
        .where(eq(agreementVersions.id, versionId));
    await db.update(agreements).set({ status: 'ACTIVE' }).where(eq(agreements.id, c.agreementId));
    await db.insert(subscriptions).values({
        id: ids.payer,
        userId: c.userId,
        class: 'ACUERDO',
        agreementVersionId: versionId,
        paymentMethod: 'CARD',
        status: 'ACTIVE'
    });
    await db.insert(subscriptions).values({
        userId: c.userId,
        class: 'PRINCIPAL',
        vertical,
        planVersionId: ids.planVersion,
        payerSubscriptionId: ids.payer,
        paymentMethod: 'AGREEMENT',
        status: 'ACTIVE'
    });
}

/** A venue child of the activated agreement's payer. */
async function coverVenue(c: Claimed) {
    const [payer] = await getDb()
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(and(eq(subscriptions.userId, c.userId), eq(subscriptions.class, 'ACUERDO')));
    if (!payer) throw new Error('Nothing to cover with');
    const planVersionId = await privatePlanVersion('venue');
    await getDb().insert(subscriptions).values({
        userId: c.userId,
        class: 'PRINCIPAL',
        vertical: 'venue',
        planVersionId,
        payerSubscriptionId: payer.id,
        paymentMethod: 'AGREEMENT',
        status: 'ACTIVE'
    });
}

/** One sign-in's resumption, and how the two drafts stand after it. */
async function signIn(c: Claimed) {
    await publishClaimedListings({ userId: c.userId });
    const rows = await accountClaimModel.listListings({ userId: c.userId });
    const [accommodation] = (await accountClaimModel.listOwnedListings({ userId: c.userId }))
        .filter((item) => item.id === c.accommodationId)
        .map((item) => item.publicationStatus);
    return {
        accommodation,
        venue: await readVerticalStatus(VerticalEnum.VENUE, c.venueId),
        dispositions: Object.fromEntries(rows.map((row) => [row.vertical, row.resumeDisposition])),
        waitingFor: [...new Set(rows.map((row) => row.waitingAgreementId))],
        trials: await getDb().select().from(trials).where(eq(trials.userId, c.userId)),
        resumes: await accountClaimModel.hasPendingPublication({ userId: c.userId })
    };
}

const { DRAFT, PUBLISHED } = PublicationStatusEnum;
const both = <T>(value: T) => ({ accommodation: value, venue: value });
const explicitDrafts = {
    accommodation: DRAFT,
    venue: DRAFT,
    dispositions: both('EXPLICIT_PUBLICATION_REQUIRED'),
    trials: []
};

describe('a claimed draft that had to wait for an agreement (HOS-4544)', () => {
    it.each([
        ['staff withdrawal', 'WITHDRAWN'],
        ['customer exit', 'CUSTOMER_CONTINUED_WITHOUT_AGREEMENT'],
        ['expiry', 'OFFER_EXPIRED']
    ] as const)('never publishes nor starts a trial after a %s', async (_name, endReason) => {
        const c = await claimedDrafts();
        await closeAgreement(c, endReason);

        expect(await signIn(c)).toMatchObject({ ...explicitDrafts, resumes: false });
        // Coverage bought afterwards does not publish it either: it takes a Publish press.
        publicationControls.covered = true;
        expect(await signIn(c)).toMatchObject(explicitDrafts);
    });

    it('keeps waiting when V2 replaces V1, then publishes only what V2 covers', async () => {
        const c = await claimedDrafts();
        const waiting = {
            accommodation: DRAFT,
            venue: DRAFT,
            dispositions: both('WAITING_AGREEMENT'),
            waitingFor: [c.agreementId],
            trials: [],
            resumes: true
        };
        expect(await signIn(c)).toMatchObject(waiting);
        await closeVersion(c.versionId);
        const second = await addVersion({
            agreementId: c.agreementId,
            userId: c.userId,
            versionNumber: 2
        });
        expect(await signIn(c)).toMatchObject(waiting);

        await activate(c, second);
        // The venue would be covered by something else: it still was not the agreement's.
        publicationControls.covered = true;
        const activated = {
            accommodation: PUBLISHED,
            venue: DRAFT,
            dispositions: { accommodation: 'AUTO', venue: 'EXPLICIT_PUBLICATION_REQUIRED' },
            trials: []
        };
        expect(await signIn(c)).toMatchObject(activated);
        // A later change that covers the venue does not turn the draft automatic again.
        await coverVenue(c);
        expect(await signIn(c)).toMatchObject({ ...activated, venue: DRAFT });
    });

    it('stays explicit although a newer agreement covers the vertical', async () => {
        const c = await claimedDrafts();
        await closeAgreement(c, 'WITHDRAWN');
        const agreementId = crypto.randomUUID();
        await getDb().insert(agreements).values({
            id: agreementId,
            customerUserId: c.userId,
            tradeName: 'Second agreement',
            status: 'OFFERED',
            createdBy: c.userId
        });
        const versionId = await addVersion({ agreementId, userId: c.userId, versionNumber: 1 });
        await activate({ ...c, agreementId }, versionId);
        publicationControls.covered = true;

        expect(await signIn(c)).toMatchObject(explicitDrafts);
    });

    it('owes nothing to an agreement that closed before the draft was prepared', async () => {
        const c = await claimedDrafts();
        await closeAgreement(c, 'WITHDRAWN');
        await getDb()
            .update(agreements)
            .set({ endedAt: at(-30) })
            .where(eq(agreements.id, c.agreementId));
        publicationControls.covered = true;

        expect(await signIn(c)).toMatchObject({
            accommodation: PUBLISHED,
            venue: PUBLISHED,
            waitingFor: [null]
        });
    });

    it('publishes only what is already covered while the offer is unanswered', async () => {
        const c = await claimedDrafts();
        publicationControls.covered = true;

        expect(await signIn(c)).toMatchObject({
            accommodation: PUBLISHED,
            venue: PUBLISHED,
            trials: []
        });
    });

    it('neither publishes nor starts a trial between the expiry and the job', async () => {
        const c = await claimedDrafts();
        await getDb()
            .insert(agreementResponseStates)
            .values({
                agreementVersionId: c.versionId,
                waitingForTitles: false,
                responseExpiresAt: at(-1)
            });

        expect(await signIn(c)).toMatchObject({ ...explicitDrafts, resumes: false });
        const [offer] = await getDb()
            .select()
            .from(agreements)
            .where(eq(agreements.id, c.agreementId));
        expect(offer?.status).toBe('OFFERED');
    });

    it('starts no trial for a waiting draft when the offer closes right after the recheck', async () => {
        const c = await claimedDrafts();
        const persist = accountClaimModel.setListingResumption.bind(accountClaimModel);
        let written = 0;
        const spy = vi
            .spyOn(accountClaimModel, 'setListingResumption')
            .mockImplementation(async (input, tx) => {
                await persist(input, tx);
                // The last write of the recheck: close the offer as soon as it commits.
                if (++written === 2)
                    await tx.execute(
                        sql`UPDATE agreement_version SET status = 'WITHDRAWN', closed_at = now() WHERE id = ${c.versionId}`
                    );
            });

        expect(await signIn(c)).toMatchObject({ accommodation: DRAFT, venue: DRAFT, trials: [] });
        spy.mockRestore();
    });
});
