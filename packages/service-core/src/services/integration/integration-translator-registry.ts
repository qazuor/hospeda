import type { IntegrationTranslatorRegistry } from './integration-translator.types';

/**
 * The read port the production translators receive. Empty in HOS-2780 PR 1: the
 * translators and the reads they need arrive with PR 2 (non-billing) and PR 3
 * (billing).
 */
export type IntegrationReadPort = Readonly<Record<string, never>>;

/**
 * Builds the production translator registry.
 *
 * EMPTY in PR 1 (spec section 13, item 1): every fact translates to zero events and
 * is consumed. Translators for users, listings, partners, trials, account closure
 * and the catalog come in PR 2; subscriptions, covered periods, refunds and
 * chargebacks in PR 3.
 *
 * @returns `{ registry, read }` for `translateIntegrationFacts`.
 */
export function createIntegrationTranslatorRegistry(): {
    readonly registry: IntegrationTranslatorRegistry<IntegrationReadPort>;
    readonly read: IntegrationReadPort;
} {
    return { registry: {}, read: {} };
}
