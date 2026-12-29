/**
 * @module services/commercial-proposal/proposal-catalog-reader
 *
 * Wires the catalog reader of the proposal service (HOS-3282): the price-free
 * model of `@repo/db` through the pure assembly of `@repo/service-core`.
 */

import { ProposalCatalogModel } from '@repo/db';
import {
    buildProposalCatalog,
    type ProposalCatalogReaderPort,
    toProposalPlanVersion
} from '@repo/service-core';

/**
 * Builds the catalog reader.
 *
 * @param input.model - The catalog model; injectable for tests
 * @returns The reader
 */
export function createProposalCatalogReader({
    model = new ProposalCatalogModel()
}: {
    readonly model?: Pick<
        ProposalCatalogModel,
        | 'findQuotablePlanVersions'
        | 'findPlanVersion'
        | 'findPlanVersions'
        | 'findSellableAddonVersions'
    >;
} = {}): ProposalCatalogReaderPort {
    return {
        async readCatalog() {
            const [planVersions, addonVersions] = await Promise.all([
                model.findQuotablePlanVersions(),
                model.findSellableAddonVersions()
            ]);
            return buildProposalCatalog({ planVersions, addonVersions });
        },
        async readPlanVersion({ planVersionId }) {
            const row = await model.findPlanVersion({ planVersionId });
            return row === null ? null : toProposalPlanVersion({ row });
        },
        async readPlanVersions({ planVersionIds }) {
            const rows = await model.findPlanVersions({ planVersionIds });
            return rows.map((row) => toProposalPlanVersion({ row }));
        }
    };
}
