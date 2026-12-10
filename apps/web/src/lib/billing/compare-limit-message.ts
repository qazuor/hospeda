/**
 * @file compare-limit-message.ts
 * @description One builder for the «you hit your comparison limit» message
 * (HOS-2961), shared by every surface that can hit it: the card button, the
 * card select overlay, the matrix error panel and the listing header button.
 * The message names the bigger catalog plan (and how much it compares) and
 * carries a «Ver planes» action, so the viewer learns what lifts the limit.
 * Nothing is hard-coded: the plan name and capacity come from the catalog
 * (`ComparePlanFacts.upgrades`), and the unlimited sentinel is said in words.
 *
 * Client-safe: it imports only `compare-upgrade`, never the catalog reader.
 */

import type { PluralTranslationFn, TranslationFn } from '@/lib/i18n';
import { type CompareCapacity, type CompareUpgrade, pickCompareUpgrade } from './compare-upgrade';

/** The «Con {plan} comparás hasta {n}» sentence for one catalog upgrade. */
export function compareUpgradeHint({
    t,
    tPlural,
    upgrade
}: {
    readonly t: TranslationFn;
    readonly tPlural: PluralTranslationFn;
    readonly upgrade: CompareUpgrade;
}): string {
    return upgrade.capacity === 'unlimited'
        ? t('accommodations.comparison.gate.upgradeHintUnlimited', undefined, {
              plan: upgrade.name
          })
        : tPlural('accommodations.comparison.gate.upgradeHint', upgrade.capacity, {
              plan: upgrade.name
          });
}

/** What a surface shows when the viewer is at their comparison cap. */
export interface CompareLimitMessage {
    /** The plain limit sentence, plus the upgrade sentence when a bigger plan exists. */
    readonly message: string;
    /** The bigger plan being advertised, when the catalog has one. */
    readonly upgrade?: CompareUpgrade;
    /** «Ver planes» link, present only together with `upgrade`. */
    readonly action?: { readonly label: string; readonly href: string };
}

/**
 * Build the limit message for a viewer capped at `maxItems`.
 *
 * @param input.t - Translator.
 * @param input.tPlural - Plural translator.
 * @param input.maxItems - The viewer's own cap (entitlement limit). Below 1 it is unknown
 *   (entitlements loading or failed): the generic limit message, no upgrade.
 * @param input.upgrades - Catalog plans that compare more (`ComparePlanFacts.upgrades`).
 * @param input.pricingHref - Locale-aware tourist plans page.
 * @returns The message; without `upgrade`/`action` when no plan compares more
 *   (already on the top plan, or the catalog could not be read).
 */
export function buildCompareLimitMessage({
    t,
    tPlural,
    maxItems,
    upgrades,
    pricingHref
}: {
    readonly t: TranslationFn;
    readonly tPlural: PluralTranslationFn;
    readonly maxItems: number;
    readonly upgrades: readonly CompareUpgrade[] | undefined;
    readonly pricingHref: string;
}): CompareLimitMessage {
    // `useMyEntitlements.limit()` answers 0 while loading or after a failed read: an
    // unknown cap. Never say «hasta 0» nor advertise a plan against it.
    if (!Number.isFinite(maxItems) || maxItems < 1) {
        return {
            message: `${t('accommodations.comparison.limit.title', 'Llegaste al máximo')}. ${t(
                'accommodations.comparison.limit.hint',
                'Quitá uno para agregar otro.'
            )}`
        };
    }
    const base = tPlural('accommodations.comparison.limit.message', maxItems, { max: maxItems });
    const current: CompareCapacity = maxItems;
    const upgrade = pickCompareUpgrade({ upgrades, current });
    if (!upgrade) return { message: base };
    return {
        message: `${base} ${compareUpgradeHint({ t, tPlural, upgrade })}`,
        upgrade,
        action: {
            label: t('accommodations.comparison.gate.upsellCta', 'Ver planes'),
            href: pricingHref
        }
    };
}
