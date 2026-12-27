import { type Locale, trans } from '@repo/i18n';

/**
 * Resolves the customer-facing name of one addition (D45, US-17). FEATURE keys fall back from the
 * per-audience label to the generic entitlement label; LIMIT keys use the comparison label.
 *
 * @param input.kind - `FEATURE` (an entitlement) or `LIMIT`
 * @param input.key - The catalog key
 * @param input.vertical - The line's vertical, for the audience-specific label
 * @param input.locale - The account's language
 * @returns The label, or `null` when no translation names the key (a launch must stop)
 */
export function resolveAdditionLabel(input: {
    readonly kind: 'FEATURE' | 'LIMIT';
    readonly key: string;
    readonly vertical: string;
    readonly locale: Locale;
}): string | null {
    const dictionary = trans[input.locale];
    if (input.kind === 'FEATURE') {
        return (
            dictionary[`billing.entitlementByAudience.${input.vertical}.${input.key}`] ??
            dictionary[`billing.entitlement.${input.key}`] ??
            null
        );
    }
    return dictionary[`billing.comparison.limitLabel.${input.key}`] ?? null;
}
