import { type EntityRef, VerticalEnum } from '@repo/schemas';

/** The reference a subscription preview answers, for the tests of the screens that confirm on it. */
export const SUBSCRIPTION_ENTITY_REF: Extract<EntityRef, { status: 'ok' }> = {
    type: 'subscription',
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    name: 'Ana Pérez · Profesional',
    context: [
        { kind: 'text', value: 'ana@example.test' },
        { kind: 'vertical', value: VerticalEnum.ACCOMMODATION },
        { kind: 'cycle', value: 'monthly' },
        { kind: 'subscriptionStatus', value: 'ACTIVE' }
    ],
    status: 'ok'
};
