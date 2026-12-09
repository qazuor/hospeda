import { trans } from '@repo/i18n';
import { buildNewsletterScheduleOptOutPageUrl } from '@repo/utils';
import { generateScheduleOptOutToken } from '../newsletter-token.helpers.js';

function scheduleOptOutLabel({
    locale,
    publicName
}: {
    readonly locale: string;
    readonly publicName: string;
}) {
    const lang = locale === 'en' || locale === 'pt' ? locale : 'es';
    return (trans[lang]['newsletter.scheduleOptOut.footer'] ?? publicName).replace(
        '{name}',
        () => publicName
    );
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
