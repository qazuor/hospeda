/**
 * @file integration-catalog.model.ts
 *
 * Reads of the integration catalog (HOS-2780 spec 7.10) that have no other model:
 * the live addon products with their addon's slug and name.
 */

import { asc, eq, isNull } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { addons } from '../../schemas/vertical/addon-catalog.dbschema.ts';
import { addonProducts } from '../../schemas/vertical/addon-product.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { failIntegrationModel } from './integration-model-error.ts';

const ENTITY_NAME = 'integrationCatalog';

/** A live addon product, as the integration catalog reads it. */
export interface IntegrationCatalogAddonRow {
    readonly addonId: string;
    readonly productId: string;
    readonly slug: string;
    readonly name: string;
    readonly chargeKind: string;
    readonly cycle: string | null;
    /** Minor units (centavos). */
    readonly price: number;
    readonly currency: string;
    readonly compatibleVerticals: readonly string[];
}

/** Model for the integration catalog's own reads. */
export class IntegrationCatalogModel {
    /** Resolves the transaction client when given, the shared client otherwise. */
    private client(tx?: DrizzleClient): DrizzleClient {
        return tx ?? getDb();
    }

    /**
     * Lists every addon product with `retired_at IS NULL`, ordered by addon slug then
     * product id (a stable order: the catalog ETag depends on it).
     *
     * @param input - An optional transaction.
     * @returns The live addon products.
     * @throws DbError if the query fails.
     */
    async listLiveAddonProducts(
        input: { readonly tx?: DrizzleClient } = {}
    ): Promise<readonly IntegrationCatalogAddonRow[]> {
        try {
            return await this.client(input.tx)
                .select({
                    addonId: addonProducts.addonId,
                    productId: addonProducts.id,
                    slug: addons.slug,
                    name: addons.name,
                    chargeKind: addonProducts.chargeKind,
                    cycle: addonProducts.cycle,
                    price: addonProducts.price,
                    currency: addonProducts.currency,
                    compatibleVerticals: addonProducts.compatibleVerticals
                })
                .from(addonProducts)
                .innerJoin(addons, eq(addons.id, addonProducts.addonId))
                .where(isNull(addonProducts.retiredAt))
                .orderBy(asc(addons.slug), asc(addonProducts.id));
        } catch (error) {
            failIntegrationModel({
                entity: ENTITY_NAME,
                method: 'listLiveAddonProducts',
                context: {},
                error
            });
        }
    }
}

/** Singleton instance of {@link IntegrationCatalogModel}. */
export const integrationCatalogModel = new IntegrationCatalogModel();
