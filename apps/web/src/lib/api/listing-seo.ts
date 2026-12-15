import { apiClient } from '@/lib/api/client';
import type { ApiResult } from '@/lib/api/types';
import { LISTING_VERTICAL_FORM_CONFIG } from '@/lib/listing/listing-vertical-form-config';
import type { VenueOrExperience } from '@/lib/listing/owner-listings';

/** Maps the shared form's flat diff to the venue and experience owner PATCH contract. */
export function updateListingSeo({
    vertical,
    id,
    data
}: {
    readonly vertical: VenueOrExperience;
    readonly id: string;
    readonly data: Record<string, unknown>;
}): Promise<ApiResult<unknown>> {
    const { seoTitle, seoDescription } = data;
    return apiClient.patch({
        path: LISTING_VERTICAL_FORM_CONFIG[vertical].patchPath(id),
        body: { seo: { title: seoTitle, description: seoDescription } }
    });
}
