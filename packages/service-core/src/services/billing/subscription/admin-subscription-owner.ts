import type { AdminSubscriptionListItem } from '@repo/schemas';
import {
    describeEntityRefPerson,
    type EntityRefPersonFacts
} from '../../entity-ref/subscription-entity-ref.js';

/**
 * The owner of a subscription as staff read it. A closed account keeps placeholders instead of
 * data, so it answers only that it was deleted.
 *
 * @param input - The owner's id and stored identity facts.
 * @returns The owner, or `null` when no account is linked.
 */
export function describeAdminSubscriptionOwner(
    input: EntityRefPersonFacts & { readonly userId: string | null }
): AdminSubscriptionListItem['owner'] {
    const { userId, ...person } = input;
    const described = describeEntityRefPerson(person);
    if (!userId || !person.email || !described) return null;
    if (described.deleted && described.name === null) {
        return { id: userId, displayName: null, deleted: true };
    }
    return {
        id: userId,
        email: person.email,
        displayName: described.name === person.email.trim() ? null : described.name,
        deleted: described.deleted
    };
}
