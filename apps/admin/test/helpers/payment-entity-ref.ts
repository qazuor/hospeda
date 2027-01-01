import type { EntityRef } from '@repo/schemas';

type PaymentRef = Extract<EntityRef, { status: 'ok' }>;

/** The reference of a card payment, for the tests of the screens that move its money. */
export const PAYMENT_ENTITY_REF: PaymentRef = {
    type: 'payment',
    id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    name: {
        kind: 'payment',
        amountMinor: 1250000,
        currency: 'ARS',
        paidAt: '2026-12-03T15:00:00.000Z'
    },
    context: [
        { kind: 'person', name: 'Ana Pérez', deleted: false },
        { kind: 'text', value: 'ana@example.test' },
        { kind: 'text', value: 'Profesional' },
        { kind: 'paymentMethod', value: 'CARD' }
    ],
    status: 'ok',
    subscriptionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
};

/** The reference of a payment recorded by hand, whose receipt kept no amount. */
export const MANUAL_PAYMENT_ENTITY_REF: PaymentRef = {
    ...PAYMENT_ENTITY_REF,
    type: 'manualPayment',
    id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    name: {
        kind: 'payment',
        amountMinor: null,
        currency: null,
        paidAt: '2026-11-20T15:00:00.000Z'
    },
    context: [
        { kind: 'person', name: 'Ana Pérez', deleted: false },
        { kind: 'text', value: 'ana@example.test' },
        { kind: 'text', value: 'Profesional' },
        { kind: 'paymentMethod', value: 'MANUAL' }
    ]
};

/** Any UUID a person could read on screen. */
export const VISIBLE_UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i;

/** What an element says, with the non-breaking space of amounts made plain. */
export function plainText(element: Element): string {
    return (element.textContent ?? '').replaceAll('\u00a0', ' ');
}
