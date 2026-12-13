import { z } from 'zod';
import { EntityInteractionKindEnum } from '../../enums/entity-interaction-kind.enum.js';

/**
 * Rolling windows of the owner engagement metrics (HOS-2187): the last 1, 7, 30
 * or 90 Argentina calendar days, today included. `90d` is kept because the venue
 * panel and MCP already offer it.
 */
export const LISTING_ENGAGEMENT_WINDOWS = ['1d', '7d', '30d', '90d'] as const;

/** Zod schema of an engagement window. */
export const ListingEngagementWindowSchema = z.enum(LISTING_ENGAGEMENT_WINDOWS, {
    message: 'zodError.listingEngagement.window.invalid'
});

/** Rolling window of the owner engagement metrics. */
export type ListingEngagementWindow = z.infer<typeof ListingEngagementWindowSchema>;

/** Days covered by each engagement window. */
export const LISTING_ENGAGEMENT_WINDOW_DAYS: Readonly<Record<ListingEngagementWindow, number>> = {
    '1d': 1,
    '7d': 7,
    '30d': 30,
    '90d': 90
};

/** Contact channels counted per vertical. A kind absent here is never reported for it. */
export const ENGAGEMENT_CLICK_KINDS_BY_VERTICAL = {
    accommodation: [
        EntityInteractionKindEnum.PHONE_CLICK,
        EntityInteractionKindEnum.WEBSITE_CLICK,
        EntityInteractionKindEnum.WHATSAPP_CLICK
    ],
    experience: [
        EntityInteractionKindEnum.PHONE_CLICK,
        EntityInteractionKindEnum.WEBSITE_CLICK,
        EntityInteractionKindEnum.WHATSAPP_CLICK
    ],
    venue: [
        EntityInteractionKindEnum.PHONE_CLICK,
        EntityInteractionKindEnum.MAP_CLICK,
        EntityInteractionKindEnum.WEBSITE_CLICK,
        EntityInteractionKindEnum.INSTAGRAM_CLICK,
        EntityInteractionKindEnum.TICKET_CLICK,
        EntityInteractionKindEnum.WHATSAPP_CLICK
    ]
} as const;

/** A click aggregate. `null` when the window ends before counting began (not measured, not zero). */
const CountSchema = z.object({
    unique: z.number().int().nonnegative().nullable(),
    total: z.number().int().nonnegative().nullable()
});

/**
 * One day of a series. `total` is `null` for a day BEFORE the metric was first
 * recorded: "not measured" is not the same fact as zero.
 */
const DailySchema = z.array(
    z.object({ date: z.string().date(), total: z.number().int().nonnegative().nullable() })
);

/**
 * Contact attempts and favorites of ONE listing for one window (HOS-2187).
 *
 * `clicks.measuredSince` / `favorites.measuredSince` are the first instant the
 * metric was recorded for the vertical (the first observed EVENT, `null`: nothing
 * recorded yet). A day before it is "not measured", never zero, and a window that
 * ends before it reports `null` totals, so the panel can tell the two apart.
 *
 * `favorites.activeSaves` is the CURRENT number of saves (snapshot);
 * `favorites.periodSaves` is the number of DISTINCT accounts that saved it in
 * the window, even if they undid it afterwards.
 */
export const ListingEngagementSchema = z.object({
    window: ListingEngagementWindowSchema,
    clicks: z.object({
        measuredSince: z.string().datetime().nullable(),
        /** `null` when the whole window precedes `measuredSince` (nothing was being counted). */
        total: z.number().int().nonnegative().nullable(),
        byKind: z.partialRecord(z.nativeEnum(EntityInteractionKindEnum), CountSchema),
        daily: DailySchema
    }),
    favorites: z.object({
        measuredSince: z.string().datetime().nullable(),
        activeSaves: z.number().int().nonnegative(),
        /** `null` when the whole window precedes `measuredSince`. */
        periodSaves: z.number().int().nonnegative().nullable(),
        daily: DailySchema
    })
});

/** Inferred engagement metrics of one listing. */
export type ListingEngagement = z.infer<typeof ListingEngagementSchema>;

/** Response of `GET /protected/{accommodations|experiences}/{id}/stats`. */
export const ListingEngagementStatsSchema = z.object({
    window: ListingEngagementWindowSchema,
    engagement: ListingEngagementSchema
});

/** Inferred response of the accommodation and experience stats routes. */
export type ListingEngagementStats = z.infer<typeof ListingEngagementStatsSchema>;

/** Response of `GET /protected/host-trades/mine/contact-stats` (HOS-920). */
export const ProviderContactStatsSchema = z.object({
    /** Contact attempts since tracking began, rollups plus the rows not yet rolled. */
    total: z.number().int().nonnegative(),
    /** First instant a provider contact attempt was recorded, `null` when none yet. */
    measuredSince: z.string().datetime().nullable()
});

/** Inferred provider contact stats. */
export type ProviderContactStats = z.infer<typeof ProviderContactStatsSchema>;
