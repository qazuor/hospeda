import { z } from 'zod';
import { VenueMenuItemInputSchema, VenueMenuSectionInputSchema } from './venue.menu.schema.js';

/** Bounds the number of provider calls in one synchronous suggestion request. */
export const VENUE_MENU_TRANSLATION_BATCH_SIZE = 3;

/** Spanish source from the editor draft, including unsaved rows. */
export const VenueMenuTranslationRequestSchema = z.object({
    rows: z
        .array(
            z.discriminatedUnion('kind', [
                VenueMenuSectionInputSchema.pick({ name: true, description: true }).extend({
                    kind: z.literal('section')
                }),
                VenueMenuItemInputSchema.pick({ name: true, description: true }).extend({
                    kind: z.literal('dish')
                })
            ])
        )
        .min(1)
        .max(VENUE_MENU_TRANSLATION_BATCH_SIZE)
});

/** An ephemeral proposal, aligned by position with the submitted source rows. */
export const VenueMenuTranslationResponseSchema = z.object({
    rows: z.array(
        VenueMenuItemInputSchema.pick({ nameI18n: true, descriptionI18n: true }).required()
    )
});

/** Input for a bounded proposal request. */
export type VenueMenuTranslationRequest = z.infer<typeof VenueMenuTranslationRequestSchema>;

/** Complete locale pairs only; null means absent or unavailable. */
export type VenueMenuTranslationResponse = z.infer<typeof VenueMenuTranslationResponseSchema>;
