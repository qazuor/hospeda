/**
 * @file load-unpublish-notes.ts
 * @description What the owner must know before taking a listing down: the trial goes on, and the
 * recurring add-ons are still charged. The same lines as the card of the listing (HOS-55).
 */

import { publishApi } from '@/lib/api/endpoints-protected';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { buildUnpublishConfirmNotes } from '@/lib/listing/listing-notices';

/**
 * Reads those lines. A failed read adds none.
 *
 * @param input.accommodationId - The listing
 * @param input.locale - The language of the page
 */
export async function loadUnpublishNotes({
    accommodationId,
    locale
}: {
    readonly accommodationId: string;
    readonly locale: SupportedLocale;
}): Promise<readonly string[]> {
    const result = await publishApi.listingNotices({ vertical: 'accommodation' });
    if (!result.ok) return [];
    const { t, tPlural } = createTranslations(locale);
    const { trialNote, recurringNote } = buildUnpublishConfirmNotes({
        locale,
        t,
        tPlural,
        trialRunning: result.data.trialRunning === true,
        item: result.data.items?.find(({ listingId }) => listingId === accommodationId)
    });
    return [trialNote, recurringNote].filter((note) => note !== undefined);
}
