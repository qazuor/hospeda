/**
 * @file venue-event-boost.ts
 * @description HOS-2288 (AC-15): deleting an agenda event that holds a live paid "featured
 * event" boost loses that boost, without refund. The owner is warned through the kit Repeater's own
 * remove confirmation (one dialog, never two); cancelling keeps the event.
 *
 * The flag comes from the owner's agenda read (`isBoosted` per event, true only for a LIVE
 * purchased boost; never the plan-level featured state, which is not paid per event). Until that
 * read carries it nothing is flagged and no warning is shown: the seam is {@link entryHasLiveBoost}.
 *
 * @module lib/venue/venue-event-boost
 */
import type { RepeaterRemoveConfirm } from '@/components/account/ui/Repeater';
import type { TranslationFn } from '@/lib/i18n';
import type { EventDraft } from '@/lib/venue/venue-event-draft';

/**
 * Whether removing this entry loses a paid boost: a STORED event the agenda read flagged.
 *
 * @param input.entry - The draft entry.
 * @returns True when removing it loses a live boost.
 */
export function entryHasLiveBoost(input: { readonly entry: EventDraft | undefined }): boolean {
    return Boolean(input.entry?.id && input.entry.hasLiveBoost === true);
}

/**
 * The confirmation the editor's remove button asks before dropping an event that holds a live
 * paid boost. Cancelling (the dialog's default «Cancelar») keeps the event.
 *
 * @param input.t - Translator.
 * @returns The title, body and confirm label of the dialog.
 */
export function boostedRemovalConfirm(input: { readonly t: TranslationFn }): RepeaterRemoveConfirm {
    const { t } = input;
    return {
        title: t(
            'venue.owner.editor.venueEventsManager.removeBoostedTitle',
            'Borrar un evento destacado'
        ),
        description: t(
            'venue.owner.editor.venueEventsManager.removeBoostedConfirm',
            'Este evento tiene un destacado pago activo. Si lo borrás, perdés el destacado y no se reembolsa. ¿Querés borrarlo igual?'
        ),
        confirmLabel: t(
            'venue.owner.editor.venueEventsManager.removeBoostedConfirmButton',
            'Borrar y perder el destacado'
        )
    };
}
