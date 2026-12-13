/**
 * Ownership helpers for the CRUD contract's write-refusal cases (HOS-2861).
 */

import type { Actor } from '../../src/types';

/**
 * Id of an actor who is never the owner of any row an entry's `makeEntity` builds:
 * the denied actor, and the permitted actor acting on somebody else's row.
 */
export const FOREIGN_ACTOR_ID = '0d0d0d0d-0000-4000-8000-00000000f0e1';

/** Row fields that name the row's owner on the write path (HOS-706). */
const OWNER_FIELDS = ['ownerId', 'authorId', 'userId'] as const;

/**
 * The id of the user a row belongs to, read from its first non-empty owner field.
 *
 * @param entity - The row.
 * @returns The owner's id, or `undefined` for an unowned row.
 */
export function rowOwner(entity: Readonly<Record<string, unknown>>): string | undefined {
    return OWNER_FIELDS.map((field) => entity[field]).find(
        (value): value is string => typeof value === 'string' && value.length > 0
    );
}

/**
 * The code a refused write answers. HOS-706: a refusal on a row that belongs to
 * somebody else must not confirm the row exists, so it answers NOT_FOUND; a
 * refusal on an unowned row (or the actor's own) stays FORBIDDEN.
 *
 * @param input - The row and the refused actor.
 * @returns `NOT_FOUND` for a foreign owned row, otherwise `FORBIDDEN`.
 */
export function expectedWriteRefusal(input: {
    readonly entity: Readonly<Record<string, unknown>>;
    readonly actor: Actor;
}): 'FORBIDDEN' | 'NOT_FOUND' {
    const owner = rowOwner(input.entity);
    return owner !== undefined && owner !== input.actor.id ? 'NOT_FOUND' : 'FORBIDDEN';
}

/**
 * Hands a model double (the generic `createModelMock` or a narrower stub) to a
 * service constructor that expects its concrete model type. The contract only
 * drives the methods the double carries.
 *
 * @param model - The double.
 * @returns The same object, typed as the model the service expects.
 */
export function asModel<M>(model: object): M {
    return model as unknown as M;
}
