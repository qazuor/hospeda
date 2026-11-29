/**
 * @file search-composer-placeholder.ts
 * @description State-aware composer placeholder of the AI search panel
 * (HOS-111 T-007 / OQ-5): the hint always matches what the user can usefully do
 * next. Extracted from `SearchChatPanel` to keep that file small.
 *
 * @module search-composer-placeholder
 */

import type { createTranslations } from '@/lib/i18n';

const INITIAL_PLACEHOLDER =
    'Contame qué buscás, por ejemplo: cabaña para 4 con pileta cerca del río';

/** Input of {@link resolveComposerPlaceholder}. */
export interface ResolveComposerPlaceholderInput {
    readonly t: ReturnType<typeof createTranslations>['t'];
    /** The last turn looked uninterpreted and no filter reached the search. */
    readonly isUninterpretedTurn: boolean;
    readonly resultsCount: number;
    readonly hasSearched: boolean;
    readonly resultsLoading: boolean;
}

/**
 * - has-results: at least one match, so suggest refining further.
 * - no-results: a search completed with zero matches, so suggest loosening criteria.
 * - initial: no search has completed yet, so the onboarding copy.
 *
 * @param input - {@link ResolveComposerPlaceholderInput}
 * @returns `{ placeholder }`
 */
export function resolveComposerPlaceholder({
    t,
    isUninterpretedTurn,
    resultsCount,
    hasSearched,
    resultsLoading
}: ResolveComposerPlaceholderInput): { readonly placeholder: string } {
    if (isUninterpretedTurn) {
        return { placeholder: t('aiSearch.chat.placeholder', INITIAL_PLACEHOLDER) };
    }
    if (resultsCount > 0) return { placeholder: t('aiSearch.chat.placeholderHasResults') };
    if (hasSearched && !resultsLoading) {
        return { placeholder: t('aiSearch.chat.placeholderNoResults') };
    }
    return { placeholder: t('aiSearch.chat.placeholder', INITIAL_PLACEHOLDER) };
}
