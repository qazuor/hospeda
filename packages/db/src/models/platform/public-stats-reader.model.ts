/**
 * @file public-stats-reader.model.ts
 * @description Read-only aggregates behind the public sales stats snapshot
 * (HOS-3217 §6.6). Every count excludes `deleted_at` and anything not visible on
 * the public web (D-3, D-9): a listing counts only while `PUBLISHED` and not
 * deleted, a conversation only once it was really sent to the owner, a review
 * only when `APPROVED`.
 *
 * Contact clicks and views live in raw tables purged after 120 days, with a
 * monthly rollup that survives. A window short enough for the raw tables is read
 * from them (deduplicated in 30-minute buckets per visitor, the same rule as
 * every other reader). A longer window is aligned to WHOLE months and read per
 * (entity, month) from the FINALIZED rollup when there is one, else from that
 * month's raw rows, so a month is never counted twice at the live/rollup edge
 * (R-5, AC-5). Its answer is marked `granularity: 'month'`.
 *
 * SQL is raw because FLOOR/EXTRACT/DATE_TRUNC and the polymorphic rollup join
 * have no typed Drizzle helper. Only constants are interpolated with `sql.raw`;
 * every value is a bound parameter.
 */

import {
    EntityInteractionKindEnum,
    EntityTypeEnum,
    LifecycleStatusEnum,
    ModerationStatusEnum,
    TRACKABLE_ENTITY_TYPES
} from '@repo/schemas';
import { getUtcInstantForLocalEndOfDay, getUtcInstantForLocalMidnight } from '@repo/utils';
import { type SQL, sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import type { DrizzleClient } from '../../types.ts';
import { marketTimezoneSql } from '../../utils/drizzle-helpers.ts';
import { AccommodationModel } from '../accommodation/accommodation.model.ts';
import { buildPublicDestinationCondition } from '../destination/destination-subtree.ts';
import { ExperienceModel } from '../experience/experience.model.ts';
import { VenueModel } from '../venue/venue.model.ts';

/** Scopes the reader knows. */
export type PublicStatsReaderScope = 'all' | 'accommodation' | 'venue' | 'experience';

/** Bucket of a series. */
export type PublicStatsReaderUnit = 'hour' | 'day' | 'month';

/** A day window, `YYYY-MM-DD` inclusive. */
export interface PublicStatsReaderWindow {
    /** First day. */
    readonly from: string;
    /** Last day. */
    readonly to: string;
}

/** Labelled count. */
export interface PublicStatsReaderRow {
    /** Row label. */
    readonly key: string;
    /** Count. */
    readonly value: number;
}

/** A labelled count list and the granularity it was read at. */
export interface PublicStatsReaderRows {
    /** Rows, highest first. */
    readonly rows: readonly PublicStatsReaderRow[];
    /** `month` when the window crossed the live retention. */
    readonly granularity: 'day' | 'month';
}

/** Longest window read from the raw tables; longer ones use whole months. Margin under the 120-day purge. */
export const PUBLIC_STATS_LIVE_WINDOW_MAX_DAYS = 100;

const CONTACT_KINDS = ['PHONE_CLICK', 'WHATSAPP_CLICK'] as const;

/** Every interaction kind the platform records, for the detailed mode. */
export const PUBLIC_STATS_ALL_INTERACTION_KINDS: readonly string[] = Object.values(
    EntityInteractionKindEnum
).filter((kind) => kind !== EntityInteractionKindEnum.EVENT_IMPRESSION);
/** The listing verticals the stats page covers, taken from the canonical trackable list (HOS-1188). */
const LISTING_TYPES: readonly string[] = TRACKABLE_ENTITY_TYPES.filter(
    (type) =>
        type !== EntityTypeEnum.POST &&
        type !== EntityTypeEnum.EVENT &&
        type !== EntityTypeEnum.PARTNER
);
const TOP_ROWS = 10;

const BUCKET_FORMAT: Readonly<Record<PublicStatsReaderUnit, string>> = {
    hour: 'YYYY-MM-DD"T"HH24',
    day: 'YYYY-MM-DD',
    month: 'YYYY-MM'
};

const pad = (n: number): string => String(n).padStart(2, '0');

function dayCount({ from, to }: PublicStatsReaderWindow): number {
    const a = Date.UTC(
        Number(from.slice(0, 4)),
        Number(from.slice(5, 7)) - 1,
        Number(from.slice(8, 10))
    );
    const b = Date.UTC(Number(to.slice(0, 4)), Number(to.slice(5, 7)) - 1, Number(to.slice(8, 10)));
    return Math.round((b - a) / 86_400_000) + 1;
}

/**
 * First days (`YYYY-MM-01`) of the calendar months FULLY inside the window.
 *
 * @param input.window - The day window
 */
export function wholeMonthsInside({
    window
}: {
    readonly window: PublicStatsReaderWindow;
}): string[] {
    let y = Number(window.from.slice(0, 4));
    let m = Number(window.from.slice(5, 7));
    if (Number(window.from.slice(8, 10)) !== 1) {
        m += 1;
        if (m > 12) {
            m = 1;
            y += 1;
        }
    }
    const out: string[] = [];
    for (;;) {
        const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
        const monthEnd = `${y}-${pad(m)}-${pad(lastDay)}`;
        if (monthEnd > window.to) break;
        out.push(`${y}-${pad(m)}-01`);
        m += 1;
        if (m > 12) {
            m = 1;
            y += 1;
        }
    }
    return out;
}

function typeList(scope: PublicStatsReaderScope): string[] {
    return scope === 'all' ? [...LISTING_TYPES] : [scope.toUpperCase()];
}

/** SQL list literal of listing entity types for a scope (constants only). */
function entityTypesSql(scope: PublicStatsReaderScope) {
    return sql.raw(
        typeList(scope)
            .map((t) => `'${t}'::entity_type_enum`)
            .join(', ')
    );
}

/**
 * Published, not deleted listings of a scope with a `label` column: the vertical
 * for `all`, the listing `type` for one vertical.
 */
function publishedListingsCte(scope: PublicStatsReaderScope) {
    const parts: string[] = [];
    const label = (table: string, vertical: string) =>
        scope === 'all' ? `'${vertical}'` : `${table}.type::text`;
    if (scope === 'all' || scope === 'accommodation') {
        parts.push(
            `SELECT 'ACCOMMODATION'::entity_type_enum AS entity_type, accommodations.id, ${label('accommodations', 'accommodation')} AS label FROM accommodations WHERE publication_status = 'PUBLISHED' AND deleted_at IS NULL`
        );
    }
    if (scope === 'all' || scope === 'venue') {
        parts.push(
            `SELECT 'VENUE'::entity_type_enum, venues.id, ${label('venues', 'venue')} FROM venues WHERE publication_status = 'PUBLISHED' AND deleted_at IS NULL`
        );
    }
    if (scope === 'all' || scope === 'experience') {
        parts.push(
            `SELECT 'EXPERIENCE'::entity_type_enum, experiences.id, ${label('experiences', 'experience')} FROM experiences WHERE publication_status = 'PUBLISHED' AND deleted_at IS NULL`
        );
    }
    return sql.raw(parts.join(' UNION ALL '));
}

/**
 * Destinations the public web shows, labelled by name. Uses the SAME predicate as
 * the public destination reads (`buildPublicDestinationCondition`): not deleted,
 * `PUBLIC`, `ACTIVE`, `APPROVED` and no hidden ancestor. Never re-typed here, so
 * a change of that floor reaches this reader too.
 */
function publishedDestinationsCte(): SQL {
    return sql`SELECT 'DESTINATION'::entity_type_enum AS entity_type, destinations.id AS id, destinations.name AS label FROM destinations WHERE ${buildPublicDestinationCondition()}`;
}

type Source = 'interactions' | 'views';

/**
 * Reader of the DB-backed public stats metrics.
 */
export class PublicStatsReaderModel {
    private client(tx?: DrizzleClient): DrizzleClient {
        return tx ?? (getDb() as DrizzleClient);
    }

    /**
     * Listings visible on the public web right now.
     *
     * @param input.scope - `all` or one vertical
     * @param input.tx - Optional transaction client
     */
    async countPublishedListings(input: {
        readonly scope: PublicStatsReaderScope;
        readonly tx?: DrizzleClient;
    }): Promise<number> {
        const { scope, tx } = input;
        // A Record keyed by vertical (GUARD:G1): a new vertical fails to compile
        // here instead of silently counting zero.
        const counters: Readonly<
            Record<Exclude<PublicStatsReaderScope, 'all'>, () => Promise<number>>
        > = {
            accommodation: async () => {
                const result = await new AccommodationModel().countByFilters(
                    { page: 1, pageSize: 1, publishedOnly: true },
                    tx
                );
                return result.count;
            },
            venue: () => new VenueModel().countPublished(tx),
            experience: () => new ExperienceModel().countPublished(tx)
        };
        const verticals =
            scope === 'all' ? (Object.keys(counters) as Array<keyof typeof counters>) : [scope];
        const counts = await Promise.all(verticals.map((vertical) => counters[vertical]()));
        return counts.reduce((sum, count) => sum + count, 0);
    }

    /**
     * Conversations really sent to an owner in the window (not deleted, past
     * `PENDING_VERIFICATION`, about a PUBLISHED and not deleted listing), with their per-bucket counts. Buckets with no
     * conversations are absent: the caller zero-fills.
     *
     * @param input.scope - `all` or one vertical
     * @param input.window - Day window
     * @param input.unit - Bucket size
     * @param input.tx - Optional transaction client
     */
    async countInquiries(input: {
        readonly scope: PublicStatsReaderScope;
        readonly window: PublicStatsReaderWindow;
        readonly unit: PublicStatsReaderUnit;
        readonly tx?: DrizzleClient;
    }): Promise<{ total: number; buckets: readonly PublicStatsReaderRow[] }> {
        const { scope, window, unit } = input;
        const fromAt = getUtcInstantForLocalMidnight({ date: window.from }).toISOString();
        const toAt = getUtcInstantForLocalEndOfDay({ date: window.to }).toISOString();
        // The listing the conversation is about must be one the public can see
        // (PUBLISHED, not deleted), like clicks and reviews (D-3).
        const published = (vertical: 'accommodation' | 'venue' | 'experience', alias: string) =>
            `(c.${vertical}_id IS NOT NULL AND ${alias}.publication_status = 'PUBLISHED' AND ${alias}.deleted_at IS NULL)`;
        const verticals = [
            published('accommodation', 'a'),
            published('venue', 'v'),
            published('experience', 'e')
        ];
        const listingCondition = sql.raw(
            scope === 'all'
                ? `(${verticals.join(' OR ')})`
                : (verticals[['accommodation', 'venue', 'experience'].indexOf(scope)] as string)
        );
        const result = await this.client(input.tx).execute<{ bucket: string; total: number }>(sql`
            SELECT to_char(c.created_at AT TIME ZONE ${marketTimezoneSql()}, ${BUCKET_FORMAT[unit]}) AS bucket,
                   COUNT(*)::int AS total
            FROM conversations c
            LEFT JOIN accommodations a ON a.id = c.accommodation_id
            LEFT JOIN venues v ON v.id = c.venue_id
            LEFT JOIN experiences e ON e.id = c.experience_id
            WHERE c.deleted_at IS NULL
              AND c.status <> 'PENDING_VERIFICATION'
              AND ${listingCondition}
              AND c.created_at >= ${fromAt}::timestamptz
              AND c.created_at <= ${toAt}::timestamptz
            GROUP BY 1
            ORDER BY 1
        `);
        const buckets = result.rows.map((r) => ({ key: r.bucket, value: Number(r.total) }));
        return { total: buckets.reduce((acc, b) => acc + b.value, 0), buckets };
    }

    /**
     * Approved, not deleted reviews created in the window.
     *
     * @param input.scope - `all` or one vertical
     * @param input.window - Day window
     * @param input.tx - Optional transaction client
     */
    async countPublishedReviews(input: {
        readonly scope: PublicStatsReaderScope;
        readonly window: PublicStatsReaderWindow;
        readonly tx?: DrizzleClient;
    }): Promise<number> {
        const { scope, window } = input;
        const fromAt = getUtcInstantForLocalMidnight({ date: window.from }).toISOString();
        const toAt = getUtcInstantForLocalEndOfDay({ date: window.to }).toISOString();
        const tables = [
            ['accommodation', 'accommodation_reviews', 'accommodations'],
            ['venue', 'venue_reviews', 'venues'],
            ['experience', 'experience_reviews', 'experiences']
        ] as const;
        const selected = tables.filter(([vertical]) => scope === 'all' || scope === vertical);
        // The public review floor: approved, active, not deleted, on a listing the
        // public can see (a review of a draft or suspended listing is not public).
        const union = sql.join(
            selected.map(
                ([vertical, table, listing]) =>
                    sql`SELECT COUNT(*)::int AS total
                        FROM ${sql.raw(table)} r
                        JOIN ${sql.raw(listing)} l ON l.id = r.${sql.raw(`${vertical}_id`)}
                        WHERE r.deleted_at IS NULL
                          AND r.moderation_state = ${ModerationStatusEnum.APPROVED}
                          AND r.lifecycle_state = ${LifecycleStatusEnum.ACTIVE}
                          AND l.publication_status = 'PUBLISHED' AND l.deleted_at IS NULL
                          AND r.created_at >= ${fromAt}::timestamptz AND r.created_at <= ${toAt}::timestamptz`
            ),
            sql` UNION ALL `
        );
        const result = await this.client(input.tx).execute<{ total: number }>(union);
        return result.rows.reduce((acc, r) => acc + Number(r.total), 0);
    }

    /**
     * Phone and WhatsApp clicks on published listings, by kind.
     *
     * @param input.scope - `all` or one vertical
     * @param input.window - Day window
     * @param input.tx - Optional transaction client
     */
    async countContactClicks(input: {
        readonly scope: PublicStatsReaderScope;
        readonly window: PublicStatsReaderWindow;
        /** Interaction kinds to count; defaults to phone and WhatsApp (the public figure). */
        readonly kinds?: readonly string[];
        /** Rows kept; defaults to the public top 10. */
        readonly limit?: number;
        readonly tx?: DrizzleClient;
    }): Promise<PublicStatsReaderRows> {
        return this.countByLabel({
            source: 'interactions',
            pubCte: publishedListingsCte(input.scope),
            window: input.window,
            tx: input.tx,
            kinds: input.kinds,
            limit: input.limit
        });
    }

    /**
     * Published listings by type: the vertical for `all`, the listing `type`
     * within one vertical. Same predicate as {@link countPublishedListings} (and as
     * the category views), so the rows add up to the headline figure.
     *
     * @param input.scope - `all` or one vertical
     * @param input.tx - Optional transaction client
     */
    async countPublishedListingsByType(input: {
        readonly scope: PublicStatsReaderScope;
        readonly tx?: DrizzleClient;
    }): Promise<readonly PublicStatsReaderRow[]> {
        const result = await this.client(input.tx).execute<{ key: string; total: number }>(sql`
            WITH pub AS (${publishedListingsCte(input.scope)})
            SELECT label AS key, COUNT(*)::int AS total
            FROM pub
            GROUP BY 1
            ORDER BY 2 DESC, 1
        `);
        return result.rows.map((r) => ({ key: r.key, value: Number(r.total) }));
    }

    /**
     * Most viewed destinations (active, not deleted) in the window.
     *
     * @param input.window - Day window
     * @param input.tx - Optional transaction client
     */
    async topDestinations(input: {
        readonly window: PublicStatsReaderWindow;
        /** Rows kept; defaults to the public top 10. */
        readonly limit?: number;
        readonly tx?: DrizzleClient;
    }): Promise<PublicStatsReaderRows> {
        return this.countByLabel({
            source: 'views',
            pubCte: publishedDestinationsCte(),
            window: input.window,
            tx: input.tx,
            limit: input.limit,
            entityTypes: sql.raw("'DESTINATION'::entity_type_enum")
        });
    }

    /**
     * Most viewed listing categories in the window: the vertical for `all`, the
     * listing type within one vertical. Published, not deleted listings only.
     *
     * @param input.scope - `all` or one vertical
     * @param input.window - Day window
     * @param input.tx - Optional transaction client
     */
    async topCategories(input: {
        readonly scope: PublicStatsReaderScope;
        readonly window: PublicStatsReaderWindow;
        /** Rows kept; defaults to the public top 10. */
        readonly limit?: number;
        readonly tx?: DrizzleClient;
    }): Promise<PublicStatsReaderRows> {
        return this.countByLabel({
            source: 'views',
            pubCte: publishedListingsCte(input.scope),
            window: input.window,
            tx: input.tx,
            limit: input.limit,
            entityTypes: entityTypesSql(input.scope)
        });
    }

    private async countByLabel(input: {
        readonly source: Source;
        readonly pubCte: SQL;
        readonly window: PublicStatsReaderWindow;
        readonly tx?: DrizzleClient | undefined;
        readonly entityTypes?: ReturnType<typeof sql.raw>;
        /** Interaction kinds (interactions source only). */
        readonly kinds?: readonly string[] | undefined;
        /** Rows kept. */
        readonly limit?: number | undefined;
    }): Promise<PublicStatsReaderRows> {
        const { source, window } = input;
        const kinds = input.kinds ?? CONTACT_KINDS;
        const topRows = input.limit ?? TOP_ROWS;
        const isClicks = source === 'interactions';
        const live = dayCount(window) <= PUBLIC_STATS_LIVE_WINDOW_MAX_DAYS;
        const rawTable = sql.raw(isClicks ? 'entity_interactions' : 'entity_views');
        const rollupTable = sql.raw(
            isClicks ? 'entity_interaction_monthly_rollups' : 'entity_view_monthly_rollups'
        );
        const timeCol = sql.raw(isClicks ? 'occurred_at' : 'viewed_at');
        const kindCols = sql.raw(isClicks ? ', kind' : '');
        const kindSelect = sql.raw(isClicks ? ', t.kind' : '');
        const kindFilter = isClicks
            ? sql`AND t.kind IN (${sql.join(
                  kinds.map((k) => sql`${k}::entity_interaction_kind_enum`),
                  sql`, `
              )})`
            : sql``;
        const rollupKindFilter = isClicks
            ? sql`AND kind IN (${sql.join(
                  kinds.map((k) => sql`${k}::entity_interaction_kind_enum`),
                  sql`, `
              )})`
            : sql``;
        // Interactions: a FINALIZED rollup wins over raw rows. Views have no finality flag and
        // their rollup is a pure function of the raw rows, so the larger of the two is the
        // complete one (purged raw rows undercount, a month-to-date rollup undercounts).
        const finalizedFilter = sql.raw(isClicks ? 'AND finalized_at IS NOT NULL' : '');
        const mergeExpr = sql.raw(
            isClicks
                ? 'COALESCE(rolled.total, raw.total)'
                : 'GREATEST(COALESCE(rolled.total, 0), COALESCE(raw.total, 0))'
        );
        const labelExpr = isClicks ? sql.raw('kind::text') : sql.raw('label');
        const dedup = sql`COUNT(DISTINCT (t.visitor_hash, FLOOR(EXTRACT(EPOCH FROM t.${timeCol}) / 1800)))::int`;

        let query: ReturnType<typeof sql>;
        let granularity: 'day' | 'month' = 'day';
        if (live) {
            const fromAt = getUtcInstantForLocalMidnight({ date: window.from }).toISOString();
            const toAt = getUtcInstantForLocalEndOfDay({ date: window.to }).toISOString();
            query = sql`
                WITH pub AS (${input.pubCte}),
                counted AS (
                    SELECT p.label${kindSelect}, ${dedup} AS total
                    FROM ${rawTable} t
                    JOIN pub p ON p.entity_type = t.entity_type AND p.id = t.entity_id
                    WHERE t.${timeCol} >= ${fromAt}::timestamptz AND t.${timeCol} <= ${toAt}::timestamptz
                      ${kindFilter}
                    GROUP BY t.entity_id, p.label${kindSelect}
                )
                SELECT ${labelExpr} AS key, SUM(total)::int AS total
                FROM counted
                GROUP BY 1
                ORDER BY 2 DESC, 1
                LIMIT ${topRows}`;
        } else {
            granularity = 'month';
            const months = wholeMonthsInside({ window });
            if (months.length === 0) return { rows: [], granularity };
            const first = months[0] as string;
            const last = months[months.length - 1] as string;
            const fromAt = getUtcInstantForLocalMidnight({ date: first }).toISOString();
            const lastY = Number(last.slice(0, 4));
            const lastM = Number(last.slice(5, 7));
            const nextFirst = lastM === 12 ? `${lastY + 1}-01-01` : `${lastY}-${pad(lastM + 1)}-01`;
            const toAt = getUtcInstantForLocalMidnight({ date: nextFirst }).toISOString();
            const monthArray = sql`ARRAY[${sql.join(
                months.map((m) => sql`${m}::date`),
                sql`, `
            )}]::date[]`;
            query = sql`
                WITH pub AS (${input.pubCte}),
                raw AS (
                    SELECT t.entity_type, t.entity_id${kindSelect},
                           (DATE_TRUNC('month', t.${timeCol} AT TIME ZONE ${marketTimezoneSql()}))::date AS month,
                           ${dedup} AS total
                    FROM ${rawTable} t
                    JOIN pub p ON p.entity_type = t.entity_type AND p.id = t.entity_id
                    WHERE t.${timeCol} >= ${fromAt}::timestamptz AND t.${timeCol} < ${toAt}::timestamptz
                      ${kindFilter}
                    GROUP BY t.entity_type, t.entity_id${kindSelect}, month
                ),
                rolled AS (
                    SELECT entity_type, entity_id${kindCols}, month, SUM(total)::int AS total
                    FROM ${rollupTable}
                    WHERE month = ANY(${monthArray}) ${finalizedFilter} ${rollupKindFilter}
                    ${input.entityTypes ? sql`AND entity_type IN (${input.entityTypes})` : sql``}
                    GROUP BY entity_type, entity_id${kindCols}, month
                ),
                merged AS (
                    SELECT entity_type, entity_id${kindCols}, month, ${mergeExpr} AS total
                    FROM raw
                    FULL OUTER JOIN rolled USING (entity_type, entity_id${kindCols}, month)
                )
                SELECT ${labelExpr} AS key, SUM(total)::int AS total
                FROM merged
                JOIN pub p2 ON p2.entity_type = merged.entity_type AND p2.id = merged.entity_id
                GROUP BY 1
                ORDER BY 2 DESC, 1
                LIMIT ${topRows}`;
        }
        const result = await this.client(input.tx).execute<{ key: string; total: number }>(query);
        return {
            rows: result.rows
                .map((r) => ({ key: r.key, value: Number(r.total) }))
                .filter((r) => r.value > 0),
            granularity
        };
    }
}
