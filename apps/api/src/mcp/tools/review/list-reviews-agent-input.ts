/**
 * @file list-reviews-agent-input.ts
 * @description The contract the WhatsApp agent sees for `list_reviews`.
 *
 * Every filter of the real tool is optional, and a non-strict model fills them
 * all with invented values. For «qué reseñas no respondí?» the staging smoke
 * logged `{"page":1,"since":"2024-01-01","pageSize":20,"vertical":"accommodation",
 * "maxRating":5,"minRating":0,"unanswered":true,"moderationState":"APPROVED"}`:
 * an invented `vertical` hides the reviews of the owner's other verticals and an
 * invented `moderationState` hides the PENDING ones.
 *
 * So the agent is shown only what a person actually asks for (`unanswered`,
 * `vertical`, `listingId`, a `range` instead of a free `since`, `minRating`,
 * `maxRating`, `page`) and the adapter maps it onto the real input. Fields the
 * agent is not shown (`since`, `moderationState`, `pageSize`) are stripped, and
 * values that do not narrow anything (`unanswered: false`, `minRating: 0`,
 * `maxRating: 5`, `page: 1`) become absent, so the tool's own defaults apply.
 * The MCP schema is untouched and stays strict; `runTool` still validates the
 * mapped input against it.
 *
 * Known limits (both stated in the agent description):
 * - The agent cannot filter by moderation state: every state is returned, each
 *   review carries its `moderationState` and `countsByState` gives the totals,
 *   so the model picks the reviews of one state from the result itself.
 * - `range` has no end date (the tool only takes `since`). A period that ends
 *   before today (the previous month) is answered with the smallest `<N>d` that
 *   reaches back to its first day, keeping only the reviews dated inside it.
 *   Beyond `LIST_REVIEWS_RANGE_MAX_DAYS` the owner is sent to the panel.
 */

import { getLocalDateString } from '@repo/utils';
import { z } from 'zod';
import { ListingToolVerticalSchema } from '../listing/listing-services';
import type { ToolDefinitionBase } from '../tool-definition';

/** The longest "last N days" the agent's `range` accepts. */
export const LIST_REVIEWS_RANGE_MAX_DAYS = 365;

/** The calendar preset the agent's `range` accepts. */
export const LIST_REVIEWS_RANGE_THIS_MONTH = 'this_month';

/** Lowest and highest rating: a bound at either end narrows nothing. */
const RATING_FLOOR = 0;
const RATING_CEILING = 5;

const DAYS_PATTERN = /^(\d{1,4})d$/;

/** The panel where the owner sees every review they received (`receivedReviews` page). */
const RECEIVED_REVIEWS_PANEL = '«Reseñas recibidas» in their Hospeda account';

/** What the model is told about `range`. */
export const LIST_REVIEWS_RANGE_DESCRIPTION = `Only reviews written in this period, up to today. One value: "<N>d" with N from 1 to ${LIST_REVIEWS_RANGE_MAX_DAYS} (the last N days, today included, e.g. "7d", "30d") or "${LIST_REVIEWS_RANGE_THIS_MONTH}" (day 1 of the current month up to today). Leave it out when the person did not ask for a period: then reviews of every date are listed. For a period that ends before today (for example the previous month), pass the smallest "<N>d" that reaches back to the period's first day and keep only the returned reviews whose date falls inside the period (each review carries its date). For a period older than ${LIST_REVIEWS_RANGE_MAX_DAYS} days, tell the person they can see all their reviews in ${RECEIVED_REVIEWS_PANEL}.`;

/** Result of mapping a `range` onto the real `since`. */
export type ListReviewsRangeParse =
    | { readonly ok: true; readonly since: string }
    | { readonly ok: false; readonly message: string };

/** Adds `delta` calendar days to a `YYYY-MM-DD` date, by integer arithmetic anchored at UTC. */
function addDays(date: string, delta: number): string {
    const [year, month, day] = date.split('-').map(Number);
    return new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, (day ?? 1) + delta))
        .toISOString()
        .slice(0, 10);
}

/**
 * Maps a `range` onto the first Argentina calendar day it covers.
 *
 * @param input - The raw `range` the model sent and the instant "now"
 * @returns The `since` day (`YYYY-MM-DD`), or a message the model can retry on
 */
export function parseListReviewsRange({
    range,
    now
}: {
    readonly range: string;
    readonly now: Date;
}): ListReviewsRangeParse {
    const value = range.trim().toLowerCase();
    const today = getLocalDateString({ instant: now });
    if (value === LIST_REVIEWS_RANGE_THIS_MONTH) {
        return { ok: true, since: `${today.slice(0, 7)}-01` };
    }
    const match = DAYS_PATTERN.exec(value);
    if (match !== null) {
        const days = Number(match[1]);
        if (days >= 1 && days <= LIST_REVIEWS_RANGE_MAX_DAYS) {
            return { ok: true, since: addDays(today, -(days - 1)) };
        }
        return {
            ok: false,
            message: `range "${range}" is out of bounds: the last N days must have N from 1 to ${LIST_REVIEWS_RANGE_MAX_DAYS}; for older reviews, tell the person they can see them all in ${RECEIVED_REVIEWS_PANEL}`
        };
    }
    return {
        ok: false,
        message: `range "${range}" is not valid. Use "<N>d" (N from 1 to ${LIST_REVIEWS_RANGE_MAX_DAYS}) or "${LIST_REVIEWS_RANGE_THIS_MONTH}"; for a period that ends before today, use the smallest "<N>d" that reaches back to its first day and keep the reviews dated inside it`
    };
}

/** The schema the agent model sees. Unknown keys (`since`, `moderationState`, `pageSize`) are stripped. */
export const ListReviewsAgentSchema = z
    .object({
        unanswered: z
            .boolean()
            .optional()
            .describe(
                'true only when the person asks for the reviews they have not replied to: lists only the reviews the user can still reply to (public accommodation reviews with no reply yet). Leave it out otherwise.'
            ),
        vertical: ListingToolVerticalSchema.optional().describe(
            "Only when the person names one (accommodation, venue or experience). Leave it out to cover ALL the user's verticals. Required when listingId is given."
        ),
        listingId: z
            .uuid()
            .optional()
            .describe(
                'Only when the person asks about one specific listing: its id from list_my_listings (needs vertical).'
            ),
        range: z.string().optional().describe(LIST_REVIEWS_RANGE_DESCRIPTION),
        minRating: z
            .number()
            .min(RATING_FLOOR)
            .max(RATING_CEILING)
            .optional()
            .describe(
                'Only when the person asks about a rating: reviews rated at least this (0 to 5).'
            ),
        maxRating: z
            .number()
            .min(RATING_FLOOR)
            .max(RATING_CEILING)
            .optional()
            .describe(
                'Only when the person asks about a rating: reviews rated at most this (0 to 5).'
            ),
        page: z
            .number()
            .int()
            .min(1)
            .optional()
            .describe('The next page, only when the previous result had hasMore true.')
    })
    .superRefine((input, ctx) => {
        if (input.listingId !== undefined && input.vertical === undefined) {
            ctx.addIssue({
                code: 'custom',
                path: ['vertical'],
                message: 'vertical is required when listingId is given'
            });
        }
        if (input.range !== undefined) {
            // The message does not depend on the day, so "now" is irrelevant here.
            const parsed = parseListReviewsRange({ range: input.range, now: new Date() });
            if (!parsed.ok) {
                ctx.addIssue({ code: 'custom', path: ['range'], message: parsed.message });
            }
        }
    });

/**
 * Maps a parsed agent input onto the real `list_reviews` input. Values that
 * narrow nothing are dropped, so an absent field keeps the tool's default.
 *
 * @param input - Output of {@link ListReviewsAgentSchema} and the instant "now"
 * @returns The real tool input
 */
export function toListReviewsInput({
    parsed,
    now
}: {
    readonly parsed: Record<string, unknown>;
    readonly now: Date;
}): Record<string, unknown> {
    const { unanswered, vertical, listingId, range, minRating, maxRating, page } = parsed;
    const out: Record<string, unknown> = {};
    if (unanswered === true) {
        out.unanswered = true;
    }
    if (vertical !== undefined) {
        out.vertical = vertical;
    }
    if (listingId !== undefined) {
        out.listingId = listingId;
    }
    if (typeof range === 'string') {
        const mapped = parseListReviewsRange({ range, now });
        if (mapped.ok) {
            out.since = mapped.since;
        }
    }
    if (typeof minRating === 'number' && minRating > RATING_FLOOR) {
        out.minRating = minRating;
    }
    if (typeof maxRating === 'number' && maxRating < RATING_CEILING) {
        out.maxRating = maxRating;
    }
    if (typeof page === 'number' && page > 1) {
        out.page = page;
    }
    return out;
}

/**
 * Builds the `agentInput` of `list_reviews`.
 *
 * @param input - The agent description and an injectable clock (defaults to the system clock)
 * @returns The agent contract for {@link ToolDefinitionBase.agentInput}
 */
export function buildListReviewsAgentInput({
    description,
    now = () => new Date()
}: {
    readonly description: string;
    readonly now?: () => Date;
}): NonNullable<ToolDefinitionBase['agentInput']> {
    return {
        schema: ListReviewsAgentSchema,
        description,
        toToolInput: (parsed) => toListReviewsInput({ parsed, now: now() })
    };
}
