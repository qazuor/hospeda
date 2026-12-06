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
 * 5. `count + 1 > limit`: one cut-off per Argentina month, silence after.
 * 6. `(count + 1) / limit >= 80%`: one warning per month rides along the answer.
 *
 * "Once per month" is `countByKindInRange` over the outbound ledger inside the
 * Argentina calendar month (failed sends do not count, so a notice that never
 * left is retried). Notices are not interactions: this module never writes an
 * `ai_usage` row, the caller records one only when it completes an answer.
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

import { getMonthlyCallCount, getQuotaMonthRange } from '@repo/ai-core';
import { type WhatsappOutboundMessageModel, whatsappOutboundMessageModel } from '@repo/db';
import { buildPortalUrl } from '@repo/portal-routes';
import { env } from '../../utils/env';
import { getListingAccessPorts } from '../../utils/listing-access/ports';
import { buildNotInPlanNotice, buildQuotaCutOffNotice, buildQuotaWarningNotice } from '../copy';
import { PANEL_PATH } from '../linking/linking-port';
import { createReplyWindow, type ReleasableReplyWindowPort } from '../linking/reply-window';
import { resolveWhatsAppQuota, type WhatsAppQuotaDeps } from './whatsapp-quota-resolver';

/** One not-in-plan reply per user per 24 hours (same cadence as the unlinked notice). */
export const NOT_IN_PLAN_NOTICE_WINDOW_MS = 24 * 60 * 60_000;

/** Share of the monthly limit, in percent, at which the warning goes out. */
export const QUOTA_WARNING_PERCENT = 80;

/** Kind of a notice the gate asks the caller to send (an outbound `kind`). */
export type WhatsAppGateNoticeKind = 'not_in_plan' | 'quota_warning_80' | 'quota_cut_off';

/** A notice to send, already rendered. */
export interface WhatsAppGateNotice {
    readonly kind: WhatsAppGateNoticeKind;
    readonly text: string;
}

/** Why the gate stays silent. */
export type WhatsAppGateSilentReason = 'not_in_pilot' | 'not_in_plan_repeat' | 'limit_repeat';

/** Outcome of {@link evaluateWhatsAppGate}. */
export type WhatsAppGateResult =
    | { readonly decision: 'allow' }
    | { readonly decision: 'allow_with_warning'; readonly notice: WhatsAppGateNotice }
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
    /** Absolute URL of the plans page. */
    readonly plansUrl: () => string;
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
    return {
        effectiveSet: getListingAccessPorts().effectiveSet,
        getMonthlyCallCount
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
        plansUrl: () =>
            buildPortalUrl({
                destination: { kind: 'plans', vertical: 'accommodation' },
                siteUrl: siteUrl(),
                locale: 'es'
            }),
        panelUrl: () => `${siteUrl()}${PANEL_PATH}`
    };
}

/** Whether `kind` was already sent to the user inside `[from, to)`. */
async function wasSent(input: {
    readonly deps: WhatsAppGateDeps;
    readonly userId: string;
    readonly kind: WhatsAppGateNoticeKind;
    readonly range: { readonly monthStart: Date; readonly monthEnd: Date };
}): Promise<boolean> {
    const total = await input.deps.outbound.countByKindInRange({
        userId: input.userId,
        kind: input.kind,
        from: input.range.monthStart,
        to: input.range.monthEnd
    });
    return total > 0;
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

    if (quota.limit === 'unlimited') {
        return { decision: 'allow' };
    }

    const { limit } = quota;
    const used = quota.count + 1;
    const range = getQuotaMonthRange({ now });

    if (used > limit) {
        if (await wasSent({ deps, userId, kind: 'quota_cut_off', range })) {
            return { decision: 'silent', reason: 'limit_repeat' };
        }
        return {
            decision: 'deny_limit',
            notice: {
                kind: 'quota_cut_off',
                text: buildQuotaCutOffNotice({ panelUrl: deps.panelUrl() })
            }
        };
    }

    // Integer math: used / limit >= 80% without float rounding.
    if (used * 100 >= limit * QUOTA_WARNING_PERCENT) {
        if (!(await wasSent({ deps, userId, kind: 'quota_warning_80', range }))) {
            return {
                decision: 'allow_with_warning',
                notice: {
                    kind: 'quota_warning_80',
                    text: buildQuotaWarningNotice({ used, limit })
                }
            };
        }
    }

    return { decision: 'allow' };
}
