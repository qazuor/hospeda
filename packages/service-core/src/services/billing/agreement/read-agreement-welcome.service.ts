/**
 * The activated package as its owner sees it (HOS-4555, US-20). The listings are read as they are
 * now: nothing here publishes or promises a publication, and a failed read is an error, never an
 * empty package. Highlighting ends only with the owner's explicit acknowledgement.
 *
 * @module services/billing/agreement/read-agreement-welcome.service
 */
import {
    agreements,
    agreementVersions,
    agreementWelcomeSeen,
    and,
    type DrizzleClient,
    eq,
    getDb,
    isNotNull,
    isNull,
    type OwnedListingRow,
    partners,
    readOwnedListings
} from '@repo/db';
import {
    type AgreementsMineResponse,
    type AgreementWelcome,
    ServiceErrorCode,
    type VerticalEnum
} from '@repo/schemas';
import { ServiceError } from '../../../types';
import { agreementNotActive, agreementNotFound } from './agreement-errors.ts';

type NextAction = AgreementWelcome['nextActions'][number];

/** Whether the partner profile still lacks what its public card shows. */
async function partnerProfileNeedsContent(tx: DrizzleClient, userId: string): Promise<boolean> {
    const [partner] = await tx
        .select({ logoUrl: partners.logoUrl, description: partners.description })
        .from(partners)
        .where(and(eq(partners.ownerUserId, userId), isNull(partners.deletedAt)))
        .limit(1);
    return !partner?.logoUrl || !partner.description;
}

/** The single next action of one included vertical, or null when it needs nothing. */
async function nextActionFor(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly vertical: VerticalEnum;
    readonly listings: readonly OwnedListingRow[];
}): Promise<NextAction | null> {
    const { vertical } = input;
    if (vertical === 'tourist') return { vertical, kind: 'USE_SERVICE', listingId: null };
    if (vertical === 'partner')
        return (await partnerProfileNeedsContent(input.tx, input.userId))
            ? { vertical, kind: 'PARTNER_PROFILE', listingId: null }
            : null;
    const own = input.listings.filter((listing) => listing.vertical === vertical);
    if (own.some((listing) => listing.published)) return null;
    const [draft] = own;
    return draft
        ? { vertical, kind: 'COMPLETE_LISTING', listingId: draft.id }
        : { vertical, kind: 'CREATE_LISTING', listingId: null };
}

/**
 * Reads the welcome of an `ACTIVE` agreement.
 *
 * @param input - The owner, the agreement and the content of its active version
 * @returns What is included, what is public today and one next action per vertical lacking content
 */
export async function readAgreementWelcome(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly agreementId: string;
    readonly included: Pick<
        AgreementsMineResponse['agreements'][number]['version'],
        'lines' | 'items'
    >;
}): Promise<AgreementWelcome> {
    const { tx, userId, agreementId, included } = input;
    const [seen] = await tx
        .select({ agreementId: agreementWelcomeSeen.agreementId })
        .from(agreementWelcomeSeen)
        .where(eq(agreementWelcomeSeen.agreementId, agreementId));
    const listings = await readOwnedListings({ userId, tx });
    const verticals = included.lines.map(({ vertical }) => vertical);
    const nextActions: NextAction[] = [];
    for (const vertical of verticals) {
        const action = await nextActionFor({ tx, userId, vertical, listings });
        if (action) nextActions.push(action);
    }
    return {
        highlighted: seen === undefined,
        included,
        published: listings
            .filter(
                (listing) =>
                    listing.published && verticals.includes(listing.vertical as VerticalEnum)
            )
            .map(({ vertical, id, name }) => ({
                vertical: vertical as VerticalEnum,
                listingId: id,
                name
            })),
        nextActions
    };
}

/**
 * Records that the owner saw the welcome. One row per agreement: a second device, a price
 * decrease or a repeated call change nothing.
 *
 * @param input - The owner, the agreement, the clock and whether the session is impersonated
 * @throws {ServiceError} 403 under impersonation, 404 foreign or unknown,
 *   409 `AGREEMENT_NOT_ACTIVE` when the agreement never activated
 */
export async function acknowledgeAgreementWelcome(input: {
    readonly userId: string;
    readonly agreementId: string;
    readonly impersonated: boolean;
    readonly now: Date;
}): Promise<void> {
    const { userId, agreementId, now } = input;
    if (input.impersonated)
        throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'Impersonation cannot acknowledge');
    const tx = getDb();
    const [owned] = await tx
        .select({ id: agreements.id })
        .from(agreements)
        .where(and(eq(agreements.id, agreementId), eq(agreements.customerUserId, userId)));
    if (!owned) throw agreementNotFound();
    const [activated] = await tx
        .select({ id: agreementVersions.id })
        .from(agreementVersions)
        .where(
            and(
                eq(agreementVersions.agreementId, agreementId),
                isNotNull(agreementVersions.activatedAt)
            )
        )
        .limit(1);
    if (!activated) throw agreementNotActive();
    await tx
        .insert(agreementWelcomeSeen)
        .values({ agreementId, customerUserId: userId, seenAt: now })
        .onConflictDoNothing();
}
