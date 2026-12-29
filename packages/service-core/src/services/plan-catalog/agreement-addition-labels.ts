import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../types';

/** Locales an account's `languageWeb` can resolve to for the notice labels. */
export type AgreementNoticeLocale = 'es' | 'en' | 'pt';

/** The `billing` namespace shipped under `@repo/i18n/locales`. */
type BillingCopy = {
    readonly entitlement?: Readonly<Record<string, string>>;
    readonly entitlementByAudience?: Readonly<Record<string, Readonly<Record<string, string>>>>;
    readonly comparison?: { readonly limitLabel?: Readonly<Record<string, string>> };
};

/**
 * Literal `import()` paths, one per locale. `@repo/i18n` is loaded lazily and by subpath: a static
 * import pulls the whole locale index (every JSON without an import attribute) into the module
 * graph, and the Playwright e2e runner strips those attributes, crashing native Node ESM before
 * the first test. The paths stay literal because the API is bundled with tsup/esbuild, which cannot
 * resolve a computed specifier.
 */
const BILLING_LOADERS = {
    es: () => import('@repo/i18n/locales/es/billing.json', { with: { type: 'json' } }),
    en: () => import('@repo/i18n/locales/en/billing.json', { with: { type: 'json' } }),
    pt: () => import('@repo/i18n/locales/pt/billing.json', { with: { type: 'json' } })
} as const;

const billingCache = new Map<string, Promise<BillingCopy>>();

/**
 * Loads one locale's billing copy once. A failed load is evicted, so the next launch tries again,
 * and says that the copy could not be loaded: it is not a key without a name.
 */
function loadBilling(locale: AgreementNoticeLocale): Promise<BillingCopy> {
    const cached = billingCache.get(locale);
    if (cached) return cached;
    const loading = BILLING_LOADERS[locale]()
        .then((module) => module.default as BillingCopy)
        .catch((error: unknown) => {
            billingCache.delete(locale);
            throw new ServiceError(
                ServiceErrorCode.CONFIGURATION_ERROR,
                `The "${locale}" billing copy of @repo/i18n could not be loaded: ${
                    error instanceof Error ? error.message : String(error)
                }`
            );
        });
    billingCache.set(locale, loading);
    return loading;
}

/**
 * Resolves the customer-facing name of one addition (D45, US-17). FEATURE keys fall back from the
 * per-audience label to the generic entitlement label; LIMIT keys use the comparison label.
 *
 * @param input.kind - `FEATURE` (an entitlement) or `LIMIT`
 * @param input.key - The catalog key
 * @param input.vertical - The line's vertical, for the audience-specific label
 * @param input.locale - The account's language
 * @throws ServiceError `CONFIGURATION_ERROR` when the locale's billing copy cannot be loaded
 * @returns The label, or `null` when no translation names the key (a launch must stop)
 */
export async function resolveAdditionLabel(input: {
    readonly kind: 'FEATURE' | 'LIMIT';
    readonly key: string;
    readonly vertical: string;
    readonly locale: AgreementNoticeLocale;
}): Promise<string | null> {
    const copy = await loadBilling(input.locale);
    if (input.kind === 'FEATURE') {
        return (
            copy.entitlementByAudience?.[input.vertical]?.[input.key] ??
            copy.entitlement?.[input.key] ??
            null
        );
    }
    return copy.comparison?.limitLabel?.[input.key] ?? null;
}
