/**
 * The «plan» KPI of the account dashboards (HOS-2473, HOS-2664): the current
 * plan plus ONE next-step line, read from the real `/user/stats` payload and the
 * real trial summaries. Shared by the general dashboard and the host dashboard so
 * both cards say the same thing from the same code.
 *
 * @module components/account/dashboard/plan-stat
 */

import type { TrialSummaryResponse, UserStatsResponse } from '@repo/schemas';
import { StatusPill, type StatValue } from '@/components/account/ui';
import { resolveDashboardNextStep } from '@/lib/account/dashboard-next-step';
import {
    resolveSubscriptionStatText,
    resolveSubscriptionStatusText
} from '@/lib/account/general-dashboard';
import { resolveHostPlanDateStep } from '@/lib/account/host-plan-step';
import { billingSubscriptionApi, publishApi } from '@/lib/api/endpoints-protected';
import { readAgreementTitles } from '@/lib/billing/agreement-titles';
import { resolveMySubscriptionVerticalLabelKey } from '@/lib/billing/my-subscription-summary';
import { getPlanName } from '@/lib/billing/plan-name';
import type { createT, SupportedLocale } from '@/lib/i18n';
import { formatNoticeInstant } from '@/lib/listing/listing-notices';
import styles from './plan-stat.module.css';

/** A trial read that takes longer than this is left out (the card keeps the free label). */
const TRIAL_READ_TIMEOUT_MS = 3000;

/** Reads every vertical's trial; a failure or timeout leaves that vertical out. Never rejects. */
export async function readTrialSummaries(): Promise<readonly TrialSummaryResponse[]> {
    const reads = await Promise.all(
        (['accommodation', 'venue', 'experience'] as const).map(async (vertical) => {
            try {
                const result = await Promise.race([
                    publishApi.trialSummary({ vertical }),
                    new Promise<null>((resolve) => {
                        setTimeout(() => resolve(null), TRIAL_READ_TIMEOUT_MS);
                    })
                ]);
                return result?.ok ? [result.data] : [];
            } catch {
                return [];
            }
        })
    );
    return reads.flat();
}

/** What {@link resolvePlanStat} returns: the card value and whether the link says «all». */
export interface PlanStat {
    readonly stat: StatValue;
    /** True when the account holds several subscriptions. */
    readonly viewAll: boolean;
}

/**
 * Builds the plan card's value from the stats read.
 *
 * @param input.stats - The `/user/stats` payload.
 * @param input.planNames - Catalog plan names by slug (read on the server).
 * @param input.locale - Active locale.
 * @param input.t - Translator for `locale`.
 * @returns The value (plan, one next-step line, detail) and the link flavour, or `null`
 * when the agreements could not be read and nothing else says what the account holds: the
 * card must then show its error state, never «free».
 */
export async function resolvePlanStat({
    stats,
    planNames,
    locale,
    t,
    showSubscriptionDates = false
}: {
    readonly stats: UserStatsResponse;
    readonly planNames: Readonly<Record<string, string>>;
    readonly locale: SupportedLocale;
    readonly t: ReturnType<typeof createT>;
    readonly showSubscriptionDates?: boolean;
}): Promise<PlanStat | null> {
    let subscriptionDateStep: string | null = null;
    try {
        // Stats count subscriptions, not grants or agreements; zero is not a reason to skip
        // these reads.
        const [mine, agreements] = await Promise.all([
            billingSubscriptionApi.listMine({}).catch(() => null),
            readAgreementTitles()
        ]);
        const subscriptions = mine?.ok ? mine.data.subscriptions : [];
        const grants = mine?.ok ? (mine.data.permanentGrants ?? []) : [];
        // The server tells a declined signup here, never as a `subscriptions` row.
        const declined = mine?.ok ? (mine.data.declinedSignups ?? []) : [];
        const agreed = agreements ?? [];
        const statsNamesNoPlan =
            stats.plan === null &&
            stats.activeSubscriptionsCount === 0 &&
            !stats.subscriptions?.length;
        const unreadAndNoStatsPlan = agreements === null && statsNamesNoPlan;
        if (unreadAndNoStatsPlan && grants.length === 0 && declined.length === 0) return null;
        if (showSubscriptionDates) {
            subscriptionDateStep = resolveHostPlanDateStep({
                rows: [...subscriptions, ...agreed],
                locale,
                now: Date.now()
            });
        }
        // Unread agreements and only a decline: list it here, the stats fallback would say «free».
        if (grants.length > 0 || agreed.length > 0 || (unreadAndNoStatsPlan && declined.length)) {
            // As the stats read does: a plan-change checkout is not a second subscription.
            const held = [
                ...subscriptions.filter(
                    (row) => row.status !== 'PENDING_AUTHORIZATION' || !row.predecessorId
                ),
                ...declined.map(({ subscriptionId, vertical, plan }) => ({
                    id: subscriptionId,
                    vertical,
                    plan,
                    status: 'CHARGE_DECLINED' as const
                }))
            ].map((row) => ({
                ...row,
                state: resolveSubscriptionStatusText({ status: row.status, t })
            }));
            const action = held.map((row) => row.state.action).find((text) => text !== null);
            return {
                viewAll: grants.length + held.length + agreed.length > 1,
                stat: {
                    value: (
                        <>
                            {held.map(({ id, plan, vertical, state }) => (
                                <span
                                    key={id}
                                    className={styles.planRow}
                                >
                                    {t(resolveMySubscriptionVerticalLabelKey({ vertical }))} ·{' '}
                                    {getPlanName({ plan, t })} · {state.status}
                                </span>
                            ))}
                            {action ? <span className={styles.planRow}>{action}</span> : null}
                            {grants.map(({ vertical, plan }) => (
                                <span
                                    key={vertical}
                                    className={styles.planRow}
                                >
                                    {t(resolveMySubscriptionVerticalLabelKey({ vertical }))} ·{' '}
                                    {getPlanName({ plan, t })}{' '}
                                    <StatusPill tone="success">
                                        {t('account.subscription.mine.granted')}
                                    </StatusPill>
                                </span>
                            ))}
                            {agreed.map(({ vertical, planName, status }) => (
                                <span
                                    key={`agreement-${vertical}`}
                                    className={styles.planRow}
                                >
                                    {t(resolveMySubscriptionVerticalLabelKey({ vertical }))} ·{' '}
                                    {planName}{' '}
                                    <StatusPill tone="success">
                                        {t('billing.agreements.summary.title')}
                                    </StatusPill>
                                    {status === 'ACTIVE' ? null : (
                                        <>
                                            {' '}
                                            <StatusPill tone="warning">
                                                {t(`account.subscription.mine.status.${status}`)}
                                            </StatusPill>
                                        </>
                                    )}
                                </span>
                            ))}
                        </>
                    ),
                    nextStep: subscriptionDateStep ?? undefined
                }
            };
        }
    } catch {
        // A failed billing read leaves the existing stats and trial fallback intact.
    }
    const needsTrial =
        stats.plan === null &&
        stats.activeSubscriptionsCount < 2 &&
        (stats.subscriptions?.length ?? 0) < 2;
    const trialSummaries = needsTrial ? await readTrialSummaries() : [];
    const text = resolveSubscriptionStatText({
        stats,
        planNames,
        trialSummaries,
        t,
        formatDate: (iso) => formatNoticeInstant({ iso, locale })
    });
    // Several subscriptions: one line each (the single next-step line would cut them short).
    const listsRows = text.rows.length > 0 && !subscriptionDateStep;
    return {
        viewAll: text.viewAll,
        stat: {
            value: text.value,
            hint: listsRows
                ? [
                      ...text.rows.map((row) => `${row.plan} · ${row.status}`),
                      ...(text.action ? [text.action] : [])
                  ].map((line) => (
                      <span
                          key={line}
                          className={styles.planRow}
                      >
                          {line}
                      </span>
                  ))
                : undefined,
            nextStep: listsRows
                ? undefined
                : (subscriptionDateStep ??
                  resolveDashboardNextStep({
                      kind: 'subscription',
                      locale,
                      text,
                      trialSummaries,
                      now: Date.now()
                  })),
            detail:
                [text.hint, ...text.rows.map((row) => `${row.plan} · ${row.status}`), text.action]
                    .filter(Boolean)
                    .join('; ') || undefined
        }
    };
}
