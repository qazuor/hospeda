import { z } from 'zod';
import { PUBLIC_STAT_METRIC_KEYS, PublicStatsScopeSchema } from './public-stats-keys.schema.js';
import {
    PublicStatsDateSchema,
    PublicStatsGranularitySchema,
    PublicStatsPointSchema,
    PublicStatsRangeWindowSchema,
    PublicStatsTrackingModeEntrySchema
} from './public-stats-snapshot.schema.js';

/**
 * Contracts of the personal access links of the public stats page and of the
 * detailed mode they unlock (HOS-3217 F2, §6.12).
 */

/** Prefix of every access token. */
export const PUBLIC_STATS_ACCESS_TOKEN_PREFIX = 'hst_';

/** Expiry choices the admin offers, in days. The first is not the default (30 is). */
export const PUBLIC_STATS_ACCESS_EXPIRY_DAYS = [7, 30, 90, 180] as const;

/** Default expiry in days. */
export const DEFAULT_PUBLIC_STATS_ACCESS_EXPIRY_DAYS = 30;

/** A link counts at most one opening per this many minutes. */
export const PUBLIC_STATS_ACCESS_OPEN_DEBOUNCE_MINUTES = 10;

/** Longest free range of the detailed mode, in days. */
export const PUBLIC_STATS_DETAIL_MAX_DAYS = 366;

/** Rows kept per ranked list of the detailed mode. */
export const PUBLIC_STATS_DETAIL_MAX_ROWS = 50;

/**
 * Shape of a token in a request body. Deliberately lenient (any non-empty, short
 * string): a token that merely LOOKS wrong must answer the same 404 as one that
 * is unknown, never a distinguishable 400.
 */
export const PublicStatsAccessTokenSchema = z.string().min(1).max(200);

/** Lifecycle state of a link. */
export const PublicStatsAccessLinkStatusSchema = z.enum(['active', 'expired', 'revoked']);

/** Lifecycle state of a link. */
export type PublicStatsAccessLinkStatus = z.infer<typeof PublicStatsAccessLinkStatusSchema>;

/** Body of `POST /api/v1/admin/public-stats/links`. */
export const PublicStatsAccessLinkCreateSchema = z.object({
    /** Prospective client or business the link is for. */
    label: z.string().trim().min(1).max(120),
    /** Days until it stops working. */
    expiresInDays: z
        .number()
        .int()
        .refine((n) => (PUBLIC_STATS_ACCESS_EXPIRY_DAYS as readonly number[]).includes(n), {
            message: 'Unsupported expiry'
        })
        .default(DEFAULT_PUBLIC_STATS_ACCESS_EXPIRY_DAYS)
});

/** Body of the link creation. */
export type PublicStatsAccessLinkCreate = z.infer<typeof PublicStatsAccessLinkCreateSchema>;

/** One link as the admin list shows it. The token is never part of it. */
export const PublicStatsAccessLinkSchema = z.object({
    /** Link id. */
    id: z.string().uuid(),
    /** Client label. */
    label: z.string(),
    /** Last 4 characters of the token, to recognise the link. */
    tokenHint: z.string().length(4),
    /** Who created it. */
    createdBy: z.string().uuid(),
    /** Creator's display name when known. */
    createdByName: z.string().nullable(),
    /** Creation instant. */
    createdAt: z.string().datetime({ offset: true }),
    /** Expiry instant. */
    expiresAt: z.string().datetime({ offset: true }),
    /** Revocation instant. */
    revokedAt: z.string().datetime({ offset: true }).nullable(),
    /** Derived state. */
    status: PublicStatsAccessLinkStatusSchema,
    /** First counted opening. */
    firstOpenedAt: z.string().datetime({ offset: true }).nullable(),
    /** Last counted opening. */
    lastOpenedAt: z.string().datetime({ offset: true }).nullable(),
    /** Counted openings. */
    openCount: z.number().int().nonnegative()
});

/** One link of the admin list. */
export type PublicStatsAccessLink = z.infer<typeof PublicStatsAccessLinkSchema>;

/** Response of the link creation: the only time the token is ever returned. */
export const PublicStatsAccessLinkCreatedSchema = PublicStatsAccessLinkSchema.extend({
    /** The raw token. Shown once; only its hash is stored. */
    token: z.string().min(1)
});

/** Response of the link creation. */
export type PublicStatsAccessLinkCreated = z.infer<typeof PublicStatsAccessLinkCreatedSchema>;

/** Response of the link list. */
export const PublicStatsAccessLinkListSchema = z.object({
    items: z.array(PublicStatsAccessLinkSchema)
});

/** Response of the link list. */
export type PublicStatsAccessLinkList = z.infer<typeof PublicStatsAccessLinkListSchema>;

/** Body of `POST /api/v1/public/stats-access/session`. */
export const PublicStatsAccessSessionRequestSchema = z.object({
    token: PublicStatsAccessTokenSchema
});

/** Body of the session request. */
export type PublicStatsAccessSessionRequest = z.infer<typeof PublicStatsAccessSessionRequestSchema>;

/** Response of `POST /api/v1/public/stats-access/session`. */
export const PublicStatsAccessSessionResponseSchema = z
    .object({
        /** Client label, for the "detailed view for X" banner. */
        label: z.string(),
        /** When the link stops working. */
        expiresAt: z.string().datetime({ offset: true }),
        /** Today in market time: the latest day the calendar accepts. */
        today: PublicStatsDateSchema,
        /** The preset ranges resolved to dates (so the client never recomputes them). */
        ranges: z.array(PublicStatsRangeWindowSchema)
    })
    .strict();

/** Response of the session request. */
export type PublicStatsAccessSessionResponse = z.infer<
    typeof PublicStatsAccessSessionResponseSchema
>;

/** Body of `POST /api/v1/public/stats-access/query`. Dates are market-time `YYYY-MM-DD`. */
export const PublicStatsAccessQueryRequestSchema = z
    .object({
        token: PublicStatsAccessTokenSchema,
        scope: PublicStatsScopeSchema,
        from: PublicStatsDateSchema,
        to: PublicStatsDateSchema
    })
    .refine((v) => v.from <= v.to, { message: '`from` must not be after `to`', path: ['from'] })
    .refine(
        (v) => {
            const days =
                (Date.parse(`${v.to}T00:00:00Z`) - Date.parse(`${v.from}T00:00:00Z`)) / 86_400_000 +
                1;
            return days <= PUBLIC_STATS_DETAIL_MAX_DAYS;
        },
        { message: `The range cannot exceed ${PUBLIC_STATS_DETAIL_MAX_DAYS} days`, path: ['to'] }
    );

/** Body of the query request. */
export type PublicStatsAccessQueryRequest = z.infer<typeof PublicStatsAccessQueryRequestSchema>;

/** Metrics only the detailed mode has (on top of the thirteen public ones). */
export const PUBLIC_STATS_DETAIL_EXTRA_METRIC_KEYS = [
    'visits',
    'bounceRate',
    'pages',
    'browsers',
    'operatingSystems',
    'cities',
    'publishedListingsByType'
] as const;

/** Every metric key of the detailed mode. */
export const PUBLIC_STATS_DETAIL_METRIC_KEYS = [
    ...PUBLIC_STAT_METRIC_KEYS,
    ...PUBLIC_STATS_DETAIL_EXTRA_METRIC_KEYS
] as const;

/** Zod enum of the detailed mode metric keys. */
export const PublicStatsDetailMetricKeySchema = z.enum(PUBLIC_STATS_DETAIL_METRIC_KEYS);

/** A detailed mode metric key. */
export type PublicStatsDetailMetricKey = z.infer<typeof PublicStatsDetailMetricKeySchema>;

const countSchema = z.number().int().nonnegative();

/**
 * One metric of the detailed mode: EXACT values (no rounding, no minimum). Same
 * shape as a public metric minus `approximate`, so the web cards render both.
 */
export const PublicStatsDetailMetricSchema = z
    .object({
        value: countSchema.optional(),
        points: z.array(PublicStatsPointSchema).max(400).optional(),
        rows: z
            .array(
                z
                    .object({
                        key: z.string().min(1).max(512),
                        value: countSchema,
                        sharePct: z.number().int().min(0).max(100)
                    })
                    .strict()
            )
            .max(PUBLIC_STATS_DETAIL_MAX_ROWS)
            .optional(),
        granularity: PublicStatsGranularitySchema.optional()
    })
    .strict();

/** One metric of the detailed mode. */
export type PublicStatsDetailMetric = z.infer<typeof PublicStatsDetailMetricSchema>;

/** Response of `POST /api/v1/public/stats-access/query`, computed live. */
export const PublicStatsDetailResponseSchema = z
    .object({
        /** Scope asked for. */
        scope: PublicStatsScopeSchema,
        /** First day, inclusive. */
        from: PublicStatsDateSchema,
        /** Last day, inclusive. */
        to: PublicStatsDateSchema,
        /** Bucket size of the series. */
        unit: z.enum(['hour', 'day', 'month']),
        /** When the answer was computed. */
        generatedAt: z.string().datetime({ offset: true }),
        /** True when a vertical's unique-visitor filter is unreliable (pageviews only). */
        degraded: z.boolean(),
        /** Tracking mode history, to mark the `consent` to `all` jump. */
        trackingModeHistory: z.array(PublicStatsTrackingModeEntrySchema),
        /** Metrics by key. */
        metrics: z.partialRecord(PublicStatsDetailMetricKeySchema, PublicStatsDetailMetricSchema)
    })
    .strict();

/** Response of the detailed query. */
export type PublicStatsDetailResponse = z.infer<typeof PublicStatsDetailResponseSchema>;
