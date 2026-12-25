import { type Locale, trans } from '@repo/i18n';
import type {
    TrialLapsedPacksMailCopy,
    TrialLapsedPacksMailCopyInput,
    TrialLapsedPacksMailCopyResolver
} from '@repo/notifications';

function readCopy(locale: Locale, key: string): string {
    const value = trans[locale][key];
    if (typeof value !== 'string') throw new Error(`Missing notification copy key: ${key}`);
    return value;
}

/** The catalog name of the pack in the mail's locale, or the stored name when there is none. */
function resolvePackName(input: {
    readonly locale: Locale;
    readonly pack: TrialLapsedPacksMailCopyInput['packs'][number];
}): string {
    const catalogName = trans[input.locale][`billing.addon.${input.pack.addonSlug}.name`];
    return typeof catalogName === 'string' && catalogName.length > 0
        ? catalogName
        : input.pack.addonName;
}

/**
 * Resolves the mail sent when the owner's packs are cancelled because the trial lapsed
 * (HOS-3206): which packs ended, that they are not charged again and that nothing is refunded.
 *
 * @param input - Locale, vertical and the cancelled packs
 * @returns The localized subject, preview, heading, paragraphs and call to action
 */
export const resolveTrialLapsedPacksMailCopy: TrialLapsedPacksMailCopyResolver = (
    input
): TrialLapsedPacksMailCopy => {
    const packs = input.packs
        .map((pack) => resolvePackName({ locale: input.locale, pack }))
        .join(', ');
    const line = (key: string) =>
        readCopy(input.locale, `notifications.trialLapsedPacks.${key}`).replace('{{packs}}', packs);
    const heading = line('heading');
    return {
        subject: line('subject'),
        preview: heading,
        heading,
        paragraphs: [line('intro'), line('noRefund'), line('closing')],
        cta: line('cta')
    };
};
