/**
 * @file group-send.ts
 * @description What the history and the detail of a direct email to a group share (HOS-3843):
 * the URL of the detail, the name of the group and the results in reading order.
 */

import {
    DIRECT_EMAIL_SEGMENTS,
    type DirectEmailGroupRecipientStatus,
    DirectEmailGroupRecipientStatusSchema,
    DirectEmailRecipientStatusEnum
} from '@repo/schemas';
import { z } from 'zod';

/** Rows per page when the URL does not say. */
export const GROUP_RECIPIENTS_PAGE_SIZE = 20;

/**
 * URL of the detail. Everything is optional, so the address of an email sent to typed addresses
 * stays clean, and a value nobody understands counts as missing.
 */
export const DirectEmailDetailSearchSchema = z.object({
    resultado: DirectEmailGroupRecipientStatusSchema.optional().catch(undefined),
    page: z.number().int().positive().optional().catch(undefined),
    pageSize: z.number().int().positive().max(100).optional().catch(undefined)
});

/** Search of the detail URL. */
export type DirectEmailDetailSearch = z.infer<typeof DirectEmailDetailSearchSchema>;

/** Every result, from waiting to the ones nobody can tell. */
export const GROUP_RESULTS = [
    DirectEmailRecipientStatusEnum.PENDING,
    DirectEmailRecipientStatusEnum.SENDING,
    DirectEmailRecipientStatusEnum.SENT,
    DirectEmailRecipientStatusEnum.DELIVERED,
    DirectEmailRecipientStatusEnum.OPENED,
    DirectEmailRecipientStatusEnum.BOUNCED,
    DirectEmailRecipientStatusEnum.FAILED,
    DirectEmailRecipientStatusEnum.SUPPRESSED,
    DirectEmailRecipientStatusEnum.NOT_SENT,
    'uncertain'
] as const satisfies readonly DirectEmailGroupRecipientStatus[];

/**
 * Name of a group. The history outlives the catalogue, so a group may no longer be there.
 *
 * @param input.segmentKey - Key stored with the email.
 * @returns The name, or `undefined` for a retired group.
 */
export function findGroupName({ segmentKey }: { readonly segmentKey: string }): string | undefined {
    return DIRECT_EMAIL_SEGMENTS.find(({ key }) => key === segmentKey)?.name;
}
