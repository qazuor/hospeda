import type { Actor } from '../../../types';
import { agreementNotFound } from './agreement-errors.ts';
import { assertNotOwnAgreement } from './assert-agreement-staff-access.ts';

/**
 * The customer closing their OWN offer (HOS-4546). The caller has already proven ownership and a
 * genuine session; this is not a staff actor and grants no staff permission.
 */
export interface OfferOwnerActor {
    readonly id: string;
    readonly offerOwner: true;
}

/** Who closes an offered payer: staff (never the customer) or the owner themselves. */
export type OfferClosureActor = Actor | OfferOwnerActor;

/** Whether the closure is the customer's own act. */
export function isOfferOwner(actor: OfferClosureActor): actor is OfferOwnerActor {
    return 'offerOwner' in actor;
}

/**
 * Staff keep ACC_28 (never their own agreement); an owner closes only their own offer, and a
 * foreign one answers 404.
 */
export function assertOfferClosureActor(input: {
    readonly actor: OfferClosureActor;
    readonly customerUserId: string;
}): void {
    const { actor, customerUserId } = input;
    if (!isOfferOwner(actor)) assertNotOwnAgreement({ actor, customerUserId });
    else if (actor.id !== customerUserId) throw agreementNotFound();
}

/** The audit identity of the closure's writes. */
export function offerClosureAuditActor(actor: OfferClosureActor): {
    readonly type: 'admin' | 'owner';
    readonly id: string;
} {
    return { type: isOfferOwner(actor) ? 'owner' : 'admin', id: actor.id };
}
