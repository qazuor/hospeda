/**
 * Owner-facing engagement metrics of ONE listing: contact attempts per channel
 * and favorites (HOS-2187).
 *
 * The single reader behind the owner panel (`GET /protected/{vertical}/{id}/stats`)
 * and the MCP `get_listing_stats` tool, so the two cannot disagree for the same
 * window. It owns the DATA rules; the entitlement gate (`view_advanced_stats`)
 * stays at each entry point, because a route and an MCP tool resolve it
 * differently.
 *
 * ## Honest zeros
 *
 * Every figure carries a "measured since" instant. A day before it is `null`
 * ("not measured"), never `0`, and a metric that was never recorded for the
 * vertical says `measuredSince: null`. The panel and the MCP can therefore tell
 * "nobody tapped" from "we were not counting yet".
 *
 * ## Favorites
 *
 * - `activeSaves`: the CURRENT snapshot, from `user_bookmarks`.
 * - `periodSaves`: DISTINCT accounts that saved the listing in the window, from
 *   `entity_favorite_activity`. A save later undone still counts here; it no
 *   longer counts in the snapshot.
 *
 * @module services/listingEngagement/listingEngagement.service
 */

import {
    AccommodationModel,
    EntityFavoriteActivityModel,
    EntityInteractionModel,
    ExperienceModel,
    UserBookmarkModel,
    VenueModel
} from '@repo/db';
import {
    ENGAGEMENT_CLICK_KINDS_BY_VERTICAL,
    type EntityInteractionKind,
    EntityTypeEnum,
    LISTING_ENGAGEMENT_WINDOW_DAYS,
    type ListingEngagement,
    type ListingEngagementWindow,
    ServiceErrorCode,
    VerticalEnum
} from '@repo/schemas';
import { getLocalDateString, getLocalDayWindow } from '@repo/utils';
import type { ServiceConfig } from '../../types';
import { ServiceError } from '../../types';

/** Listing verticals the engagement metrics exist for. */
export type EngagementVertical =
    | typeof VerticalEnum.ACCOMMODATION
    | typeof VerticalEnum.VENUE
    | typeof VerticalEnum.EXPERIENCE;

const ENTITY_TYPE_BY_VERTICAL = {
    [VerticalEnum.ACCOMMODATION]: EntityTypeEnum.ACCOMMODATION,
    [VerticalEnum.VENUE]: EntityTypeEnum.VENUE,
    [VerticalEnum.EXPERIENCE]: EntityTypeEnum.EXPERIENCE
} as const;

/** Input of {@link ListingEngagementService.getForOwner}. */
export interface GetListingEngagementInput {
    /** Authenticated owner. */
    readonly ownerUserId: string;
    /** Vertical of the listing. */
    readonly vertical: EngagementVertical;
    /** UUID of the listing. */
    readonly listingId: string;
    /** Rolling window. */
    readonly window: ListingEngagementWindow;
    /** Optional instant (tests). */
    readonly now?: Date;
}

/** Reads the engagement metrics of one owned listing. */
export class ListingEngagementService {
    private readonly overrides: {
        interactionModel?: EntityInteractionModel;
        favoriteModel?: EntityFavoriteActivityModel;
        bookmarkModel?: UserBookmarkModel;
        ownerModels?: Partial<
            Record<EngagementVertical, { findIdsByOwnerId(id: string): Promise<string[]> }>
        >;
    };
    private interactionLazy: EntityInteractionModel | undefined;
    private favoriteLazy: EntityFavoriteActivityModel | undefined;
    private bookmarkLazy: UserBookmarkModel | undefined;

    /** Models resolve lazily so a suite that mocks `@repo/db` can still import this module. */
    constructor(
        ctx: ServiceConfig & {
            interactionModel?: EntityInteractionModel;
            favoriteModel?: EntityFavoriteActivityModel;
            bookmarkModel?: UserBookmarkModel;
            ownerModels?: Partial<
                Record<EngagementVertical, { findIdsByOwnerId(id: string): Promise<string[]> }>
            >;
        } = {}
    ) {
        this.overrides = {
            ...(ctx.interactionModel ? { interactionModel: ctx.interactionModel } : {}),
            ...(ctx.favoriteModel ? { favoriteModel: ctx.favoriteModel } : {}),
            ...(ctx.bookmarkModel ? { bookmarkModel: ctx.bookmarkModel } : {}),
            ...(ctx.ownerModels ? { ownerModels: ctx.ownerModels } : {})
        };
    }

    private get interactions(): EntityInteractionModel {
        this.interactionLazy ??= this.overrides.interactionModel ?? new EntityInteractionModel();
        return this.interactionLazy;
    }

    private get favorites(): EntityFavoriteActivityModel {
        this.favoriteLazy ??= this.overrides.favoriteModel ?? new EntityFavoriteActivityModel();
        return this.favoriteLazy;
    }

    private get bookmarks(): UserBookmarkModel {
        this.bookmarkLazy ??= this.overrides.bookmarkModel ?? new UserBookmarkModel();
        return this.bookmarkLazy;
    }

    private ownerModelFor(vertical: EngagementVertical) {
        const override = this.overrides.ownerModels?.[vertical];
        if (override) return override;
        if (vertical === VerticalEnum.ACCOMMODATION) return new AccommodationModel();
        if (vertical === VerticalEnum.EXPERIENCE) return new ExperienceModel();
        return new VenueModel();
    }

    /**
     * Engagement of one listing the caller OWNS.
     *
     * @param input - See {@link GetListingEngagementInput}.
     * @returns The clicks and favorites of the window.
     * @throws {ServiceError} `NOT_FOUND` when the listing is not owned by the caller
     * (a foreign listing is indistinguishable from a missing one).
     */
    public async getForOwner(input: GetListingEngagementInput): Promise<ListingEngagement> {
        const ownedIds = await this.ownerModelFor(input.vertical).findIdsByOwnerId(
            input.ownerUserId
        );
        if (!ownedIds.includes(input.listingId)) {
            throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Listing not found');
        }

        const entityType = ENTITY_TYPE_BY_VERTICAL[input.vertical];
        const windowDays = LISTING_ENGAGEMENT_WINDOW_DAYS[input.window];
        const now = input.now ?? new Date();
        const nowInput = input.now ? { now } : {};

        const [clickRows, clickStart, favoriteStats, favoriteStart, activeSaves] =
            await Promise.all([
                this.interactions.getEngagementClickRows({
                    entityType,
                    entityId: input.listingId,
                    windowDays,
                    ...nowInput
                }),
                this.interactions.getMeasurementStart({ entityType }),
                this.favorites.getWindowStats({
                    entityType,
                    entityId: input.listingId,
                    windowDays,
                    ...nowInput
                }),
                this.favorites.getMeasurementStart({ entityType }),
                // DISTINCT accounts, not rows: a double submit can leave two active
                // rows for one account and must not read as two saves.
                this.bookmarks.countDistinctActiveUsers({
                    entityId: input.listingId,
                    entityType
                })
            ]);

        const { dates } = getLocalDayWindow({ windowDays, now });
        const clickDaily = fillDaily({ dates, rows: clickRows.daily, since: clickStart });
        const favoriteDaily = fillDaily({ dates, rows: favoriteStats.daily, since: favoriteStart });

        const byKind: Partial<Record<EntityInteractionKind, { unique: number; total: number }>> =
            {};
        for (const kind of ENGAGEMENT_CLICK_KINDS_BY_VERTICAL[input.vertical]) {
            byKind[kind] = { unique: 0, total: 0 };
        }
        for (const row of clickRows.byKind) {
            const slot = byKind[row.kind];
            if (slot) {
                slot.unique += row.unique;
                slot.total += row.total;
            }
        }
        const total = Object.values(byKind).reduce((sum, count) => sum + count.total, 0);

        return {
            window: input.window,
            clicks: {
                measuredSince: clickStart ? clickStart.toISOString() : null,
                total,
                byKind,
                daily: clickDaily
            },
            favorites: {
                measuredSince: favoriteStart ? favoriteStart.toISOString() : null,
                activeSaves,
                periodSaves: favoriteStats.periodSaves,
                daily: favoriteDaily
            }
        };
    }
}

/**
 * Gap-fills a sparse daily series over the window's local days. A day strictly
 * before the Argentina day of `since` is `null` ("not measured"); every other
 * missing day is a real zero. With no `since` nothing was ever measured, so
 * every day is `null`.
 */
function fillDaily(input: {
    readonly dates: readonly string[];
    readonly rows: readonly { readonly date: string; readonly total: number }[];
    readonly since: Date | null;
}): { date: string; total: number | null }[] {
    const byDate = new Map(input.rows.map((row) => [row.date, row.total]));
    const firstMeasuredDay = input.since ? getLocalDateString({ instant: input.since }) : null;
    return input.dates.map((date) => {
        if (firstMeasuredDay === null || date < firstMeasuredDay) {
            return { date, total: byDate.get(date) ?? null };
        }
        return { date, total: byDate.get(date) ?? 0 };
    });
}
