/**
 * @file whatsapp-pending-action.model.ts
 *
 * Model for `whatsapp_pending_action` (HOS-2185 T-016, spec 6.6, AC-8). A write
 * action awaiting the user's confirmation. Resolution is ONE conditional UPDATE
 * (unresolved, not expired, owned by the user), so Enviar and Cancelar cannot
 * both win.
 */

import { and, asc, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import {
    type SelectWhatsappPendingAction,
    type WhatsappPendingActionResolution,
    whatsappPendingActions
} from '../../schemas/whatsapp/whatsapp-pending-action.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { failWhatsappModel, logWhatsappOk } from './whatsapp-model-support.ts';

/** Input of {@link WhatsappPendingActionModel.create}. */
export interface CreatePendingActionInput {
    readonly userId: string;
    readonly toolName: string;
    /** Validated tool input, executed as previewed on confirmation. */
    readonly input: Record<string, unknown>;
    readonly previewText: string;
    readonly confirmationToken?: string | null;
    readonly expiresAt: Date;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappPendingActionModel.resolveOnce}. */
export interface ResolvePendingActionInput {
    readonly id: string;
    readonly userId: string;
    readonly resolution: WhatsappPendingActionResolution;
    readonly now: Date;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappPendingActionModel.listActiveByUser}. */
export interface ListActivePendingActionsInput {
    readonly userId: string;
    readonly now: Date;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappPendingActionModel.expireLiveBySubject}. */
export interface ExpireLivePendingActionsBySubjectInput {
    readonly userId: string;
    readonly toolName: string;
    /** Top-level key of the stored input that names the subject (for example `reviewId`). */
    readonly subjectKey: string;
    /** The subject whose earlier live actions are superseded. */
    readonly subjectValue: string;
    readonly now: Date;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappPendingActionModel.deleteOlderThan}. */
export interface DeletePendingActionsOlderThanInput {
    readonly cutoff: Date;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappPendingActionModel.deleteStale}. */
export interface DeleteStalePendingActionsInput {
    readonly cutoff: Date;
    readonly tx?: DrizzleClient;
}

/** Model for the `whatsapp_pending_action` table. */
export class WhatsappPendingActionModel extends BaseModelImpl<SelectWhatsappPendingAction> {
    protected table = whatsappPendingActions;
    public entityName = 'whatsappPendingAction';

    protected getTableName(): string {
        return 'whatsappPendingActions';
    }

    /**
     * Stores a pending action.
     *
     * @throws DbError if the insert fails.
     */
    async create(input: CreatePendingActionInput): Promise<SelectWhatsappPendingAction> {
        const context = { userId: input.userId, toolName: input.toolName };
        try {
            const [row] = await this.getClient(input.tx)
                .insert(whatsappPendingActions)
                .values({
                    userId: input.userId,
                    toolName: input.toolName,
                    input: input.input,
                    previewText: input.previewText,
                    confirmationToken: input.confirmationToken ?? null,
                    expiresAt: input.expiresAt
                })
                .returning();
            if (!row) throw new Error('whatsapp_pending_action insert returned no row');
            logWhatsappOk({
                entity: this.entityName,
                method: 'create',
                context,
                result: { id: row.id }
            });
            return row;
        } catch (error) {
            failWhatsappModel({ entity: this.entityName, method: 'create', context, error });
        }
    }

    /**
     * Atomically resolves an action: unresolved AND not expired AND owned by
     * `userId` sets `resolved_at` and `resolution` and returns the row (with the
     * stored input to execute). A second call, an expired action or another
     * user's id all return null.
     *
     * @returns The resolved action, or null.
     * @throws DbError if the update fails.
     */
    async resolveOnce(
        input: ResolvePendingActionInput
    ): Promise<SelectWhatsappPendingAction | null> {
        const context = { id: input.id, resolution: input.resolution };
        try {
            const rows = await this.getClient(input.tx)
                .update(whatsappPendingActions)
                .set({
                    resolvedAt: input.now,
                    resolution: input.resolution,
                    updatedAt: input.now
                })
                .where(
                    and(
                        eq(whatsappPendingActions.id, input.id),
                        eq(whatsappPendingActions.userId, input.userId),
                        isNull(whatsappPendingActions.resolvedAt),
                        gt(whatsappPendingActions.expiresAt, input.now)
                    )
                )
                .returning();
            logWhatsappOk({
                entity: this.entityName,
                method: 'resolveOnce',
                context,
                result: { resolved: rows.length }
            });
            return rows[0] ?? null;
        } catch (error) {
            failWhatsappModel({ entity: this.entityName, method: 'resolveOnce', context, error });
        }
    }

    /**
     * Lists the user's actions still awaiting a tap: unresolved and not expired.
     * Read-only; it never claims anything.
     *
     * @returns The live actions, oldest first.
     * @throws DbError if the select fails.
     */
    async listActiveByUser(
        input: ListActivePendingActionsInput
    ): Promise<readonly SelectWhatsappPendingAction[]> {
        const context = { userId: input.userId };
        try {
            const rows = await this.getClient(input.tx)
                .select()
                .from(whatsappPendingActions)
                .where(
                    and(
                        eq(whatsappPendingActions.userId, input.userId),
                        isNull(whatsappPendingActions.resolvedAt),
                        gt(whatsappPendingActions.expiresAt, input.now)
                    )
                )
                .orderBy(asc(whatsappPendingActions.createdAt));
            logWhatsappOk({
                entity: this.entityName,
                method: 'listActiveByUser',
                context,
                result: { count: rows.length }
            });
            return rows;
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'listActiveByUser',
                context,
                error
            });
        }
    }

    /**
     * Expires the user's live actions of one tool on one subject (HOS-2926): a
     * newer preview of the same write supersedes them, so a tap on an older
     * preview's Enviar reads as expired and runs nothing. It sets `expires_at`
     * to `now` and never claims or resolves anything.
     *
     * @returns The number of expired rows.
     * @throws DbError if the update fails.
     */
    async expireLiveBySubject(input: ExpireLivePendingActionsBySubjectInput): Promise<number> {
        const context = { userId: input.userId, toolName: input.toolName };
        try {
            const rows = await this.getClient(input.tx)
                .update(whatsappPendingActions)
                .set({ expiresAt: input.now, updatedAt: input.now })
                .where(
                    and(
                        eq(whatsappPendingActions.userId, input.userId),
                        eq(whatsappPendingActions.toolName, input.toolName),
                        isNull(whatsappPendingActions.resolvedAt),
                        gt(whatsappPendingActions.expiresAt, input.now),
                        sql`${whatsappPendingActions.input} ->> ${input.subjectKey} = ${input.subjectValue}`
                    )
                )
                .returning({ id: whatsappPendingActions.id });
            logWhatsappOk({
                entity: this.entityName,
                method: 'expireLiveBySubject',
                context,
                result: { expired: rows.length }
            });
            return rows.length;
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'expireLiveBySubject',
                context,
                error
            });
        }
    }

    /**
     * Deletes actions created before the cutoff (retention).
     *
     * @returns The number of deleted rows.
     * @throws DbError if the delete fails.
     */
    async deleteOlderThan(input: DeletePendingActionsOlderThanInput): Promise<number> {
        const context = { cutoff: input.cutoff.toISOString() };
        try {
            const rows = await this.getClient(input.tx)
                .delete(whatsappPendingActions)
                .where(lt(whatsappPendingActions.createdAt, input.cutoff))
                .returning({ id: whatsappPendingActions.id });
            logWhatsappOk({
                entity: this.entityName,
                method: 'deleteOlderThan',
                context,
                result: { deleted: rows.length }
            });
            return rows.length;
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'deleteOlderThan',
                context,
                error
            });
        }
    }

    /**
     * Deletes actions that are over: resolved before the cutoff, or expired
     * before it (retention).
     *
     * @returns The number of deleted rows.
     * @throws DbError if the delete fails.
     */
    async deleteStale(input: DeleteStalePendingActionsInput): Promise<number> {
        const context = { cutoff: input.cutoff.toISOString() };
        try {
            const rows = await this.getClient(input.tx)
                .delete(whatsappPendingActions)
                .where(
                    or(
                        lt(whatsappPendingActions.resolvedAt, input.cutoff),
                        lt(whatsappPendingActions.expiresAt, input.cutoff)
                    )
                )
                .returning({ id: whatsappPendingActions.id });
            logWhatsappOk({
                entity: this.entityName,
                method: 'deleteStale',
                context,
                result: { deleted: rows.length }
            });
            return rows.length;
        } catch (error) {
            failWhatsappModel({ entity: this.entityName, method: 'deleteStale', context, error });
        }
    }
}

/** Singleton instance of {@link WhatsappPendingActionModel}. */
export const whatsappPendingActionModel = new WhatsappPendingActionModel();
