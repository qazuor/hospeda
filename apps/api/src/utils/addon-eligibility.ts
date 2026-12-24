/**
 * The production wiring of `addonEligibility` (HOS-2292): the inverse-contract
 * entry built over the plan catalog model, the billing coverage + trial ports
 * the listing-access resolver already exposes, and a business-lines port that
 * reads the owner's live listings from `@repo/db`.
 *
 * Billing never imports verticals; it only consumes the port returned here,
 * which `@repo/verticals` builds. The eligibility read fails OPEN at the offer
 * layer (the server rejection is the real control).
 */

import type { VerticalsForBilling } from '@repo/billing-verticals-contract';
import {
    accommodations,
    and,
    eq,
    experiences,
    getDb,
    isNull,
    planCatalogModel,
    venues
} from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import { type AddonEligibilityBusinessLinesPort, createAddonEligibility } from '@repo/verticals';
import { getListingAccessPorts } from './listing-access/ports';

/** The business lines of the owner's live (non-deleted) listings of one vertical. */
export async function ownerBusinessLines(
    userId: string,
    vertical: string,
    listingId?: string
): Promise<readonly string[]> {
    const db = getDb();
    const rows: readonly (readonly string[])[] =
        vertical === VerticalEnum.ACCOMMODATION
            ? (
                  await db
                      .select({ lines: accommodations.businessLines })
                      .from(accommodations)
                      .where(
                          and(
                              eq(accommodations.ownerId, userId),
                              isNull(accommodations.deletedAt),
                              ...(listingId ? [eq(accommodations.id, listingId)] : [])
                          )
                      )
              ).map((row) => row.lines)
            : vertical === VerticalEnum.VENUE
              ? (
                    await db
                        .select({ lines: venues.businessLines })
                        .from(venues)
                        .where(
                            and(
                                eq(venues.ownerId, userId),
                                isNull(venues.deletedAt),
                                ...(listingId ? [eq(venues.id, listingId)] : [])
                            )
                        )
                ).map((row) => row.lines)
              : vertical === VerticalEnum.EXPERIENCE
                ? (
                      await db
                          .select({ lines: experiences.businessLines })
                          .from(experiences)
                          .where(
                              and(
                                  eq(experiences.ownerId, userId),
                                  isNull(experiences.deletedAt),
                                  ...(listingId ? [eq(experiences.id, listingId)] : [])
                              )
                          )
                  ).map((row) => row.lines)
                : [];
    return [...new Set(rows.flat())];
}

const businessLinesPort: AddonEligibilityBusinessLinesPort = {
    findOwnerBusinessLines: async ({ userId, vertical, listingId }) =>
        ownerBusinessLines(userId, vertical, listingId)
};

let testEligibility: VerticalsForBilling['addonEligibility'] | undefined;

/** Injects an eligibility answer in route integration tests; reset after each test. */
export function injectAddonEligibilityForTests(input: {
    readonly addonEligibility?: VerticalsForBilling['addonEligibility'];
}): void {
    testEligibility = input.addonEligibility;
}

/** Builds the production `addonEligibility` port once. */
export function buildAddonEligibility(): VerticalsForBilling['addonEligibility'] {
    if (testEligibility) return testEligibility;
    const { billing, trials } = getListingAccessPorts();
    return createAddonEligibility({
        reader: planCatalogModel,
        billing,
        trials,
        businessLines: businessLinesPort
    }).addonEligibility;
}

/**
 * HOS-3208: the verticals, among `verticals`, where the owner is currently covered (the
 * platform's own `billing.coverage` answer: a live title of any kind, trial and permanent grant
 * included). Rejects when a coverage read fails; the caller decides how to fail.
 */
export async function readOwnerCoveredVerticals(input: {
    readonly userId: string;
    readonly verticals: readonly string[];
}): Promise<readonly string[]> {
    const { billing } = getListingAccessPorts();
    const answers = await Promise.all(
        input.verticals.map(async (vertical) => ({
            vertical,
            covered: (
                await billing.coverage({
                    userId: input.userId,
                    vertical: vertical as VerticalEnum
                })
            ).covered
        }))
    );
    return answers.filter((answer) => answer.covered).map((answer) => answer.vertical);
}
