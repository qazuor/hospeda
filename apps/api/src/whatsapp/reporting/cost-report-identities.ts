/**
 * Identity of the people in the staff cost report (HOS-2185 T-050 follow-up):
 * the `name` and `email` next to each `userId`.
 *
 * The identity of a whole page comes from ONE batched users read (never one
 * read per row). A row carries personal data only when it has a `userId` AND
 * that user still exists and is not soft-deleted; the anonymised bucket of
 * deleted users (`userId: null`) and a vanished or deleted user get `null` for
 * both, so the report never shows a person who has left.
 *
 * @module whatsapp/reporting/cost-report-identities
 */

import { userModel } from '@repo/db';
import type { WhatsAppCostReportBaseRow, WhatsAppCostReportRow } from '@repo/schemas';

/** The columns of a user the report reads. */
export interface CostReportIdentityUser {
    readonly id: string;
    readonly email: string;
    readonly displayName?: string | null;
    readonly firstName?: string | null;
    readonly lastName?: string | null;
    /** Set when the user is soft-deleted. */
    readonly deletedAt?: Date | null;
}

/** Ports of {@link attachWhatsAppCostReportIdentities}; injected so tests use fakes. */
export interface WhatsAppCostReportIdentityDeps {
    /** One batched read of users by id; ids that do not exist are simply absent. */
    readonly findUsersByIds: (ids: readonly string[]) => Promise<readonly CostReportIdentityUser[]>;
}

/** Input of {@link attachWhatsAppCostReportIdentities}. */
export interface AttachWhatsAppCostReportIdentitiesInput {
    /** The rows of ONE page (identity is resolved for these only). */
    readonly rows: readonly WhatsAppCostReportBaseRow[];
    /** Injected ports; the real ones when omitted. */
    readonly deps?: WhatsAppCostReportIdentityDeps;
}

/** The real port: the user model's batched `findByIds` (one `WHERE id IN (...)`). */
export function createDefaultWhatsAppCostReportIdentityDeps(): WhatsAppCostReportIdentityDeps {
    return { findUsersByIds: (ids) => userModel.findByIds(ids) };
}

/** Display name: `displayName`, else `firstName lastName`, else `null`. */
function resolveName({ user }: { readonly user: CostReportIdentityUser }): string | null {
    const display = user.displayName?.trim();
    if (display) return display;
    const full = [user.firstName, user.lastName]
        .map((part) => part?.trim())
        .filter((part): part is string => Boolean(part))
        .join(' ');
    return full === '' ? null : full;
}

/**
 * Adds `name` and `email` to every row of a page with a single users read.
 *
 * @param input - See {@link AttachWhatsAppCostReportIdentitiesInput}
 * @returns The same rows, in the same order, each with `name` and `email`
 *   (`null` when the row has no live user)
 *
 * @example
 * ```ts
 * const items = await attachWhatsAppCostReportIdentities({ rows: page });
 * ```
 */
export async function attachWhatsAppCostReportIdentities(
    input: AttachWhatsAppCostReportIdentitiesInput
): Promise<readonly WhatsAppCostReportRow[]> {
    const { rows } = input;
    const deps = input.deps ?? createDefaultWhatsAppCostReportIdentityDeps();

    const userIds = [...new Set(rows.flatMap((row) => (row.userId === null ? [] : [row.userId])))];
    const users = userIds.length === 0 ? [] : await deps.findUsersByIds(userIds);
    const liveUsers = new Map(
        users.filter((user) => !user.deletedAt).map((user) => [user.id, user])
    );

    return rows.map((row) => {
        const user = row.userId === null ? undefined : liveUsers.get(row.userId);
        return {
            ...row,
            name: user ? resolveName({ user }) : null,
            email: user ? user.email : null
        };
    });
}
