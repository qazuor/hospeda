/**
 * @file get-owner-summary.ts
 * @description Tool `get_owner_summary` (HOS-2331, spec HOS-2335 §6.6): one
 * read of how the owner's listings are doing, instead of one
 * `get_listing_stats` call per listing.
 *
 * - `listings`: counts per vertical and publication state, from the rows
 *   `list_my_listings` reads (AC-C29);
 * - `metrics`: per vertical, plan gated exactly like `get_listing_stats`;
 *   without `view_basic_stats` only that vertical's metrics are replaced by
 *   the omission note and the plans link (D-9, AC-C30);
 * - `attention`: what waits on the owner, with the portal page that resolves
 *   each item (AC-C31), at most {@link OWNER_SUMMARY_ATTENTION_CAP};
 * - `subscription`: per vertical, exactly the `get_my_plan` item (HOS-2328,
 *   AC-C33), from the same reader (`readMyPlan`, AC-C15b), plus its
 *   `inheritedTouristVip` block (HOS-2398) beside it. Present only when
 *   the actor holds `BILLING_VIEW_OWN`, the permission `get_my_plan` requires.
 *
 * Every read is owner-wide or batched per vertical, so the number of queries
 * does not grow with the number of listings, and the serialized result is
 * fitted to `MCP_RESULT_MAX_CHARS` (AC-C32). Ownership is the gate: every read
 * is scoped to the actor by the service, and the tool takes no resource id.
 */

import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import { z } from 'zod';
import { getClock } from '../../../utils/clock';
import { readMyListingRows } from '../listing/list-my-listings';
import { LISTING_TOOL_VERTICALS, type ListingToolVertical } from '../listing/listing-services';
import { readSubscriptionBlock } from '../plan/my-plan-block';
import { defineTool, type ToolHandlerResult } from '../tool-definition';
import {
    GetOwnerSummaryAgentSchema,
    OWNER_SUMMARY_RANGE_DESCRIPTION,
    toGetOwnerSummaryInput
} from './get-owner-summary-agent-input';
import {
    capAttention,
    OWNER_SUMMARY_ATTENTION_CAP,
    readFixRequestItems,
    readPendingUsageItems,
    unansweredInquiriesItems
} from './owner-summary-attention';
import { fitSummaryToBudget } from './owner-summary-budget';
import { countAllListings, readDraftAttention } from './owner-summary-listings';
import { readUnansweredInquiries, readVerticalMetrics } from './owner-summary-metrics';
import {
    OWNER_SUMMARY_MAX_DAYS,
    OWNER_SUMMARY_PRESETS,
    resolveOwnerSummaryRange
} from './owner-summary-range';
import {
    isOwnerSummaryStatus,
    type OmittedMetrics,
    OWNER_SUMMARY_PERIODS,
    type OwnerSummary,
    type VerticalMetrics
} from './owner-summary-types';

/**
 * Input schema of `get_owner_summary`. One flat object (C-2), at most one of
 * `period`, `days` and `preset` (HOS-2371); none means the last 30 days.
 */
export const GetOwnerSummaryInputSchema = z
    .object({
        period: z
            .enum(OWNER_SUMMARY_PERIODS)
            .optional()
            .describe(
                'The last 7 or 30 days. Use it for "the last week" (7d) or "the last month" (30d). Send only one of period, days and preset.'
            ),
        days: z
            .number()
            .int()
            .min(1)
            .max(OWNER_SUMMARY_MAX_DAYS)
            .optional()
            .describe(
                `The last N days, today included, from 1 to ${OWNER_SUMMARY_MAX_DAYS}. Use it for "the last 15 days". More than ${OWNER_SUMMARY_MAX_DAYS} days is not available: say so, do not round. Send only one of period, days and preset.`
            ),
        preset: z
            .enum(OWNER_SUMMARY_PRESETS)
            .optional()
            .describe(
                'this_month: from day 1 of the current month up to today ("this month", "since the 1st"). previous_month: the whole previous month ("last month"). Send only one of period, days and preset.'
            )
    })
    .strict()
    .superRefine((input, ctx) => {
        const given = [input.period, input.days, input.preset].filter(
            (value) => value !== undefined
        );
        if (given.length > 1) {
            ctx.addIssue({
                code: 'custom',
                path: [],
                message: 'Send only one of period, days and preset'
            });
        }
    });

/** How the MCP description tells the range choice: three exclusive fields. */
const MCP_RANGE_SENTENCE = `Takes at most one of: "period" (7d or 30d), "days" (the last N days, 1 to ${OWNER_SUMMARY_MAX_DAYS}, today included) or "preset" (this_month: day 1 of the current month up to today; previous_month: the whole previous month); with none it is the last 30 days.`;

/** How the WhatsApp agent's description tells it: one `range` field. */
const AGENT_RANGE_SENTENCE = `Takes one optional "range" field. ${OWNER_SUMMARY_RANGE_DESCRIPTION}`;

/** Builds the model-facing description around the sentence that explains the range input. */
function buildDescription({ rangeSentence }: { readonly rangeSentence: string }): string {
    return `Summarizes all the listings the connected Hospeda user owns in one call (use it instead of calling get_listing_stats per listing). Returns "listings": per vertical (accommodation, venue, experience) the total and the count per publication state (DRAFT, PUBLISHED, UNPUBLISHED_BY_BILLING, ARCHIVED, MODERATED; purged listings are not counted; "partial": true means the owner has more listings than one read covers). ${rangeSentence} Days are Argentina calendar days, today included, so "7d" is today and the 6 days before it, not the last 168 hours. Only "views" and "newReviews" follow the range; inquiries (per month, reply rate and time, fixed), unansweredInquiries (waiting right now) and favorites (saved right now) never change with it, so never present them as being of the range. Returns "range": {from, to, days, label, timezone, coversToday}, the exact days views and newReviews cover; always cite those dates instead of computing your own, and a metrics entry's "period" is "custom" when the range is not 7d or 30d. A range reaching back more than 90 days, or before the oldest day views are kept, is refused with the oldest available day: tell the user, never round it to 90. Returns "metrics": per vertical the owner has listings in, over all its listings: views and new reviews (every moderation state) in the chosen range, and for accommodations inquiries per month with reply rate and time (scope all_my_accommodations), unanswered inquiries (waiting for the owner's reply, the same count list_inquiries gives for status PENDING_OWNER) and favorites (bookmarks summed over the accommodations, not distinct users; only with the plan's advanced stats). A metrics entry with "partial": true belongs to a vertical with more listings than one read covers: its newReviews and favorites cover only the listings read, while views and inquiries cover all of them, so tell the user the figures are partial. Metrics that are not available are left out and listed in "omitted", never reported as zero. If the plan of a vertical does not include statistics, that vertical's metrics are replaced by {"omitted": "NO_STATS_ENTITLEMENT", "note", "action"}: tell the user the note and give them the action url; the rest of the summary is still valid. Returns "attention": up to ${OWNER_SUMMARY_ATTENTION_CAP} things waiting on the user, most urgent first, each with "actionUrl", the page that resolves it: unanswered_inquiries (count), pending_benefit_usages (count; side host or provider), open_fix_request (Hospeda asked to fix a listing; reportedFixed true means the user already reported it fixed), incomplete (a draft missing the requirements in "missing") and missing_photos (a draft without its main photo). "more" counts the items left out. Returns "subscription" (only when the user may see their billing): per vertical where the user has a live subscription, a permanent grant (PERMANENT_GRANT), a courtesy (COURTESY) or a running trial, the same item get_my_plan returns (plan, status, dates, trial days left, includes, add-ons, actionUrl); a vertical with no plan is absent. "unattributedAddons" lists add-ons that belong to no vertical (flagged listingGone: their listing no longer exists but they may still be charged). "inheritedTouristVip" (only when the user has Tourist VIP because of a paid plan) is the same block get_my_plan returns: Tourist VIP benefits that are NOT part of any plan; present them apart from the plans, introduced with its "note", and when it is {"omitted": "over_budget", "hint"} call get_my_plan for them. When the summary is long, a plan's "includes" may be replaced by {"omitted": "over_budget", "hint"}: call get_my_plan for them. If the plan could not be read, "subscription" is absent and the TOP-LEVEL "omitted" says {"subscription": "unavailable"}; that top-level "omitted" is about the summary's blocks and is not the "omitted" inside a metrics entry, which is about that vertical's statistics. For the full detail of one vertical, use get_my_plan.`;
}

/**
 * `get_owner_summary`: read-only, available to an unverified email like the
 * owner reads it aggregates (`READ_OWN`).
 */
export const getOwnerSummaryTool = defineTool({
    name: 'get_owner_summary',
    title: 'Resumen de mis publicaciones',
    description: buildDescription({ rangeSentence: MCP_RANGE_SENTENCE }),
    inputSchema: GetOwnerSummaryInputSchema,
    agentInput: {
        schema: GetOwnerSummaryAgentSchema,
        description: buildDescription({ rangeSentence: AGENT_RANGE_SENTENCE }),
        toToolInput: toGetOwnerSummaryInput
    },
    isWrite: false,
    emailUnverifiedOperation: 'READ_OWN',
    handler: async ({ actor, input, context }): Promise<ToolHandlerResult<OwnerSummary>> => {
        const { locale } = context;
        const read = await readMyListingRows({ actor });
        if (read.error) {
            return { error: read.error };
        }
        const rows = read.data;
        const listings = countAllListings({ rows });
        // Only counted states make a vertical "have listings": purged rows are gone (L-3).
        const verticalsWithListings: readonly ListingToolVertical[] = LISTING_TOOL_VERTICALS.filter(
            (vertical) => listings[vertical].total > 0
        );
        const idsOf = (vertical: ListingToolVertical): readonly string[] =>
            rows[vertical].rows
                .filter((row) => isOwnerSummaryStatus(row.publicationStatus))
                .map((row) => row.id);
        const now = getClock().clock.now();
        const resolved = resolveOwnerSummaryRange({ request: input, now });
        if (!resolved.ok) {
            return {
                error: {
                    code: ServiceErrorCode.VALIDATION_ERROR,
                    message: resolved.message,
                    details: [{ path: ['days'], message: resolved.message }]
                }
            };
        }

        const [unanswered, usages, fixRequests, drafts, plan] = await Promise.all([
            readUnansweredInquiries({ actor }),
            readPendingUsageItems({ actor, locale }),
            readFixRequestItems({ ownerId: actor.id, verticals: verticalsWithListings, locale }),
            readDraftAttention({ rows, locale }),
            actor.permissions.includes(PermissionEnum.BILLING_VIEW_OWN)
                ? readSubscriptionBlock({
                      userId: actor.id,
                      locale,
                      now,
                      tool: 'get_owner_summary'
                  })
                : undefined
        ]);
        if (unanswered.error) {
            return { error: unanswered.error };
        }
        if (usages.error) {
            return { error: usages.error };
        }

        const metricReads = await Promise.all(
            verticalsWithListings.map((vertical) =>
                readVerticalMetrics({
                    actor,
                    vertical,
                    listingIds: idsOf(vertical),
                    resolved,
                    locale,
                    partial: listings[vertical].partial === true,
                    ...(unanswered.data === undefined
                        ? {}
                        : { unansweredInquiries: unanswered.data })
                })
            )
        );
        const metrics: Partial<Record<ListingToolVertical, VerticalMetrics | OmittedMetrics>> = {};
        for (const [index, vertical] of verticalsWithListings.entries()) {
            const entry = metricReads[index];
            if (entry?.error) {
                return { error: entry.error };
            }
            if (entry?.metrics) {
                metrics[vertical] = entry.metrics;
            }
        }

        const { attention, more } = capAttention({
            items: [
                ...unansweredInquiriesItems({ count: unanswered.data, locale }),
                ...usages.items,
                ...fixRequests,
                ...drafts
            ]
        });
        const fitted = fitSummaryToBudget({
            summary: {
                range: resolved.range,
                listings,
                metrics,
                attention,
                more,
                ...(plan?.subscription ? { subscription: plan.subscription } : {}),
                ...(plan?.unattributedAddons
                    ? { unattributedAddons: plan.unattributedAddons }
                    : {}),
                ...(plan?.inheritedTouristVip
                    ? { inheritedTouristVip: plan.inheritedTouristVip }
                    : {}),
                ...(plan?.unavailable ? { omitted: { subscription: 'unavailable' as const } } : {})
            }
        });
        if (fitted === undefined) {
            return {
                error: {
                    code: ServiceErrorCode.INTERNAL_ERROR,
                    message: 'Owner summary exceeds the response budget'
                }
            };
        }
        return { data: fitted };
    }
});
