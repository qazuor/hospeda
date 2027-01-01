import { EntityRefSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { buildSubscriptionEntityRef } from '../../../src/services/entity-ref/subscription-entity-ref.js';

const person = {
    displayName: 'Ana Pérez',
    firstName: null,
    lastName: null,
    email: 'ana@example.test',
    deletedAt: null
};
const facts = {
    id: '7a1f4c2e-3b5d-4e6f-8a9b-0c1d2e3f4a5b',
    person,
    vertical: 'accommodation',
    planName: 'Professional',
    planSlug: 'owner-pro',
    cycle: 'monthly',
    status: 'ACTIVE'
};
const CONTEXT = [
    { kind: 'vertical', value: 'accommodation' },
    { kind: 'cycle', value: 'monthly' },
    { kind: 'subscriptionStatus', value: 'ACTIVE' }
];

describe('buildSubscriptionEntityRef (HOS-4573)', () => {
    it('names person and plan, with the plan name customers see', async () => {
        const ref = await buildSubscriptionEntityRef(facts);

        expect(EntityRefSchema.parse(ref)).toEqual({
            type: 'subscription',
            id: facts.id,
            name: 'Ana Pérez · Profesional',
            context: [{ kind: 'text', value: 'ana@example.test' }, ...CONTEXT],
            status: 'ok'
        });
    });

    it('falls back to first and last name, then to the email without repeating it', async () => {
        const full = await buildSubscriptionEntityRef({
            ...facts,
            person: { ...person, displayName: ' ', firstName: 'Ana', lastName: 'Gómez' }
        });
        const email = await buildSubscriptionEntityRef({
            ...facts,
            person: { ...person, displayName: null }
        });

        expect(full.name).toBe('Ana Gómez · Profesional');
        expect(email.name).toBe('ana@example.test · Profesional');
        expect(email.context).toEqual(CONTEXT);
    });

    it('says that the account was deleted and keeps the name it still has', async () => {
        const ref = await buildSubscriptionEntityRef({
            ...facts,
            person: { ...person, deletedAt: new Date() }
        });

        expect(ref).toMatchObject({ name: 'Ana Pérez · Profesional', status: 'ok' });
        expect(ref.context).toContainEqual({ kind: 'person', name: null, deleted: true });
    });

    it('shows no placeholder of a closed account', async () => {
        const ref = await buildSubscriptionEntityRef({
            ...facts,
            person: {
                ...person,
                displayName: 'deleted-user',
                email: 'deleted-1@pseudonym.invalid',
                deletedAt: new Date()
            }
        });

        expect(ref.name).toBe('Profesional');
        expect(ref.context).toEqual([{ kind: 'person', name: null, deleted: true }, ...CONTEXT]);
    });

    it('drops an unknown value instead of failing, and survives a row with nothing', async () => {
        const ref = await buildSubscriptionEntityRef({
            id: facts.id,
            person: null,
            vertical: null,
            planName: null,
            planSlug: null,
            cycle: 'weekly',
            status: 'CANCELLED'
        });

        expect(EntityRefSchema.parse(ref)).toMatchObject({
            name: null,
            context: [{ kind: 'subscriptionStatus', value: 'CANCELLED' }]
        });
    });
});
