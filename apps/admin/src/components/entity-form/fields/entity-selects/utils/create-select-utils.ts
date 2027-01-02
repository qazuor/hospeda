/**
 * Factory for entity-select API utilities (`search`, `loadByIds` and `loadAll`)
 * over the `/options` endpoints (SPEC-169 T-021): gated by ACCESS_PANEL_ADMIN,
 * shape `{ items: [{ id, label, slug }] }`.
 *
 * `loadByIds` uses a `/batch` endpoint (POST { ids, fields }) when there is one;
 * otherwise it falls back to N parallel GET-by-id requests, which is cheap because
 * most entity-selects only carry a single initial value.
 */

import { EntityOptionsListSchema } from '@repo/schemas';
import type { SelectOption } from '@/components/entity-form/types/field-config.types';
import { fetchApi } from '@/lib/api/client';
import { isApiError } from '@/lib/errors';
import { adminLogger } from '@/utils/logger';
import { unnamedOptionLabel } from './unnamed-label';

interface EntitySelectUtils {
    readonly search: (query: string) => Promise<SelectOption[]>;
    readonly loadByIds: (ids: string[]) => Promise<SelectOption[]>;
    readonly loadAll: () => Promise<SelectOption[]>;
}

interface BatchResponse<T> {
    data: Array<T | null>;
}

interface SingleResponse<T> {
    data: T;
}

/**
 * Minimal item returned by the /options endpoint.
 * Base shape — entities may extend with additional fields (e.g. accommodation
 * adds `type` and `destination` per D4).
 */
interface OptionsItem {
    readonly id: string;
    readonly label: string;
    readonly slug: string;
    readonly [key: string]: unknown;
}

/**
 * Configuration for the /options-based factory.
 */
interface CreateOptionsSelectUtilsOptions {
    /** /options endpoint, e.g. `/api/v1/admin/accommodations/options`. */
    readonly optionsEndpoint: string;
    /**
     * Optional batch endpoint (POST { ids, fields }) for `loadByIds`.
     * Falls back to N parallel GET-by-id against the base entity endpoint when omitted.
     */
    readonly batchEndpoint?: string;
    /** Fields to request from the batch endpoint when present. */
    readonly batchFields?: readonly string[];
    /**
     * Base endpoint used for the single-item fallback in loadByIds when no
     * batchEndpoint is provided.  e.g. `/api/v1/admin/accommodations`.
     */
    readonly baseEndpoint: string;
    /** Log prefix for error messages. */
    readonly entityName: string;
}

/**
 * Factory for entity-select utilities backed by `/options` endpoints.
 *
 * The `/options` endpoint is gated by `ACCESS_PANEL_ADMIN` (no broad `_VIEW_ALL`
 * required) and returns a lightweight `{ items: [{ id, label, slug }] }` payload.
 * DRAFT-inclusive as per SPEC-169 D4.
 *
 * `loadByIds` still uses the batch or getById endpoint because the /options
 * endpoint does not support filtering by a list of IDs.
 *
 * All three log a failure and throw it: the field shows the error, instead of a
 * result that reads as "nothing matches" or "nothing selected".
 *
 * @param options - Configuration for the factory.
 * @returns Object with `search`, `loadByIds`, and `loadAll` functions.
 */
export function createOptionsSelectUtils(
    options: CreateOptionsSelectUtilsOptions
): EntitySelectUtils {
    const { optionsEndpoint, batchEndpoint, batchFields, baseEndpoint, entityName } = options;

    const toOption = (item: Pick<OptionsItem, 'id' | 'label' | 'slug'>): SelectOption => ({
        value: item.id,
        label: item.label,
        description: item.slug || undefined
    });

    // `loadByIds` reads the batch / getById endpoints, which return the ENTITY,
    // not an `/options` item: there is no `label`. Mirror the `/options` label
    // rule (`name`, or `placeName ?? slug` for event locations) so a stored
    // value outside the first options page still shows its text (HOS-3140).
    const entityToOption = (item: OptionsItem): SelectOption => {
        const label = [item.label, item.name, item.placeName, item.slug].find(
            (candidate): candidate is string =>
                typeof candidate === 'string' && candidate.trim().length > 0
        );
        return { ...toOption(item), label: label ?? unnamedOptionLabel() };
    };

    const search = async (query: string): Promise<SelectOption[]> => {
        if (!query.trim()) return [];
        try {
            const { data } = await fetchApi({
                path: `${optionsEndpoint}?q=${encodeURIComponent(query)}&limit=20`,
                method: 'GET',
                schema: EntityOptionsListSchema
            });
            return data.items.map(toOption);
        } catch (error) {
            adminLogger.error(
                `Error searching ${entityName} (options):`,
                error instanceof Error ? error.message : String(error)
            );
            throw error;
        }
    };

    const loadByIds = async (ids: string[]): Promise<SelectOption[]> => {
        if (ids.length === 0) return [];
        try {
            if (batchEndpoint) {
                const response = await fetchApi<BatchResponse<OptionsItem>>({
                    path: batchEndpoint,
                    method: 'POST',
                    body: { ids, fields: batchFields ?? ['id'] }
                });
                const items = response.data?.data ?? [];
                return items.filter((i): i is OptionsItem => i !== null).map(entityToOption);
            }

            // Fallback: N parallel getById requests.
            const fetchOne = async (id: string): Promise<OptionsItem | null> => {
                try {
                    const r = await fetchApi<SingleResponse<OptionsItem>>({
                        path: `${baseEndpoint}/${id}`,
                        method: 'GET'
                    });
                    return r.data?.data ?? null;
                } catch (error) {
                    // Only a 404 means there is nothing to name; anything else is a failed read.
                    if (isApiError(error) && error.status === 404) return null;
                    throw error;
                }
            };
            const results = await Promise.all(ids.map(fetchOne));
            return results.filter((i): i is OptionsItem => i !== null).map(entityToOption);
        } catch (error) {
            adminLogger.error(
                `Error loading ${entityName} by IDs (options):`,
                error instanceof Error ? error.message : String(error)
            );
            throw error;
        }
    };

    const loadAll = async (): Promise<SelectOption[]> => {
        try {
            const { data } = await fetchApi({
                path: `${optionsEndpoint}?limit=20`,
                method: 'GET',
                schema: EntityOptionsListSchema
            });
            return data.items.map(toOption);
        } catch (error) {
            adminLogger.error(
                `Error loading initial ${entityName} (options):`,
                error instanceof Error ? error.message : String(error)
            );
            throw error;
        }
    };

    return { search, loadByIds, loadAll };
}
