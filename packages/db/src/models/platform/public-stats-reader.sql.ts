/**
 * @file public-stats-reader.sql.ts
 * @description SQL fragments and window maths of {@link PublicStatsReaderModel}
 * (HOS-3217): the published-listing and destination CTEs, entity type lists, the
 * bucket formats and the day/month window helpers. Split out of the model to keep
 * both files under the size limit; nothing here touches the database.
 */

import { EntityInteractionKindEnum, EntityTypeEnum, TRACKABLE_ENTITY_TYPES } from '@repo/schemas';
import { type SQL, sql } from 'drizzle-orm';
import { buildPublicDestinationCondition } from '../destination/destination-subtree.ts';
import type {
    PublicStatsReaderScope,
    PublicStatsReaderUnit,
    PublicStatsReaderWindow
} from './public-stats-reader.model.ts';

/** Every interaction kind the platform records, for the detailed mode. */
export const PUBLIC_STATS_ALL_INTERACTION_KINDS: readonly string[] = Object.values(
    EntityInteractionKindEnum
).filter((kind) => kind !== EntityInteractionKindEnum.EVENT_IMPRESSION);
/** The listing verticals the stats page covers, taken from the canonical trackable list (HOS-1188). */
export const LISTING_TYPES: readonly string[] = TRACKABLE_ENTITY_TYPES.filter(
    (type) =>
        type !== EntityTypeEnum.POST &&
        type !== EntityTypeEnum.EVENT &&
        type !== EntityTypeEnum.PARTNER
);
export const BUCKET_FORMAT: Readonly<Record<PublicStatsReaderUnit, string>> = {
    hour: 'YYYY-MM-DD"T"HH24',
    day: 'YYYY-MM-DD',
    month: 'YYYY-MM'
};

export const pad = (n: number): string => String(n).padStart(2, '0');

export function dayCount({ from, to }: PublicStatsReaderWindow): number {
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

export function typeList(scope: PublicStatsReaderScope): string[] {
    return scope === 'all' ? [...LISTING_TYPES] : [scope.toUpperCase()];
}

/** SQL list literal of listing entity types for a scope (constants only). */
export function entityTypesSql(scope: PublicStatsReaderScope) {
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
export function publishedListingsCte(scope: PublicStatsReaderScope) {
    const parts: string[] = [];
    const label = (table: string, vertical: string) =>
        scope === 'all' ? `'${vertical}'` : `${table}.type::text`;
    if (scope === 'all' || scope === 'accommodation') {
        parts.push(
            `SELECT 'ACCOMMODATION'::entity_type_enum AS entity_type, accommodations.id AS id, ${label('accommodations', 'accommodation')} AS label FROM accommodations WHERE publication_status = 'PUBLISHED' AND deleted_at IS NULL`
        );
    }
    if (scope === 'all' || scope === 'venue') {
        parts.push(
            `SELECT 'VENUE'::entity_type_enum AS entity_type, venues.id AS id, ${label('venues', 'venue')} AS label FROM venues WHERE publication_status = 'PUBLISHED' AND deleted_at IS NULL`
        );
    }
    if (scope === 'all' || scope === 'experience') {
        parts.push(
            `SELECT 'EXPERIENCE'::entity_type_enum AS entity_type, experiences.id AS id, ${label('experiences', 'experience')} AS label FROM experiences WHERE publication_status = 'PUBLISHED' AND deleted_at IS NULL`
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
export function publishedDestinationsCte(): SQL {
    return sql`SELECT 'DESTINATION'::entity_type_enum AS entity_type, destinations.id AS id, destinations.name AS label FROM destinations WHERE ${buildPublicDestinationCondition()}`;
}
