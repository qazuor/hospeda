/**
 * Fixtures of the claimed-draft suites (HOS-4544): a claimed customer with drafts prepared
 * before an agreement offer, the acts that close or activate it, and one sign-in's outcome.
 */

import {
    accountClaimListings,
    accountClaimModel,
    agreements,
    agreementVersionLines,
    agreementVersions,
    and,
    eq,
    getDb,
    plans,
    planVersions,
    subscriptions,
    trials,
    userRole,
    users
} from '@repo/db';
import { PublicationStatusEnum, RoleEnum, VerticalEnum } from '@repo/schemas';
import { publishClaimedListings } from '../../../src/services/account-claim/account-claim-publication';
import {
    createListing,
    createOwner,
    createVerticalDestination,
    createVerticalListing,
    ensurePublicationCatalog,
    MATRIX_NOW,
    readVerticalStatus
} from '../listing-publication/publication-routes.helpers';

const DAY_MS = 86_400_000;
export const at = (days: number) => new Date(MATRIX_NOW.getTime() + days * DAY_MS);
export type EndReason = 'WITHDRAWN' | 'CUSTOMER_CONTINUED_WITHOUT_AGREEMENT' | 'OFFER_EXPIRED';

/** A claimed customer with an accommodation and a venue draft prepared before the offer. */
export async function claimedDrafts() {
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
export type Claimed = Awaited<ReturnType<typeof claimedDrafts>>;

export async function addVersion(input: {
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

export const closeVersion = (versionId: string) =>
    getDb()
        .update(agreementVersions)
        .set({ status: 'WITHDRAWN', closedAt: at(0) })
        .where(eq(agreementVersions.id, versionId));

export async function closeAgreement(c: Claimed, endReason: EndReason) {
    await closeVersion(c.versionId);
    await getDb()
        .update(agreements)
        .set({ status: 'WITHDRAWN', endReason, endedAt: at(0) })
        .where(eq(agreements.id, c.agreementId));
}

/** Activates the version with one child, over accommodation only. */
export async function activate(c: Claimed, versionId: string) {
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
export async function coverVenue(c: Claimed) {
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
export async function signIn(c: Claimed) {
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

const { DRAFT } = PublicationStatusEnum;
export const both = <T>(value: T) => ({ accommodation: value, venue: value });
export const explicitDrafts = {
    accommodation: DRAFT,
    venue: DRAFT,
    dispositions: both('EXPLICIT_PUBLICATION_REQUIRED'),
    trials: []
};
