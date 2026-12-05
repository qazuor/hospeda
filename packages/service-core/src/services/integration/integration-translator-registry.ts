import type { IntegrationCapturedTableName } from '@repo/schemas';
import type {
    IntegrationReadPortFactory,
    IntegrationTranslatorRegistry
} from './integration-translator.types';
import {
    createIntegrationReadPort,
    type IntegrationReadPort,
    type IntegrationTranslatorDeps
} from './translators/integration-read-port';
import {
    translateAddonProductFact,
    translateBillingOptionFact,
    translatePlanVersionFact
} from './translators/translate-catalog-facts';
import { createListingTranslator } from './translators/translate-listing-fact';
import { translatePartnerFact } from './translators/translate-partner-fact';
import { translateTrialFact } from './translators/translate-trial-fact';
import { translateUserFact } from './translators/translate-user-fact';

/**
 * The production translators (HOS-2780 spec 7.4, section 13). PR 2 ships the
 * non-billing ones: users (with account closure), the three listing tables,
 * partners, trials and the catalog. PR 3 adds subscriptions, covered periods,
 * refunds and chargebacks.
 *
 * Its tables must equal `INTEGRATION_ACTIVE_CAPTURE_TABLES` (D-10: a table is
 * captured only once its translator ships; a unit test fails on drift).
 */
const PRODUCTION_TRANSLATORS: IntegrationTranslatorRegistry<IntegrationReadPort> = {
    users: translateUserFact,
    accommodations: createListingTranslator({ vertical: 'accommodation' }),
    venues: createListingTranslator({ vertical: 'venue' }),
    experiences: createListingTranslator({ vertical: 'experience' }),
    partners: translatePartnerFact,
    trial: translateTrialFact,
    billing_option: translateBillingOptionFact,
    plan_version: translatePlanVersionFact,
    addon_product: translateAddonProductFact
};

/**
 * Builds the production translator registry and its read port factory.
 *
 * @param deps - The reads injected by the composition root (`apps/api`): the
 *   listing public URL builder and the partner public-page entitlement. Without
 *   them every `publicUrl` is null.
 * @returns `{ registry, buildRead }` for `translateIntegrationFacts`.
 */
export function createIntegrationTranslatorRegistry(deps: IntegrationTranslatorDeps = {}): {
    readonly registry: IntegrationTranslatorRegistry<IntegrationReadPort>;
    readonly buildRead: IntegrationReadPortFactory<IntegrationReadPort>;
} {
    return {
        registry: PRODUCTION_TRANSLATORS,
        buildRead: ({ tx }) => createIntegrationReadPort({ tx, deps })
    };
}

/**
 * The tables a registry has a translator for: the only tables the translate step
 * reads facts of.
 *
 * @param input - `{ registry }`.
 * @returns The registered table names, sorted.
 */
export function registeredIntegrationTables<TRead>(input: {
    readonly registry: IntegrationTranslatorRegistry<TRead>;
}): readonly IntegrationCapturedTableName[] {
    return (Object.keys(input.registry) as IntegrationCapturedTableName[])
        .filter(
            (table) =>
                Object.hasOwn(input.registry, table) && typeof input.registry[table] === 'function'
        )
        .sort();
}
