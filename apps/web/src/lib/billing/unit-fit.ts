/**
 * @file unit-fit.ts
 * @description The words that tell an owner whether a plan is enough for the units they loaded
 * (HOS-55, AC-14.2). The caps come from the plan catalog and the comparison from `fitForPlan`.
 *
 * It only speaks of units: which common listings stay published after a change is told by the
 * preview of the change.
 */

import { LimitKeyEnum } from '@repo/schemas';
import { fitForPlan, type PlanUsage } from '@repo/utils';
import type { UnitCount, UnitFamily, UnitFamilyUsage, UnitUsage } from '@/lib/billing/unit-usage';
import {
    createTranslations,
    type SupportedLocale,
    type TranslationFn,
    toRegionalLocaleTag
} from '@/lib/i18n';

const ROOT = 'account.subscription.mine.planChange.units';

/** What each family counts in {@link fitForPlan}. */
const USAGE_KEY: Record<UnitFamily, keyof PlanUsage> = {
    COMPLEX: 'complexUnits',
    HOTEL: 'hotelRooms'
};

/** What a plan card says about the owner's units. */
export interface UnitFitCopy {
    readonly fits: boolean;
    /** "Alcanza para tus 6 cabañas" or "No alcanza: cargaste 6 cabañas". */
    readonly label: string;
    /** What happens with the units if they choose it anyway. Empty when it fits. */
    readonly details: readonly string[];
}

/** The word for some units, with no number. */
function unitWord({ noun, count, t }: UnitCount & { readonly t: TranslationFn }): string {
    return t(`accommodation-units.unit_noun.${noun}.${count === 1 ? 'singular' : 'plural'}`);
}

/**
 * "6 cabañas", or "6 cabañas y 12 habitaciones" with more than one word.
 *
 * @param input.counts - The units, by the word the owner uses
 * @param input.locale - Page locale
 */
export function formatUnitCounts({
    counts,
    locale
}: {
    readonly counts: readonly UnitCount[];
    readonly locale: SupportedLocale;
}): string {
    const { t } = createTranslations(locale);
    return new Intl.ListFormat(toRegionalLocaleTag({ locale }), { type: 'conjunction' }).format(
        counts.map((entry) => `${entry.count} ${unitWord({ ...entry, t })}`)
    );
}

/**
 * Says whether a plan is enough for what the owner loaded.
 *
 * @param input.usage - What the owner has. `null` when it could not be read
 * @param input.limits - The limits of the plan, as the catalog gives them
 * @param input.locale - Page locale
 * @returns The words, or `null` when there is nothing to say: no units, or the read failed
 */
export function buildUnitFitCopy({
    usage,
    limits,
    locale
}: {
    readonly usage: UnitUsage | null;
    readonly limits: Readonly<Record<string, number>>;
    readonly locale: SupportedLocale;
}): UnitFitCopy | null {
    if (!usage || usage.families.length === 0) return null;
    const { t, tPlural } = createTranslations(locale);
    const loadedIn = (family: UnitFamily): number =>
        usage.families.find((entry) => entry.family === family)?.loaded ?? 0;
    const { fit, stays, stored } = fitForPlan({
        usage: { singles: 0, complexUnits: loadedIn('COMPLEX'), hotelRooms: loadedIn('HOTEL') },
        planLimits: {
            complexUnits: limits[LimitKeyEnum.MAX_COMPLEX_UNITS],
            hotelRooms: limits[LimitKeyEnum.MAX_HOTEL_ROOMS]
        }
    });
    if (fit === 'FITS') {
        const counts = usage.families.flatMap((entry) => entry.counts);
        const total = counts.reduce((sum, { count }) => sum + count, 0);
        const [first] = counts;
        return {
            fits: true,
            label: tPlural(`${ROOT}.fits`, total, {
                units: formatUnitCounts({ counts, locale }),
                noun: first ? unitWord({ ...first, t }) : ''
            }),
            details: []
        };
    }
    const over = usage.families.filter(({ family }) => stored[USAGE_KEY[family]] > 0);
    const counts = over.flatMap((entry) => entry.counts);
    return {
        fits: false,
        label: t(`${ROOT}.notEnough`, undefined, { units: formatUnitCounts({ counts, locale }) }),
        details: over.map((entry) => {
            const key = USAGE_KEY[entry.family];
            if (stays[key] === 0) return notCoveredText({ entry, locale });
            const detail = storedText({
                entry,
                stays: stays[key],
                stored: stored[key],
                locale
            });
            // With a complex and a hotel, a bare "2" would not say of what.
            return usage.families.length === 1
                ? detail
                : t(`${ROOT}.perKind`, undefined, {
                      units: formatUnitCounts({ counts: entry.counts, locale }),
                      detail
                  });
        })
    };
}

/** The plan covers none of these units. */
function notCoveredText({
    entry,
    locale
}: {
    readonly entry: UnitFamilyUsage;
    readonly locale: SupportedLocale;
}): string {
    const { t, tPlural } = createTranslations(locale);
    const words = entry.counts.map(({ noun }) => unitWord({ noun, count: 2, t }));
    return tPlural(`${ROOT}.notCovered`, entry.listings, {
        units: new Intl.ListFormat(toRegionalLocaleTag({ locale }), { type: 'disjunction' }).format(
            words
        )
    });
}

/**
 * How many stay published and how many are stored. Only units that take part in the cap can be
 * stored: a draft is not. While those fit, it only says how many can be published.
 */
function storedText({
    entry,
    stays,
    stored,
    locale
}: {
    readonly entry: UnitFamilyUsage;
    readonly stays: number;
    readonly stored: number;
    readonly locale: SupportedLocale;
}): string {
    const { t, tPlural } = createTranslations(locale);
    if (entry.underCap <= stays) return t(`${ROOT}.upTo`, undefined, { count: stays });
    const hasDrafts = entry.underCap < entry.loaded;
    const isFeminine = entry.counts.every(
        ({ noun }) => t(`accommodation-units.unit_noun.${noun}.gender`) === 'feminine'
    );
    const agreement = `${ROOT}.${isFeminine ? 'feminine' : 'masculine'}`;
    return [
        tPlural(`${agreement}.stays`, stays, { count: stays }),
        // "The other 3" would count the drafts too.
        hasDrafts
            ? tPlural(`${agreement}.alsoStored`, entry.underCap - stays, {
                  count: entry.underCap - stays
              })
            : tPlural(`${agreement}.stored`, stored, { count: stored })
    ].join(' ');
}
