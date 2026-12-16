import { EntitySlugHistoryModel } from '@repo/db';
import {
    MediaSchema,
    ServiceErrorCode,
    type SlugRedirectEntityTypeEnum,
    type VisibilityEnum
} from '@repo/schemas';
import type { ZodObject, z } from 'zod';
import type {
    Actor,
    BaseModel,
    DrizzleClient,
    ListOptions,
    PaginatedListOutput,
    ServiceContext
} from '../types';
import { ServiceError } from '../types';
import { withServiceTransaction } from '../utils/transaction';
import { BaseCrudPermissions } from './base.crud.permissions';
import { type SlugHistoryWriter, writeRecordingRetiredSlug } from './base.crud.slug-history';

/**
 * Abstract base class providing default lifecycle hook implementations for CRUD operations.
 *
 * Each hook has a sensible no-op default that simply returns the input unchanged.
 * Concrete services can override individual hooks to add custom behavior such as
 * cache invalidation, audit logging, data transformations, or side effects.
 *
 * The hooks are organized in before/after pairs for each CRUD operation:
 * - `_beforeCreate` / `_afterCreate`
 * - `_beforeUpdate` / `_afterUpdate`
 * - `_beforeGetByField` / `_afterGetByField`
 * - `_beforeList` / `_afterList`
 * - `_beforeSoftDelete` / `_afterSoftDelete`
 * - `_beforeHardDelete` / `_afterHardDelete`
 * - `_beforeRestore` / `_afterRestore`
 * - `_beforeSearch` / `_afterSearch`
 * - `_beforeCount` / `_afterCount`
 * - `_beforeUpdateVisibility` / `_afterUpdateVisibility`
 *
 * @template TEntity - The primary entity type this service manages.
 * @template TModel - The Drizzle ORM model type for the entity.
 * @template TCreateSchema - The Zod schema for validating entity creation input.
 * @template TUpdateSchema - The Zod schema for validating entity update input.
 * @template TSearchSchema - The Zod schema for validating entity search input.
 */
export abstract class BaseCrudHooks<
    TEntity extends { id: string; deletedAt?: Date | null },
    TModel extends BaseModel<TEntity>,
    TCreateSchema extends ZodObject,
    TUpdateSchema extends ZodObject,
    TSearchSchema extends ZodObject
> extends BaseCrudPermissions<TEntity, TModel, TCreateSchema, TUpdateSchema, TSearchSchema> {
    /**
     * Opt-in for retired-slug recording (HOS-3080): `update` records the slug a
     * write replaces, so the old URL answers `301`. `undefined` records nothing.
     */
    protected readonly slugHistoryEntityType?: SlugRedirectEntityTypeEnum;

    /** Lazily created slug-history model; see {@link _getSlugHistoryModel}. */
    private _slugHistoryModel?: EntitySlugHistoryModel;

    /** @returns The slug history bound to this entity's table (seam for unit tests). */
    protected _getSlugHistoryModel(): SlugHistoryWriter {
        this._slugHistoryModel ??= new EntitySlugHistoryModel();
        const history = this._slugHistoryModel;
        return {
            lockCurrentSlug: ({ id, tx }) =>
                history.lockCurrentSlug({ table: this.model.getTable(), id, tx }),
            recordRetiredSlug: (input) => history.recordRetiredSlug(input)
        };
    }

    /**
     * Opens the transaction a slug-changing write needs when the caller gave
     * none (HOS-3080). Overridable seam for unit tests.
     *
     * @param run - The write, receiving the transaction client.
     * @returns Whatever `run` returns.
     */
    protected async _runSlugChangeInTransaction<T>(
        run: (tx: DrizzleClient) => Promise<T>
    ): Promise<T> {
        return withServiceTransaction(async (txCtx) => {
            // biome-ignore lint/style/noNonNullAssertion: withServiceTransaction always populates tx (see its JSDoc).
            return run(txCtx.tx!);
        });
    }

    /**
     * `update`'s row write, recording a replaced slug in the same transaction
     * under a row lock (HOS-3080, {@link writeRecordingRetiredSlug}).
     *
     * @param params - `where` `{ id }`, the final `payload`, the caller's `tx`.
     * @returns The written row, or `null` when nothing matched.
     */
    protected _updateRecordingRetiredSlug({
        where,
        payload,
        tx
    }: {
        readonly where: { readonly id: string };
        readonly payload: Partial<TEntity>;
        readonly tx: DrizzleClient | undefined;
    }): Promise<TEntity | null> {
        return writeRecordingRetiredSlug({
            entityType: this.slugHistoryEntityType,
            entityId: where.id,
            payload: payload as Record<string, unknown>,
            history: () => this._getSlugHistoryModel(),
            tx,
            runInTransaction: (run) => this._runSlugChangeInTransaction(run),
            writeRow: (writeTx) => this.model.update({ ...where }, payload, writeTx)
        });
    }

    /**
     * Validates the shape of the `media` field in a payload when present.
     *
     * Called automatically by the write layer (base.crud.write.ts) after
     * `_beforeCreate` and `_beforeUpdate` complete, before the database
     * operation. Throws `ServiceError(VALIDATION_ERROR)` if `media` is
     * present but does not conform to `MediaSchema`.
     *
     * Entities that do not have a `media` column are unaffected — the check
     * is skipped when `payload.media` is `undefined`.
     *
     * @param payload - The merged data object about to be persisted.
     * @throws {ServiceError} When `media` is present but invalid per MediaSchema.
     */
    protected _validateMediaShape(payload: Record<string, unknown>): void {
        if (!('media' in payload) || payload.media === undefined || payload.media === null) {
            return;
        }
        const result = MediaSchema.safeParse(payload.media);
        if (!result.success) {
            throw new ServiceError(
                ServiceErrorCode.VALIDATION_ERROR,
                `Invalid media shape for ${this.entityName}: ${result.error.issues.map((i) => i.message).join(', ')}`
            );
        }
    }

    /**
     * Lifecycle hook executed after data normalization but before the `create` operation.
     * Override to add custom pre-insert logic (e.g., hashing passwords, generating slugs).
     *
     * @param data - The normalized data for the new entity.
     * @param _actor - The user or system performing the action.
     * @param _ctx - Service execution context carrying transaction and hookState.
     * @returns A partial entity object with the processed data to merge before insertion.
     */
    protected async _beforeCreate(
        data: z.infer<TCreateSchema>,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<Partial<TEntity>> {
        return data as Partial<TEntity>;
    }

    /**
     * Lifecycle hook executed after an entity has been successfully created.
     * Override to perform side effects (e.g., notifications, audit trails).
     *
     * @param entity - The newly created entity.
     * @param _actor - The user or system performing the action.
     * @param _ctx - Service execution context carrying transaction and hookState.
     * @returns The created entity, allowing for final modifications if needed.
     */
    protected async _afterCreate(
        entity: TEntity,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<TEntity> {
        return entity;
    }

    /**
     * Lifecycle hook executed after data normalization but before the `update` operation.
     * Override to add custom pre-update logic (e.g., field transformations).
     *
     * @param data - The normalized update data.
     * @param _actor - The user or system performing the action.
     * @param _ctx - Service execution context carrying transaction and hookState.
     * @returns A partial entity object with the processed data to merge before the update.
     */
    protected async _beforeUpdate(
        data: z.infer<TUpdateSchema>,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<Partial<TEntity>> {
        return data as Partial<TEntity>;
    }

    /**
     * Lifecycle hook executed after an entity has been successfully updated.
     * Override to perform side effects (e.g., cache invalidation, notifications).
     *
     * @param entity - The updated entity.
     * @param _actor - The user or system performing the action.
     * @param _ctx - Service execution context carrying transaction and hookState.
     * @returns The updated entity.
     */
    protected async _afterUpdate(
        entity: TEntity,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<TEntity> {
        return entity;
    }

    /**
     * Lifecycle hook executed after data normalization but before fetching an entity.
     * Override to modify query parameters before the database is hit.
     *
     * @param field - The field to query by.
     * @param value - The value to match.
     * @param _actor - The user or system performing the action.
     * @param _ctx - Service execution context carrying transaction and hookState.
     * @returns An object with the (potentially modified) field and value.
     */
    protected async _beforeGetByField(
        field: string,
        value: unknown,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<{ field: string; value: unknown }> {
        return { field, value };
    }

    /**
     * Lifecycle hook executed after an entity has been fetched by `getByField`.
     *
     * Override this method to perform post-processing on the entity, such as filtering
     * soft-deleted related entities or transforming relation data. The entity received
     * here includes any relations loaded via `getDefaultGetByIdRelations()` at runtime,
     * even though the TypeScript type is the flat `TEntity`.
     *
     * @param entity - The fetched entity with relations populated at runtime (typed as flat TEntity).
     * @param _actor - The user or system performing the action.
     * @param _ctx - Service execution context carrying transaction and hookState.
     * @returns The post-processed entity or null.
     */
    protected async _afterGetByField(
        entity: TEntity | null,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<TEntity | null> {
        return entity;
    }

    /**
     * Lifecycle hook executed after normalization but before listing entities.
     * Override to transform list options before the database query.
     *
     * @param options - The pagination and relations options for the query.
     * @param _actor - The user or system performing the action.
     * @param _ctx - Service execution context carrying transaction and hookState.
     * @returns The processed options.
     */
    protected async _beforeList(
        options: ListOptions,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<ListOptions> {
        return options;
    }

    /**
     * Lifecycle hook executed after a list of entities has been fetched.
     * Override to transform or augment the result set.
     *
     * @param result - The paginated list of entities.
     * @param _actor - The user or system performing the action.
     * @param _ctx - Service execution context carrying transaction and hookState.
     * @returns The paginated list of entities.
     */
    protected async _afterList(
        result: PaginatedListOutput<TEntity>,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<PaginatedListOutput<TEntity>> {
        return result;
    }

    /**
     * Lifecycle hook executed before an entity is soft-deleted.
     *
     * @param id - The ID of the entity to soft-delete.
     * @param _actor - The user or system performing the action.
     * @param _ctx - Service execution context carrying transaction and hookState.
     * @returns The ID of the entity.
     */
    protected async _beforeSoftDelete(
        id: string,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<string> {
        return id;
    }

    /**
     * Lifecycle hook executed after an entity is soft-deleted.
     *
     * @param result - An object containing the count of affected rows.
     * @param _actor - The user or system performing the action.
     * @param _ctx - Service execution context carrying transaction and hookState.
     * @returns The result object.
     */
    protected async _afterSoftDelete(
        result: { count: number },
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<{ count: number }> {
        return result;
    }

    /**
     * Lifecycle hook executed before an entity is permanently deleted.
     *
     * @param id - The ID of the entity to hard-delete.
     * @param _actor - The user or system performing the action.
     * @param _ctx - Service execution context carrying transaction and hookState.
     * @returns The ID of the entity.
     */
    protected async _beforeHardDelete(
        id: string,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<string> {
        return id;
    }

    /**
     * Lifecycle hook executed after an entity is permanently deleted.
     *
     * @param result - An object containing the count of affected rows.
     * @param _actor - The user or system performing the action.
     * @param _ctx - Service execution context carrying transaction and hookState.
     * @returns The result object.
     */
    protected async _afterHardDelete(
        result: { count: number },
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<{ count: number }> {
        return result;
    }

    /**
     * Lifecycle hook executed before an entity is restored.
     *
     * @param id - The ID of the entity to restore.
     * @param _actor - The user or system performing the action.
     * @param _ctx - Service execution context carrying transaction and hookState.
     * @returns The ID of the entity.
     */
    protected async _beforeRestore(
        id: string,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<string> {
        return id;
    }

    /**
     * Lifecycle hook executed after an entity is restored.
     *
     * @param result - An object containing the count of affected rows.
     * @param _actor - The user or system performing the action.
     * @param _ctx - Service execution context carrying transaction and hookState.
     * @returns The result object.
     */
    protected async _afterRestore(
        result: { count: number },
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<{ count: number }> {
        return result;
    }

    /**
     * Lifecycle hook executed before searching for entities.
     * Override to transform or augment search parameters.
     *
     * @param params - The search parameters.
     * @param _actor - The user or system performing the action.
     * @param _ctx - Service execution context carrying transaction and hookState.
     * @returns The processed search parameters.
     */
    protected async _beforeSearch(
        params: z.infer<TSearchSchema>,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<z.infer<TSearchSchema>> {
        return params;
    }

    /**
     * Lifecycle hook executed after a search has been performed.
     * Override to transform or augment the search result.
     *
     * @param result - The paginated list of found entities.
     * @param _actor - The user or system performing the action.
     * @param _ctx - Service execution context carrying transaction and hookState.
     * @returns The paginated list of entities.
     */
    protected async _afterSearch(
        result: PaginatedListOutput<TEntity>,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<PaginatedListOutput<TEntity>> {
        return result;
    }

    /**
     * Lifecycle hook executed after an admin list has been fetched.
     * By default, admin results use the same projection as list results.
     * Override when an admin list needs a distinct projection.
     *
     * @param result - The paginated admin list.
     * @param actor - The actor performing the operation.
     * @param ctx - Service execution context carrying transaction and hookState.
     * @returns The projected paginated admin list.
     */
    protected async _afterAdminList(
        result: PaginatedListOutput<TEntity>,
        actor: Actor,
        ctx: ServiceContext
    ): Promise<PaginatedListOutput<TEntity>> {
        return this._afterList(result, actor, ctx);
    }

    /**
     * Lifecycle hook executed before counting entities.
     * Override to transform filter parameters before the count query.
     *
     * @param params - The search parameters (only filters are typically used).
     * @param _actor - The user or system performing the action.
     * @param _ctx - Service execution context carrying transaction and hookState.
     * @returns The processed parameters.
     */
    protected async _beforeCount(
        params: z.infer<TSearchSchema>,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<z.infer<TSearchSchema>> {
        return params;
    }

    /**
     * Lifecycle hook executed after a count has been performed.
     *
     * @param result - The count result.
     * @param _actor - The user or system performing the action.
     * @param _ctx - Service execution context carrying transaction and hookState.
     * @returns The count result.
     */
    protected async _afterCount(
        result: { count: number },
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<{ count: number }> {
        return result;
    }

    /**
     * Lifecycle hook executed before updating an entity's visibility.
     *
     * @param _entity - The entity being updated.
     * @param newVisibility - The new visibility state.
     * @param _actor - The user or system performing the action.
     * @param _ctx - Service execution context carrying transaction and hookState.
     * @returns The new visibility state.
     */
    protected async _beforeUpdateVisibility(
        _entity: TEntity,
        newVisibility: VisibilityEnum,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<VisibilityEnum> {
        return newVisibility;
    }

    /**
     * Lifecycle hook executed after updating an entity's visibility.
     *
     * @param entity - The updated entity.
     * @param _actor - The user or system performing the action.
     * @param _ctx - Service execution context carrying transaction and hookState.
     * @returns The updated entity.
     */
    protected async _afterUpdateVisibility(
        entity: TEntity,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<TEntity> {
        return entity;
    }
}
