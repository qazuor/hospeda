/**
 * @file whatsapp-link-review-request.model.ts
 *
 * Model for `whatsapp_link_review_request` (HOS-2939 spec 6.3). A request is
 * created from the WhatsApp bot by the number that wants to be freed and is
 * resolved by an admin. One open request per number is enforced by a partial
 * unique index; a duplicate insert is absorbed (returns `null`), never thrown.
 * A resolved row is never edited again except for `requester_notified_at`.
 * Logs carry ids only, never the phone.
 */

import {
    and,
    count,
    desc,
    eq,
    exists,
    gte,
    inArray,
    isNull,
    notExists,
    type SQL,
    sql
} from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { users } from '../../schemas/user/user.dbschema.ts';
import { whatsappLinks } from '../../schemas/whatsapp/whatsapp-link.dbschema.ts';
import {
    type SelectWhatsappLinkReviewRequest,
    type WhatsappLinkReviewStatus,
    whatsappLinkReviewRequests
} from '../../schemas/whatsapp/whatsapp-link-review-request.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { failWhatsappModel, findUniqueViolation, logWhatsappOk } from './whatsapp-model-support.ts';

function activeReviewTarget(db: DrizzleClient) {
    return db
        .select({ one: sql`1` })
        .from(whatsappLinks)
        .where(
            and(
                eq(whatsappLinks.id, whatsappLinkReviewRequests.targetLinkId),
                isNull(whatsappLinks.revokedAt)
            )
        );
}

/** Input of {@link WhatsappLinkReviewRequestModel.createPending}. */
export interface CreatePendingLinkReviewInput {
    readonly phoneE164: string;
    readonly requestedInboundId: string | null;
    readonly requesterUserId: string | null;
    readonly targetLinkId: string | null;
    readonly now: Date;
    readonly tx?: DrizzleClient;
}

/** Input of the per-phone lookups. */
export interface LinkReviewPhoneInput {
    readonly phoneE164: string;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappLinkReviewRequestModel.countRequestedSince}. */
export interface CountLinkReviewsSinceInput extends LinkReviewPhoneInput {
    readonly since: Date;
}

/** Input of {@link WhatsappLinkReviewRequestModel.findById} variants. */
export interface LinkReviewByIdInput {
    readonly id: string;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappLinkReviewRequestModel.resolve}. */
export interface ResolveLinkReviewInput {
    readonly id: string;
    readonly status: Extract<WhatsappLinkReviewStatus, 'REVOKED' | 'REJECTED' | 'SUPERSEDED'>;
    /** Null for a system SUPERSEDED (no admin acted). */
    readonly resolvedBy: string | null;
    readonly reason: string | null;
    readonly now: Date;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappLinkReviewRequestModel.markRequesterNotified}. */
export interface MarkLinkReviewNotifiedInput {
    readonly id: string;
    readonly now: Date;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappLinkReviewRequestModel.list}. */
export interface ListLinkReviewsInput {
    readonly status?: WhatsappLinkReviewStatus;
    readonly page: number;
    readonly pageSize: number;
    readonly tx?: DrizzleClient;
}

/** One row of the admin list: the request plus the age of the number's active link. */
export interface LinkReviewListRow {
    readonly request: SelectWhatsappLinkReviewRequest;
    /** `linked_at` of the number's CURRENT active link, null when it has none. */
    readonly activeLinkLinkedAt: Date | null;
}

/** Result of {@link WhatsappLinkReviewRequestModel.list}. */
export interface ListLinkReviewsResult {
    readonly items: readonly LinkReviewListRow[];
    readonly total: number;
}

/** The account that holds a link, as the admin sees it (staff only). */
export interface LinkReviewAccount {
    readonly id: string;
    readonly email: string;
    readonly displayName: string | null;
    readonly lifecycleState: string;
    readonly deletedAt: Date | null;
}

/** Result of {@link WhatsappLinkReviewRequestModel.findDetail}. */
export interface LinkReviewDetailRow {
    readonly request: SelectWhatsappLinkReviewRequest;
    /** The number's CURRENT active link, null when it has none any more. */
    readonly activeLink: { readonly id: string; readonly linkedAt: Date } | null;
    /** The account holding the active link. */
    readonly activeLinkAccount: LinkReviewAccount | null;
    /** The account whose code the requester sent (D-6), when known. */
    readonly requesterAccount: LinkReviewAccount | null;
}

/** Model for the `whatsapp_link_review_request` table. */
export class WhatsappLinkReviewRequestModel extends BaseModelImpl<SelectWhatsappLinkReviewRequest> {
    protected table = whatsappLinkReviewRequests;
    public entityName = 'whatsappLinkReviewRequest';

    protected getTableName(): string {
        return 'whatsappLinkReviewRequests';
    }

    /**
     * Creates a `PENDING` request. A second open request for the same number
     * hits the partial unique index and is absorbed.
     *
     * @returns The new row, or null when the number already has an open request.
     * @throws DbError for any other failure.
     */
    async createPending(
        input: CreatePendingLinkReviewInput
    ): Promise<SelectWhatsappLinkReviewRequest | null> {
        const context = { requestedInboundId: input.requestedInboundId };
        try {
            const [row] = await this.getClient(input.tx)
                .insert(whatsappLinkReviewRequests)
                .values({
                    phoneE164: input.phoneE164,
                    status: 'PENDING',
                    requestedAt: input.now,
                    requestedInboundId: input.requestedInboundId,
                    requesterUserId: input.requesterUserId,
                    targetLinkId: input.targetLinkId
                })
                .returning();
            if (!row) throw new Error('whatsapp_link_review_request insert returned no row');
            logWhatsappOk({
                entity: this.entityName,
                method: 'createPending',
                context,
                result: { id: row.id }
            });
            return row;
        } catch (error) {
            if (findUniqueViolation(error)) return null;
            failWhatsappModel({ entity: this.entityName, method: 'createPending', context, error });
        }
    }

    /**
     * The open request of a number, if any.
     *
     * @throws DbError if the query fails.
     */
    async findPendingByPhone(
        input: LinkReviewPhoneInput
    ): Promise<SelectWhatsappLinkReviewRequest | null> {
        return this.first({
            method: 'findPendingByPhone',
            where: and(
                eq(whatsappLinkReviewRequests.phoneE164, input.phoneE164),
                eq(whatsappLinkReviewRequests.status, 'PENDING')
            ),
            tx: input.tx
        });
    }

    /**
     * Counts the requests of a number created at or after `since`, resolved ones
     * included (the 3-per-30-days cap, spec 6.5).
     *
     * @throws DbError if the query fails.
     */
    async countRequestedSince(input: CountLinkReviewsSinceInput): Promise<number> {
        try {
            const [row] = await this.getClient(input.tx)
                .select({ total: count() })
                .from(whatsappLinkReviewRequests)
                .where(
                    and(
                        eq(whatsappLinkReviewRequests.phoneE164, input.phoneE164),
                        gte(whatsappLinkReviewRequests.requestedAt, input.since)
                    )
                );
            return Number(row?.total ?? 0);
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'countRequestedSince',
                context: {},
                error
            });
        }
    }

    /**
     * The most recent `REJECTED` request of a number resolved at or after
     * `since` (the 7-day cooldown, spec 6.5).
     *
     * @throws DbError if the query fails.
     */
    async findLastRejectedSince(
        input: CountLinkReviewsSinceInput
    ): Promise<SelectWhatsappLinkReviewRequest | null> {
        return this.first({
            method: 'findLastRejectedSince',
            where: and(
                eq(whatsappLinkReviewRequests.phoneE164, input.phoneE164),
                eq(whatsappLinkReviewRequests.status, 'REJECTED'),
                gte(whatsappLinkReviewRequests.resolvedAt, input.since)
            ),
            orderBy: desc(whatsappLinkReviewRequests.resolvedAt),
            tx: input.tx
        });
    }

    /**
     * Reads a request and locks it (`SELECT ... FOR UPDATE`) for the rest of the
     * transaction, so two admins cannot resolve it twice. Requires `tx`.
     *
     * @throws DbError if the query fails.
     */
    async findByIdForUpdate(
        input: LinkReviewByIdInput & { readonly tx: DrizzleClient }
    ): Promise<SelectWhatsappLinkReviewRequest | null> {
        try {
            const [row] = await input.tx
                .select()
                .from(whatsappLinkReviewRequests)
                .where(eq(whatsappLinkReviewRequests.id, input.id))
                .limit(1)
                .for('update');
            return row ?? null;
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'findByIdForUpdate',
                context: { id: input.id },
                error
            });
        }
    }

    /**
     * Closes a `PENDING` request. The `status = 'PENDING'` condition makes a
     * second resolution a no-op.
     *
     * @returns The resolved row, or null when it was not pending.
     * @throws DbError if the update fails.
     */
    async resolve(input: ResolveLinkReviewInput): Promise<SelectWhatsappLinkReviewRequest | null> {
        const context = { id: input.id, status: input.status, resolvedBy: input.resolvedBy };
        try {
            const rows = await this.getClient(input.tx)
                .update(whatsappLinkReviewRequests)
                .set({
                    status: input.status,
                    resolvedAt: input.now,
                    resolvedBy: input.resolvedBy,
                    resolutionReason: input.reason,
                    updatedAt: input.now
                })
                .where(
                    and(
                        eq(whatsappLinkReviewRequests.id, input.id),
                        eq(whatsappLinkReviewRequests.status, 'PENDING')
                    )
                )
                .returning();
            logWhatsappOk({
                entity: this.entityName,
                method: 'resolve',
                context,
                result: { resolved: rows.length }
            });
            return rows[0] ?? null;
        } catch (error) {
            failWhatsappModel({ entity: this.entityName, method: 'resolve', context, error });
        }
    }

    /**
     * Marks the open request of a number `SUPERSEDED` (its link was revoked by
     * another path, spec 6.3).
     *
     * @returns The superseded row, or null when the number had no open request.
     * @throws DbError if the update fails.
     */
    async supersedePendingForPhone(
        input: LinkReviewPhoneInput & { readonly now: Date }
    ): Promise<SelectWhatsappLinkReviewRequest | null> {
        const pending = await this.findPendingByPhone(input);
        if (!pending) return null;
        return this.resolve({
            id: pending.id,
            status: 'SUPERSEDED',
            resolvedBy: null,
            reason: null,
            now: input.now,
            tx: input.tx
        });
    }

    /**
     * The oldest request of a number that an admin resolved (REVOKED or
     * REJECTED) and whose outcome the bot has not told yet (spec D-5).
     *
     * @throws DbError if the query fails.
     */
    async findUnnotifiedResolvedByPhone(
        input: LinkReviewPhoneInput
    ): Promise<SelectWhatsappLinkReviewRequest | null> {
        return this.first({
            method: 'findUnnotifiedResolvedByPhone',
            where: and(
                eq(whatsappLinkReviewRequests.phoneE164, input.phoneE164),
                inArray(whatsappLinkReviewRequests.status, ['REVOKED', 'REJECTED']),
                isNull(whatsappLinkReviewRequests.requesterNotifiedAt)
            ),
            orderBy: desc(whatsappLinkReviewRequests.resolvedAt),
            tx: input.tx
        });
    }

    /**
     * Records that the requester was told (once): only a row still unnotified.
     *
     * @returns `true` when this call set it.
     * @throws DbError if the update fails.
     */
    async markRequesterNotified(input: MarkLinkReviewNotifiedInput): Promise<boolean> {
        const context = { id: input.id };
        try {
            const rows = await this.getClient(input.tx)
                .update(whatsappLinkReviewRequests)
                .set({ requesterNotifiedAt: input.now, updatedAt: input.now })
                .where(
                    and(
                        eq(whatsappLinkReviewRequests.id, input.id),
                        isNull(whatsappLinkReviewRequests.requesterNotifiedAt)
                    )
                )
                .returning({ id: whatsappLinkReviewRequests.id });
            logWhatsappOk({
                entity: this.entityName,
                method: 'markRequesterNotified',
                context,
                result: { marked: rows.length }
            });
            return rows.length > 0;
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'markRequesterNotified',
                context,
                error
            });
        }
    }

    /**
     * Persists `SUPERSEDED` on every `PENDING` request whose target link is no
     * longer active (spec 6.3: the admin listing marks it when it reads it).
     * Covers the owner unlinking, a later relink of the same number to a
     * different link, and a target link gone altogether. Run before the admin
     * list and detail so the stored status, the filter and the display agree.
     *
     * @param input.now - Resolution time to stamp.
     * @param input.id - Restrict the sweep to one request (detail view).
     * @returns How many requests were superseded.
     * @throws DbError if the update fails.
     */
    async supersedeStale(input: {
        readonly now: Date;
        readonly id?: string;
        readonly tx?: DrizzleClient;
    }): Promise<number> {
        try {
            const db = this.getClient(input.tx);
            const rows = await db
                .update(whatsappLinkReviewRequests)
                .set({ status: 'SUPERSEDED', resolvedAt: input.now, updatedAt: input.now })
                .where(
                    and(
                        eq(whatsappLinkReviewRequests.status, 'PENDING'),
                        input.id ? eq(whatsappLinkReviewRequests.id, input.id) : undefined,
                        notExists(activeReviewTarget(db))
                    )
                )
                .returning({ id: whatsappLinkReviewRequests.id });
            logWhatsappOk({
                entity: this.entityName,
                method: 'supersedeStale',
                context: { id: input.id ?? null },
                result: { superseded: rows.length }
            });
            return rows.length;
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'supersedeStale',
                context: { id: input.id ?? null },
                error
            });
        }
    }

    /** Reads pending reviews which would remain pending after the list's sweep. */
    async summarizeActivePending() {
        const db = this.getClient();
        const table = whatsappLinkReviewRequests;
        const [row] = await db
            .select({
                count: count(),
                oldestAt: sql<Date | null>`min(${table.requestedAt})`.mapWith(table.requestedAt)
            })
            .from(table)
            .where(and(eq(table.status, 'PENDING'), exists(activeReviewTarget(db))));
        return { count: row?.count ?? 0, oldestAt: row?.oldestAt ?? null };
    }

    /**
     * Admin list, newest first, optionally filtered by status, with the
     * `linked_at` of each number's current active link.
     *
     * @throws DbError if the query fails.
     */
    async list(input: ListLinkReviewsInput): Promise<ListLinkReviewsResult> {
        const where = input.status
            ? eq(whatsappLinkReviewRequests.status, input.status)
            : undefined;
        try {
            const db = this.getClient(input.tx);
            const rows = await db
                .select({
                    request: whatsappLinkReviewRequests,
                    activeLinkLinkedAt: whatsappLinks.linkedAt
                })
                .from(whatsappLinkReviewRequests)
                .leftJoin(
                    whatsappLinks,
                    and(
                        eq(whatsappLinks.phoneE164, whatsappLinkReviewRequests.phoneE164),
                        isNull(whatsappLinks.revokedAt)
                    )
                )
                .where(where)
                .orderBy(desc(whatsappLinkReviewRequests.requestedAt))
                .limit(input.pageSize)
                .offset((input.page - 1) * input.pageSize);
            const [totalRow] = await db
                .select({ total: count() })
                .from(whatsappLinkReviewRequests)
                .where(where);
            return {
                items: rows.map((row) => ({
                    request: row.request,
                    activeLinkLinkedAt: row.activeLinkLinkedAt ?? null
                })),
                total: Number(totalRow?.total ?? 0)
            };
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'list',
                context: { status: input.status ?? null, page: input.page },
                error
            });
        }
    }

    /**
     * Admin detail: the request, the number's CURRENT active link with its
     * account, and the requester account (D-6). Staff-only data.
     *
     * @returns The detail, or null for an unknown id.
     * @throws DbError if a query fails.
     */
    async findDetail(input: LinkReviewByIdInput): Promise<LinkReviewDetailRow | null> {
        try {
            const db = this.getClient(input.tx);
            const [request] = await db
                .select()
                .from(whatsappLinkReviewRequests)
                .where(eq(whatsappLinkReviewRequests.id, input.id))
                .limit(1);
            if (!request) return null;
            const [active] = await db
                .select({
                    id: whatsappLinks.id,
                    linkedAt: whatsappLinks.linkedAt,
                    userId: whatsappLinks.userId
                })
                .from(whatsappLinks)
                .where(
                    and(
                        eq(whatsappLinks.phoneE164, request.phoneE164),
                        isNull(whatsappLinks.revokedAt)
                    )
                )
                .limit(1);
            const accountOf = async (userId: string | null): Promise<LinkReviewAccount | null> => {
                if (!userId) return null;
                const [account] = await db
                    .select({
                        id: users.id,
                        email: users.email,
                        displayName: users.displayName,
                        lifecycleState: users.lifecycleState,
                        deletedAt: users.deletedAt
                    })
                    .from(users)
                    .where(eq(users.id, userId))
                    .limit(1);
                return account ?? null;
            };
            return {
                request,
                activeLink: active ? { id: active.id, linkedAt: active.linkedAt } : null,
                activeLinkAccount: await accountOf(active?.userId ?? null),
                requesterAccount: await accountOf(request.requesterUserId)
            };
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'findDetail',
                context: { id: input.id },
                error
            });
        }
    }

    /** Shared body of the single-row lookups. */
    private async first(input: {
        readonly method: string;
        readonly where: SQL | undefined;
        readonly orderBy?: SQL;
        readonly tx?: DrizzleClient;
    }): Promise<SelectWhatsappLinkReviewRequest | null> {
        try {
            const query = this.getClient(input.tx)
                .select()
                .from(whatsappLinkReviewRequests)
                .where(input.where)
                .$dynamic();
            const [row] = await (input.orderBy ? query.orderBy(input.orderBy) : query).limit(1);
            return row ?? null;
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: input.method,
                context: {},
                error
            });
        }
    }
}

/** Singleton instance of {@link WhatsappLinkReviewRequestModel}. */
export const whatsappLinkReviewRequestModel = new WhatsappLinkReviewRequestModel();
