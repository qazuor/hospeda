/**
 * @file unit-plan-prompt.ts
 * @description The block that asks the owner of a complex or hotel to choose a plan in Mi
 * Suscripción, while their trial runs or once it ended (HOS-55, US-15).
 */

import { TrialStatusEnum, type TrialSummaryResponse } from '@repo/schemas';
import { getLocalDateString } from '@repo/utils';
import { formatUnitCounts } from '@/lib/billing/unit-fit';
import type { UnitUsage } from '@/lib/billing/unit-usage';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';

const ROOT = 'account.subscription.mine.planChange.units.prompt';
const DAY_MS = 86_400_000;

/** The texts of the block. */
export interface UnitPlanPromptView {
    readonly title: string;
    readonly body: string;
}

/** Calendar days in Argentina from now to the end; the owner reads "tomorrow", not "26 hours". */
function daysUntil({ endsAt, now }: { readonly endsAt: Date; readonly now: Date }): number {
    const day = (instant: Date): number => Date.parse(getLocalDateString({ instant }));
    return Math.round((day(endsAt) - day(now)) / DAY_MS);
}

/**
 * Builds the block.
 *
 * @param input.usage - What the owner has. `null` when it could not be read
 * @param input.trial - The accommodation trial of the owner
 * @param input.now - Current instant
 * @param input.locale - Page locale
 * @returns The texts, or `null` without units, or without a trial to speak of: whoever never used
 *   it does not need a plan to publish
 */
export function buildUnitPlanPrompt({
    usage,
    trial,
    now,
    locale
}: {
    readonly usage: UnitUsage | null;
    readonly trial: TrialSummaryResponse | undefined;
    readonly now: Date;
    readonly locale: SupportedLocale;
}): UnitPlanPromptView | null {
    const [first] = usage?.listings ?? [];
    if (!usage || !first || !trial || !('endsAt' in trial) || !trial.endsAt) return null;
    const { t, tPlural } = createTranslations(locale);
    const endsAt = new Date(trial.endsAt);
    // The status is written by a job: an end that already passed is an ended trial.
    const isRunning = trial.status === TrialStatusEnum.TRIAL_ACTIVE && endsAt > now;
    const days = daysUntil({ endsAt, now });
    const when = isRunning
        ? days === 0
            ? t(`${ROOT}.endsToday`)
            : tPlural(`${ROOT}.endsIn`, days, { count: days })
        : t(`${ROOT}.ended`);
    const consequence = isRunning
        ? usage.listings.every(({ isPublished }) => isPublished)
            ? 'hides'
            : 'notShown'
        : 'hidden';
    const count = usage.listings.length;
    return {
        title:
            count === 1
                ? t(`${ROOT}.titleOne`, undefined, { name: first.name })
                : t(`${ROOT}.titleMany`),
        body: [
            t(`${ROOT}.loaded`, undefined, {
                units: formatUnitCounts({
                    counts: usage.families.flatMap((entry) => entry.counts),
                    locale
                })
            }),
            when,
            tPlural(`${ROOT}.${consequence}`, count)
        ].join(' ')
    };
}
