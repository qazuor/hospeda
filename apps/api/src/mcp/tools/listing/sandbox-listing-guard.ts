/**
 * @file sandbox-listing-guard.ts
 * @description A sandbox (demo) account may edit only DRAFT listings
 * (HOS-2184, `users.is_sandbox_account`).
 *
 * Publishing a sandbox-owned listing is refused twice
 * (`ListingPublicationService.publish` and the SQL clause in
 * `listingPublicationModel.setPublicationStatus`). That alone does not keep a
 * reviewer's words off the public site: a listing that was already PUBLISHED
 * (or UNPUBLISHED_BY_BILLING, ARCHIVED, any non-draft state that can come back
 * online) before the account was flagged would serve the edit. So every
 * listing edit a sandbox account is allowed to make through MCP
 * (`update_listing_basic`, `update_listing_amenities`, both through
 * `authorizeOwnerEdit`) is refused with `SANDBOX_ACCOUNT_READ_ONLY` unless the
 * target row is a DRAFT right now. The status is read fresh, after ownership
 * was proven, so a foreign id still answers not-found and discloses nothing.
 *
 * Fails closed: an unreadable status (missing row, database error) refuses or
 * throws, it never allows the write.
 */

import { accommodations, eq, experiences, getDb, venues } from '@repo/db';
import { PublicationStatusEnum, ServiceErrorCode, VerticalEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { isSandboxActor } from '../../../lib/sandbox-account';
import type { ToolHandlerResult } from '../tool-definition';
import type { ListingToolVertical } from './listing-services';

/**
 * Reads a non-deleted listing's current publication status, or `null` when
 * there is no such row.
 *
 * @param input - Vertical and listing id
 * @returns The status, or `null`
 */
export async function readListingPublicationStatus(input: {
    readonly vertical: ListingToolVertical;
    readonly id: string;
}): Promise<PublicationStatusEnum | null> {
    const db = getDb();
    const table =
        input.vertical === VerticalEnum.ACCOMMODATION
            ? accommodations
            : input.vertical === VerticalEnum.VENUE
              ? venues
              : experiences;
    const [row] = await db
        .select({ status: table.publicationStatus })
        .from(table)
        .where(eq(table.id, input.id))
        .limit(1);
    return (row?.status as PublicationStatusEnum | undefined) ?? null;
}

/** The refusal: same code and neutral message as every other sandbox refusal. */
function sandboxRefusal(): ToolHandlerResult<never> {
    return {
        error: {
            code: ServiceErrorCode.SANDBOX_ACCOUNT_READ_ONLY,
            message: 'Sandbox account: only draft listings can be edited'
        }
    };
}

/**
 * For a sandbox actor, refuses the edit unless the listing is a DRAFT. A
 * regular actor is never affected (no read is made).
 *
 * @param input - Actor, vertical and listing id (ownership already proven)
 * @returns `undefined` to go on, or the refusal to answer with
 */
export async function refuseSandboxEditOfNonDraft(input: {
    readonly actor: Pick<Actor, 'isSandboxAccount'>;
    readonly vertical: ListingToolVertical;
    readonly id: string;
}): Promise<ToolHandlerResult<never> | undefined> {
    if (!isSandboxActor({ actor: input.actor })) return undefined;
    const status = await readListingPublicationStatus({
        vertical: input.vertical,
        id: input.id
    });
    return status === PublicationStatusEnum.DRAFT ? undefined : sandboxRefusal();
}
