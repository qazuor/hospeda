/**
 * @file explain-restriction.ts
 * @description Tool `explain_restriction` (HOS-2922, spec §6.3): when the
 * assistant cannot do what the owner asked, it asks this tool WHY and WHERE.
 * The answer carries the three things the owner asked for (2026-12-07): whether
 * Hospeda decided it on purpose, the approved reason, and a link to the exact
 * panel section, never the account home.
 *
 * - **The catalog decides.** `restrictionId` is a closed enum of the catalog's
 *   ids, so the model cannot ask for one that does not exist (AC-10), and the
 *   reason is the approved text, not the model's own words.
 * - **The link is built here**, from a destination and the configured site URL
 *   (`buildPortalUrl`), never by the model (G-3).
 * - **No id is confirmed.** A `listingId` is used only when it is one of the
 *   caller's own listings (the ones `list_my_listings` returns); a foreign or
 *   missing one falls back to the listing list (AC-7, HOS-2335 AC-C4).
 * - **Read only**, `READ_OWN`, with no resource of its own, like `get_help`.
 */

import {
    buildPortalUrl,
    describePortalDestination,
    type PortalListingVertical
} from '@repo/portal-routes';
import { PermissionEnum, PublicationStatusEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { z } from 'zod';
import { getClock } from '../../../utils/clock';
import { env } from '../../../utils/env';
import { apiLogger } from '../../../utils/logger';
import { readMyListings } from '../listing/list-my-listings';
import { LISTING_TOOL_VERTICALS, ListingToolVerticalSchema } from '../listing/listing-services';
import { readSubscriptionBlock } from '../plan/my-plan-block';
import {
    defineTool,
    type ToolAction,
    type ToolContext,
    type ToolHandlerResult
} from '../tool-definition';
import { resolveRestrictionDestination } from './resolve-restriction';
import {
    isDecidedByHospeda,
    RESTRICTION_CATALOG,
    RESTRICTION_IDS,
    type RestrictionEntry,
    type RestrictionId,
    type RestrictionKind,
    type RestrictionOffer
} from './restriction-catalog';

/** Input schema of `explain_restriction`. One flat object. */
export const ExplainRestrictionInputSchema = z
    .object({
        restrictionId: z
            .enum(RESTRICTION_IDS)
            .describe('The restriction to explain; see the tool description.'),
        vertical: ListingToolVerticalSchema.optional().describe(
            'The vertical of the listing the user is talking about (accommodation, venue or experience), from list_my_listings. Omit it when unknown.'
        ),
        listingId: z
            .uuid()
            .optional()
            .describe(
                'The id of the listing the user is talking about, from list_my_listings. Omit it when unknown.'
            )
    })
    .strict();

/** Result of `explain_restriction`. */
export interface ExplainRestrictionResult {
    /** The restriction explained. */
    readonly restrictionId: RestrictionId;
    /** How it came to be. */
    readonly kind: RestrictionKind;
    /** `true` when Hospeda decided it on purpose; `false` when the capability is just not available yet. */
    readonly decidedByHospeda: boolean;
    /** The approved Spanish reason. */
    readonly reason: string;
    /**
     * What the assistant can do instead, when the catalog has an alternative.
     * Distinct from `reason`: always relay it to the user as a question.
     */
    readonly offer?: RestrictionOffer;
    /** The panel page where the owner does it. Absent when `note` asks for the vertical first. */
    readonly action?: ToolAction;
    /** What to do next, when there is no `action` yet. */
    readonly note?: string;
}

/** What the model is told when the link depends on a vertical it did not send. */
export const EXPLAIN_RESTRICTION_VERTICAL_NOTE =
    'The link depends on the kind of listing. Ask the user which listing they mean (accommodation, venue or experience), then call explain_restriction again with its vertical and listingId from list_my_listings. Meanwhile give the reason.';

/** `true` when the listing is published, so the owner can unpublish it. */
function isPublished(listing: { readonly publicationStatus: PublicationStatusEnum }): boolean {
    return listing.publicationStatus === PublicationStatusEnum.PUBLISHED;
}

/** The caller's own listings, `undefined` when they cannot be read (never throws). */
async function readOwnListings({ actor }: { readonly actor: Actor }) {
    try {
        const mine = await readMyListings({ actor });
        return mine.error ? undefined : mine.data.listings;
    } catch (error) {
        apiLogger.warn(
            { error: error instanceof Error ? error.message : String(error) },
            'explain_restriction could not read the owner listings; falling back to list links'
        );
        return undefined;
    }
}

/**
 * Whether the owner has a subscription in the vertical (any vertical when it is
 * unknown). Without the permission to read it, or when it cannot be read, the
 * answer is `true`: the subscription page is a safe place to send them.
 */
async function readHasSubscription({
    actor,
    vertical,
    context
}: {
    readonly actor: Actor;
    readonly vertical?: PortalListingVertical;
    readonly context: ToolContext;
}): Promise<boolean> {
    const canReadPlan = actor.permissions.includes(PermissionEnum.BILLING_VIEW_OWN);
    if (!canReadPlan) {
        return true;
    }
    const block = await readSubscriptionBlock({
        userId: actor.id,
        locale: context.locale,
        now: getClock().clock.now(),
        verticals:
            vertical === undefined
                ? LISTING_TOOL_VERTICALS
                : LISTING_TOOL_VERTICALS.filter((candidate) => candidate === vertical),
        tool: 'explain_restriction'
    });
    if (block.unavailable) {
        return true;
    }
    return Object.keys(block.subscription ?? {}).length > 0;
}

/**
 * `explain_restriction`: read-only, available to an unverified email like the
 * other owner reads (`READ_OWN`).
 */
export const explainRestrictionTool = defineTool({
    name: 'explain_restriction',
    title: 'Explicar por qué algo no se hace por chat',
    description:
        'Explains why the assistant cannot do something from the chat and links the exact panel section where the owner does it. Call it whenever the user asks for something you cannot do, instead of answering only "no puedo". Pick the closest id: rename_listing (change the name of a listing), change_photos (upload or change photos), payments_and_plan (pay, change plan or cancel), edit_calendar (edit the calendar or opening hours), edit_promotion (create or edit a promotion), change_location (change address or location), delete_listing (delete or archive a listing), edit_translations (change translations), account_security (change account email or password), edit_listing_price (change the price of an accommodation or experience). Send "vertical" and "listingId" (from list_my_listings) when the user means a particular listing, so the link opens that listing. Answers with "decidedByHospeda", the approved "reason" and the "action" link. When decidedByHospeda is true, say it is a deliberate Hospeda decision; when false, say it cannot be done from the chat yet. When the result has an "offer", it is something you CAN do instead (it names the tool, for example set_listing_publication to unpublish a listing instead of deleting it): after the reason, relay "offer.text" to the user as a question, and do not repeat the last sentence of the reason yourself. Only call that tool after the user accepts. Always give the reason and the link, in Spanish. If no id fits, use get_help.',
    inputSchema: ExplainRestrictionInputSchema,
    isWrite: false,
    emailUnverifiedOperation: 'READ_OWN',
    handler: async ({
        actor,
        input,
        context
    }): Promise<ToolHandlerResult<ExplainRestrictionResult>> => {
        const entry: RestrictionEntry = RESTRICTION_CATALOG[input.restrictionId];
        const base = {
            restrictionId: entry.id,
            kind: entry.kind,
            decidedByHospeda: isDecidedByHospeda({ kind: entry.kind }),
            reason: entry.reason
        } as const;

        // An account-level page needs no listing: skip the read entirely.
        const needsListings =
            entry.destination.scope !== 'all' || entry.destination.target.kind !== 'page';
        const listings = needsListings ? await readOwnListings({ actor }) : undefined;
        const owned =
            input.listingId === undefined
                ? undefined
                : listings?.find((listing) => listing.id === input.listingId);
        // The offer needs something to act on: an own listing that can be unpublished.
        const canOffer =
            entry.offer !== undefined &&
            (owned === undefined ? (listings ?? []).some(isPublished) : isPublished(owned));
        const withOffer =
            canOffer && entry.offer !== undefined ? { ...base, offer: entry.offer } : base;
        const verticals = [...new Set((listings ?? []).map((listing) => listing.vertical))];
        const vertical =
            owned?.vertical ??
            input.vertical ??
            (verticals.length === 1 ? verticals[0] : undefined);

        const needsPlans =
            entry.destination.scope === 'all' && entry.destination.target.kind === 'subscription';
        const hasSubscription = needsPlans
            ? await readHasSubscription({ actor, vertical, context })
            : false;

        const resolved = resolveRestrictionDestination({
            entry,
            vertical,
            listingId: owned?.id,
            hasSubscription
        });
        if (!resolved.ok) {
            return { data: { ...withOffer, note: EXPLAIN_RESTRICTION_VERTICAL_NOTE } };
        }
        try {
            const url = buildPortalUrl({
                destination: resolved.destination,
                locale: context.locale,
                siteUrl: env.HOSPEDA_SITE_URL
            });
            return {
                data: {
                    ...withOffer,
                    action: {
                        url,
                        label: describePortalDestination({ destination: resolved.destination })
                    }
                }
            };
        } catch (error) {
            apiLogger.warn(
                { error: error instanceof Error ? error.message : String(error) },
                'explain_restriction could not build the panel link'
            );
            return { data: withOffer };
        }
    }
});
