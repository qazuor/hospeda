/**
 * crud-contract.ts
 *
 * HOS-2861 (HOS-2799 T-6.3): the generic `BaseCrudService` behaviour, asserted ONCE
 * per entity instead of being re-written in a `create/getById/list/softDelete/restore`
 * test file per service.
 *
 * Every concrete `BaseCrudService` subclass registers one {@link CrudContractInput}
 * in `./registry.ts`; `entities.contract.test.ts` runs {@link runCrudContract} for
 * each of them, and `registry-completeness.test.ts` fails when a subclass is missing.
 *
 * What lives here is only what `BaseCrudService` itself decides: input validation,
 * the missing-actor answer, the permission-denied path, the read path `getById`
 * takes (SPEC-083: exact `findOne` / `findOneWithRelations` call, the other one
 * pinned as unused), not-found mapping, pagination forwarding, soft delete and
 * restore counts. Entity-specific behaviour (hooks, normalisers, ownership rules)
 * stays in the entity's own test files.
 *
 * Mocks: the model is a plain {@link StandardModelMock} injected through the
 * entry's `makeService`. Nothing here `vi.mock`s a workspace module (HOS-716).
 */

import type { PermissionEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it } from 'vitest';
import { BaseCrudService } from '../../src/base/base.crud.service';
import type { Actor, ListOptions } from '../../src/types';
import { createModelMock, type StandardModelMock } from '../utils/modelMockFactory';
import { expectedWriteRefusal, rowOwner } from './contract-ownership';

export { asModel } from './contract-ownership';

/** The generic operations the contract exercises. */
export type CrudContractOperation = 'create' | 'getById' | 'list' | 'softDelete' | 'restore';

/**
 * What an entry may declare not applicable: a whole operation, or one case of soft
 * delete / restore. `.success` when an after-hook needs collaborators the model mock
 * cannot stand in for; `.ownerDenied` when the service lets an owner act on their own
 * row without the operation's permission.
 */
export type CrudContractOptOut =
    | CrudContractOperation
    | `${'softDelete' | 'restore'}.${'success' | 'ownerDenied'}`;

/** Minimal result shape every `BaseCrudService` method returns (`ServiceOutput`). */
export interface CrudContractOutput {
    readonly data?: unknown;
    readonly error?: { readonly code: string };
}

/**
 * The public surface of `BaseCrudService` the contract calls.
 *
 * Declared with method syntax on purpose: method parameters are bivariant, so every
 * concrete service (whose `create` takes its own inferred input type) is assignable.
 */
export interface CrudContractService {
    create(actor: Actor, data: Record<string, unknown>): Promise<CrudContractOutput>;
    getById(actor: Actor, id: string): Promise<CrudContractOutput>;
    list(actor: Actor, options?: ListOptions): Promise<CrudContractOutput>;
    softDelete(actor: Actor, id: string): Promise<CrudContractOutput>;
    restore(actor: Actor, id: string): Promise<CrudContractOutput>;
}

/** A row as the model mock returns it. */
export type CrudContractEntity = Record<string, unknown> & {
    readonly id: string;
    readonly deletedAt?: Date | null;
};

/**
 * Permissions an actor needs for each gated operation. `null` declares that the
 * operation is NOT permission-gated for this entity (for example a public list),
 * so the denied case is not registered for it.
 */
export interface CrudContractPermissions {
    readonly create: readonly PermissionEnum[] | null;
    readonly view: readonly PermissionEnum[];
    readonly list: readonly PermissionEnum[] | null;
    readonly softDelete: readonly PermissionEnum[] | null;
    readonly restore: readonly PermissionEnum[] | null;
}

/**
 * One registry entry: everything the contract needs to drive one service.
 */
export interface CrudContractInput {
    /** The concrete class name. The completeness test matches it against `src/`. */
    readonly name: string;
    /** Builds the service around the injected model mock. */
    readonly makeService: (deps: { readonly model: StandardModelMock }) => CrudContractService;
    /** A create payload that passes `createSchema`. */
    readonly makeValidInput: () => Record<string, unknown>;
    /** A create payload `createSchema` rejects. Defaults to `{}`. */
    readonly makeInvalidInput?: () => Record<string, unknown>;
    /** A live (not deleted) row, as the model returns it. `actor` is the acting user. */
    readonly makeEntity: (input: { readonly actor: Actor }) => CrudContractEntity;
    /** Builds an actor holding exactly `permissions`. */
    readonly makeActor: (input: { readonly permissions: readonly PermissionEnum[] }) => Actor;
    /** Permission set per operation (see {@link CrudContractPermissions}). */
    readonly permissions: CrudContractPermissions;
    /**
     * EXACT relation config `getById` must load (SPEC-083 / GAP-022). `null` means the
     * service reads through `findOne` and must never touch `findOneWithRelations`.
     */
    readonly getByIdRelations: Readonly<Record<string, unknown>> | null;
    /** EXACT relation config `list` must load. `null` means `findAll`. */
    readonly listRelations: Readonly<Record<string, unknown>> | null;
    /**
     * EXACT `where` the list call forwards to the model, for services whose
     * `_beforeList` scopes the query (for example to the actor). Defaults to `{}`.
     */
    readonly listWhere?: (input: { readonly actor: Actor }) => Readonly<Record<string, unknown>>;
    /**
     * Operations (or success cases) the service overrides so that the generic
     * behaviour does not apply, each with the reason. The entity's own test file
     * must cover them.
     */
    readonly notApplicable?: Partial<Record<CrudContractOptOut, string>>;
}

const PAGE = 2;
/** Id of the denied actor: never the owner of any row `makeEntity` builds. */
const FOREIGN_ACTOR_ID = '0d0d0d0d-0000-4000-8000-00000000f0e1';
const PAGE_SIZE = 5;

/**
 * Registers the generic CRUD contract for one `BaseCrudService` subclass.
 *
 * @param input - The registry entry for the service (see {@link CrudContractInput}).
 *
 * @example
 * ```ts
 * runCrudContract({
 *     name: 'EventOrganizerService',
 *     makeService: ({ model }) => new EventOrganizerService({ logger }, asModel(model)),
 *     makeValidInput: () => createNewEventOrganizerInput(),
 *     makeEntity: () => createMockEventOrganizer(),
 *     makeActor: ({ permissions }) => createActor({ permissions: [...permissions] }),
 *     permissions: { create: [MANAGE], view: [], list: null, softDelete: [MANAGE], restore: [MANAGE] },
 *     getByIdRelations: null,
 *     listRelations: null
 * });
 * ```
 */
export function runCrudContract(input: CrudContractInput): void {
    const { name, permissions, notApplicable = {} } = input;

    describe(`CRUD contract: ${name}`, () => {
        let model: StandardModelMock;
        let service: CrudContractService;

        const actorFor = (granted: readonly PermissionEnum[] | null): Actor =>
            input.makeActor({ permissions: granted ?? [] });
        // A different user than the one the rows belong to, so ownership rules
        // cannot grant what the missing permission refuses.
        const deniedActor = (): Actor => ({
            ...input.makeActor({ permissions: [] }),
            id: FOREIGN_ACTOR_ID
        });
        const missingActor = (): Actor => null as unknown as Actor;

        beforeEach(() => {
            model = createModelMock();
            service = input.makeService({ model });
        });

        it('registry entry builds the named BaseCrudService subclass', () => {
            expect(service).toBeInstanceOf(BaseCrudService);
            expect(service.constructor.name).toBe(name);
        });

        if (!notApplicable.create) {
            describe('create', () => {
                it('rejects an invalid payload with VALIDATION_ERROR before any write', async () => {
                    const invalid = input.makeInvalidInput?.() ?? {};
                    const result = await service.create(actorFor(permissions.create), invalid);
                    expect(result.error?.code).toBe('VALIDATION_ERROR');
                    expect(model.create).not.toHaveBeenCalled();
                });

                it('rejects a missing actor with UNAUTHORIZED before any write', async () => {
                    const result = await service.create(missingActor(), input.makeValidInput());
                    expect(result.error?.code).toBe('UNAUTHORIZED');
                    expect(model.create).not.toHaveBeenCalled();
                });

                if (permissions.create) {
                    it('denies an actor without the create permission (FORBIDDEN)', async () => {
                        const result = await service.create(deniedActor(), input.makeValidInput());
                        expect(result.error?.code).toBe('FORBIDDEN');
                        expect(model.create).not.toHaveBeenCalled();
                    });
                }
            });
        }

        if (!notApplicable.getById) {
            describe('getById', () => {
                it('returns the row through the exact SPEC-083 read path', async () => {
                    const actor = actorFor(permissions.view);
                    const entity = input.makeEntity({ actor });
                    const relations = input.getByIdRelations;
                    if (relations) {
                        model.findOneWithRelations.mockResolvedValue(entity);
                    } else {
                        model.findOne.mockResolvedValue(entity);
                    }

                    const result = await service.getById(actor, entity.id);

                    expect(result.error).toBeUndefined();
                    expect(result.data).toMatchObject(entity);
                    if (relations) {
                        expect(model.findOneWithRelations).toHaveBeenCalledWith(
                            { id: entity.id },
                            relations,
                            undefined
                        );
                        expect(model.findOne).not.toHaveBeenCalled();
                    } else {
                        expect(model.findOne).toHaveBeenCalledWith({ id: entity.id }, undefined);
                        expect(model.findOneWithRelations).not.toHaveBeenCalled();
                    }
                });

                it('maps a missing row to NOT_FOUND', async () => {
                    const actor = actorFor(permissions.view);
                    const entity = input.makeEntity({ actor });
                    model.findOne.mockResolvedValue(null);
                    model.findOneWithRelations.mockResolvedValue(null);

                    const result = await service.getById(actor, entity.id);

                    expect(result.data).toBeUndefined();
                    expect(result.error?.code).toBe('NOT_FOUND');
                });

                it('maps a model failure to INTERNAL_ERROR', async () => {
                    const actor = actorFor(permissions.view);
                    const entity = input.makeEntity({ actor });
                    model.findOne.mockRejectedValue(new Error('db down'));
                    model.findOneWithRelations.mockRejectedValue(new Error('db down'));

                    const result = await service.getById(actor, entity.id);

                    expect(result.error?.code).toBe('INTERNAL_ERROR');
                });

                it('rejects a missing actor with UNAUTHORIZED before reading', async () => {
                    const result = await service.getById(missingActor(), 'any-id');
                    expect(result.error?.code).toBe('UNAUTHORIZED');
                    expect(model.findOne).not.toHaveBeenCalled();
                    expect(model.findOneWithRelations).not.toHaveBeenCalled();
                });
            });
        }

        if (!notApplicable.list) {
            describe('list', () => {
                it('forwards page and pageSize to the exact model read and returns its page', async () => {
                    const actor = actorFor(permissions.list);
                    const page = { items: [input.makeEntity({ actor })], total: 11 };
                    model.findAll.mockResolvedValue(page);
                    model.findAllWithRelations.mockResolvedValue(page);

                    const result = await service.list(actor, { page: PAGE, pageSize: PAGE_SIZE });

                    expect(result.error).toBeUndefined();
                    expect(result.data).toMatchObject(page);
                    const where = { ...(input.listWhere?.({ actor }) ?? {}) };
                    const options = {
                        page: PAGE,
                        pageSize: PAGE_SIZE,
                        sortBy: undefined,
                        sortOrder: undefined,
                        includeDeleted: undefined
                    };
                    if (input.listRelations) {
                        expect(model.findAllWithRelations).toHaveBeenCalledWith(
                            input.listRelations,
                            where,
                            options,
                            undefined,
                            undefined
                        );
                        expect(model.findAll).not.toHaveBeenCalled();
                    } else {
                        expect(model.findAll).toHaveBeenCalledWith(
                            where,
                            options,
                            undefined,
                            undefined
                        );
                        expect(model.findAllWithRelations).not.toHaveBeenCalled();
                    }
                });

                it('maps a model failure to INTERNAL_ERROR', async () => {
                    model.findAll.mockRejectedValue(new Error('db down'));
                    model.findAllWithRelations.mockRejectedValue(new Error('db down'));
                    const result = await service.list(actorFor(permissions.list), {});
                    expect(result.error?.code).toBe('INTERNAL_ERROR');
                });

                it('rejects a missing actor with UNAUTHORIZED before reading', async () => {
                    const result = await service.list(missingActor(), {});
                    expect(result.error?.code).toBe('UNAUTHORIZED');
                    expect(model.findAll).not.toHaveBeenCalled();
                    expect(model.findAllWithRelations).not.toHaveBeenCalled();
                });

                if (permissions.list) {
                    it('denies an actor without the list permission (FORBIDDEN)', async () => {
                        const result = await service.list(deniedActor(), {});
                        expect(result.error?.code).toBe('FORBIDDEN');
                        expect(model.findAll).not.toHaveBeenCalled();
                        expect(model.findAllWithRelations).not.toHaveBeenCalled();
                    });
                }
            });
        }

        if (!notApplicable.softDelete) {
            registerLifecycleCases({
                operation: 'softDelete',
                granted: permissions.softDelete,
                skipSuccess: notApplicable['softDelete.success'] !== undefined,
                skipOwnerDenied: notApplicable['softDelete.ownerDenied'] !== undefined,
                getModel: () => model,
                getService: () => service,
                actorFor,
                deniedActor,
                makeEntity: input.makeEntity
            });
        }

        if (!notApplicable.restore) {
            registerLifecycleCases({
                operation: 'restore',
                granted: permissions.restore,
                skipSuccess: notApplicable['restore.success'] !== undefined,
                skipOwnerDenied: notApplicable['restore.ownerDenied'] !== undefined,
                getModel: () => model,
                getService: () => service,
                actorFor,
                deniedActor,
                makeEntity: input.makeEntity
            });
        }
    });
}

/** Input of {@link registerLifecycleCases}. */
interface LifecycleCasesInput {
    readonly operation: 'softDelete' | 'restore';
    readonly granted: readonly PermissionEnum[] | null;
    readonly skipSuccess: boolean;
    readonly skipOwnerDenied: boolean;
    readonly getModel: () => StandardModelMock;
    readonly getService: () => CrudContractService;
    readonly actorFor: (granted: readonly PermissionEnum[] | null) => Actor;
    readonly deniedActor: () => Actor;
    readonly makeEntity: CrudContractInput['makeEntity'];
}

/**
 * Registers the soft-delete or restore cases. The two are mirror images: soft
 * delete acts on a live row and is a no-op on a deleted one, restore the reverse.
 */
function registerLifecycleCases(input: LifecycleCasesInput): void {
    const { operation, granted, skipSuccess, getModel, getService, actorFor, deniedActor } = input;
    // The owner of a row built for a permitted actor; known at registration time.
    const owner = granted?.length
        ? rowOwner(input.makeEntity({ actor: actorFor(granted) }))
        : undefined;
    const isSoftDelete = operation === 'softDelete';
    const deletedAt = new Date('2026-01-01T00:00:00.000Z');

    const actionable = (actor: Actor): CrudContractEntity => {
        const entity = input.makeEntity({ actor });
        return isSoftDelete ? { ...entity, deletedAt: null } : { ...entity, deletedAt };
    };
    const alreadyDone = (actor: Actor): CrudContractEntity => {
        const entity = input.makeEntity({ actor });
        return isSoftDelete ? { ...entity, deletedAt } : { ...entity, deletedAt: null };
    };
    const run = (actor: Actor, id: string): Promise<CrudContractOutput> =>
        isSoftDelete ? getService().softDelete(actor, id) : getService().restore(actor, id);

    describe(operation, () => {
        it.skipIf(skipSuccess)(`${operation}s an actionable row and returns count 1`, async () => {
            const model = getModel();
            const actor = actorFor(granted);
            const entity = actionable(actor);
            model.findById.mockResolvedValue(entity);
            model[operation].mockResolvedValue(1);

            const result = await run(actor, entity.id);

            expect(result.error).toBeUndefined();
            expect(result.data).toEqual({ count: 1 });
            if (isSoftDelete) {
                expect(model.softDelete).toHaveBeenCalledWith(
                    { id: entity.id },
                    actor.id,
                    undefined
                );
            } else {
                expect(model.restore).toHaveBeenCalledWith({ id: entity.id }, undefined);
            }
        });

        it('is a no-op (count 0) when the row is already in the target state', async () => {
            const model = getModel();
            const actor = actorFor(granted);
            const entity = alreadyDone(actor);
            model.findById.mockResolvedValue(entity);

            const result = await run(actor, entity.id);

            expect(result.data).toEqual({ count: 0 });
            expect(model[operation]).not.toHaveBeenCalled();
        });

        it('maps a missing row to NOT_FOUND without writing', async () => {
            const model = getModel();
            const actor = actorFor(granted);
            model.findById.mockResolvedValue(null);

            const result = await run(actor, actionable(actor).id);

            expect(result.error?.code).toBe('NOT_FOUND');
            expect(model[operation]).not.toHaveBeenCalled();
        });

        it('rejects a missing actor with UNAUTHORIZED before writing', async () => {
            const model = getModel();
            const result = await run(null as unknown as Actor, actionable(actorFor(granted)).id);

            expect(result.error?.code).toBe('UNAUTHORIZED');
            expect(model.findById).not.toHaveBeenCalled();
            expect(model[operation]).not.toHaveBeenCalled();
        });

        it('maps a model write failure to INTERNAL_ERROR', async () => {
            const model = getModel();
            const actor = actorFor(granted);
            const entity = actionable(actor);
            model.findById.mockResolvedValue(entity);
            model[operation].mockRejectedValue(new Error('db down'));

            const result = await run(actor, entity.id);

            expect(result.error?.code).toBe('INTERNAL_ERROR');
        });

        if (granted) {
            it(`denies an actor without the ${operation} permission (FORBIDDEN, or NOT_FOUND on a foreign row)`, async () => {
                const model = getModel();
                const denied = deniedActor();
                const entity = actionable(actorFor(granted));
                model.findById.mockResolvedValue(entity);

                const result = await run(denied, entity.id);

                expect(result.error?.code).toBe(expectedWriteRefusal({ entity, actor: denied }));
                expect(model[operation]).not.toHaveBeenCalled();
            });
        }

        if (owner !== undefined && !input.skipOwnerDenied) {
            it(`refuses the row's own owner without the ${operation} permission (FORBIDDEN)`, async () => {
                const model = getModel();
                const entity = actionable(actorFor(granted));
                const ownerActor: Actor = { ...actorFor([]), id: owner };
                model.findById.mockResolvedValue(entity);

                const result = await run(ownerActor, entity.id);

                expect(result.error?.code).toBe('FORBIDDEN');
                expect(model[operation]).not.toHaveBeenCalled();
            });
        }
    });
}
