/**
 * @file list-promotions.ts
 * @description Tool `list_promotions` (HOS-2925): the promotions of the
 * connected owner's listings, read-only, for MCP and the WhatsApp agent (which
 * reuses the registry).
 *
 * The tool has no per-vertical logic (spec §5.0, G-7). Every difference between
 * verticals comes from `OWNER_PROMOTION_SCOPES`: which verticals have promotions,
 * whether a null target means "all the owner's listings", and where the owner
 * manages them. A new vertical with promotions is covered by adding one registry
 * row. A static guard (`list-promotions-vertical-agnostic` in `scripts/check-api-static-guards.ts`) keeps
 * this folder free of vertical names.
 *
 * "Active" means published and in force, NOT "every tourist sees it": a free
 * tourist sees a selection of the open-audience promotions and the VIP-only ones
 * are locked for them. The owner's own read is unfiltered (HOS-2589), and so is
 * this one; the tool reports `audience` and leaves visibility to the description.
 */

import {
    buildPortalUrl,
    describePortalDestination,
    type PortalDestination,
    type PortalEditorTarget
} from '@repo/portal-routes';
import {
    OwnerPromotionDiscountTypeEnum,
    type OwnerPromotionScope,
    PermissionEnum,
    ServiceErrorCode,
    TouristAudienceEnum
} from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { z } from 'zod';
import { getClock } from '../../../utils/clock';
import { env } from '../../../utils/env';
import { apiLogger } from '../../../utils/logger';
import { readOwnListingRow } from '../listing/get-listing';
import { readMyListings } from '../listing/list-my-listings';
import { listingRefusalLink, readListingRef } from '../listing/listing-refusal-actions';
import {
    LISTING_TOOL_VERTICALS,
    type ListingToolVertical,
    ListingToolVerticalSchema
} from '../listing/listing-services';
import {
    excerptText,
    MCP_LIST_MAX_PAGE_SIZE,
    MCP_RESULT_MAX_CHARS,
    MCP_TEXT_EXCERPT_CHARS,
    measureResultChars
} from '../response-budget';
import { defineTool, type ToolAction, type ToolHandlerResult } from '../tool-definition';
import {
    buildListPromotionsAgentInput,
    LIST_PROMOTIONS_DEFAULT_STATUS,
    LIST_PROMOTIONS_STATUS_FILTERS
} from './list-promotions-agent-input';
import { LIST_PROMOTIONS_DESCRIPTIONS as DESCRIPTIONS } from './list-promotions-description';
import {
    type PromotionEntry,
    type PromotionTarget,
    readOwnerPromotions,
    readPromotionScopes
} from './promotion-reader';
import {
    derivePromotionStatus,
    PROMOTION_STATUSES,
    type PromotionStatus
} from './promotion-status';

/** Promotions per page when the call does not say. */
export const LIST_PROMOTIONS_DEFAULT_PAGE_SIZE = 10;

/** Reason of the refusal for a vertical that has no promotions. */
export const NO_PROMOTIONS_FOR_VERTICAL_REASON = 'NO_PROMOTIONS_FOR_VERTICAL';

/** Most own listings sent in `ownListings`; the rest are reported through `ownListingsPartial`. */
export const LIST_PROMOTIONS_OWN_LISTINGS_MAX = 40;

/** Own listings kept when even the capped list does not fit the response budget. */
export const LIST_PROMOTIONS_OWN_LISTINGS_FALLBACK_MAX = 10;

/** Characters of a listing name kept in `ownListings` (compact entries). */
export const LIST_PROMOTIONS_OWN_LISTING_NAME_CHARS = 40;

/** Description excerpt lengths tried in order until the page fits the response budget. */
export const LIST_PROMOTIONS_TEXT_EXCERPT_STEPS: readonly number[] = [
    MCP_TEXT_EXCERPT_CHARS,
    Math.floor(MCP_TEXT_EXCERPT_CHARS / 2),
    Math.floor(MCP_TEXT_EXCERPT_CHARS / 4),
    Math.floor(MCP_TEXT_EXCERPT_CHARS / 10)
];

/**
 * Input schema of `list_promotions`. One flat object; the rule between fields
 * lives in the `superRefine`.
 */
export const ListPromotionsInputSchema = z
    .object({
        vertical: ListingToolVerticalSchema.optional().describe(
            'Only promotions of listings of this vertical. Omit for every vertical that has promotions. Required when listingId is given. A vertical without promotions is refused.'
        ),
        listingId: z
            .uuid()
            .optional()
            .describe(
                "Only promotions that apply to this listing, including the ones that apply to all the user's listings of its vertical (its id from list_my_listings; needs vertical). A listing that does not exist or is not the connected user's is reported as not found."
            ),
        status: z
            .enum(LIST_PROMOTIONS_STATUS_FILTERS)
            .default(LIST_PROMOTIONS_DEFAULT_STATUS)
            .describe(
                'Only promotions in this state: active (default), scheduled (starts later), paused, draft, ended or all.'
            ),
        page: z.number().int().min(1).default(1).describe('Page number, starting at 1.'),
        pageSize: z
            .number()
            .int()
            .min(1)
            .max(MCP_LIST_MAX_PAGE_SIZE)
            .default(LIST_PROMOTIONS_DEFAULT_PAGE_SIZE)
            .describe(`Promotions per page, up to ${MCP_LIST_MAX_PAGE_SIZE}.`)
    })
    .strict()
    .superRefine((input, ctx) => {
        if (input.listingId !== undefined && input.vertical === undefined) {
            ctx.addIssue({
                code: 'custom',
                path: ['vertical'],
                message: 'vertical is required when listingId is given'
            });
        }
    });

/** What a promotion gives. The type comes from the row; the money is in cents. */
export type PromotionBenefit =
    | { readonly type: 'percentage'; readonly value: number }
    | { readonly type: 'fixed'; readonly value: number }
    | { readonly type: 'free_night' }
    | { readonly type: 'special_offer'; readonly text: string };

/** What a promotion applies to, in the result. */
export type PromotionAppliesTo =
    | { readonly kind: 'listing'; readonly id: string; readonly name?: string }
    | { readonly kind: 'all_listings'; readonly vertical: ListingToolVertical };

/** One promotion in the result. */
export interface PromotionSummary {
    /** Promotion id. */
    readonly id: string;
    /** The vertical of the listings it applies to. */
    readonly vertical: ListingToolVertical;
    /** One listing, or all the owner's listings of that vertical. */
    readonly appliesTo: PromotionAppliesTo;
    /** The title the owner wrote. */
    readonly title: string;
    /** The description (an excerpt, see `textTruncated`), `null` when none. */
    readonly description: string | null;
    /** `true` when `description` or a special offer text was cut to fit the budget. */
    readonly textTruncated: boolean;
    /** What it gives. */
    readonly benefit: PromotionBenefit;
    /** Minimum nights, `null` when the row has none. */
    readonly minNights: number | null;
    /** Start (ISO 8601). */
    readonly validFrom: string;
    /** End (ISO 8601), `null` for no end. */
    readonly validUntil: string | null;
    /** Weekly window in which it is in force, `null` when it holds all period. */
    readonly window: {
        readonly weekdays: readonly number[];
        readonly startTime: string;
        readonly endTime: string;
    } | null;
    /** `all` = open audience, `vip` = only VIP tourists. */
    readonly audience: 'all' | 'vip';
    /** Derived state. */
    readonly status: PromotionStatus;
    /** `true` when it was paused because the plan stopped including "Solo VIP". */
    readonly pausedByPlan: boolean;
    /** Redemptions used and the cap (`null` for no cap); `null` when the row has no cap. */
    readonly redemptions: { readonly used: number; readonly max: number | null } | null;
}

/**
 * One of the connected owner's own listings, in the result. Lets the model tell
 * a listing that is theirs from a foreign or unknown id it was asked about
 * (HOS-2993): the promotions must never be narrated for an id that is not here.
 */
export interface OwnListingRef {
    /** Listing id. */
    readonly id: string;
    /** The listing's vertical. */
    readonly vertical: ListingToolVertical;
    /** The listing's name. */
    readonly name: string;
}

/** Result of `list_promotions`. */
export interface ListPromotionsResult {
    /** The requested page. */
    readonly items: readonly PromotionSummary[];
    /** Promotions that match the filters, all pages. */
    readonly total: number;
    /** The page returned. */
    readonly page: number;
    /** The page size used. */
    readonly pageSize: number;
    /** `true` when more promotions follow this page. */
    readonly hasMore: boolean;
    /** Promotions per state under the vertical and listing filters (the status filter does not narrow it). */
    readonly countsByStatus: Readonly<Record<PromotionStatus, number>>;
    /**
     * The connected owner's listings in a vertical that has promotions (compact:
     * names are cut, at most {@link LIST_PROMOTIONS_OWN_LISTINGS_MAX}). When
     * `ownListingsPartial` is absent, a listing id the person mentions that is
     * not in this list is not theirs (or does not exist): say it was not found
     * among their listings and do not present any promotion as belonging to it.
     * Omitted when the listings could not be read (then `ownListingsPartial`).
     */
    readonly ownListings?: readonly OwnListingRef[];
    /**
     * Present and `true` when `ownListings` is not the full list (cut, trimmed
     * to fit, or unreadable): a listing missing from it may still be theirs, so
     * never say it is not theirs; say you cannot confirm it from here and give
     * the link.
     */
    readonly ownListingsPartial?: true;
    /** Present and `true` when the result may be partial: tell the user. */
    readonly incomplete?: true;
    /** Where the owner manages their promotions. */
    readonly action: ToolAction;
}

/** The portal destination to manage promotions, taken from the scope's `manage` data. */
function manageDestination(args: {
    readonly scope: OwnerPromotionScope;
    readonly listingId: string | undefined;
}): PortalDestination {
    const { scope, listingId } = args;
    const vertical = scope.vertical as ListingToolVertical;
    const isListingVertical = (LISTING_TOOL_VERTICALS as readonly string[]).includes(vertical);
    if (scope.manage.kind === 'editor_section' && isListingVertical) {
        return listingId === undefined
            ? { kind: 'ownerListings', vertical }
            : {
                  kind: 'listingEditor',
                  vertical,
                  id: listingId,
                  section: scope.manage.sectionId as PortalEditorTarget
              };
    }
    return accountPageDestination({ scope });
}

/**
 * The account page a scope declares. The page key comes from the registry, so a
 * future vertical with its own account page links there, not to promotions.
 */
function accountPageDestination(args: { readonly scope: OwnerPromotionScope }): PortalDestination {
    const { manage } = args.scope;
    const page = manage.kind === 'account_page' ? manage.page : 'promotions';
    return { kind: 'page', page } as PortalDestination;
}

/** `{ name }` when the listing name is known, nothing otherwise. */
function nameOf(name: string | undefined): { readonly name?: string } {
    return name === undefined || name === '' ? {} : { name };
}

/** `true` only for a paused promotion the plan paused: the stamp means nothing on other states. */
function isPausedByPlan(args: {
    readonly status: PromotionStatus;
    readonly vipPausedAt: Date | null | undefined;
}): boolean {
    return args.status === 'paused' && args.vipPausedAt != null;
}

/** Builds an action from a destination. */
function toAction(args: {
    readonly destination: PortalDestination;
    readonly locale: Parameters<typeof buildPortalUrl>[0]['locale'];
}): ToolAction {
    return {
        url: buildPortalUrl({
            destination: args.destination,
            locale: args.locale,
            siteUrl: env.HOSPEDA_SITE_URL
        }),
        label: describePortalDestination({ destination: args.destination })
    };
}

/** Maps the row's benefit. The type is the row's own; no vertical is consulted. */
function toBenefit(args: { readonly entry: PromotionEntry; readonly textChars: number }): {
    readonly benefit: PromotionBenefit;
    readonly truncated: boolean;
} {
    const { row } = args.entry;
    switch (row.discountType) {
        case OwnerPromotionDiscountTypeEnum.PERCENTAGE:
            return { benefit: { type: 'percentage', value: row.discountValue }, truncated: false };
        case OwnerPromotionDiscountTypeEnum.FIXED:
            return { benefit: { type: 'fixed', value: row.discountValue }, truncated: false };
        case OwnerPromotionDiscountTypeEnum.FREE_NIGHT:
            return { benefit: { type: 'free_night' }, truncated: false };
        default: {
            const text = excerptText({ text: row.description ?? '', maxChars: args.textChars });
            return {
                benefit: { type: 'special_offer', text: text.text },
                truncated: text.truncated
            };
        }
    }
}

/** Projects the page entries to summaries, excerpting text to `textChars`. */
function toSummaries(args: {
    readonly entries: readonly {
        readonly entry: PromotionEntry;
        readonly status: PromotionStatus;
    }[];
    readonly names: ReadonlyMap<string, string>;
    readonly textChars: number;
}): PromotionSummary[] {
    return args.entries.map(({ entry, status }) => {
        const { row, scope, target } = entry;
        const vertical = scope.vertical as ListingToolVertical;
        const { benefit, truncated: benefitCut } = toBenefit({ entry, textChars: args.textChars });
        // A free-text offer already carries the description as its text.
        const description =
            benefit.type === 'special_offer' || !row.description
                ? null
                : excerptText({ text: row.description, maxChars: args.textChars });
        const hasWindow = Array.isArray(row.windowWeekdays) && row.windowWeekdays.length > 0;
        return {
            id: row.id,
            vertical,
            appliesTo:
                target.kind === 'listing'
                    ? {
                          kind: 'listing',
                          id: target.id,
                          // Omitted when the listing is not in the owner's list (archived, or past its cap).
                          ...nameOf(args.names.get(`${vertical}:${target.id}`))
                      }
                    : { kind: 'all_listings', vertical },
            title: row.title,
            description: description === null ? null : description.text,
            textTruncated: benefitCut || (description?.truncated ?? false),
            benefit,
            minNights: row.minNights ?? null,
            validFrom: row.validFrom.toISOString(),
            validUntil: row.validUntil ? row.validUntil.toISOString() : null,
            window: hasWindow
                ? {
                      weekdays: row.windowWeekdays ?? [],
                      startTime: row.windowStart ?? '',
                      endTime: row.windowEnd ?? ''
                  }
                : null,
            audience: row.touristAudience === TouristAudienceEnum.VIP ? 'vip' : 'all',
            status,
            pausedByPlan: isPausedByPlan({ status, vipPausedAt: row.vipPausedAt }),
            redemptions:
                row.maxRedemptions == null
                    ? row.currentRedemptions > 0
                        ? { used: row.currentRedemptions, max: null }
                        : null
                    : { used: row.currentRedemptions, max: row.maxRedemptions }
        };
    });
}

/**
 * Builds the page with the longest excerpt that keeps the result inside the
 * response budget. When even the shortest excerpt does not fit, the own
 * listings list shrinks to its fallback size (and is reported as partial).
 */
function fitToBudget(args: {
    readonly build: (input: {
        readonly textChars: number;
        readonly ownListingsMax: number;
    }) => ListPromotionsResult;
}): ListPromotionsResult {
    const steps = LIST_PROMOTIONS_TEXT_EXCERPT_STEPS;
    for (const textChars of steps) {
        const result = args.build({ textChars, ownListingsMax: LIST_PROMOTIONS_OWN_LISTINGS_MAX });
        if (measureResultChars({ value: result }) <= MCP_RESULT_MAX_CHARS) {
            return result;
        }
    }
    return args.build({
        textChars: steps[steps.length - 1] ?? 0,
        ownListingsMax: LIST_PROMOTIONS_OWN_LISTINGS_FALLBACK_MAX
    });
}

/** `true` when a promotion applies to the listing: its own target, or the owner-wide one of its vertical. */
function appliesToListing(args: {
    readonly target: PromotionTarget;
    readonly scopeVertical: string;
    readonly vertical: string;
    readonly listingId: string;
}): boolean {
    const { target, scopeVertical, vertical, listingId } = args;
    return target.kind === 'listing' ? target.id === listingId : scopeVertical === vertical;
}

/**
 * The caller's own listings, `undefined` when they cannot be read (never
 * throws): the promotions are still useful, so the tool degrades by omitting
 * `ownListings` instead of failing.
 */
async function readOwnListingsSafely({ actor }: { readonly actor: Actor }) {
    try {
        const mine = await readMyListings({ actor });
        if (mine.error) {
            apiLogger.warn(
                { code: mine.error.code },
                'list_promotions could not read the owner listings; omitting ownListings'
            );
            return undefined;
        }
        return mine.data;
    } catch (error) {
        apiLogger.warn(
            { error: error instanceof Error ? error.message : String(error) },
            'list_promotions could not read the owner listings; omitting ownListings'
        );
        return undefined;
    }
}

/**
 * `list_promotions`: read-only, available to an unverified email exactly as the
 * other owner reads are (`READ_OWN`), visible to whoever may view their own
 * promotions.
 */
export const listPromotionsTool = defineTool({
    name: 'list_promotions',
    title: 'Mis promociones',
    description: DESCRIPTIONS.mcp,
    inputSchema: ListPromotionsInputSchema,
    agentInput: buildListPromotionsAgentInput({ description: DESCRIPTIONS.agent }),
    isWrite: false,
    emailUnverifiedOperation: 'READ_OWN',
    requiredPermissions: [PermissionEnum.OWNER_PROMOTION_VIEW_OWN],
    refusalAction: ({ error, input }) => {
        const ref = readListingRef({ input, idKey: 'listingId' });
        return ref === undefined ? undefined : listingRefusalLink({ error, ref });
    },
    handler: async ({
        actor,
        input,
        context
    }): Promise<ToolHandlerResult<ListPromotionsResult>> => {
        if (!actor.permissions.includes(PermissionEnum.OWNER_PROMOTION_VIEW_OWN)) {
            return {
                error: {
                    code: ServiceErrorCode.FORBIDDEN,
                    message: 'Permission denied: promotion view permission required'
                }
            };
        }
        const { vertical, listingId, status, page, pageSize } = input;
        const scopes = readPromotionScopes();
        const verticalScopes = Object.values(scopes).filter(
            (scope) => vertical === undefined || scope.vertical === vertical
        );
        if (verticalScopes.length === 0) {
            return {
                error: {
                    code: ServiceErrorCode.VALIDATION_ERROR,
                    message: `No promotions for vertical ${vertical}`,
                    reason: NO_PROMOTIONS_FOR_VERTICAL_REASON,
                    details: {
                        field: 'vertical',
                        message: `La vertical «${vertical}» no tiene promociones.`
                    },
                    kind: 'denied'
                }
            };
        }
        if (listingId !== undefined && vertical !== undefined) {
            const admitted = await readOwnListingRow({ actor, vertical, id: listingId });
            if (admitted.error) {
                return admitted.error;
            }
        }

        const read = await readOwnerPromotions({ actor });
        if (read.error) {
            return { error: read.error };
        }
        const now = getClock().clock.now();
        const inScope = read.data.entries
            .filter(
                ({ scope, target }) =>
                    (vertical === undefined || scope.vertical === vertical) &&
                    (listingId === undefined ||
                        vertical === undefined ||
                        appliesToListing({
                            target,
                            scopeVertical: scope.vertical,
                            vertical,
                            listingId
                        }))
            )
            .map((entry) => ({
                entry,
                status: derivePromotionStatus({
                    lifecycleState: entry.row.lifecycleState,
                    validFrom: entry.row.validFrom,
                    validUntil: entry.row.validUntil,
                    now
                })
            }));

        const countsByStatus = Object.fromEntries(
            PROMOTION_STATUSES.map((s) => [s, inScope.filter((e) => e.status === s).length])
        ) as Record<PromotionStatus, number>;
        const matching = inScope.filter((e) => status === 'all' || e.status === status);
        const pageItems = matching.slice((page - 1) * pageSize, page * pageSize);

        let incomplete = read.data.truncated;
        const names = new Map<string, string>();
        const mine = await readOwnListingsSafely({ actor });
        const promotionVerticals = new Set(verticalScopes.map((scope) => scope.vertical));
        const allOwnListings: OwnListingRef[] = [];
        let ownListingsUnreadable = false;
        if (mine === undefined) {
            ownListingsUnreadable = true;
        } else {
            for (const listing of mine.listings) {
                names.set(`${listing.vertical}:${listing.id}`, listing.name);
                if (promotionVerticals.has(listing.vertical)) {
                    allOwnListings.push({
                        id: listing.id,
                        vertical: listing.vertical,
                        name: excerptText({
                            text: listing.name,
                            maxChars: LIST_PROMOTIONS_OWN_LISTING_NAME_CHARS
                        }).text
                    });
                }
            }
            incomplete = incomplete || mine.hasMore;
        }
        const ownListingsHasMore = mine?.hasMore === true;

        const pausedByPlan = pageItems.some(({ entry, status: itemStatus }) =>
            isPausedByPlan({ status: itemStatus, vipPausedAt: entry.row.vipPausedAt })
        );
        const first = pageItems[0]?.entry ?? matching[0]?.entry;
        const firstListingId =
            listingId ?? (first?.target.kind === 'listing' ? first.target.id : undefined);
        const manageScope = first?.scope ?? verticalScopes[0];
        const spansManyTargets =
            vertical === undefined &&
            listingId === undefined &&
            new Set(
                pageItems.map(
                    ({ entry }) =>
                        `${entry.scope.vertical}:${entry.target.kind === 'listing' ? entry.target.id : '*'}`
                )
            ).size > 1;
        const destination: PortalDestination = pausedByPlan
            ? { kind: 'subscription' }
            : spansManyTargets
              ? // Mixed verticals or listings: one listing's editor would be the wrong link.
                { kind: 'page', page: 'promotions' }
              : manageScope === undefined || (first === undefined && vertical === undefined)
                ? // Nothing to open: no listing and no vertical. The account page lists them all.
                  manageScope === undefined
                    ? { kind: 'page', page: 'promotions' }
                    : accountPageDestination({ scope: manageScope })
                : manageDestination({ scope: manageScope, listingId: firstListingId });
        const action = toAction({ destination, locale: context.locale });

        return {
            data: fitToBudget({
                build: ({ textChars, ownListingsMax }) => {
                    const ownListings = allOwnListings.slice(0, ownListingsMax);
                    const ownListingsPartial =
                        ownListingsUnreadable ||
                        ownListingsHasMore ||
                        ownListings.length < allOwnListings.length;
                    return {
                        items: toSummaries({ entries: pageItems, names, textChars }),
                        total: matching.length,
                        page,
                        pageSize,
                        hasMore: page * pageSize < matching.length,
                        countsByStatus,
                        ...(ownListingsUnreadable ? {} : { ownListings }),
                        ...(ownListingsPartial ? { ownListingsPartial: true as const } : {}),
                        ...(incomplete ? { incomplete: true as const } : {}),
                        action
                    };
                }
            })
        };
    }
});
