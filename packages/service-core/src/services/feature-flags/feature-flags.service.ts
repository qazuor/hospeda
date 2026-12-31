import { isDeepStrictEqual } from 'node:util';
import { type DrizzleClient, FeatureFlagModel, type SelectFeatureFlag } from '@repo/db';
import { createLogger } from '@repo/logger';
import {
    FEATURE_FLAG_REGISTRY,
    type FeatureFlag,
    type FeatureFlagAdminSearchSchema,
    type FeatureFlagAuditLogResponse,
    type FeatureFlagCreateHttp,
    FeatureFlagCreateHttpSchema,
    type FeatureFlagPublicResponse,
    FeatureFlagSchema,
    type FeatureFlagUpdateHttp,
    FeatureFlagUpdateHttpSchema,
    type FlagContext,
    FlagContextSchema,
    getFeatureFlagDefinition,
    ServiceErrorCode
} from '@repo/schemas';
import { z } from 'zod';
import type { Actor } from '../../types';
import { ServiceError } from '../../types';
import { extractPostgresErrorCause } from '../../utils/postgres-error-cause';
import { withServiceTransaction } from '../../utils/transaction';
import { checkCanManageFlags } from './feature-flags.permissions';

const logger = createLogger('feature-flags');

type FeatureFlagAdminSearch = z.infer<typeof FeatureFlagAdminSearchSchema>;

function mapFeatureFlag(flag: unknown): FeatureFlag {
    return FeatureFlagSchema.parse(flag);
}

/** What evaluating a flag needs from its row. */
type EvaluableFlag = Pick<
    SelectFeatureFlag,
    'key' | 'enabled' | 'isActive' | 'forceOnUserIds' | 'forceOffUserIds' | 'enabledForRoles'
>;

const FLAG_CACHE_TTL_MS = 60 * 1000;

/**
 * Last rows read, per process. They answer for {@link FLAG_CACHE_TTL_MS}; after
 * that they are only used when the database cannot be read, so an outage never
 * turns a cut flag back on.
 */
let lastKnownFlags: ReadonlyMap<string, EvaluableFlag> | null = null;
let freshUntil = 0;
let cacheGeneration = 0;

/** Makes the next evaluation read the database, keeping the last known rows. */
function expireFlagCache(): void {
    cacheGeneration += 1;
    freshUntil = 0;
}

/** Records a saved row as the last known one. */
function rememberFlag(flag: EvaluableFlag): void {
    expireFlagCache();
    lastKnownFlags = new Map(lastKnownFlags ?? []).set(flag.key, flag);
}

/** Drops a deleted row from the last known ones. */
function forgetFlag(key: string): void {
    expireFlagCache();
    const flags = new Map(lastKnownFlags ?? []);
    flags.delete(key);
    lastKnownFlags = flags;
}

/** Forgets every flag this process read, the last known rows included. */
export function clearFeatureFlagCache(): void {
    expireFlagCache();
    lastKnownFlags = null;
}

/**
 * The one set of rules every consumer goes through: cut, forced on, forced off,
 * role, general value. A `global` flag skips the per-user and per-role steps.
 */
function evaluateRow(flag: EvaluableFlag, context: FlagContext): boolean {
    if (!flag.isActive) return false;

    if (getFeatureFlagDefinition({ key: flag.key })?.scope !== 'global') {
        if (context.userId) {
            if (flag.forceOnUserIds.includes(context.userId)) return true;
            if (flag.forceOffUserIds.includes(context.userId)) return false;
        }

        if (context.roles?.some((role) => flag.enabledForRoles.includes(role))) return true;
    }

    return flag.enabled;
}

/** What an audit row stores in `newValue`; rows older than HOS-3688 do not match. */
const AuditDetailSchema = z.object({ changedFields: z.array(z.string()) });

/** Names, never values, of the given fields that differ between two versions of a flag. */
function namesOfChangedFields(input: {
    readonly fields: readonly string[];
    readonly before: SelectFeatureFlag;
    readonly after: SelectFeatureFlag;
}): string[] {
    const before = new Map(Object.entries(input.before));
    const after = new Map(Object.entries(input.after));
    return input.fields.filter((field) => !isDeepStrictEqual(before.get(field), after.get(field)));
}

const keyTaken = (key: string): ServiceError =>
    new ServiceError(
        ServiceErrorCode.ALREADY_EXISTS,
        `Feature flag with key '${key}' already exists`
    );

/** Feature flags: their evaluation for any consumer and their administration. */
export class FeatureFlagService {
    private readonly model: FeatureFlagModel;

    constructor(model?: FeatureFlagModel) {
        this.model = model ?? new FeatureFlagModel();
    }

    /**
     * Runs a change and its history entry in one transaction. When it fails, the
     * outcome may be unknown (the reply of a commit can be lost), so the next
     * evaluation reads the database again.
     */
    private async inTransaction<T>(
        change: (tx: DrizzleClient | undefined) => Promise<T>
    ): Promise<T> {
        try {
            return await withServiceTransaction((ctx) => change(ctx.tx));
        } catch (error) {
            expireFlagCache();
            throw error;
        }
    }

    /** Reads the flag about to change, or refuses with `NOT_FOUND`. */
    private async findOrThrow(id: string, tx?: DrizzleClient): Promise<SelectFeatureFlag> {
        const flag = await this.model.findById(id, tx);
        if (!flag) {
            throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Feature flag not found');
        }
        return flag;
    }

    /** Rows to evaluate: cached, read, or the last known ones when the read fails. */
    private async readFlags(): Promise<ReadonlyMap<string, EvaluableFlag>> {
        if (lastKnownFlags && Date.now() < freshUntil) return lastKnownFlags;

        const generation = cacheGeneration;
        try {
            const rows = await this.model.findAllForEvaluation();
            const flags = new Map<string, EvaluableFlag>(rows.map((row) => [row.key, row]));
            // A read started before a write must not repopulate the cache.
            if (generation === cacheGeneration) {
                lastKnownFlags = flags;
                freshUntil = Date.now() + FLAG_CACHE_TTL_MS;
            }
            return flags;
        } catch (error) {
            logger.error(
                { error: error instanceof Error ? error.message : String(error) },
                'Feature flags could not be read; answering with the last known values'
            );
            return lastKnownFlags ?? new Map();
        }
    }

    /**
     * Evaluates every flag: the declared ones and those with a row.
     *
     * @param input.context - Who is asking; empty for an anonymous visitor.
     * @returns Flag key to value, the ones that are off included. Never throws
     *   because the database is down.
     */
    async evaluateAll(input: {
        readonly context: FlagContext;
    }): Promise<FeatureFlagPublicResponse> {
        const context = FlagContextSchema.parse(input.context);
        const flags = await this.readFlags();

        const result: FeatureFlagPublicResponse = {};
        for (const [key, { defaultValue }] of Object.entries(FEATURE_FLAG_REGISTRY)) {
            result[key] = defaultValue;
        }
        for (const flag of flags.values()) {
            result[flag.key] = evaluateRow(flag, context);
        }
        return result;
    }

    /**
     * Evaluates one flag, with the same rules as {@link evaluateAll}.
     *
     * @param key - The flag key.
     * @param context - Who is asking; omitted for an anonymous visitor.
     * @returns The value; without a row, the registry default, or `false` when
     *   the key is not declared. Never throws because the database is down.
     */
    async evaluateFlag(key: string, context?: FlagContext): Promise<boolean> {
        const parsed = FlagContextSchema.parse(context ?? {});
        const flag = (await this.readFlags()).get(key);
        if (flag) return evaluateRow(flag, parsed);
        return getFeatureFlagDefinition({ key })?.defaultValue ?? false;
    }

    async adminList(
        actor: Actor,
        search: FeatureFlagAdminSearch
    ): Promise<{
        items: FeatureFlag[];
        pagination: {
            page: number;
            pageSize: number;
            total: number;
            totalPages: number;
            hasNextPage: boolean;
            hasPreviousPage: boolean;
        };
    }> {
        checkCanManageFlags(actor);

        const result = await this.model.findAll({
            search: search.search,
            isActive: search.isActive,
            enabled: search.enabled,
            page: search.page,
            pageSize: search.pageSize
        });

        return {
            items: result.items.map((flag) => mapFeatureFlag(flag)),
            pagination: result.pagination
        };
    }

    async getById(actor: Actor, id: string): Promise<FeatureFlag> {
        checkCanManageFlags(actor);

        return mapFeatureFlag(await this.findOrThrow(id));
    }

    /**
     * Creates a flag and records who did it, both or neither.
     *
     * @param actor - Needs `FEATURE_FLAG_MANAGE`.
     * @param input - The new flag.
     * @returns The saved flag.
     * @throws ServiceError `ALREADY_EXISTS` when a live flag has that key.
     */
    async createFlag(actor: Actor, input: FeatureFlagCreateHttp): Promise<FeatureFlag> {
        checkCanManageFlags(actor);

        const parsed = FeatureFlagCreateHttpSchema.parse(input);

        const existing = await this.model.findByKey(parsed.key);
        if (existing) throw keyTaken(parsed.key);

        let flag: SelectFeatureFlag;
        try {
            flag = await this.inTransaction(async (tx) => {
                const created = await this.model.create({ ...parsed, createdById: actor.id }, tx);
                await this.model.createAuditLog(
                    {
                        flagId: created.id,
                        action: 'created',
                        changedFields: Object.keys(parsed),
                        performedById: actor.id
                    },
                    tx
                );
                return created;
            });
        } catch (error) {
            // A concurrent create of the same key loses the race on the unique index.
            if (extractPostgresErrorCause(error)?.code === '23505') throw keyTaken(parsed.key);
            throw error;
        }

        rememberFlag(flag);
        return mapFeatureFlag(flag);
    }

    /**
     * Edits a flag and records which fields changed, both or neither.
     *
     * @param actor - Needs `FEATURE_FLAG_MANAGE`.
     * @param id - The flag id.
     * @param input - The fields to change and, optionally, the reason.
     * @returns The saved flag.
     * @throws ServiceError `NOT_FOUND` when the flag does not exist.
     */
    async updateFlag(actor: Actor, id: string, input: FeatureFlagUpdateHttp): Promise<FeatureFlag> {
        checkCanManageFlags(actor);

        const { reason, ...changes } = FeatureFlagUpdateHttpSchema.parse(input);

        const flag = await this.inTransaction(async (tx) => {
            const existing = await this.findOrThrow(id, tx);
            const updated = await this.model.update(id, { ...changes, updatedById: actor.id }, tx);
            if (!updated) {
                throw new ServiceError(
                    ServiceErrorCode.INTERNAL_ERROR,
                    'Failed to update feature flag'
                );
            }
            await this.model.createAuditLog(
                {
                    flagId: id,
                    action: 'updated',
                    changedFields: namesOfChangedFields({
                        fields: Object.keys(changes),
                        before: existing,
                        after: updated
                    }),
                    reason,
                    performedById: actor.id
                },
                tx
            );
            return updated;
        });

        rememberFlag(flag);
        return mapFeatureFlag(flag);
    }

    /**
     * Cuts or reactivates a flag and records it, both or neither.
     *
     * @param actor - Needs `FEATURE_FLAG_MANAGE`.
     * @param id - The flag id.
     * @param isActive - `false` cuts the flag for everybody.
     * @param reason - Why, for the history.
     * @returns The saved flag.
     * @throws ServiceError `NOT_FOUND` when the flag does not exist.
     */
    async toggleFlag(
        actor: Actor,
        id: string,
        isActive: boolean,
        reason?: string
    ): Promise<FeatureFlag> {
        checkCanManageFlags(actor);

        const flag = await this.inTransaction(async (tx) => {
            const existing = await this.findOrThrow(id, tx);
            const toggled = await this.model.toggleActive(
                id,
                { isActive, reason, performedById: actor.id },
                tx
            );
            if (!toggled) {
                throw new ServiceError(
                    ServiceErrorCode.INTERNAL_ERROR,
                    'Failed to toggle feature flag'
                );
            }
            await this.model.createAuditLog(
                {
                    flagId: id,
                    action: isActive ? 'activated' : 'deactivated',
                    changedFields: namesOfChangedFields({
                        fields: ['isActive'],
                        before: existing,
                        after: toggled
                    }),
                    reason,
                    performedById: actor.id
                },
                tx
            );
            return toggled;
        });

        rememberFlag(flag);
        return mapFeatureFlag(flag);
    }

    /**
     * Deletes a flag and records it, both or neither. The entry names no field:
     * the action says it all.
     *
     * @param actor - Needs `FEATURE_FLAG_MANAGE`.
     * @param id - The flag id.
     * @param reason - Why, for the history.
     * @throws ServiceError `NOT_FOUND` when the flag does not exist.
     */
    async deleteFlag(actor: Actor, id: string, reason?: string): Promise<void> {
        checkCanManageFlags(actor);

        const key = await this.inTransaction(async (tx) => {
            const existing = await this.findOrThrow(id, tx);
            await this.model.softDelete(id, tx);
            await this.model.createAuditLog(
                {
                    flagId: id,
                    action: 'deleted',
                    changedFields: [],
                    reason,
                    performedById: actor.id
                },
                tx
            );
            return existing.key;
        });

        forgetFlag(key);
    }

    /**
     * Reads the history of a flag, newest first. The values stored by entries
     * older than HOS-3688 never leave the service, and those entries did not
     * record which fields changed, so their `changedFields` comes back empty.
     *
     * @param actor - Needs `FEATURE_FLAG_MANAGE`.
     * @param flagId - The flag id.
     * @returns The entries, without stored values.
     * @throws ServiceError `FORBIDDEN` without the permission.
     */
    async getAuditLog(actor: Actor, flagId: string): Promise<FeatureFlagAuditLogResponse> {
        checkCanManageFlags(actor);

        const entries = await this.model.findAuditLogByFlagId(flagId);
        return entries.map(({ id, action, newValue, reason, performedById, createdAt }) => ({
            id,
            action,
            changedFields: AuditDetailSchema.safeParse(newValue).data?.changedFields ?? [],
            reason,
            performedById,
            createdAt
        }));
    }
}
