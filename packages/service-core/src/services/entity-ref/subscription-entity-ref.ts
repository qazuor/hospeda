import { isPseudonymizedEmail } from '@repo/db';
import {
    type EntityRef,
    type EntityRefContextPart,
    EntityRefContextPartSchema
} from '@repo/schemas';
import { resolvePlanDisplayName } from '../billing/plan-display-name.js';

/** The stored facts that identify a person. */
export interface EntityRefPersonFacts {
    readonly displayName: string | null;
    readonly firstName: string | null;
    readonly lastName: string | null;
    readonly email: string | null;
    readonly deletedAt: Date | null;
}

/** What a payment or subscription is for: a plan, or an add-on when it is a complement. */
export interface EntityRefPlanFacts {
    readonly vertical: string | null;
    readonly planName: string | null;
    readonly planSlug: string | null;
    readonly addonName?: string | null;
}

/** A context part as read from the database, before checking its value is a known one. */
type RawPart = { readonly kind: EntityRefContextPart['kind']; readonly [field: string]: unknown };

/**
 * Keeps the parts that have a known value. An empty or unknown one is dropped, because a
 * reference with less context is better than an answer that fails whole.
 *
 * @param parts - The parts in display order.
 * @returns The valid ones.
 */
export function entityRefContextOf(parts: readonly (RawPart | null)[]): EntityRefContextPart[] {
    return parts.flatMap((part) => {
        const parsed = EntityRefContextPartSchema.safeParse(part);
        return parsed.success ? [parsed.data] : [];
    });
}

/**
 * How a person is called: display name, else first and last name, else the email.
 *
 * A closed account (ACC:24) has its data replaced by placeholders; none of them is a name, so
 * it answers `null` for both and `deleted`.
 *
 * @param person - The stored facts, or `null` when no account is linked.
 * @returns The name, the email when it says something the name does not, and whether the
 * account was deleted; `null` without a person.
 */
export function describeEntityRefPerson(person: EntityRefPersonFacts | null): {
    readonly name: string | null;
    readonly email: string | null;
    readonly deleted: boolean;
} | null {
    if (!person) return null;
    if (person.email && isPseudonymizedEmail({ email: person.email }))
        return { name: null, email: null, deleted: true };
    const email = person.email?.trim() || null;
    const fullName = [person.firstName?.trim(), person.lastName?.trim()].filter(Boolean).join(' ');
    const name = person.displayName?.trim() || fullName || email;
    return { name, email: email === name ? null : email, deleted: person.deletedAt !== null };
}

/**
 * What is being paid for, by the name the rest of the panel shows for it.
 *
 * @param facts - The stored plan or add-on.
 * @returns The name, or `null` when the row has neither.
 */
export async function describeEntityRefPlan(facts: EntityRefPlanFacts): Promise<string | null> {
    if (facts.planSlug && facts.planName)
        return resolvePlanDisplayName({
            vertical: facts.vertical,
            plan: { slug: facts.planSlug, name: facts.planName }
        });
    return facts.addonName?.trim() || null;
}

/**
 * The reference of a subscription (HOS-4573): «Ana Pérez · Profesional», with email, vertical,
 * cycle and status to tell it apart. The only builder of this reference, so the confirmation of
 * an act and any list name the same subscription the same way.
 *
 * @param input - The stored facts of one subscription.
 * @returns The reference, always `ok`: a subscription is never deleted, its owner may be.
 */
export async function buildSubscriptionEntityRef(
    input: EntityRefPlanFacts & {
        readonly id: string;
        readonly person: EntityRefPersonFacts | null;
        readonly cycle: string | null;
        readonly status: string;
    }
): Promise<EntityRef> {
    const person = describeEntityRefPerson(input.person);
    const plan = await describeEntityRefPlan(input);
    return {
        type: 'subscription',
        id: input.id,
        name: [person?.name, plan].filter(Boolean).join(' · ') || null,
        context: entityRefContextOf([
            { kind: 'text', value: person?.email },
            person?.deleted ? { kind: 'person', name: null, deleted: true } : null,
            { kind: 'vertical', value: input.vertical },
            { kind: 'cycle', value: input.cycle },
            { kind: 'subscriptionStatus', value: input.status }
        ]),
        status: 'ok'
    };
}
