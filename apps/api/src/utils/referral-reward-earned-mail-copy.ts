import { formatDate, type Locale, trans } from '@repo/i18n';
import type {
    ReferralRewardEarnedMailCopy,
    ReferralRewardEarnedMailCopyInput,
    ReferralRewardEarnedMailCopyResolver
} from '@repo/notifications';

function readCopy(locale: Locale, key: string): string {
    const value = trans[locale][`notifications.referralRewardEarned.${key}`];
    if (typeof value !== 'string') throw new Error(`Missing notification copy key: ${key}`);
    return value;
}

function interpolate(value: string, replacements: Readonly<Record<string, string>>): string {
    return value.replace(/\{\{(referee|months|days|date)\}\}/g, (placeholder, name: string) => {
        const replacement = replacements[name];
        return replacement === undefined ? placeholder : replacement;
    });
}

/** The resume date as a market-local calendar date in the mail's locale. */
function resolveDate(input: { readonly resumeOn: string; readonly locale: Locale }): string {
    return formatDate({
        // Noon UTC, not midnight: Buenos Aires is UTC-3, so `T00:00Z` would render the previous day.
        date: new Date(`${input.resumeOn}T12:00:00.000Z`),
        locale: input.locale,
        options: {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
            timeZone: 'America/Argentina/Buenos_Aires'
        }
    });
}

/**
 * Resolves the referral reward earned mail (HOS-3061) in one of its three variants: the month
 * applied («your next month is free»), the trial extended and the month banked. No monetary
 * amount is ever written, and the referee appears only by the masked first name in the payload.
 *
 * @param input - Locale, reward kind and the facts the copy names
 * @returns The localized subject, preview, heading, paragraphs and call to action
 */
export const resolveReferralRewardEarnedMailCopy: ReferralRewardEarnedMailCopyResolver = (
    input: ReferralRewardEarnedMailCopyInput
): ReferralRewardEarnedMailCopy => {
    const { locale } = input;
    const replacements = {
        referee: input.refereeDisplayName,
        months: interpolate(readCopy(locale, input.months === 1 ? 'monthOne' : 'monthOther'), {
            months: String(input.months)
        }),
        days: String(input.trialDays ?? ''),
        date: input.resumeOn === null ? '' : resolveDate({ resumeOn: input.resumeOn, locale })
    };
    const line = (key: string) => interpolate(readCopy(locale, key), replacements);
    const variant =
        input.rewardKind === 'COURTESY_MONTH'
            ? 'applied'
            : input.rewardKind === 'TRIAL_EXTENSION'
              ? 'trial'
              : 'banked';
    const detail =
        variant === 'applied'
            ? input.resumeOn === null
                ? []
                : [line('appliedResume')]
            : variant === 'trial'
              ? [line('trialDetail')]
              : [line('bankedDetail')];
    const intro =
        variant === 'applied'
            ? line(input.months === 1 ? 'appliedIntroOne' : 'appliedIntroOther')
            : line(`${variant}Intro`);
    const heading = line(`${variant}Heading`);
    return {
        subject: line(`${variant}Subject`),
        preview: heading,
        heading,
        paragraphs: [intro, ...detail, line('closing')],
        cta: line('cta')
    };
};
