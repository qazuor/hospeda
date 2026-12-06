/**
 * WhatsApp access gate (HOS-2185 T-046, spec 6.5 steps 3-4, 6.7 and 8, AC-14, AC-15).
 *
 * Decides, for one inbound text of a linked user, whether the assistant answers
 * and which notice (if any) goes out. Separate from the MCP gate
 * (`lib/mcp/ai-assistant-gate.ts`, MCP-only). Order:
 *
 * 1. Pilot allowlist (`HOSPEDA_WHATSAPP_PILOT_USER_IDS`): when set and non-empty,
 *    anyone not listed gets silence. It only NARROWS: a listed user still needs
 *    the entitlement.
 * 2. Entitlement and quota through {@link resolveWhatsAppQuota}.
 * 3. No access: one not-in-plan reply per window, silence after.
 * 4. Unlimited: allowed, no notices.
 * 5. Total remaining 0 (HOS-2783: the sum of every term's balance): one cut-off
 *    per period, silence after. In a trial the cut-off links to the plans.
 * 6. `(limitTotal - remainingTotal + 1) / limitTotal >= 80%`: one warning per
 *    period rides along the answer.
 *
 * "Once per period" (HOS-2783 spec 6.7) means once per QUOTA SET: each quota
 * notice is stored with the period's `key` (the ids and window starts of the
 * terms that formed it, `quota_key` on the outbound row) and is deduplicated on
 * that key inside the period's range. A trial alone keeps its key when it
 * crosses a month or is extended; a new month, another trial or a paid plan
 * arriving changes the key, so the notices go out again for the new balance
 * even when the new period started before the earlier notices (a paid month
 * bought after the trial's cut-off). Failed sends do not count, so a notice
 * that never left is retried. Notices are not interactions: this module never
 * writes an `ai_usage` row, the caller records one only when it completes an
 * answer.
 *
 * A trial past `endsAt` before the expiry cron runs (AC-13) has no trial term.
 * When the person is cut off then, the cut-off carries the trial wording and
 * the plans link (never "until next month"), once per that trial window.
 * Two concurrent messages of the same user can both see "not sent yet" and
 * send the notice twice; the inbound queue is per-message, accepted.
 *
 * The not-in-plan slot is claimed BEFORE the send (atomic, so concurrent
 * messages stay silent while the notice is in flight) and handed back through
 * `release` when the send fails. Trade-off: a crash between claim and send
 * still loses the slot until its window ends; claiming after the send would
 * instead let concurrent messages each send the notice.
 *
 * @module whatsapp/gate/whatsapp-assistant-gate
 */

import {
    type WhatsappOutboundMessageModel,
    whatsappOutboundMessageModel,
    whatsappQuotaConsumptionModel
} from '@repo/db';
import { buildPortalUrl } from '@repo/portal-routes';
import { env } from '../../utils/env';
import { getListingAccessPorts } from '../../utils/listing-access/ports';
import {
    buildMixedQuotaWarningNotice,
    buildNotInPlanNotice,
    buildQuotaCutOffNotice,
    buildQuotaWarningNotice,
    buildTrialQuotaCutOffNotice,
    buildTrialQuotaWarningNotice
} from '../copy';
import { PANEL_PATH } from '../linking/linking-port';
import { createReplyWindow, type ReleasableReplyWindowPort } from '../linking/reply-window';
import {
    resolveWhatsAppQuota,
    type WhatsAppQuota,
    type WhatsAppQuotaDeps
} from './whatsapp-quota-resolver';
import type {
    WhatsAppQuotaPeriod,
    WhatsAppQuotaTerm,
    WhatsAppVertical
} from './whatsapp-quota-terms';

/** One not-in-plan reply per user per 24 hours (same cadence as the unlinked notice). */
export const NOT_IN_PLAN_NOTICE_WINDOW_MS = 24 * 60 * 60_000;

/** Share of the total limit, in percent, at which the warning goes out. */
export const QUOTA_WARNING_PERCENT = 80;

/** Kind of a notice the gate asks the caller to send (an outbound `kind`). */
export type WhatsAppGateNoticeKind = 'not_in_plan' | 'quota_warning_80' | 'quota_cut_off';

/** A notice to send, already rendered. */
export interface WhatsAppGateNotice {
    readonly kind: WhatsAppGateNoticeKind;
    readonly text: string;
    /**
     * The quota-set identity a quota notice is sent for; the caller stores it
     * on the outbound row (`quota_key`). Absent on the not-in-plan notice.
     */
    readonly quotaKey?: string;
}

/** Why the gate stays silent. */
export type WhatsAppGateSilentReason = 'not_in_pilot' | 'not_in_plan_repeat' | 'limit_repeat';

/** Outcome of {@link evaluateWhatsAppGate}. */
export type WhatsAppGateResult =
    | {
          readonly decision: 'allow';
          /**
           * The quota terms the gate saw (HOS-2783 spec 6.6), in consumption
           * order. The caller hands them to the attribution after answering.
           */
          readonly terms: readonly WhatsAppQuotaTerm[];
      }
    | {
          readonly decision: 'allow_with_warning';
          readonly notice: WhatsAppGateNotice;
          /** @see the `allow` variant. */
          readonly terms: readonly WhatsAppQuotaTerm[];
      }
    | {
          readonly decision: 'deny_not_in_plan';
          readonly notice: WhatsAppGateNotice;
          /**
           * Hands the claimed once-per-window slot back. The caller calls it
           * when the notice did not leave, so a failed send does not silence
           * the next 24 hours.
           */
          readonly release: () => Promise<void>;
      }
    | { readonly decision: 'deny_limit'; readonly notice: WhatsAppGateNotice }
    | { readonly decision: 'silent'; readonly reason: WhatsAppGateSilentReason };

/** Ports the gate reads through; injected so tests use fakes. */
export interface WhatsAppGateDeps extends WhatsAppQuotaDeps {
    /** Outbound ledger, read to know whether a monthly notice was already sent. */
    readonly outbound: Pick<WhatsappOutboundMessageModel, 'countByKindInRange'>;
    /** One-reply-per-window gate of the not-in-plan notice. */
    readonly notInPlanWindow: ReleasableReplyWindowPort;
    /** Pilot allowlist; `undefined` or empty means everyone with access passes. */
    readonly pilotUserIds: () => readonly string[] | undefined;
    /**
     * Absolute URL of the plans page of a vertical (accommodation when omitted,
     * the not-in-plan notice; the trial cut-off passes the trial's vertical).
     */
    readonly plansUrl: (input?: { readonly vertical?: WhatsAppVertical }) => string;
    /** Absolute URL of the assistant panel page. */
    readonly panelUrl: () => string;
}

/** Input of {@link evaluateWhatsAppGate}. */
export interface EvaluateWhatsAppGateInput {
    /** The linked user whose message is being gated. */
    readonly userId: string;
    /** Reference instant (selects the Argentina month). */
    readonly now: Date;
    /** Injected ports; the real ones when omitted. */
    readonly deps?: WhatsAppGateDeps;
}

/**
 * Builds the real quota ports (lazily, so importing this module needs no
 * database). Shared by the gate and the panel's usage readout so both count the
 * same interactions through the same ports.
 *
 * @returns The production {@link WhatsAppQuotaDeps}.
 */
export function createDefaultWhatsAppQuotaDeps(): WhatsAppQuotaDeps {
    const ports = getListingAccessPorts();
    return {
        effectiveSet: ports.effectiveSet,
        trials: ports.trials,
        consumption: whatsappQuotaConsumptionModel
    };
}

/**
 * Builds the real ports (lazily, so importing this module needs no database).
 *
 * @returns The production {@link WhatsAppGateDeps}.
 */
export function createDefaultWhatsAppGateDeps(): WhatsAppGateDeps {
    const siteUrl = (): string => env.HOSPEDA_SITE_URL.replace(/\/+$/, '');
    return {
        ...createDefaultWhatsAppQuotaDeps(),
        outbound: whatsappOutboundMessageModel,
        notInPlanWindow: createReplyWindow({
            prefix: 'wa:notinplan',
            windowMs: NOT_IN_PLAN_NOTICE_WINDOW_MS
        }),
        pilotUserIds: () => env.HOSPEDA_WHATSAPP_PILOT_USER_IDS,
        plansUrl: (input) =>
            buildPortalUrl({
                destination: { kind: 'plans', vertical: input?.vertical ?? 'accommodation' },
                siteUrl: siteUrl(),
                locale: 'es'
            }),
        panelUrl: () => `${siteUrl()}${PANEL_PATH}`
    };
}

/** Whether `kind` was already sent to the user for the quota set `key` inside `[from, to)`. */
async function wasSent(input: {
    readonly deps: WhatsAppGateDeps;
    readonly userId: string;
    readonly kind: WhatsAppGateNoticeKind;
    readonly range: Pick<WhatsAppQuotaPeriod, 'from' | 'to' | 'key'>;
}): Promise<boolean> {
    const total = await input.deps.outbound.countByKindInRange({
        userId: input.userId,
        kind: input.kind,
        from: input.range.from,
        to: input.range.to,
        quotaKey: input.range.key
    });
    return total > 0;
}

/**
 * The cut-off notice of a trial past `endsAt` that the cron has not closed yet
 * (AC-13): trial wording, the plans link of that vertical, once per that trial
 * window. `null` when there is no such trial or a live trial term exists.
 */
async function expiredTrialCutOff(input: {
    readonly deps: WhatsAppGateDeps;
    readonly userId: string;
    readonly now: Date;
    readonly quota: WhatsAppQuota;
}): Promise<WhatsAppGateResult | null> {
    const { deps, userId, now, quota } = input;
    const expired = quota.expiredTrials[0];
    if (!expired || quota.terms.some((term) => term.kind === 'trial')) return null;
    const key = `expired:trial:${expired.vertical}@${expired.window.from.toISOString()}`;
    const range = { from: expired.window.from, to: new Date(now.getTime() + 1), key };
    if (await wasSent({ deps, userId, kind: 'quota_cut_off', range })) {
        return { decision: 'silent', reason: 'limit_repeat' };
    }
    return {
        decision: 'deny_limit',
        notice: {
            kind: 'quota_cut_off',
            text: buildTrialQuotaCutOffNotice({
                plansUrl: deps.plansUrl({ vertical: expired.vertical }),
                panelUrl: deps.panelUrl()
            }),
            quotaKey: key
        }
    };
}

/**
 * Decides whether the assistant answers one inbound text and which notice goes
 * out with (or instead of) the answer.
 *
 * @param input - See {@link EvaluateWhatsAppGateInput}
 * @returns The decision; `notice` carries the text the caller must send.
 *
 * @example
 * ```ts
 * const gate = await evaluateWhatsAppGate({ userId, now: new Date() });
 * if (gate.decision === 'silent') return;
 * ```
 */
export async function evaluateWhatsAppGate(
    input: EvaluateWhatsAppGateInput
): Promise<WhatsAppGateResult> {
    const { userId, now } = input;
    const deps = input.deps ?? createDefaultWhatsAppGateDeps();

    const pilot = deps.pilotUserIds();
    if (pilot !== undefined && pilot.length > 0) {
        const listed = pilot.some((id) => id.toLowerCase() === userId.toLowerCase());
        if (!listed) return { decision: 'silent', reason: 'not_in_pilot' };
    }

    const quota = await resolveWhatsAppQuota({ userId, now, deps });

    if (!quota.hasAccess) {
        const { first } = await deps.notInPlanWindow.claim({ subject: userId, now });
        if (!first) return { decision: 'silent', reason: 'not_in_plan_repeat' };
        return {
            decision: 'deny_not_in_plan',
            notice: {
                kind: 'not_in_plan',
                text: buildNotInPlanNotice({ plansUrl: deps.plansUrl() })
            },
            release: () => deps.notInPlanWindow.release({ subject: userId })
        };
    }

    if (quota.limit === 'unlimited' || quota.remaining === 'unlimited' || !quota.period) {
        return { decision: 'allow', terms: quota.terms };
    }

    const { limit, remaining, period } = quota;
    const earliestTrial = quota.terms.find(
        (term) => term.kind === 'trial' && term.limit !== 'unlimited' && term.limit > 0
    );

    if (remaining < 1) {
        const expired = await expiredTrialCutOff({ deps, userId, now, quota });
        if (expired) return expired;
        if (await wasSent({ deps, userId, kind: 'quota_cut_off', range: period })) {
            return { decision: 'silent', reason: 'limit_repeat' };
        }
        return {
            decision: 'deny_limit',
            notice: {
                kind: 'quota_cut_off',
                text: cutOffText({ deps, earliestTrial }),
                quotaKey: period.key
            }
        };
    }

    // Integer math: used / limit >= 80% without float rounding. `used` counts the
    // interaction being answered and is derived from the balances, so an
    // overdrawn term (clamped to 0) never inflates it.
    const used = limit - remaining + 1;
    if (used * 100 >= limit * QUOTA_WARNING_PERCENT) {
        if (!(await wasSent({ deps, userId, kind: 'quota_warning_80', range: period }))) {
            return {
                decision: 'allow_with_warning',
                notice: {
                    kind: 'quota_warning_80',
                    text: warningText({ quota, used, limit, remaining }),
                    quotaKey: period.key
                },
                terms: quota.terms
            };
        }
    }

    return { decision: 'allow', terms: quota.terms };
}

/** The cut-off text: with a trial term, the trial wording and the plans link. */
function cutOffText(input: {
    readonly deps: WhatsAppGateDeps;
    readonly earliestTrial: WhatsAppQuotaTerm | undefined;
}): string {
    const { deps, earliestTrial } = input;
    if (earliestTrial?.vertical) {
        return buildTrialQuotaCutOffNotice({
            plansUrl: deps.plansUrl({ vertical: earliestTrial.vertical }),
            panelUrl: deps.panelUrl()
        });
    }
    return buildQuotaCutOffNotice({ panelUrl: deps.panelUrl() });
}

/** The 80% warning text for the period kind; never a breakdown (spec 6.7). */
function warningText(input: {
    readonly quota: WhatsAppQuota;
    readonly used: number;
    readonly limit: number;
    readonly remaining: number;
}): string {
    const { quota, used, limit, remaining } = input;
    if (quota.period?.kind === 'trial_period') return buildTrialQuotaWarningNotice({ used, limit });
    if (quota.period?.kind === 'mixed') {
        return buildMixedQuotaWarningNotice({ used, limit, remaining: remaining - 1 });
    }
    return buildQuotaWarningNotice({ used, limit });
}
