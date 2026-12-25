/**
 * @file language-notice-copy.ts
 * @description Server-side copy for the guest language notice (HOS-3226, 6.9).
 * A page ships the dictionary of its own locale only, and the notice is written
 * in the visitor's, so the layout passes the three short texts as a prop.
 */

import { createT, SUPPORTED_LOCALES, type SupportedLocale } from '@/lib/i18n';

/** Texts of the notice in one language. */
export interface LanguageNoticeText {
    readonly message: string;
    readonly accept: string;
    readonly dismiss: string;
}

/** Texts of the notice, keyed by the language they are written in. */
export type LanguageNoticeCopy = Readonly<Record<SupportedLocale, LanguageNoticeText>>;

/**
 * Builds the notice copy in every supported language.
 *
 * @returns The same object for every visitor.
 */
export function buildLanguageNoticeCopy(): LanguageNoticeCopy {
    const entries = SUPPORTED_LOCALES.map((locale) => {
        const t = createT(locale);
        const text: LanguageNoticeText = {
            message: t('ui.languageNotice.message'),
            accept: t('ui.languageNotice.accept'),
            dismiss: t('ui.languageNotice.dismiss')
        };
        return [locale, text] as const;
    });
    return Object.fromEntries(entries) as Record<SupportedLocale, LanguageNoticeText>;
}
