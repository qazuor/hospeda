/**
 * @file whatsapp-usage-breakdown.ts
 * @description Pure wording of the WhatsApp usage panel's per-term breakdown
 * (HOS-2783 spec 6.8): which title, which period line, the "Te quedan N: ..."
 * sentence and which warning. No React, no I/O: the component renders the result.
 */

import { toBcp47Locale } from '@repo/i18n/web';
import { VerticalEnum, type WhatsAppQuotaTerm, type WhatsAppUsage } from '@repo/schemas';
import { formatDate } from './format-utils';
import type { SupportedLocale } from './i18n';

/** Share of the limit from which the panel warns the owner. Unchanged by HOS-2783. */
export const NEAR_LIMIT_RATIO = 0.8;

/** The panel's verticals that can run a trial with the assistant. */
export type WhatsAppTrialVertical =
    | VerticalEnum.ACCOMMODATION
    | VerticalEnum.VENUE
    | VerticalEnum.EXPERIENCE;

/** Translation function as the web i18n gives it. */
export type Translate = (
    key: string,
    fallback?: string,
    params?: Readonly<Record<string, string | number>>
) => string;

/** What {@link describeWhatsAppUsage} decided to render. */
export interface WhatsAppUsageView {
    /** Heading over the usage; `null` for a monthly quota (today's panel has none). */
    readonly title: string | null;
    /** The `n of limit` line. */
    readonly countLine: string;
    /** "Te quedan N: ..." or `null` when there is nothing to break down. */
    readonly breakdown: string | null;
    /** Warning shown under the line, if any. */
    readonly warning: string | null;
    /**
     * For a warning, the vertical whose plans to link; otherwise `null`. Set when moving
     * up a plan can raise the cap: during a trial, and when the monthly access comes only
     * from add-ons (the plan does not include the assistant).
     */
    readonly plansVertical: WhatsAppTrialVertical | null;
    /**
     * For a warning over a monthly quota, `true` to link the extra-interactions pack
     * (HOS-3253 add-on B), which raises the monthly cap whether the access comes from a
     * plan or from the enabler add-on. `false` otherwise, including a trial alone.
     */
    readonly offerExtraPack: boolean;
}

const TRIAL_VERTICALS: readonly WhatsAppTrialVertical[] = [
    VerticalEnum.ACCOMMODATION,
    VerticalEnum.VENUE,
    VerticalEnum.EXPERIENCE
];

/** The vertical of a trial term, read from its `'trial:<vertical>'` id. */
function trialVerticalOf(term: WhatsAppQuotaTerm): WhatsAppTrialVertical | null {
    const vertical = term.id.startsWith('trial:') ? term.id.slice('trial:'.length) : '';
    return (TRIAL_VERTICALS as readonly string[]).includes(vertical)
        ? (vertical as WhatsAppTrialVertical)
        : null;
}

/**
 * The period's last day, as the owner reads it: the window end is EXCLUSIVE,
 * so the day shown is the one of the instant just before it, in Argentina.
 */
export function formatPeriodEnd(input: {
    readonly endsAt: string;
    readonly locale: SupportedLocale;
}): string {
    const lastInstant = new Date(new Date(input.endsAt).getTime() - 1);
    return formatDate({
        date: lastInstant,
        locale: input.locale,
        options: {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            timeZone: 'America/Argentina/Buenos_Aires'
        }
    });
}

function partOf(input: {
    readonly term: WhatsAppQuotaTerm;
    readonly n: number;
    readonly t: Translate;
    readonly list: Intl.ListFormat;
}): string {
    const { term, n, t, list } = input;
    const base = 'account.aiAssistants.whatsapp.usage';
    const vertical = trialVerticalOf(term);
    if (term.kind === 'trial' && vertical) {
        return t(`${base}.partTrial`, '{{n}} de la prueba de {{vertical}}', {
            n,
            vertical: t(`account.subscription.mine.vertical.${vertical}`, vertical)
        });
    }
    const names = term.sources
        .map((source) => source.name)
        .filter((name): name is string => typeof name === 'string' && name.length > 0);
    if (term.sources.length > 1 && names.length > 0) {
        return t(`${base}.partManySources`, '{{n}} de tus planes ({{names}})', {
            n,
            names: list.format(names)
        });
    }
    const [single] = names;
    if (term.sources.length === 1 && single) {
        return t(`${base}.partSingleSource`, '{{n}} de {{name}}', { n, name: single });
    }
    return t(`${base}.partUnnamed`, '{{n}} de un beneficio', { n });
}

/**
 * Decides the panel's wording for one usage payload.
 *
 * A monthly quota from a single source (and a `null` period, which only comes
 * without access) reads exactly as today's panel: "n de limit interacciones
 * este mes" and the monthly warnings, no breakdown (AC-29). `remaining`,
 * `period` and `terms` are required by the contract (HOS-2783 Q2), so there is
 * no wording for a payload without them.
 *
 * @param input - The usage, the locale and the translator.
 * @returns What to render.
 */
export function describeWhatsAppUsage(input: {
    readonly usage: WhatsAppUsage;
    readonly locale: SupportedLocale;
    readonly t: Translate;
}): WhatsAppUsageView {
    const { usage, locale, t } = input;
    const base = 'account.aiAssistants.whatsapp.usage';
    const { count, limit } = usage;

    if (limit === 'unlimited' || usage.remaining === 'unlimited') {
        return {
            title: null,
            countLine: t(`${base}.unlimited`, 'Interacciones ilimitadas'),
            breakdown: null,
            warning: null,
            plansVertical: null,
            offerExtraPack: false
        };
    }

    const { remaining, terms } = usage;
    const used = limit - Math.max(0, remaining);
    const limitReached = limit > 0 && remaining <= 0;
    const nearLimit = !limitReached && limit > 0 && used / limit >= NEAR_LIMIT_RATIO;
    const kind = usage.period?.kind ?? 'calendar_month';

    const countLine =
        kind === 'calendar_month' || !usage.period
            ? t(`${base}.count`, '{{count}} de {{limit}} interacciones este mes', {
                  count,
                  limit
              })
            : t(`${base}.countUntil`, '{{count}} de {{limit}} interacciones hasta el {{date}}', {
                  count,
                  limit,
                  date: formatPeriodEnd({ endsAt: usage.period.endsAt, locale })
              });

    const showBreakdown = terms.length > 1 || terms[0]?.kind === 'trial';
    const list = new Intl.ListFormat(toBcp47Locale(locale), { type: 'conjunction' });
    const parts = terms.flatMap((term) =>
        typeof term.remaining === 'number' && term.remaining > 0
            ? [partOf({ term, n: term.remaining, t, list })]
            : []
    );
    const breakdown =
        showBreakdown && parts.length > 0
            ? t(`${base}.remainingBreakdown`, 'Te quedan {{remaining}}: {{parts}}', {
                  remaining,
                  parts: list.format(parts)
              })
            : null;

    const firstTrial = terms.find((term) => term.kind === 'trial');
    const monthlyTerm = terms.find((term) => term.kind === 'monthly');
    const suffix = kind === 'trial_period' ? 'Trial' : kind === 'mixed' ? 'Mixed' : '';
    const warning = limitReached
        ? t(`${base}.limitReached${suffix}`, 'Llegaste al límite de interacciones de este mes.')
        : nearLimit
          ? t(`${base}.nearLimit${suffix}`, 'Ya usaste el 80% de tus interacciones de este mes.')
          : null;

    return {
        title:
            kind === 'trial_period'
                ? t(`${base}.titleTrial`, 'Uso de tu prueba')
                : kind === 'mixed'
                  ? t(`${base}.titleMixed`, 'Tu uso de WhatsApp')
                  : null,
        countLine,
        breakdown,
        warning,
        plansVertical:
            warning === null
                ? null
                : kind === 'trial_period' && firstTrial
                  ? trialVerticalOf(firstTrial)
                  : addonOnlyVerticalOf(monthlyTerm),
        offerExtraPack: warning !== null && monthlyTerm !== undefined
    };
}

/**
 * The vertical whose plans to offer when the monthly access comes only from add-ons: the
 * plan does not include the assistant, so a plan that does can raise the cap. `null` when
 * any source is a plan, a courtesy or a permanent grant: those already carry the
 * assistant from a plan, and today no higher plan grants more (only Premium includes it).
 */
function addonOnlyVerticalOf(term: WhatsAppQuotaTerm | undefined): WhatsAppTrialVertical | null {
    if (!term || term.sources.length === 0) return null;
    if (!term.sources.every((source) => source.sourceKind === 'ADDON')) return null;
    const vertical = term.sources[0]?.vertical;
    return (TRIAL_VERTICALS as readonly string[]).includes(vertical ?? '')
        ? (vertical as WhatsAppTrialVertical)
        : null;
}
