import { buildNewsletterScheduleOptOutPageUrl } from '@repo/utils';
import { generateScheduleOptOutToken } from '../newsletter-token.helpers.js';

/**
 * Footer copy per locale. Kept here instead of reading `@repo/i18n` at runtime:
 * service-core is loaded by plain Node (e2e fixtures, scripts), where importing the
 * i18n locale JSON without an import attribute throws. Mirrors
 * `newsletter.scheduleOptOut.footer` in the locale files.
 */
const SCHEDULE_OPTOUT_FOOTER = {
    es: 'No recibir más «{name}»',
    en: 'Stop receiving “{name}”',
    pt: 'Parar de receber “{name}”'
} as const;

function scheduleOptOutLabel({
    locale,
    publicName
}: {
    readonly locale: string;
    readonly publicName: string;
}) {
    const lang = locale === 'en' || locale === 'pt' ? locale : 'es';
    return SCHEDULE_OPTOUT_FOOTER[lang].replace('{name}', () => publicName);
}

/** Render the real footer label with an inert destination for test sends. */
export function buildScheduleOptOutPreviewLink(input: {
    readonly locale: string;
    readonly publicName: string;
}) {
    return { url: '#', label: scheduleOptOutLabel(input) };
}

/** Construct the footer link only when a template and a real subscriber are known. */
export function buildScheduleOptOutLink(input: {
    readonly siteUrl: string;
    readonly locale: string;
    readonly subscriberId?: string;
    readonly scheduleId?: string | null;
    readonly publicName?: string;
    readonly secret?: string;
}): { readonly url: string; readonly label: string } | undefined {
    const { subscriberId, scheduleId, publicName, secret, siteUrl } = input;
    if (!subscriberId || !scheduleId || !publicName || !secret) return undefined;
    const locale = input.locale === 'en' || input.locale === 'pt' ? input.locale : 'es';
    const token = generateScheduleOptOutToken({
        subscriberId,
        scheduleId,
        channel: 'email',
        secret
    });
    return {
        url: buildNewsletterScheduleOptOutPageUrl({ siteUrl, locale, token }),
        label: scheduleOptOutLabel({ locale, publicName })
    };
}
