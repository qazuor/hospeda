import type { IntegrationTranslator } from '../integration-translator.types';
import { type FactRow, factBoolean, factDate, factString } from './fact-values';
import type { IntegrationReadPort } from './integration-read-port';
import { buildListingDrafts, type ListingSide, listingContact } from './listing-drafts';

/**
 * The contract status of a partner (spec 8.6), first match wins:
 * deleted or revoked → `ARCHIVED`; moderated → `MODERATED`; content approved →
 * `PUBLISHED`; otherwise `DRAFT`.
 *
 * @param input - `{ row }`, one side of a `partners` fact.
 * @returns The contract status.
 */
export function partnerContractStatus(input: { readonly row: FactRow }): string {
    const { row } = input;
    if (factDate({ row, column: 'deleted_at' }) !== null) return 'ARCHIVED';
    if (factDate({ row, column: 'revoked_at' }) !== null) return 'ARCHIVED';
    if (factBoolean({ row, column: 'presence_moderated' })) return 'MODERATED';
    if (factDate({ row, column: 'content_approved_at' }) !== null) return 'PUBLISHED';
    return 'DRAFT';
}

/** One side of a partner fact, or null while the partner has no owner account. */
function partnerSide(input: {
    readonly row: FactRow;
    readonly ownerClosed: boolean;
}): ListingSide | null {
    const { row } = input;
    const ownerUserId = factString({ row, column: 'owner_user_id' });
    const name = factString({ row, column: 'name' });
    const slug = factString({ row, column: 'slug' });
    if (ownerUserId === null || name === null || slug === null) return null;
    return {
        core: {
            ownerUserId,
            name,
            slug,
            destinationId: null,
            contact: listingContact({ row, ownerClosed: input.ownerClosed })
        },
        status: partnerContractStatus({ row })
    };
}

/**
 * Translates a `partners` fact as a listing of vertical `partner` (spec 6.4, 8.6).
 *
 * - A partner without `owner_user_id` (provisioned, not yet claimed) emits nothing:
 *   every listing event names its owner (`ownerUserId` and `subject.userId` are
 *   required). The fact that gives it its first owner emits `listing.created`.
 * - INSERT with an owner → `listing.created`.
 * - Mapped status changed → `listing.status_changed` (only then, spec 8.6).
 * - Name, slug, owner or contact changed → `listing.updated`.
 *
 * A partner has no destination: `city` and `destinationName` are null. `publicUrl` is
 * the partner page only while the partner is `PUBLISHED` and its owner's plan grants
 * the page (gold); a silver partner has none (HOS-294). The owner's contact fields
 * are dropped when the owner's account is closed (AC-22).
 */
export const translatePartnerFact: IntegrationTranslator<IntegrationReadPort> = async ({
    fact,
    read
}) => {
    const ownerId = factString({ row: fact.new, column: 'owner_user_id' });
    if (ownerId === null) return [];
    const ownerClosed = await read.isUserClosed({ userId: ownerId });
    const next = partnerSide({ row: fact.new, ownerClosed });
    if (next === null) return [];
    const previous = fact.op === 'INSERT' ? null : partnerSide({ row: fact.old, ownerClosed });

    const hasPage =
        next.status === 'PUBLISHED' && (await read.partnerHasPublicPage({ ownerUserId: ownerId }));
    return buildListingDrafts({
        fact,
        vertical: 'partner',
        previous,
        next,
        place: { city: null, destinationName: null },
        publicUrl: hasPage
            ? read.listingPublicUrl({ vertical: 'partner', slug: next.core.slug })
            : null
    });
};
