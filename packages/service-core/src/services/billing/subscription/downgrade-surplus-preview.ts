import { getDb, listingPublicationModel } from '@repo/db';
import { PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import {
    type LimitAfterPlanChange,
    PUBLICATION_LIMIT_KEYS,
    type PublicationVertical,
    selectSurplusToLower
} from '@repo/verticals';

/** Typed preview of the listing surplus for a requested downgrade. */
export type DowngradeSurplusPreview =
    | { readonly applicable: false }
    | {
          readonly applicable: true;
          readonly limitKey: string;
          readonly targetLimit: number | null;
          readonly publishedCount: number;
          readonly surplusCount: number;
          readonly willLower: readonly { readonly id: string }[];
          readonly criterion: 'MOST_RECENTLY_PUBLISHED_FIRST';
          readonly criterionI18nKey: 'listing.notices.surplus.criterion';
      };

/** The limit reader the surplus is counted with. */
export interface DowngradeSurplusPorts {
    /** The publish limit after the change, surviving add-ons included. */
    readonly limitAfterPlanChange: LimitAfterPlanChange;
}

/**
 * Reads the limit the owner will hold after the change (target plan plus the add-ons that
 * survive it) and applies V6's published-listing ordering.
 */
export async function previewDowngradeSurplus(
    input: {
        readonly userId: string;
        readonly vertical: VerticalEnum;
        readonly targetPlanVersionId: string;
        readonly effectiveAt: Date;
        readonly keepListingIds?: ReadonlySet<string>;
    },
    ports: DowngradeSurplusPorts
): Promise<DowngradeSurplusPreview> {
    if (!isPublicationVertical(input.vertical)) return { applicable: false };
    const limitKey = PUBLICATION_LIMIT_KEYS[input.vertical];
    const db = getDb();
    const targetLimit = await ports.limitAfterPlanChange({
        userId: input.userId,
        vertical: input.vertical,
        key: limitKey,
        targetPlanVersionId: input.targetPlanVersionId,
        effectiveAt: input.effectiveAt
    });
    const listings = await listingPublicationModel.listByOwner({
        tx: db,
        vertical: input.vertical,
        ownerId: input.userId
    });
    const published = listings.filter(
        (row) =>
            // The listing cap counts common listings only (HOS-55), and so does the recalculation.
            row.family === 'SINGLE' && row.publicationStatus === PublicationStatusEnum.PUBLISHED
    );
    const instants = await listingPublicationModel.readPublicationInstants({
        tx: db,
        vertical: input.vertical,
        listingIds: published.map((row) => row.id)
    });
    const willLower =
        targetLimit === null
            ? []
            : selectSurplusToLower({
                  published: published.map((row) => ({
                      id: row.id,
                      createdAt: row.createdAt,
                      publishedAt: instants.get(row.id) ?? null
                  })),
                  limit: targetLimit,
                  keep: input.keepListingIds
              });
    return {
        applicable: true,
        limitKey,
        targetLimit,
        publishedCount: published.length,
        surplusCount: willLower.length,
        willLower: willLower.map(({ id }) => ({ id })),
        criterion: 'MOST_RECENTLY_PUBLISHED_FIRST',
        criterionI18nKey: 'listing.notices.surplus.criterion'
    };
}

/** Whether the vertical has listings, and so a cap of published ones. */
export function isPublicationVertical(vertical: VerticalEnum): vertical is PublicationVertical {
    return (
        vertical === VerticalEnum.ACCOMMODATION ||
        vertical === VerticalEnum.VENUE ||
        vertical === VerticalEnum.EXPERIENCE
    );
}
