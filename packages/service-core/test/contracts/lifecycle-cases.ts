/**
 * lifecycle-cases.ts
 *
 * HOS-2861 (HOS-2799 T-6.3): the soft-delete and restore cases of the CRUD contract,
 * split out of `crud-contract.ts` to keep both files under the 500-line limit.
 */

import type { PermissionEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import type { Actor } from '../../src/types';
import type { StandardModelMock } from '../utils/modelMockFactory';
import { expectedWriteRefusal, FOREIGN_ACTOR_ID, rowOwner } from './contract-ownership';
import type { CrudContractEntity, CrudContractInput, CrudContractOutput } from './crud-contract';

/** Input of {@link registerLifecycleCases}. */
export interface LifecycleCasesInput {
    readonly operation: 'softDelete' | 'restore';
    readonly granted: readonly PermissionEnum[] | null;
    readonly skipSuccess: boolean;
    readonly skipOwnerDenied: boolean;
    /**
     * Skips the case where a permitted actor acts on a row somebody else owns, for
     * services whose rule is owner-only (the permission alone does not reach a
     * foreign row).
     */
    readonly skipForeignGranted: boolean;
    readonly getModel: () => StandardModelMock;
    readonly getService: () => {
        softDelete(actor: Actor, id: string): Promise<CrudContractOutput>;
        restore(actor: Actor, id: string): Promise<CrudContractOutput>;
    };
    readonly actorFor: (granted: readonly PermissionEnum[] | null) => Actor;
    readonly deniedActor: () => Actor;
    readonly makeEntity: CrudContractInput['makeEntity'];
}

/**
 * Registers the soft-delete or restore cases. The two are mirror images: soft
 * delete acts on a live row and is a no-op on a deleted one, restore the reverse.
 *
 * @param input - See {@link LifecycleCasesInput}.
 */
export function registerLifecycleCases(input: LifecycleCasesInput): void {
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

    /** Asserts a successful write of `entity` by `actor`. */
    const expectWritten = (
        result: CrudContractOutput,
        entity: CrudContractEntity,
        actor: Actor
    ) => {
        const model = getModel();
        expect(result.error).toBeUndefined();
        expect(result.data).toEqual({ count: 1 });
        if (isSoftDelete) {
            expect(model.softDelete).toHaveBeenCalledWith({ id: entity.id }, actor.id, undefined);
        } else {
            expect(model.restore).toHaveBeenCalledWith({ id: entity.id }, undefined);
        }
    };

    describe(operation, () => {
        it.skipIf(skipSuccess)(`${operation}s an actionable row and returns count 1`, async () => {
            const model = getModel();
            const actor = actorFor(granted);
            const entity = actionable(actor);
            model.findById.mockResolvedValue(entity);
            model[operation].mockResolvedValue(1);

            const result = await run(actor, entity.id);

            expectWritten(result, entity, actor);
        });

        // The success case above may run with an actor who IS the row's owner (most
        // factories stamp the same mock user id on both), so an ownership rule
        // wrongly added on top of the permission would survive it. Here the
        // permitted actor is a different user than whoever owns the row.
        it.skipIf(skipSuccess || input.skipForeignGranted)(
            `${operation}s a row another user owns when the actor holds the permission`,
            async () => {
                const model = getModel();
                const entity = actionable(actorFor(granted));
                const foreign: Actor = { ...actorFor(granted), id: FOREIGN_ACTOR_ID };
                expect(rowOwner(entity)).not.toBe(FOREIGN_ACTOR_ID);
                model.findById.mockResolvedValue(entity);
                model[operation].mockResolvedValue(1);

                const result = await run(foreign, entity.id);

                expectWritten(result, entity, foreign);
            }
        );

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
