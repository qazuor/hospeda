import {
    VENUE_MENU_TRANSLATION_BATCH_SIZE,
    type VenueMenuTranslationRequest,
    type VenueMenuTranslationResponse
} from '@repo/schemas';
import { apiClient } from './client';

export { VENUE_MENU_TRANSLATION_BATCH_SIZE };

/** Only Spanish text and the row kind travel to the proposal endpoint. */
export type MenuTranslationSource = VenueMenuTranslationRequest['rows'][number];
/** A proposal is not part of the editable menu until confirmed. */
export type MenuTranslationProposal = VenueMenuTranslationResponse['rows'][number];

/** Request suggestions for one bounded batch without saving any draft changes. */
export function requestMenuTranslation({
    listingId,
    rows
}: {
    readonly listingId: string;
    readonly rows: readonly MenuTranslationSource[];
}) {
    return apiClient.postProtected<VenueMenuTranslationResponse>({
        path: `/api/v1/protected/venues/${encodeURIComponent(listingId)}/menu/translations/ai`,
        body: { rows },
        timeoutMs: 60_000
    });
}
