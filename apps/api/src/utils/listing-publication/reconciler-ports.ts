import {
    accommodations,
    accommodationUnitModel,
    and,
    asc,
    type DrizzleClient,
    eq,
    getDb,
    isNull,
    listingPublicationModel,
    ne,
    planCatalogModel
} from '@repo/db';
import { type LimitKeyEnum, VerticalEnum } from '@repo/schemas';
import { recomputeUnitDerivedFields } from '@repo/service-core';
import {
    type EffectiveSetSnapshot,
    type ReconcilerPorts,
    rehydrateEffectiveSet,
    resolveEffectiveSet
} from '@repo/verticals';
import type { PublicationVertical } from '../../../../../packages/verticals/src/publication/publication-types';
import {
    PUBLICATION_LIMIT_KEYS,
    UNIT_LIMIT_KEY_BY_FAMILY
} from '../../../../../packages/verticals/src/publication/publication-types';
import { getClock } from '../clock';
import { pingCronMonitor } from '../cron-heartbeat';
import { invalidateEffectiveSetsForUser, peekEffectiveSetForUser } from '../effective-set-cache';
import { createBootstrapCoverageReader } from '../listing-access/bootstrap-coverage-reader';
import { getListingAccessPorts } from '../listing-access/ports';
import { getListingFeaturedPorts } from '../listing-featured/listing-featured-ports';
import { apiLogger } from '../logger';
import { getListingPublicationPorts } from './ports';
import { archiveOwnerUnitPhotoSurplus } from './unit-photo-surplus-step';
import { countPlacesInUse } from './unit-ports';

/** The units of each family of an owner. Only accommodation has them. */
async function summarizeUnits({
    userId,
    vertical,
    tx
}: {
    readonly userId: string;
    readonly vertical: PublicationVertical;
    readonly tx: DrizzleClient;
}) {
    const none = { published: 0, stored: 0, usingCap: 0, hiddenListings: 0 };
    const units = { COMPLEX: none, HOTEL: none };
    if (vertical !== VerticalEnum.ACCOMMODATION) return units;
    const rows = await accommodationUnitModel.summarizeCoverage({ ownerId: userId, tx });
    for (const { family, ...counts } of rows) {
        if (family === 'SINGLE') continue;
        // The count of publishing: a listing that cannot come back must not look like a full cap.
        const usingCap = await countPlacesInUse({ tx, ownerId: userId, family });
        units[family] = { ...counts, usingCap };
    }
    return units;
}

/** Builds live DB, billing, cache, and monitor ports for the daily reconciler. */
export function getListingReconcilerPorts(): ReconcilerPorts {
    const access = getListingAccessPorts();
    const featuredPorts = getListingFeaturedPorts();
    const trials = createBootstrapCoverageReader();
    const liveSet = async (userId: string, vertical: VerticalEnum) =>
        rehydrateEffectiveSet({
            version: 1,
            ...(await resolveEffectiveSet({
                reader: planCatalogModel,
                billing: access.billing,
                trials,
                userId,
                vertical
            }))
        } satisfies EffectiveSetSnapshot);
    const liveLimits = async ({
        userId,
        vertical
    }: {
        readonly userId: string;
        readonly vertical: PublicationVertical;
    }) => {
        const set = await liveSet(userId, vertical);
        const read = (key: LimitKeyEnum) => set.limits.get({ key, userId, vertical });
        return {
            listing: read(PUBLICATION_LIMIT_KEYS[vertical]) ?? null,
            units: {
                COMPLEX: read(UNIT_LIMIT_KEY_BY_FAMILY.COMPLEX) ?? 0,
                HOTEL: read(UNIT_LIMIT_KEY_BY_FAMILY.HOTEL) ?? 0
            }
        };
    };
    const liveLimit: ReconcilerPorts['liveLimit'] = async (input) =>
        (await liveLimits(input)).listing;
    const publication = getListingPublicationPorts({
        liveLimit,
        liveUnitLimit: async ({ userId, family }) =>
            (await liveLimits({ userId, vertical: VerticalEnum.ACCOMMODATION })).units[family]
    });
    return {
        ...publication,
        featured: {
            reader: featuredPorts.reader,
            unitOfWork: featuredPorts.unitOfWork
        },
        population: {
            async listOwnerVerticals(input) {
                return getDb().transaction((tx) =>
                    listingPublicationModel.listReconcilerPopulation({ ...input, tx })
                );
            },
            async listPartnerUsers(input) {
                return getDb().transaction((tx) =>
                    listingPublicationModel.listPartnerPresenceUsers({ ...input, tx })
                );
            }
        },
        reader: {
            async summarize(input) {
                return getDb().transaction(async (tx) => ({
                    ...(await listingPublicationModel.summarizeOwnerListings({
                        ...input,
                        ownerId: input.userId,
                        tx
                    })),
                    units: await summarizeUnits({ ...input, tx })
                }));
            }
        },
        liveLimit,
        liveLimits,
        unitDerived: {
            async listListingIds({ userId, vertical }) {
                if (vertical !== VerticalEnum.ACCOMMODATION) return [];
                const rows = await getDb()
                    .select({ id: accommodations.id })
                    .from(accommodations)
                    .where(
                        and(
                            eq(accommodations.ownerId, userId),
                            ne(accommodations.family, 'SINGLE'),
                            isNull(accommodations.deletedAt)
                        )
                    )
                    .orderBy(asc(accommodations.id));
                return rows.map(({ id }) => id);
            },
            async recompute({ userId, listingId }) {
                // No status change made this necessary, so no alert is notified of a drop.
                const result = await getDb().transaction((tx) =>
                    recomputeUnitDerivedFields({
                        accommodationId: listingId,
                        cause: 'COMPOSITION',
                        tx
                    })
                );
                if (result.changed)
                    apiLogger.error(
                        { userId, listingId },
                        'Unit derived values had drifted: some write did not recompute them'
                    );
                return result;
            }
        },
        unitPhotos: { archiveSurplus: archiveOwnerUnitPhotoSurplus },
        presence: {
            async liveKeys({ userId }) {
                const set = await liveSet(userId, VerticalEnum.PARTNER);
                return (['partner_public_page', 'partner_carousel_presence'] as const).filter(
                    (key) =>
                        set.entitlements.get({ key, userId, vertical: VerticalEnum.PARTNER }) !==
                        undefined
                );
            },
            async cachedKeys({ userId }) {
                const rawSnapshot = await peekEffectiveSetForUser({
                    userId,
                    vertical: VerticalEnum.PARTNER
                });
                const snapshot = rawSnapshot as EffectiveSetSnapshot | undefined;
                if (
                    !snapshot ||
                    snapshot.userId !== userId ||
                    snapshot.vertical !== VerticalEnum.PARTNER
                )
                    return null;
                const set = rehydrateEffectiveSet(snapshot);
                return (['partner_public_page', 'partner_carousel_presence'] as const).filter(
                    (key) =>
                        set.entitlements.get({ key, userId, vertical: VerticalEnum.PARTNER }) !==
                        undefined
                );
            },
            invalidate: async ({ userId }) => invalidateEffectiveSetsForUser(userId)
        },
        monitor: { ping: pingCronMonitor },
        clock: getClock().clock
    };
}
