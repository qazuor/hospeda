/**
 * Helpers shared by the CRUD contract entry files (HOS-2861).
 */

import { createActor } from '../../factories/actorFactory';
import type { CrudContractEntity, CrudContractInput } from '../crud-contract';

/** Audit and identity columns a create payload never carries. */
const SERVER_OWNED_FIELDS = [
    'id',
    'createdAt',
    'updatedAt',
    'createdById',
    'updatedById',
    'deletedAt',
    'deletedById'
] as const;

/**
 * Turns a factory-built row into a create payload by dropping the server-owned
 * columns. Create schemas strip unknown keys, so the rest passes through.
 *
 * @param row - A row built by a test factory.
 * @returns The row without its identity and audit columns.
 */
export function toCreateInput(row: object): Record<string, unknown> {
    const payload: Record<string, unknown> = { ...row };
    for (const field of SERVER_OWNED_FIELDS) {
        delete payload[field];
    }
    return payload;
}

/**
 * Narrows a factory-built row to the contract's entity shape.
 *
 * @param row - A row built by a test factory; it must carry a string `id`.
 * @returns The same row, typed for the contract.
 */
export function asEntity<Row extends { readonly id: string }>(row: Row): CrudContractEntity {
    return { ...row };
}

/** The default `makeActor`: a plain user holding exactly the given permissions. */
export const makePlainActor: CrudContractInput['makeActor'] = ({ permissions }) =>
    createActor({ permissions: [...permissions] });
