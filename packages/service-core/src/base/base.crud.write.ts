import { ServiceErrorCode, VisibilityEnum } from '@repo/schemas';
import type { ZodObject } from 'zod';
import { z } from 'zod';
import {
    type Actor,
    type BaseModel,
    type DrizzleClient,
    type ServiceContext,
    ServiceError,
    type ServiceInput,
    type ServiceOutput
} from '../types';
import { entityNotFoundError, validateEntity } from '../utils';
import { BaseCrudRead } from './base.crud.read';
import { resolveRetiredSlug } from './base.crud.slug-history';

/**
 * Abstract base class providing write/mutation operations for CRUD services.
 *
 * Includes the following public API methods:
 * - `create` - Insert a new entity with full lifecycle pipeline
 * - `update` - Update an existing entity by ID
 * - `softDelete` - Mark an entity as deleted (reversible)
 * - `hardDelete` - Permanently remove an entity from the database
 * - `restore` - Reverse a soft-delete
 * - `updateVisibility` - Change the visibility state of an entity
 * - `setFeaturedStatus` - Toggle the featured flag on an entity
 *
 * Admin metadata methods (`getAdminInfo`, `setAdminInfo`) are in `BaseCrudAdmin`.
 *
 * @template TEntity - The primary entity type this service manages.
 * @template TModel - The Drizzle ORM model type for the entity.
 * @template TCreateSchema - The Zod schema for validating entity creation input.
 * @template TUpdateSchema - The Zod schema for validating entity update input.
 * @template TSearchSchema - The Zod schema for validating entity search input.
 */
export abstract class BaseCrudWrite<
    TEntity extends { id: string; deletedAt?: Date | null },
    TModel extends BaseModel<TEntity>,
    TCreateSchema extends ZodObject,
    TUpdateSchema extends ZodObject,
    TSearchSchema extends ZodObject
> extends BaseCrudRead<TEntity, TModel, TCreateSchema, TUpdateSchema, TSearchSchema> {
    /**
     * Re-fetches an entity with write-response relations if `getDefaultWriteResponseRelations()`
     * returns a config. Otherwise returns the entity as-is.
     */
    private async _refetchWithWriteRelations(
        entity: TEntity,
        execCtx?: ServiceContext
    ): Promise<TEntity> {
        const writeRelations = this.getDefaultWriteResponseRelations();
        if (!writeRelations) return entity;
        const entityId = (entity as Record<string, unknown>).id as string;
        const refetched = await this.model.findOneWithRelations(
            { id: entityId },
            writeRelations,
            execCtx?.tx
        );
        return (refetched as TEntity) ?? entity;
    }

    /**
     * Creates a new entity following a full lifecycle pipeline.
     *
     * Lifecycle steps:
     * 1. **Validation**: Validates the input data against `createSchema`.
     * 2. **Permissions**: Calls `_canCreate` to check actor permissions.
     * 3. **Normalization**: Applies the `create` normalizer, if defined.
     * 4. **beforeCreate Hook**: Calls `_beforeCreate` for pre-processing.
     * 5. **Database Operation**: Inserts the final payload into the database.
     * 6. **afterCreate Hook**: Calls `_afterCreate` for post-processing.
     *
     * @param actor - The user or system performing the action.
     * @param data - The input data for the new entity, matching `TCreateSchema`.
     * @param ctx - Optional service context. When provided with a transaction, the operation participates in the existing transaction.
     * @returns A `ServiceOutput` containing the created entity or a `ServiceError`.
     */
    public async create(
        actor: Actor,
        data: z.infer<TCreateSchema>,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<TEntity>> {
        // TYPE-WORKAROUND: Zod's generic object constraint widens _output; the concrete schema still produces exactly its own inferred output.
        return this._createWithSchema(
            actor,
            data,
            this.createSchema as unknown as z.ZodType<z.infer<TCreateSchema>>,
            ctx
        );
    }

    /** Runs the same create lifecycle with a caller-specific input contract. */
    protected async _createWithSchema(
        actor: Actor,
        data: z.infer<TCreateSchema>,
        schema: z.ZodType<z.infer<TCreateSchema>>,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<TEntity>> {
        return this.runWithLoggingAndValidation({
            methodName: 'create',
            input: { actor, ...data },
            schema,
            ctx,
            execute: async (validatedData, validatedActor, execCtx) => {
                await this._canCreate(validatedActor, validatedData, execCtx);

                const normalizedData =
                    (await this.normalizers?.create?.(validatedData, validatedActor)) ??
                    validatedData;

                const processedData = await this._beforeCreate(
                    normalizedData,
                    validatedActor,
                    execCtx
                );

                const finalData = { ...normalizedData, ...processedData };

                // Validate media shape before persistence (GAP-078-075)
                this._validateMediaShape(finalData as Record<string, unknown>);

                const { bookmarks, ...payload } = finalData as Record<string, unknown> & {
                    bookmarks?: unknown;
                };
                payload.createdById = validatedActor.id;
                payload.updatedById = validatedActor.id;

                const entity = await this.model.create(
                    // TYPE-WORKAROUND: Generic base class cannot narrow Record<string, unknown> payload to concrete Partial<TEntity>; payload is structurally validated upstream by Zod create schema.
                    payload as unknown as Partial<TEntity>,
                    execCtx?.tx
                );
                if (!entity) {
                    throw new ServiceError(
                        ServiceErrorCode.INTERNAL_ERROR,
                        `Failed to create ${this.entityName}. The operation returned no result.`
                    );
                }
                const afterEntity = await this._afterCreate(entity, validatedActor, execCtx);
                return this._refetchWithWriteRelations(afterEntity, execCtx);
            }
        });
    }

    /**
     * Updates an existing entity by its ID, following a full lifecycle pipeline.
     *
     * Lifecycle steps:
     * 1. **Validation**: Validates the input data against `updateSchema`.
     * 2. **Fetch & Permissions**: Retrieves the entity and calls `_canUpdate`.
     * 3. **Normalization**: Applies the `update` normalizer, if defined.
     * 4. **beforeUpdate Hook**: Calls `_beforeUpdate`.
     * 5. **Database Operation**: Updates the entity in the database.
     * 6. **afterUpdate Hook**: Calls `_afterUpdate`.
     *
     * @param actor - The user or system performing the action.
     * @param id - The ID of the entity to update.
     * @param data - The update data, matching `TUpdateSchema`.
     * @param ctx - Optional service context. When provided with a transaction, the operation participates in the existing transaction.
     * @returns A `ServiceOutput` containing the updated entity or a `ServiceError`.
     */
    public async update(
        actor: Actor,
        id: string,
        data: z.infer<TUpdateSchema>,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<TEntity>> {
        const methodName = `update(id=${id})`;
        return this.runWithLoggingAndValidation({
            methodName,
            input: { actor, ...data },
            schema: this.updateSchema,
            ctx,
            execute: async (validData, validActor, execCtx) => {
                const updateId = id;
                const previousEntity = await this._getAndValidateEntity(
                    this.model,
                    updateId,
                    validActor,
                    this.entityName,
                    this._canUpdate.bind(this),
                    execCtx
                );

                const normalizedData = this.normalizers?.update
                    ? await this.normalizers.update(validData, validActor)
                    : validData;

                const processedData = await this._beforeUpdate(normalizedData, validActor, execCtx);

                // Validate media shape before persistence (GAP-078-075)
                const mergedUpdateData = { ...normalizedData, ...processedData };
                this._validateMediaShape(mergedUpdateData as Record<string, unknown>);

                // TYPE-WORKAROUND: Generic base class cannot narrow merged update payload to concrete Partial<TEntity>; payload is structurally validated upstream by Zod update schema.
                const payload = {
                    ...mergedUpdateData,
                    updatedById: validActor.id
                } as unknown as Partial<TEntity>;

                const where = { id: updateId };

                const auditFields = [
                    'updatedById',
                    'createdById',
                    'createdAt',
                    'updatedAt',
                    'deletedAt',
                    'deletedById'
                ];

                const filteredPayload = Object.fromEntries(
                    Object.entries(payload).filter(([_, v]) => v !== undefined)
                ) as Partial<TEntity>;

                const filteredPayloadKeys = Object.keys(filteredPayload).filter(
                    (k) => !auditFields.includes(k)
                );

                const hasValidField = filteredPayloadKeys.length > 0;

                const finalPayload = hasValidField
                    ? filteredPayload
                    : // TYPE-WORKAROUND: Fallback no-op update payload (audit field only) cannot be typed as Partial<TEntity> in the generic base class.
                      ({ updatedById: validActor.id } as unknown as Partial<TEntity>);

                // HOS-3080: a slug change records the retired slug in the SAME
                // transaction as the row update (opening one when none was given).
                const retiredSlug = resolveRetiredSlug({
                    entityType: this.slugHistoryEntityType,
                    previous: previousEntity,
                    payload: finalPayload as Record<string, unknown>
                });
                const writeRow = async (tx: DrizzleClient | undefined) => {
                    const written = await this.model.update(
                        where as Record<string, unknown>,
                        finalPayload,
                        tx
                    );
                    if (written && retiredSlug) {
                        await this._getSlugHistoryModel().recordRetiredSlug({ ...retiredSlug, tx });
                    }
                    return written;
                };
                const updatedEntity =
                    retiredSlug && !execCtx?.tx
                        ? await this._runSlugChangeInTransaction(writeRow)
                        : await writeRow(execCtx?.tx);

                if (!updatedEntity) {
                    const entityExists = await this.model.findById(updateId, execCtx?.tx);
                    if (!entityExists) {
                        throw entityNotFoundError({ entityName: this.entityName });
                    }
                    if (filteredPayloadKeys.length === 0) {
                        throw new ServiceError(
                            ServiceErrorCode.VALIDATION_ERROR,
                            'No valid fields provided for update.'
                        );
                    }
                    throw new ServiceError(
                        ServiceErrorCode.INTERNAL_ERROR,
                        `Failed to update ${this.entityName} with id ${updateId}. The operation returned no result.`
                    );
                }

                const afterEntity = await this._afterUpdate(updatedEntity, validActor, execCtx);
                return this._refetchWithWriteRelations(afterEntity, execCtx);
            }
        });
    }

    /**
     * Soft-deletes an entity by its ID.
     *
     * Marks the entity as deleted by setting `deletedAt` and `deletedById`
     * without physical removal. If the entity is already deleted, returns
     * `{ count: 0 }` without error.
     *
     * @param actor - The user or system performing the action.
     * @param id - The ID of the entity to soft-delete.
     * @param ctx - Optional service context. When provided with a transaction, the operation participates in the existing transaction.
     * @returns A `ServiceOutput` with the count of affected rows or a `ServiceError`.
     */
    public async softDelete(
        actor: Actor,
        id: string,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ count: number }>> {
        const methodName = `softDelete(id=${id})`;
        return this.runWithLoggingAndValidation({
            methodName,
            input: { actor },
            schema: z.object({}),
            ctx,
            execute: async (_, validActor, execCtx) => {
                const entity = await this._getAndValidateEntity(
                    this.model,
                    id,
                    validActor,
                    this.entityName,
                    this._canSoftDelete.bind(this),
                    execCtx
                );
                if ((entity as TEntity).deletedAt) {
                    return { count: 0 };
                }
                const processedId = await this._beforeSoftDelete(id, validActor, execCtx);
                const where = { id: processedId };
                const result = {
                    count: await this.model.softDelete(
                        where as Record<string, unknown>,
                        // HOS-556 / HOS-559: the actor is validated three lines
                        // up and was being dropped right here, which is why
                        // `deleted_by_id` was NULL on every application delete.
                        validActor.id,
                        execCtx?.tx
                    )
                };
                return this._afterSoftDelete(result, validActor, execCtx);
            }
        });
    }

    /**
     * Permanently deletes an entity by its ID from the database.
     *
     * This is an irreversible, destructive operation. Follows the standard lifecycle
     * including permission checks and hooks. Works on live and soft-deleted rows alike;
     * answers NOT_FOUND when the row does not exist or no row was deleted.
     *
     * @param actor - The user or system performing the action.
     * @param id - The ID of the entity to hard-delete.
     * @param ctx - Optional service context. Passed to lifecycle hooks.
     * @returns A `ServiceOutput` with the count of affected rows or a `ServiceError`.
     */
    public async hardDelete(
        actor: Actor,
        id: string,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ count: number }>> {
        const methodName = `hardDelete(id=${id})`;
        return this.runWithLoggingAndValidation({
            methodName,
            input: { actor },
            schema: z.object({}),
            ctx,
            execute: async (_, validActor, execCtx) => {
                // A soft-deleted row is a valid target: the admin flow is "trash, then
                // purge" (HOS-1903). Only a row that does not exist at all is NOT_FOUND.
                await this._getAndValidateEntity(
                    this.model,
                    id,
                    validActor,
                    this.entityName,
                    this._canHardDelete.bind(this),
                    execCtx
                );
                const processedId = await this._beforeHardDelete(id, validActor, execCtx);
                const where = { id: processedId };
                // biome-ignore lint/suspicious/noExplicitAny: This is a safe use of any in a generic base class.
                const count = await this.model.hardDelete(where as any, execCtx?.tx);
                // Nothing was deleted (e.g. the row vanished between load and delete):
                // never report a "permanent deletion" that did not happen.
                if (!count) {
                    throw entityNotFoundError({ entityName: this.entityName });
                }
                return this._afterHardDelete({ count }, validActor, execCtx);
            }
        });
    }

    /**
     * Restores a soft-deleted entity by its ID.
     *
     * Reverses a soft-delete by clearing the `deletedAt` timestamp.
     * If the entity is not deleted, returns `{ count: 0 }` without error.
     *
     * @param actor - The user or system performing the action.
     * @param id - The ID of the entity to restore.
     * @param ctx - Optional service context. When provided with a transaction, the operation participates in the existing transaction.
     * @returns A `ServiceOutput` with the count of affected rows or a `ServiceError`.
     */
    public async restore(
        actor: Actor,
        id: string,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ count: number }>> {
        const methodName = `restore(id=${id})`;
        return this.runWithLoggingAndValidation({
            methodName,
            input: { actor },
            schema: z.object({}),
            ctx,
            execute: async (_, validActor, execCtx) => {
                const entity = await this._getAndValidateEntity(
                    this.model,
                    id,
                    validActor,
                    this.entityName,
                    this._canRestore.bind(this),
                    execCtx
                );
                if (!(entity as TEntity).deletedAt) {
                    return { count: 0 };
                }
                let processedId: string;
                try {
                    processedId = await this._beforeRestore(id, validActor, execCtx);
                } catch (err) {
                    if (err instanceof ServiceError) throw err;
                    throw new ServiceError(
                        ServiceErrorCode.INTERNAL_ERROR,
                        'Error in _beforeRestore hook',
                        err
                    );
                }
                let count: number;
                try {
                    count = await this.model.restore(
                        { id: processedId } as Record<string, unknown>,
                        execCtx?.tx
                    );
                } catch (err) {
                    if (err instanceof ServiceError) throw err;
                    throw new ServiceError(
                        ServiceErrorCode.INTERNAL_ERROR,
                        'Error in model.restore',
                        err
                    );
                }
                const result = { count };
                try {
                    await this._afterRestore(result, validActor, execCtx);
                } catch (err) {
                    if (err instanceof ServiceError) throw err;
                    throw new ServiceError(
                        ServiceErrorCode.INTERNAL_ERROR,
                        'Error in _afterRestore hook',
                        err
                    );
                }
                return result;
            }
        });
    }

    /**
     * Updates the visibility of a specific entity.
     *
     * Provides a dedicated, permission-controlled endpoint for this common operation.
     *
     * @param actor - The user or system performing the action.
     * @param id - The ID of the entity to update.
     * @param visibility - The new visibility state.
     * @param ctx - Optional service context. Passed to lifecycle hooks.
     * @returns A `ServiceOutput` containing the updated entity or a `ServiceError`.
     */
    public async updateVisibility(
        actor: Actor,
        id: string,
        visibility: VisibilityEnum,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<TEntity>> {
        return this.runWithLoggingAndValidation({
            methodName: 'updateVisibility',
            input: { actor, visibility },
            schema: z.object({ visibility: z.nativeEnum(VisibilityEnum) }),
            ctx,
            execute: async (validData, validActor, execCtx) => {
                const entity = await this._getAndValidateEntity<TEntity, typeof this.model>(
                    this.model,
                    id,
                    validActor,
                    this.entityName,
                    async () => {},
                    execCtx
                );
                if (!entity) {
                    throw entityNotFoundError({ entityName: this.entityName });
                }
                validateEntity(entity, this.entityName);

                // HOS-706: `_getAndValidateEntity` above is passed a NO-OP check
                // (the real one needs the requested visibility, which that
                // signature cannot carry), so this hook is the one write-path
                // permission gate that would otherwise run outside the mask and
                // keep answering 403 for a foreign row.
                await this._assertWritePermission({
                    actor: validActor,
                    entity,
                    entityName: this.entityName,
                    check: (maskedActor, maskedEntity) =>
                        this._canUpdateVisibility(maskedActor, maskedEntity, validData.visibility)
                });

                let processedVisibility: VisibilityEnum;
                try {
                    processedVisibility = await this._beforeUpdateVisibility(
                        entity,
                        validData.visibility,
                        validActor,
                        execCtx
                    );
                } catch (err) {
                    if (err instanceof ServiceError) throw err;
                    throw new ServiceError(
                        ServiceErrorCode.INTERNAL_ERROR,
                        'Error in _beforeUpdateVisibility hook',
                        err
                    );
                }

                let updatedEntity: TEntity | null;
                try {
                    updatedEntity = await this.model.update(
                        { id },
                        // TYPE-WORKAROUND: Generic base class cannot guarantee TEntity has a `visibility` field; concrete services that call updateVisibility do.
                        {
                            visibility: processedVisibility
                        } as unknown as Partial<TEntity>,
                        execCtx?.tx
                    );
                    if (!updatedEntity) {
                        throw new ServiceError(
                            ServiceErrorCode.INTERNAL_ERROR,
                            `Failed to update ${this.entityName} with id ${id}. The operation returned no result.`
                        );
                    }
                } catch (err) {
                    if (err instanceof ServiceError) throw err;
                    throw new ServiceError(
                        ServiceErrorCode.INTERNAL_ERROR,
                        'Error in model.update',
                        err
                    );
                }

                try {
                    await this._afterUpdateVisibility(updatedEntity, validActor, execCtx);
                } catch (err) {
                    if (err instanceof ServiceError) throw err;
                    throw new ServiceError(
                        ServiceErrorCode.INTERNAL_ERROR,
                        'Error in _afterUpdateVisibility hook',
                        err
                    );
                }

                return this._refetchWithWriteRelations(updatedEntity, execCtx);
            }
        });
    }

    /**
     * Sets the featured status of an entity.
     *
     * Checks current `isFeatured` value and returns `{ updated: false }` if unchanged,
     * avoiding unnecessary database writes.
     *
     * @param input - ServiceInput containing `id` and `isFeatured` flag.
     * @param ctx - Optional service context. When provided with a transaction, the operation participates in the existing transaction.
     * @returns `ServiceOutput<{ updated: boolean }>` indicating whether the entity was updated.
     */
    public async setFeaturedStatus(
        input: ServiceInput<{ id: string; isFeatured: boolean }>,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ updated: boolean }>> {
        return this.runWithLoggingAndValidation({
            methodName: `setFeaturedStatus(id=${input.id}, isFeatured=${input.isFeatured})`,
            input,
            schema: z.object({ id: z.string(), isFeatured: z.boolean() }),
            ctx,
            execute: async (validData, actor) => {
                const entity = await this._getAndValidateEntity(
                    this.model,
                    validData.id,
                    actor,
                    this.entityName,
                    this._canUpdate.bind(this),
                    ctx
                );
                if (!('isFeatured' in entity)) {
                    throw new Error('Entity does not have isFeatured property');
                }
                const isFeatured = (entity as { isFeatured: boolean }).isFeatured;
                if (isFeatured === validData.isFeatured) return { updated: false };
                await this.model.update(
                    { id: validData.id },
                    // TYPE-WORKAROUND: Generic base class cannot guarantee TEntity has an `isFeatured` field; concrete services that call setFeaturedStatus do.
                    {
                        isFeatured: validData.isFeatured
                    } as unknown as Partial<TEntity>,
                    ctx?.tx
                );
                return { updated: true };
            }
        });
    }
}
