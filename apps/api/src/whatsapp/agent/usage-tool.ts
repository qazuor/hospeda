/**
 * The `get_whatsapp_usage` tool of the WhatsApp agent (HOS-2898, HOS-2899,
 * HOS-2900).
 *
 * The agent used to have no way to know the owner's WhatsApp interaction
 * quota: asked "cuántas consultas me quedan?" it said it could not see them,
 * and when the owner asked about the "40 de 50" warning (which the SYSTEM sends
 * after a reply, not the model) it confused the free trial with a monthly plan
 * limit and read the trial's end as a charge date.
 *
 * It is a read tool, not text injected into the prompt, for three reasons: the
 * prompt's grounding rule already says every account fact comes from a tool
 * result; the numbers are only needed when the owner asks, so the quota is not
 * resolved on every turn; and the prompt content is admin-editable while a tool
 * description is always shipped with the code. The numbers come from
 * {@link getWhatsAppUsageStatus}, the very function behind
 * `GET /api/v1/protected/whatsapp-assistant/link`, so the agent, the panel and
 * the gate never disagree.
 *
 * The call is NOT an extra interaction: an interaction is one `ai_usage` row
 * recorded per answered owner message (`recordInteraction`), never per tool
 * call. The message being answered is recorded after the answer leaves, so the
 * figures exclude it (said in `note`).
 *
 * @module whatsapp/agent/usage-tool
 */

import type { AiToolDefinition } from '@repo/ai-core';
import { buildPortalUrl } from '@repo/portal-routes';
import type { WhatsAppUsage } from '@repo/schemas';
import { z } from 'zod';
import { env } from '../../utils/env';
import { apiLogger } from '../../utils/logger';
import { getWhatsAppUsageStatus, type WhatsAppUsageStatus } from '../gate/whatsapp-usage-status';

/** Name of the tool, as the model calls it. */
export const WHATSAPP_USAGE_TOOL_NAME = 'get_whatsapp_usage' as const;

/** Time zone the dates are told in (the owner's). */
const DISPLAY_TIME_ZONE = 'America/Argentina/Buenos_Aires';

/** Port that reads the usage of one person. Injected so tests use fakes. */
export type ReadWhatsAppUsage = (input: {
    readonly userId: string;
    readonly now: Date;
}) => Promise<WhatsAppUsageStatus>;

/** One quota term as the model sees it. */
export interface WhatsAppUsageToolTerm {
    /** `free_trial` is a one-off allowance; `monthly_plan` renews every calendar month. */
    readonly type: 'free_trial' | 'monthly_plan';
    readonly used: number;
    readonly limit: number | 'unlimited';
    readonly remaining: number | 'unlimited';
    /** Last day this term counts, `DD/MM/YYYY`, Argentina time. */
    readonly lastDay: string;
    /** Plan, add-on or trial names behind the limit (as stored). */
    readonly sources: readonly string[];
}

/** What the tool answers the model with. */
export interface WhatsAppUsageToolOutput {
    readonly status: 'ok';
    /** Whether the owner's plan or trial includes the assistant. */
    readonly hasAccess: boolean;
    readonly used: number;
    readonly limit: number | 'unlimited';
    readonly remaining: number | 'unlimited';
    /** `free_trial`, `monthly_plan` or `trial_and_monthly_plan`; `null` without a period. */
    readonly periodType: 'free_trial' | 'monthly_plan' | 'trial_and_monthly_plan' | null;
    /** Last day of the period, `DD/MM/YYYY`; the free trial's last day when the period is a trial. */
    readonly periodLastDay: string | null;
    readonly terms: readonly WhatsAppUsageToolTerm[];
    /** Absolute URL of the AI assistants panel, where the owner sees the detail. Quote it as is. */
    readonly panelUrl?: string;
    /** Facts the model must keep straight when it answers. */
    readonly note: string;
}

const ACCESS_NOTE =
    'Counts exclude the message you are answering now (it is counted once your answer is sent). ' +
    'An interaction is one owner message that got an answer; this lookup is not an extra one. ' +
    'A free_trial is a one-off allowance with its own end date, not a monthly plan limit. ' +
    'periodLastDay is when the period ends, NOT a charge date. ' +
    'Reaching the limit never charges anything: the assistant just stops answering on WhatsApp until the period renews or a plan that includes it is chosen, and the owner can keep using the panel. ' +
    'When panelUrl is present, end the answer with it (copy it exactly), where the owner sees the detail.';

const NO_ACCESS_NOTE =
    'The account has no WhatsApp assistant access right now (no plan, trial or add-on includes it), so there is no allowance to report. Do not quote figures or dates. Reaching a limit never charges anything; the owner can see the plans that include the assistant in the panel. When panelUrl is present, give it (copy it exactly) so they can open it.';

/**
 * The last day a window counts, as the owner reads it. The window end is
 * EXCLUSIVE, so the day shown is the one of the instant just before it (the
 * same rule the panel uses).
 */
function formatLastDay(input: { readonly endsAt: string }): string {
    const lastInstant = new Date(new Date(input.endsAt).getTime() - 1);
    return new Intl.DateTimeFormat('es-AR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        timeZone: DISPLAY_TIME_ZONE
    }).format(lastInstant);
}

/**
 * Maps the panel's usage to what the model reads: plain words for the kind of
 * allowance and ready-to-quote dates, so it need not reason over ISO instants.
 *
 * @param input - The usage status the panel endpoint returns and the absolute
 *   URL of the AI assistants panel.
 * @returns The tool output.
 */
export function buildWhatsAppUsageToolOutput(input: {
    readonly status: WhatsAppUsageStatus;
    readonly panelUrl?: string;
}): WhatsAppUsageToolOutput {
    const { hasAccess, usage } = input.status;
    return {
        status: 'ok',
        hasAccess,
        used: usage.count,
        limit: usage.limit,
        remaining: usage.remaining,
        periodType: toPeriodType(usage),
        periodLastDay: usage.period ? formatLastDay({ endsAt: usage.period.endsAt }) : null,
        terms: usage.terms.map((term) => ({
            type: term.kind === 'trial' ? 'free_trial' : 'monthly_plan',
            used: term.used,
            limit: term.limit,
            remaining: term.remaining,
            lastDay: formatLastDay({ endsAt: term.windowEndsAt }),
            sources: term.sources.flatMap((source) => (source.name ? [source.name] : []))
        })),
        ...(input.panelUrl ? { panelUrl: input.panelUrl } : {}),
        note: hasAccess ? ACCESS_NOTE : NO_ACCESS_NOTE
    };
}

function toPeriodType(usage: WhatsAppUsage): WhatsAppUsageToolOutput['periodType'] {
    if (!usage.period) return null;
    if (usage.period.kind === 'trial_period') return 'free_trial';
    if (usage.period.kind === 'mixed') return 'trial_and_monthly_plan';
    return 'monthly_plan';
}

/** Input of {@link buildWhatsAppUsageTool}. */
export interface BuildWhatsAppUsageToolInput {
    /** The linked user. */
    readonly userId: string;
    /** Clock, injectable for tests. */
    readonly now?: () => Date;
    /** Usage reader; the real one (the panel's) when omitted. */
    readonly readUsage?: ReadWhatsAppUsage;
    /** Absolute URL of the AI assistants panel; built from `HOSPEDA_SITE_URL` when omitted. */
    readonly panelUrl?: () => string;
}

/** Absolute URL of the AI assistants panel page, from the shared portal route map. */
function defaultPanelUrl(): string {
    return buildPortalUrl({
        destination: { kind: 'aiAssistants' },
        siteUrl: env.HOSPEDA_SITE_URL,
        locale: 'es'
    });
}

/**
 * Builds the `get_whatsapp_usage` tool for one linked user. It takes no input
 * and only reads.
 *
 * @param input - See {@link BuildWhatsAppUsageToolInput}
 * @returns The ai-core tool definition.
 */
export function buildWhatsAppUsageTool(
    input: BuildWhatsAppUsageToolInput
): AiToolDefinition<Record<string, unknown>> {
    const now = input.now ?? (() => new Date());
    const readUsage = input.readUsage ?? getWhatsAppUsageStatus;
    const panelUrl = input.panelUrl ?? defaultPanelUrl;
    return {
        name: WHATSAPP_USAGE_TOOL_NAME,
        description:
            "Read the owner's WhatsApp assistant allowance: interactions used, remaining and total, whether it is a free trial or a monthly plan allowance, and the last day of the period (the end of the trial when it is a trial). " +
            'Call it when the owner asks how many WhatsApp queries or messages they have used or have left, when the free trial ends, what a "Ojo: ya usaste N de M consultas de WhatsApp..." notice means, or whether they will be charged. ' +
            'It takes no input, changes nothing and is not an extra interaction.',
        inputSchema: z.object({}).strict(),
        async execute() {
            // Resolved apart from the read: a URL failure must not discard a good balance.
            let resolvedPanelUrl: string | undefined;
            try {
                resolvedPanelUrl = panelUrl();
            } catch (error) {
                apiLogger.warn({
                    message: 'WhatsApp agent could not build the panel URL',
                    error: error instanceof Error ? error.message : String(error)
                });
            }
            try {
                const status = await readUsage({ userId: input.userId, now: now() });
                return {
                    output: buildWhatsAppUsageToolOutput({ status, panelUrl: resolvedPanelUrl })
                };
            } catch (error) {
                apiLogger.warn({
                    message: 'WhatsApp agent could not read the usage',
                    error: error instanceof Error ? error.message : String(error)
                });
                return {
                    output: {
                        status: 'error',
                        code: 'SERVICE_UNAVAILABLE',
                        ...(resolvedPanelUrl ? { panelUrl: resolvedPanelUrl } : {}),
                        message:
                            'No pude consultar tu uso de WhatsApp ahora. Decile al usuario que lo mire en su panel de Hospeda (panelUrl, si viene).'
                    }
                };
            }
        }
    };
}
