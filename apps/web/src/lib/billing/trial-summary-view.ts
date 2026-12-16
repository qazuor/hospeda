/** Resolve a trial summary into the presentation states used by Mi Suscripción. */
import { TrialStatusEnum, type TrialSummaryResponse } from '@repo/schemas';

type SummaryWithTrial = Extract<TrialSummaryResponse, { totalDays: number }>;

/** Data needed to render a current trial summary. */
export interface RunningTrialSummaryView {
    readonly kind: 'running';
    readonly canChoosePlan: boolean;
    readonly totalDays: number;
    readonly origins: SummaryWithTrial['origins'];
    readonly startedAt: string | null;
    readonly endsAt: string | null;
}

/** Display state for one trial summary response. */
export type TrialSummaryView =
    | { readonly kind: 'hidden' }
    | RunningTrialSummaryView
    | { readonly kind: 'ended_converted'; readonly canChoosePlan: false }
    | {
          readonly kind: 'ended_converted_without_plan';
          readonly canChoosePlan: true;
          readonly endsAt: string | null;
      }
    | {
          readonly kind: 'ended_expired';
          readonly canChoosePlan: true;
          readonly endsAt: string | null;
      };

type ViewResolver = (params: {
    readonly summary: SummaryWithTrial;
    readonly hasLiveSubscription: boolean;
}) => TrialSummaryView;

const VIEW_BY_STATUS: Record<TrialStatusEnum, ViewResolver> = {
    [TrialStatusEnum.TRIAL_ACTIVE]: ({ summary, hasLiveSubscription }) => ({
        kind: 'running',
        canChoosePlan: !hasLiveSubscription,
        totalDays: summary.totalDays,
        origins: summary.origins,
        startedAt: summary.startedAt,
        endsAt: summary.endsAt
    }),
    [TrialStatusEnum.TRIAL_CONVERTED]: ({ summary, hasLiveSubscription }) =>
        hasLiveSubscription
            ? { kind: 'ended_converted', canChoosePlan: false }
            : { kind: 'ended_converted_without_plan', canChoosePlan: true, endsAt: summary.endsAt },
    // HOS-3022: an expired trial with a live title behind it (subscription or
    // permanent grant) has nothing left to say; "choose a plan to publish again" would be false.
    [TrialStatusEnum.TRIAL_EXPIRED]: ({ summary, hasLiveSubscription }) =>
        hasLiveSubscription
            ? { kind: 'hidden' }
            : { kind: 'ended_expired', canChoosePlan: true, endsAt: summary.endsAt }
};

/**
 * Resolve a trial response without consulting time, formatting dates, or copy.
 *
 * @param params.summary - The response already resolved by the billing core.
 * @param params.hasLiveSubscription - Whether the account holds a live title (subscription or
 *   permanent grant) in this vertical. A converted trial only claims "you have your plan" when this is true (HOS-1772).
 * @returns The view state for this vertical's summary.
 */
export function resolveTrialSummaryView({
    summary,
    hasLiveSubscription
}: {
    readonly summary: TrialSummaryResponse;
    readonly hasLiveSubscription: boolean;
}): TrialSummaryView {
    if (!('totalDays' in summary) || summary.totalDays <= 0) return { kind: 'hidden' };
    return VIEW_BY_STATUS[summary.status]({ summary, hasLiveSubscription });
}
