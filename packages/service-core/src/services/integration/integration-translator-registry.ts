import type { IntegrationCapturedTableName } from '@repo/schemas';
import type {
    IntegrationReadPortFactory,
    IntegrationTranslatorRegistry
} from './integration-translator.types';

/**
 * The read port the production translators receive. Empty in HOS-2780 PR 1: the
 * translators and the reads they need arrive with PR 2 (non-billing) and PR 3
 * (billing).
 */
export type IntegrationReadPort = Readonly<Record<string, never>>;

/**
 * Builds the production translator registry.
 *
 * EMPTY in PR 1 (spec section 13, item 1). Its tables must equal
 * `INTEGRATION_ACTIVE_CAPTURE_TABLES` (D-10: a table is captured only once its
 * translator ships; a unit test fails on drift), so in PR 1 nothing is captured.
 * Translators for users, listings, partners, trials, account closure and the catalog
 * come in PR 2; subscriptions, covered periods, refunds and chargebacks in PR 3.
 *
 * @returns `{ registry, buildRead }` for `translateIntegrationFacts`.
 */
export function createIntegrationTranslatorRegistry(): {
    readonly registry: IntegrationTranslatorRegistry<IntegrationReadPort>;
    readonly buildRead: IntegrationReadPortFactory<IntegrationReadPort>;
} {
    return { registry: {}, buildRead: () => ({}) };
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
