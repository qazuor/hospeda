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
 * 3. No access: a not-in-plan reply to every message, behind the fixed-reply brake.
 * 4. Unlimited: allowed, no notices.
 * 5. Total remaining 0 (HOS-2783: the sum of every term's balance): one cut-off
 *    per period, then (HOS-2921) a fixed reply to every message, behind the
 *    fixed-reply brake (one per 10 minutes per number, shared with step 3 and
 *    the unlinked notice). In a trial the cut-off links to the plans.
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
 * The brake slot (not-in-plan and fixed limit replies) is claimed BEFORE the send (atomic, so concurrent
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
    buildQuotaLimitReply,
    buildQuotaWarningNotice,
    buildTrialQuotaCutOffNotice,
    buildTrialQuotaLimitReply,
    buildTrialQuotaWarningNotice
} from '../copy';
import { PANEL_PATH } from '../linking/linking-port';
import type { ReleasableReplyWindowPort } from '../linking/reply-window';
import { createFixedReplyBrake } from './fixed-reply-brake';
import { isInWhatsAppPilot } from './pilot-allowlist';
import {
    resolveWhatsAppQuota,
    type WhatsAppQuota,
    type WhatsAppQuotaDeps
} from './whatsapp-quota-resolver';
import {
    WHATSAPP_VERTICALS,
    type WhatsAppQuotaPeriod,
    type WhatsAppQuotaTerm,
    type WhatsAppVertical
} from './whatsapp-quota-terms';

/** Share of the total limit, in percent, at which the warning goes out. */
export const QUOTA_WARNING_PERCENT = 80;

/** Kind of a notice the gate asks the caller to send (an outbound `kind`). */
export type WhatsAppGateNoticeKind =
    | 'not_in_plan'
    | 'quota_warning_80'
    | 'quota_cut_off'
    | 'quota_limit_reply';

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
export type WhatsAppGateSilentReason = 'not_in_pilot' | 'rate_brake';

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
           * Hands the claimed brake slot back. The caller calls it when the
           * notice did not leave, so a failed send does not silence the next
           * 10 minutes.
           */
          readonly release: () => Promise<void>;
      }
    | { readonly decision: 'deny_limit'; readonly notice: WhatsAppGateNotice }
    | {
          /** A fixed reply after the cut-off (HOS-2921): no agent, no usage row. */
          readonly decision: 'deny_limit_reply';
          readonly notice: WhatsAppGateNotice;
          /** @see the `deny_not_in_plan` variant. */
          readonly release: () => Promise<void>;
      }
    | { readonly decision: 'silent'; readonly reason: WhatsAppGateSilentReason };

/** Ports the gate reads through; injected so tests use fakes. */
export interface WhatsAppGateDeps extends WhatsAppQuotaDeps {
    /** Outbound ledger, read to know whether a monthly notice was already sent. */
    readonly outbound: Pick<WhatsappOutboundMessageModel, 'countByKindInRange'>;
    /**
     * Rate brake of the fixed replies (HOS-2921): one per 10 minutes per phone
     * number, shared by the not-in-plan notice and the limit replies.
     */
    readonly fixedReplyBrake: ReleasableReplyWindowPort;
    /** Pilot allowlist; `undefined` or empty means everyone with access passes. */
    readonly pilotUserIds: () => readonly string[] | undefined;
    /**
     * Absolute URL of the plans page of a vertical (accommodation when omitted,
     * the not-in-plan notice; the trial cut-off passes the trial's vertical).
     */
    readonly plansUrl: (input?: { readonly vertical?: WhatsAppVertical }) => string;
    /** Absolute URL of the assistant panel page. */
    readonly panelUrl: () => string;
    /** Absolute URL of "Mis complementos" (monthly cut-off and reply). */
    readonly addonsUrl: () => string;
}

/** Input of {@link evaluateWhatsAppGate}. */
export interface EvaluateWhatsAppGateInput {
    /** The linked user whose message is being gated. */
    readonly userId: string;
    /** The sender's normalized E.164 number: the brake's subject. */
    readonly phone: string;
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
        fixedReplyBrake: createFixedReplyBrake(),
        pilotUserIds: () => env.HOSPEDA_WHATSAPP_PILOT_USER_IDS,
        plansUrl: (input) =>
            buildPortalUrl({
                destination: { kind: 'plans', vertical: input?.vertical ?? 'accommodation' },
                siteUrl: siteUrl(),
                locale: 'es'
            }),
        panelUrl: () => `${siteUrl()}${PANEL_PATH}`,
        addonsUrl: () =>
            buildPortalUrl({
                destination: { kind: 'addons' },
                siteUrl: siteUrl(),
                locale: 'es'
            })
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
    readonly phone: string;
    readonly now: Date;
    readonly quota: WhatsAppQuota;
}): Promise<WhatsAppGateResult | null> {
    const { deps, userId, phone, now, quota } = input;
    const expired = quota.expiredTrials[0];
    if (!expired || quota.terms.some((term) => term.kind === 'trial')) return null;
    const key = `expired:trial:${expired.vertical}@${expired.window.from.toISOString()}`;
    const range = { from: expired.window.from, to: new Date(now.getTime() + 1), key };
    const urls = {
        plansUrl: deps.plansUrl({ vertical: expired.vertical }),
        panelUrl: deps.panelUrl()
    };
    if (await wasSent({ deps, userId, kind: 'quota_cut_off', range })) {
        return fixedLimitReply({
            deps,
            phone,
            now,
            text: buildTrialQuotaLimitReply(urls),
            quotaKey: key
        });
    }
    return {
        decision: 'deny_limit',
        notice: {
            kind: 'quota_cut_off',
            text: buildTrialQuotaCutOffNotice(urls),
            quotaKey: key
        }
    };
}

/**
 * The fixed reply that follows the cut-off (HOS-2921 spec 6.3): claims the
 * number's brake slot BEFORE the send; losing it is `rate_brake` silence. The
 * cut-off itself never claims the slot, so the user's immediate answer to it
 * still gets this reply.
 */
async function fixedLimitReply(input: {
    readonly deps: WhatsAppGateDeps;
    readonly phone: string;
    readonly now: Date;
    readonly text: string;
    readonly quotaKey: string;
}): Promise<WhatsAppGateResult> {
    const { deps, phone, now, text, quotaKey } = input;
    const { first } = await deps.fixedReplyBrake.claim({ subject: phone, now });
    if (!first) return { decision: 'silent', reason: 'rate_brake' };
    return {
        decision: 'deny_limit_reply',
        notice: { kind: 'quota_limit_reply', text, quotaKey },
        release: () => deps.fixedReplyBrake.release({ subject: phone })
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
 * const gate = await evaluateWhatsAppGate({ userId, phone, now: new Date() });
 * if (gate.decision === 'silent') return;
 * ```
 */
export async function evaluateWhatsAppGate(
    input: EvaluateWhatsAppGateInput
): Promise<WhatsAppGateResult> {
    const { userId, phone, now } = input;
    const deps = input.deps ?? createDefaultWhatsAppGateDeps();

    if (!isInWhatsAppPilot({ userId, pilotUserIds: deps.pilotUserIds() })) {
        return { decision: 'silent', reason: 'not_in_pilot' };
    }

    const quota = await resolveWhatsAppQuota({ userId, now, deps });

    if (!quota.hasAccess) {
        const { first } = await deps.fixedReplyBrake.claim({ subject: phone, now });
        if (!first) return { decision: 'silent', reason: 'rate_brake' };
        return {
            decision: 'deny_not_in_plan',
            notice: {
                kind: 'not_in_plan',
                text: buildNotInPlanNotice({ plansUrl: deps.plansUrl() })
            },
            release: () => deps.fixedReplyBrake.release({ subject: phone })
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
        const expired = await expiredTrialCutOff({ deps, userId, phone, now, quota });
        if (expired) return expired;
        const urls = limitUrls({ deps, earliestTrial, quota });
        if (await wasSent({ deps, userId, kind: 'quota_cut_off', range: period })) {
            return fixedLimitReply({
                deps,
                phone,
                now,
                text: urls.trial
                    ? buildTrialQuotaLimitReply(urls.trial)
                    : buildQuotaLimitReply(urls.monthly),
                quotaKey: period.key
            });
        }
        return {
            decision: 'deny_limit',
            notice: {
                kind: 'quota_cut_off',
                text: urls.trial
                    ? buildTrialQuotaCutOffNotice(urls.trial)
                    : buildQuotaCutOffNotice(urls.monthly),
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
                    text: warningText({
                        quota,
                        used,
                        limit,
                        remaining,
                        urls: limitUrls({ deps, earliestTrial, quota })
                    }),
                    quotaKey: period.key
                },
                terms: quota.terms
            };
        }
    }

    return { decision: 'allow', terms: quota.terms };
}

/**
 * The links of the cut-off and of the fixed reply. With a trial term: the trial
 * wording, the plans of the trial's vertical and the panel. Otherwise the
 * monthly one: add-ons, the plans of the first vertical that adds to the monthly
 * term (consumption order of {@link WHATSAPP_VERTICALS}) and the panel.
 */
function limitUrls(input: {
    readonly deps: WhatsAppGateDeps;
    readonly earliestTrial: WhatsAppQuotaTerm | undefined;
    readonly quota: WhatsAppQuota;
}): {
    readonly trial: { readonly plansUrl: string; readonly panelUrl: string } | null;
    readonly monthly: {
        readonly addonsUrl: string;
        readonly plansUrl: string;
        readonly panelUrl: string;
    };
} {
    const { deps, earliestTrial, quota } = input;
    const panelUrl = deps.panelUrl();
    if (earliestTrial?.vertical) {
        const trial = { plansUrl: deps.plansUrl({ vertical: earliestTrial.vertical }), panelUrl };
        return { trial, monthly: { addonsUrl: deps.addonsUrl(), ...trial } };
    }
    // Plans of the first vertical that adds to the monthly term; a vertical with
    // access but no monthly contribution (a courtesy) never wins. The fallback
    // covers a person whose every monthly limit is 0.
    const vertical =
        quota.monthlyVerticals[0] ??
        WHATSAPP_VERTICALS.find((entry) => quota.verticalsWithAccess.includes(entry));
    return {
        trial: null,
        monthly: {
            addonsUrl: deps.addonsUrl(),
            plansUrl: deps.plansUrl(vertical ? { vertical } : undefined),
            panelUrl
        }
    };
}

/** The 80% warning text for the period kind; never a breakdown (spec 6.7). */
function warningText(input: {
    readonly quota: WhatsAppQuota;
    readonly used: number;
    readonly limit: number;
    readonly remaining: number;
    readonly urls: ReturnType<typeof limitUrls>;
}): string {
    const { quota, used, limit, remaining, urls } = input;
    if (quota.period?.kind === 'trial_period') {
        return buildTrialQuotaWarningNotice({
            used,
            limit,
            plansUrl: (urls.trial ?? urls.monthly).plansUrl,
            panelUrl: (urls.trial ?? urls.monthly).panelUrl
        });
    }
    if (quota.period?.kind === 'mixed') {
        const monthly = quota.terms.find((term) => term.kind === 'monthly');
        const monthlyHasQuota =
            monthly !== undefined && (monthly.remaining === 'unlimited' || monthly.remaining > 0);
        return buildMixedQuotaWarningNotice({
            used,
            limit,
            remaining: remaining - 1,
            monthlyHasQuota,
            ...urls.monthly
        });
    }
    return buildQuotaWarningNotice({ used, limit, ...urls.monthly });
}
