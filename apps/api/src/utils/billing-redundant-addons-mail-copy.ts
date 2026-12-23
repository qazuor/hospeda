import { type Locale, trans } from '@repo/i18n';
import type {
    RedundantAddonsMailCopy,
    RedundantAddonsMailCopyInput,
    RedundantAddonsMailCopyResolver
} from '@repo/notifications';

function readCopy(locale: Locale, key: string): string {
    const value = trans[locale][key];
    if (typeof value !== 'string') throw new Error(`Missing notification copy key: ${key}`);
    return value;
}

function interpolate(value: string, replacements: Readonly<Record<string, string>>): string {
    return value.replace(/\{\{(product|listing|reason)\}\}/g, (placeholder, name: string) => {
        const replacement = replacements[name];
        return replacement === undefined ? placeholder : replacement;
    });
}

/** The catalog name of the add-on in the mail's locale, or the stored name when there is none. */
function resolveProduct(input: {
    readonly locale: Locale;
    readonly addonSlug: string;
    readonly addonName: string;
}): string {
    const catalogName = trans[input.locale][`billing.addon.${input.addonSlug}.name`];
    return typeof catalogName === 'string' && catalogName.length > 0
        ? catalogName
        : input.addonName;
}

/**
 * Resolves the redundant add-ons mail (HOS-3205): the owner's packs that stopped helping them
 * after a plan upgrade or a rubro change, one line per pack with its reason.
 *
 * @param input - Locale and the packs with their reason and listing name
 * @returns The localized subject, preview, heading, intro, item lines, closing and call to action
 */
export const resolveRedundantAddonsMailCopy: RedundantAddonsMailCopyResolver = (
    input: RedundantAddonsMailCopyInput
): RedundantAddonsMailCopy => {
    const line = (key: string, replacements: Readonly<Record<string, string>> = {}) =>
        interpolate(readCopy(input.locale, `notifications.redundantAddons.${key}`), replacements);
    const heading = line('heading');
    return {
        subject: line('subject'),
        preview: heading,
        heading,
        intro: line('intro'),
        items: input.items.map((item) =>
            line(item.listingName === null ? 'itemWithoutListing' : 'itemOnListing', {
                product: resolveProduct({ locale: input.locale, ...item }),
                listing: item.listingName ?? '',
                reason: line(
                    item.reason === 'PLAN_COVERS' ? 'reasonPlanCovers' : 'reasonRubroUnused'
                )
            })
        ),
        closing: line('closing'),
        cta: line('cta')
    };
};
