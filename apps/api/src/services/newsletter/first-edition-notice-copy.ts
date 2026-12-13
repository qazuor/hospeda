import { trans } from '@repo/i18n';

/** Localized copy of the first-edition notice shown to bulk-migrated subscribers. */
export interface FirstEditionNoticeCopy {
    readonly text: string;
    readonly link: string;
}

/**
 * Resolves the first-edition notice copy for a recipient locale.
 *
 * Any locale other than `en` or `pt` falls back to `es`. Returns `undefined`
 * when either string is missing so the notice is never rendered half-empty.
 *
 * @param input - Receive object.
 * @param input.locale - Recipient locale (as stored on the subscriber).
 * @returns The notice text and link label, or `undefined` when unavailable.
 */
export function resolveFirstEditionNoticeCopy({
    locale
}: {
    readonly locale: string;
}): FirstEditionNoticeCopy | undefined {
    const copy = trans[locale === 'en' || locale === 'pt' ? locale : 'es'];
    const text = copy['newsletter.firstEditionNotice.text'];
    const link = copy['newsletter.firstEditionNotice.link'];
    return text && link ? { text, link } : undefined;
}
