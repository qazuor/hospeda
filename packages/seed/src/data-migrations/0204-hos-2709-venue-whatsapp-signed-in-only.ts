/**
 * @fileoverview
 * Data migration: 0204-hos-2709-venue-whatsapp-signed-in-only
 *
 * Owner decision (2026-11-29, HOS-2709): any signed-in account reads a listing's
 * WhatsApp number and anonymous visitors never do. The venue owner no longer
 * chooses who sees it, so the public option is gone. This migration brings the
 * legacy `venues.whatsapp_visibility` column in line with that rule.
 *
 * ## What it changes
 *
 * 1. Every venue stored as `PUBLIC` becomes `LOGGED_IN_ONLY`. Those owners had
 *    chosen to publish the number in the page HTML; from now on it is only
 *    available behind a session.
 * 2. Every venue that carries a non-blank `contact_info.whatsapp` and has NO
 *    stored choice (`NULL`) becomes `LOGGED_IN_ONLY` (owner decision 1 of
 *    HOS-2709: a configured number is enabled for signed-in visitors). Owners can
 *    still opt out by removing the number.
 *
 * ## What it deliberately does NOT touch
 *
 * - Rows already `LOGGED_IN_ONLY`.
 * - Rows with no number and no choice: with nothing to show there is nothing to
 *   normalize.
 * - The column and the enum themselves. Dropping them is a later structural
 *   contract (expand/contract, HOS-433): no reader or serializer consults the
 *   column any more, and the service normalizes every write so a `PUBLIC` value
 *   can never be stored again.
 *
 * ## Dual-write
 *
 * The baseline needs no edit: no seed fixture holds a venue with a WhatsApp
 * number or a visibility (checked), and the code-side default of the writers
 * (`resolveDefaultWhatsappVisibility`) changed in the same PR, so a fresh
 * database and an upgraded one converge on the same state.
 *
 * ## Idempotency
 *
 * The WHERE clauses match only `PUBLIC` rows and `NULL` rows with a number, so a
 * second run matches zero rows. `destructive: false`: two guarded UPDATEs,
 * nothing is deleted. Reverting means putting the affected rows back to their
 * previous value, which this migration does not record because the column no
 * longer drives any behavior.
 */
import { sql, venues } from '@repo/db';
import { VenueWhatsappVisibilityEnum } from '@repo/schemas';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/**
 * A value that is blank for JavaScript's `String.prototype.trim()`, the check every
 * write path uses (`venue.whatsapp.ts`): the ASCII whitespace class plus the Unicode
 * spaces `trim()` also strips. SQL `btrim` strips spaces only, so a tab-only number
 * would have read as present. Sent as a bind parameter, so no SQL escaping applies.
 */
const BLANK_PATTERN =
    '^[\\s\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]*$';

export const meta = {
    name: '0204-hos-2709-venue-whatsapp-signed-in-only',
    group: 'required',
    destructive: false,
    requiresColumns: [
        { table: 'venues', column: 'whatsapp_visibility' },
        { table: 'venues', column: 'contact_info' }
    ]
} as const satisfies SeedMigrationModule['meta'];

/**
 * Sets `whatsapp_visibility` to `LOGGED_IN_ONLY` on every `PUBLIC` venue and on
 * every venue with a WhatsApp number and no stored choice.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns How many venues were migrated, split by what they were before.
 */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const wasPublic = await ctx.db
        .update(venues)
        .set({
            whatsappVisibility: VenueWhatsappVisibilityEnum.LOGGED_IN_ONLY,
            updatedAt: new Date()
        })
        .where(sql`${venues.whatsappVisibility} = ${VenueWhatsappVisibilityEnum.PUBLIC}`)
        .returning({ id: venues.id });

    const wasUnset = await ctx.db
        .update(venues)
        .set({
            whatsappVisibility: VenueWhatsappVisibilityEnum.LOGGED_IN_ONLY,
            updatedAt: new Date()
        })
        .where(
            sql`${venues.whatsappVisibility} IS NULL
                AND coalesce(${venues.contactInfo}->>'whatsapp', '') !~ ${BLANK_PATTERN}`
        )
        .returning({ id: venues.id });

    return {
        summary: `Moved ${wasPublic.length} PUBLIC venue(s) and ${wasUnset.length} unset venue(s) with a number to LOGGED_IN_ONLY`,
        counts: { wasPublic: wasPublic.length, wasUnset: wasUnset.length }
    };
}
