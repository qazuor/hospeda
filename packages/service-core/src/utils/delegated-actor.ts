/**
 * Who is really at the keyboard when an operator works inside a customer's account
 * (HOS-354 §6.5).
 *
 * The request's actor stays the customer, so permissions, plan and limits are theirs.
 * The registers that name a person must not blame the customer for it, so the API opens
 * this scope around the request and the listing registers read it. It authorizes nothing.
 *
 * @module utils/delegated-actor
 */

import { AsyncLocalStorage } from 'node:async_hooks';

/** The operator and the customer whose account they are in. */
export interface DelegatedActor {
    /** The person who acts. */
    readonly operatorId: string;
    /** The account they act in. */
    readonly subjectId: string;
}

const storage = new AsyncLocalStorage<DelegatedActor>();

/**
 * Runs `run` as work an operator does inside a customer's account.
 *
 * @param input.delegatedActor - The operator and the customer.
 * @param input.run - The work.
 * @returns Whatever `run` returns.
 */
export function runWithDelegatedActor<T>(input: {
    readonly delegatedActor: DelegatedActor;
    readonly run: () => Promise<T>;
}): Promise<T> {
    return storage.run(input.delegatedActor, input.run);
}

/**
 * The actor to record for an act of the owner: the owner, or the operator when the act
 * was done inside the owner's account.
 *
 * @param input.ownerId - The account the act belongs to.
 * @returns `{ actorId, actorType }` for `domain_event`.
 */
export function resolveOwnerEventActor(input: { readonly ownerId: string }): {
    readonly actorId: string;
    readonly actorType: 'owner' | 'delegate';
} {
    const delegated = storage.getStore();
    return delegated && delegated.subjectId === input.ownerId
        ? { actorId: delegated.operatorId, actorType: 'delegate' }
        : { actorId: input.ownerId, actorType: 'owner' };
}
