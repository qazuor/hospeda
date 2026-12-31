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
    PartnerContentReviewStateEnum,
    ServiceErrorCode,
    type VerticalEnum
} from '@repo/schemas';
import { ServiceError } from '../../../types';
import { agreementNotActive, agreementNotFound } from './agreement-errors.ts';

type NextAction = AgreementWelcome['nextActions'][number];

const isInArrears = (status: string | null) => status === 'GRACE_PERIOD' || status === 'SUSPENDED';

/**
 * Whether the partner still has to load what the public card shows. A submission awaiting
 * review counts as loaded, read as the profile form reads it (HOS-278).
 */
async function partnerProfileNeedsContent(tx: DrizzleClient, userId: string): Promise<boolean> {
    const [partner] = await tx
        .select({
            logoUrl: partners.logoUrl,
            description: partners.description,
            pendingLogoUrl: partners.pendingLogoUrl,
            pendingDescription: partners.pendingDescription,
            contentReviewState: partners.contentReviewState
        })
        .from(partners)
        .where(and(eq(partners.ownerUserId, userId), isNull(partners.deletedAt)))
        .limit(1);
    if (!partner) return true;
    const pending = partner.contentReviewState === PartnerContentReviewStateEnum.PENDING;
    const logo = pending ? partner.pendingLogoUrl : partner.logoUrl;
    const description = pending ? partner.pendingDescription : partner.description;
    return !logo || !description;
}

/**
 * The next actions of one included vertical: one per real draft, oldest first, whether or not
 * something is already public (an over-quota draft is still to be finished). A vertical with
 * nothing public, no draft and nothing billing will bring back asks for a first listing.
 */
async function nextActionsFor(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly vertical: VerticalEnum;
    readonly listings: readonly OwnedListingRow[];
}): Promise<readonly NextAction[]> {
    const { vertical } = input;
    const bare = { vertical, listingId: null, name: null };
    if (vertical === 'tourist') return [{ ...bare, kind: 'USE_SERVICE' }];
    if (vertical === 'partner')
        return (await partnerProfileNeedsContent(input.tx, input.userId))
            ? [{ ...bare, kind: 'PARTNER_PROFILE' }]
            : [];
    const own = input.listings.filter((listing) => listing.vertical === vertical);
    const drafts = own
        .filter((listing) => listing.draft)
        .reverse()
        .map(({ id, name }) => ({
            vertical,
            kind: 'COMPLETE_LISTING' as const,
            listingId: id,
            name
        }));
    if (drafts.length > 0) return drafts;
    return own.some((listing) => listing.published || listing.unpublishedByBilling)
        ? []
        : [{ ...bare, kind: 'CREATE_LISTING' }];
}

/**
 * Reads the welcome of an `ACTIVE` agreement.
 *
 * @param input - The owner, the agreement and the content of its active version
 * @returns What is included, what is public today and the next actions of what lacks content
 */
export async function readAgreementWelcome(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly agreementId: string;
    readonly included: Pick<
        AgreementsMineResponse['agreements'][number]['version'],
        'lines' | 'items'
    >;
    readonly payerStatus: string | null;
}): Promise<AgreementWelcome> {
    const { tx, userId, agreementId, included } = input;
    const [seen] = await tx
        .select({ agreementId: agreementWelcomeSeen.agreementId })
        .from(agreementWelcomeSeen)
        .where(eq(agreementWelcomeSeen.agreementId, agreementId));
    const listings = await readOwnedListings({ userId, tx });
    const verticals = included.lines.map(({ vertical }) => vertical);
    const nextActions: NextAction[] = [];
    for (const vertical of verticals)
        nextActions.push(...(await nextActionsFor({ tx, userId, vertical, listings })));
    return {
        // A package in arrears is not celebrated: it is highlighted once it is up to date.
        highlighted: seen === undefined && !isInArrears(input.payerStatus),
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
