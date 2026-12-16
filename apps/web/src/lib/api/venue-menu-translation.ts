import {
    VENUE_MENU_SECTION_DESCRIPTION_MAX_LENGTH,
    VENUE_MENU_TRANSLATION_BATCH_SIZE,
    VENUE_MENU_TRANSLATION_MAX_ROWS_PER_OPERATION,
    type VenueMenuTranslationRequest,
    type VenueMenuTranslationResponse
} from '@repo/schemas';
import { apiClient } from './client';

export {
    VENUE_MENU_SECTION_DESCRIPTION_MAX_LENGTH,
    VENUE_MENU_TRANSLATION_BATCH_SIZE,
    VENUE_MENU_TRANSLATION_MAX_ROWS_PER_OPERATION
};

/** Only Spanish text and the row kind travel to the proposal endpoint. */
export type MenuTranslationSource = VenueMenuTranslationRequest['rows'][number];
/** A proposal is not part of the editable menu until confirmed. */
export type MenuTranslationProposal = VenueMenuTranslationResponse['rows'][number];

/** Request suggestions for one bounded batch without saving any draft changes. */
export function requestMenuTranslation({
    listingId,
    operationId,
    rows
}: {
    readonly listingId: string;
    readonly operationId: string;
    readonly rows: readonly MenuTranslationSource[];
}) {
    return apiClient.postProtected<VenueMenuTranslationResponse>({
        path: `/api/v1/protected/venues/${encodeURIComponent(listingId)}/menu/translations/ai`,
        body: { operationId, rows },
        timeoutMs: 60_000
    });
}
