/**
 * Wiring of `GET /api/v1/integrations/catalog` (HOS-2780 spec 7.10): the catalog is
 * assembled in service-core (`buildIntegrationCatalog`); this module only hands it
 * the plan readers shared with the public catalog, and matches `If-None-Match`.
 *
 * @module routes/integration-machine/integration-catalog
 */

import type { IntegrationCatalog } from '@repo/schemas';
import { buildIntegrationCatalog, type IntegrationCatalogPlanReaders } from '@repo/service-core';
import {
    readCurrentTrialPlanDays,
    readSellablePlans
} from '../plan-catalog/public/read-sellable-catalog';

/** The plan readers behind the public catalog, reused by the integration catalog. */
const PLAN_READERS: IntegrationCatalogPlanReaders = { readSellablePlans, readCurrentTrialPlanDays };

/**
 * Reads the integration catalog and its ETag.
 *
 * @param input - `{ now }`, the instant written as `generatedAt`.
 * @returns The catalog and its ETag.
 */
export async function readIntegrationCatalog(input: {
    readonly now: Date;
}): Promise<{ readonly catalog: IntegrationCatalog; readonly etag: string }> {
    return buildIntegrationCatalog({ now: input.now, readers: PLAN_READERS });
}

/**
 * Whether an `If-None-Match` header matches an ETag (`*`, a list, weak or strong).
 *
 * @param input - The header value and the current ETag.
 * @returns True when a 304 applies.
 */
export function ifNoneMatchMatches(input: {
    readonly header: string | undefined;
    readonly etag: string;
}): boolean {
    if (!input.header) return false;
    return input.header
        .split(',')
        .map((tag) => tag.trim().replace(/^W\//, ''))
        .some((tag) => tag === '*' || tag === input.etag);
}
