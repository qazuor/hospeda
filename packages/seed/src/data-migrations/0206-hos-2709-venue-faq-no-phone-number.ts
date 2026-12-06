/**
 * @fileoverview
 * Data migration: 0206-hos-2709-venue-faq-no-phone-number
 *
 * HOS-2709: a listing's WhatsApp number is only readable by signed-in accounts, but
 * the curated example FAQ of "La Parrilla del Puerto" printed one in its public
 * answer, which travels in the public API payload and the JSON-LD. The baseline
 * fixture (`src/data/venue/faqs/001-venueFaq-la-parrilla-del-puerto.json`) now says
 * reservations are made by WhatsApp from the listing's contact button, and this
 * migration brings the already-seeded row to the same text.
 *
 * The row is addressed by its deterministic id (the same UUIDv5 the example seed
 * derives from the parent venue's seed key and the FAQ's array position) and is
 * updated ONLY while its answer is still the old text, so an answer an operator
 * edited since is never overwritten and a second run matches nothing.
 *
 * Owner-typed free text cannot be policed in general; this only fixes the curated
 * fixture.
 */
import { sql, venueFaqs } from '@repo/db';
import { deterministicFixtureId } from '../utils/deterministicFixtureId.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Seed key of the parent venue fixture. */
const VENUE_SEED_ID = '001-venue-uruguay-la-parrilla-del-puerto';

/** The answer as it was seeded, with the number in it. */
const OLD_ANSWER =
    'Sí, aceptamos reservas para grupos de más de 4 personas. Para grupos de hasta 4 personas recomendamos llegar en los horarios de apertura. Las reservas se pueden hacer por WhatsApp al +54 9 3442 500001.';

/** The answer without the number (identical to the baseline fixture). */
const NEW_ANSWER =
    'Sí, aceptamos reservas para grupos de más de 4 personas. Para grupos de hasta 4 personas recomendamos llegar en los horarios de apertura. Las reservas se hacen por WhatsApp desde el botón de contacto de esta ficha.';

export const meta = {
    name: '0206-hos-2709-venue-faq-no-phone-number',
    group: 'example',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/**
 * Replaces the answer of the "¿Hacen reservas?" FAQ while it still holds the old text.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns How many rows were updated (0 or 1).
 */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const id = deterministicFixtureId({ seedKey: `venueFaq:${VENUE_SEED_ID}:0` });
    const updated = await ctx.db
        .update(venueFaqs)
        .set({ answer: NEW_ANSWER, updatedAt: new Date() })
        .where(sql`${venueFaqs.id} = ${id} AND ${venueFaqs.answer} = ${OLD_ANSWER}`)
        .returning({ id: venueFaqs.id });

    return {
        summary: `Removed the phone number from ${updated.length} venue FAQ answer(s)`,
        counts: { updated: updated.length }
    };
}
