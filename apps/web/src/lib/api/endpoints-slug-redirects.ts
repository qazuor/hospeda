/**
 * Public slug redirect resolver endpoint (HOS-3080).
 *
 * Kept out of `endpoints.ts`, which is already well past the 500-line limit.
 */
import type { SlugRedirectEntityTypeEnum, SlugRedirectResolveResponse } from '@repo/schemas';
import { apiClient } from './client';
import type { ApiResult } from './types';

const BASE = '/api/v1/public';

/** Asks the API whether a retired slug should redirect to an entity's current one. */
export const slugRedirectsApi = {
    /**
     * Resolve a slug a public detail page could not find.
     *
     * Deliberately NOT routed through the SSR cache (`cacheTtlMs`): the call
     * only happens on a page miss, and a cached "no redirect" would keep an
     * old URL answering 404 for the cache's lifetime after a rename.
     *
     * @param params.entityType - Which detail page the slug was requested on.
     * @param params.slug - The slug that page could not find.
     * @returns `{ currentSlug, entityId }` on a redirect; a 404 error otherwise.
     */
    resolve({
        entityType,
        slug
    }: {
        readonly entityType: `${SlugRedirectEntityTypeEnum}`;
        readonly slug: string;
    }): Promise<ApiResult<SlugRedirectResolveResponse>> {
        return apiClient.get({
            path: `${BASE}/slug-redirects/resolve`,
            params: { entityType, slug }
        });
    }
};
