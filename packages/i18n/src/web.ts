/**
 * @repo/i18n/web — Web-only subpath export.
 *
 * Exposes the same public API as `@repo/i18n` (the default export) but
 * WITHOUT any admin-* namespace. This keeps the web client bundle free of
 * admin translation JSON files (~200KB+ raw savings).
 *
 * The module graph of this file NEVER reaches `config.admin.ts` or any
 * admin-* JSON file, so bundlers (Vite/Rollup/Astro) will tree-shake them
 * out of the web build entirely.
 *
 * Usage (web app only):
 * ```ts
 * import { trans, namespaces, pluralize } from '@repo/i18n/web';
 * ```
 *
 * Admin, API, or other full-catalog consumers MUST continue to use:
 * ```ts
 * import { trans, namespaces } from '@repo/i18n';
 * ```
 */

export type { ApiErrorShape, SupportedLocale, TranslationFn } from './api-errors';
// API error translation (no admin dependency). `translateApiErrorWithT` is the
// t-only core that never references the translation catalog — the web app
// imports it so the dictionary tree-shakes out of the client bundle (HOS-160).
export { translateApiError, translateApiErrorWithT } from './api-errors';
// Core configuration — shared (non-admin) only
export { webTrans as trans } from './config.shared';
export type { FormatCurrencyInput, FormatDateInput, FormatNumberInput } from './formatting';
// Formatting utilities (no admin dependency)
export {
    formatCurrency,
    formatDate,
    formatNumber,
    resolveDefaultCurrency,
    toBcp47Locale
} from './formatting';
// Locales and namespaces come from the module without catalogues: browser code uses them.
export {
    defaultIntlLocale,
    defaultLocale,
    type Locale,
    locales,
    type WebNamespace as Namespace,
    webNamespaces as namespaces
} from './locale-config';
export type {
    LocaleResolutionSource,
    MatchAcceptLanguageArgs,
    MatchAcceptLanguageResult,
    ResolveDisplayLocaleArgs,
    ResolveDisplayLocaleResult
} from './locale-resolution';
// Single product-wide locale-precedence resolver (HOS-605 / HOS-609 / HOS-617).
// Depends only on locale-config (no catalogue) — safe for the web bundle.
export { matchAcceptLanguage, resolveDisplayLocale } from './locale-resolution';
// Canonical missing-translation predicate — the ONE place that decides whether a
// `t()` lookup found its key. Works identically in dev and production builds
// (no admin dependency, no catalog access — safe for the web bundle).
export { isMissingTranslation, MISSING_TRANSLATION_MARKER } from './missing-translation';
// Pluralization (no admin dependency — safe to share)
export { pluralize } from './pluralization';
// Swaps the AI chat PII redaction markers for labels (HOS-2320). The caller gives the labels:
// `localizeRedactionTokens` reads the full catalogue, so it is only in the main entry.
export { replaceRedactionTokens } from './redaction-tokens';
export type { UnitNoun, UnitNounGender, UnitNounWord } from './unit-noun-label';
// The owner's word for the units (HOS-55). Reads the full catalog: server code only.
export { unitNounLabel, unitNounWord } from './unit-noun-label';
// Validation message resolver (no admin dependency)
export { resolveValidationMessage } from './utils/resolve-validation-message';

// React hook — imports trans from config (full catalog). The hook is used only
// in React components; in the web app those components import useTranslations
// via '@repo/i18n' directly, not this subpath. Omit it here to avoid pulling
// config.ts (full catalog) into the web graph. Admin uses '@repo/i18n' anyway.
// export { useTranslations } from './hooks/use-translations';
