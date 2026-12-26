/**
 * @repo/i18n - Shared internationalization package
 *
 * This package provides shared translation data and types for all apps
 * in the Hospeda monorepo. It includes JSON translation files and
 * TypeScript types for type-safe translation keys.
 */

export type { ApiErrorShape, SupportedLocale, TranslationFn } from './api-errors';
// API error translation
export { translateApiError } from './api-errors';
// Core configuration and data
export {
    defaultIntlLocale,
    defaultLocale,
    type Locale,
    locales,
    type Namespace,
    namespaces,
    trans
} from './config';
export type { FormatCurrencyInput, FormatDateInput, FormatNumberInput } from './formatting';
// Formatting utilities
export {
    formatCurrency,
    formatDate,
    formatNumber,
    resolveDefaultCurrency,
    toBcp47Locale
} from './formatting';
// React hooks for translations
export type { LocaleProviderProps } from './hooks/locale-context';
export { LocaleProvider } from './hooks/locale-context';
export { useTranslations } from './hooks/use-translations';
export type {
    LocaleResolutionSource,
    MatchAcceptLanguageArgs,
    MatchAcceptLanguageResult,
    ResolveDisplayLocaleArgs,
    ResolveDisplayLocaleResult
} from './locale-resolution';
// Single product-wide locale-precedence resolver (HOS-605 / HOS-609 / HOS-617)
export { matchAcceptLanguage, resolveDisplayLocale } from './locale-resolution';
// Canonical missing-translation predicate — the ONE place that decides whether a
// `t()` lookup found its key. Works identically in dev and production builds.
export { isMissingTranslation, MISSING_TRANSLATION_MARKER } from './missing-translation';
// Pluralization utilities
export { pluralize } from './pluralization';
// Render-time labels for the AI chat PII redaction markers (HOS-2320)
export { localizeRedactionTokens } from './redaction-labels';
// TypeScript types for translation keys
export type { TranslationKey, TranslationKeys } from './types';
// Unit word label builder (HOS-55): singular/plural/gender in es, en and pt
export type { UnitNoun, UnitNounGender, UnitNounWord } from './unit-noun-label';
export { unitNounLabel, unitNounWord } from './unit-noun-label';
// Validation utilities
export { resolveValidationMessage } from './utils/resolve-validation-message';
