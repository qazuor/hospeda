import type { OwnSubscriptionsResponseSchema } from '@repo/schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import {
    hasOwnSubscriptionContent,
    resolveMySubscriptionStateLines
} from '../../../src/lib/billing/my-subscription-state-lines';
import { createTranslations } from '../../../src/lib/i18n';

type Row = z.infer<typeof OwnSubscriptionsResponseSchema>['subscriptions'][number];
const DATE = '2027-01-13T15:00:00.000Z';
const row = (overrides: Partial<Row>): Row => ({
    id: '00000000-0000-4000-8000-000000000001',
    vertical: 'accommodation',
    status: 'ACTIVE',
    paymentMethod: 'CARD',
    serviceEndsAt: null,
    graceEndsAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    paidAfterCancellation: null,
    pause: null,
    promo: null,
    succession: null,
    plan: {
        slug: 'owner-basico',
        name: 'Básico',
        amount: 1800000,
        currency: 'ARS',
        cycle: 'monthly'
    },
    nextCharge: null,
    ...overrides
});
const { t } = createTranslations('es');
const lines = (overrides: Partial<Row>) =>
    resolveMySubscriptionStateLines({ row: row(overrides), locale: 'es', t });
const target = {
    slug: 'owner-premium',
    name: 'Premium',
    amount: 6500000,
    currency: 'ARS',
    cycle: 'monthly'
} as const;

describe('resolveMySubscriptionStateLines', () => {
    it('says nothing for an active subscription with nothing pending', () => {
        expect(lines({})).toEqual([]);
    });

    it('HOS-4525: tells a plan change Mercado Pago could not complete, and what stays', () => {
        const declinedPlanChange = {
            declinedAt: DATE,
            target: { slug: 'owner-premium', name: 'Premium' }
        };
        const [line, ...rest] = lines({ declinedPlanChange });
        expect(rest).toEqual([]);
        expect(line?.testId).toBe('my-subscription-plan-change-declined');
        expect(line?.text).toContain('Premium');
        expect(line?.text).toContain('tu plan actual sigue igual');
        const suspended = lines({ status: 'SUSPENDED', declinedPlanChange }).at(-1);
        expect(suspended?.text).toContain('tu suscripción sigue suspendida');
        expect(suspended?.text).not.toContain('plan actual sigue igual');
        for (const status of ['GRACE_PERIOD', 'PAUSED', 'CANCEL_SCHEDULED'] as const)
            expect(lines({ status, declinedPlanChange }).map(({ testId }) => testId)).not.toContain(
                'my-subscription-plan-change-declined'
            );
    });

    it('P-016: explains a failed card charge, remedy and deadline first, then the steps', () => {
        const [line, ...rest] = lines({ status: 'GRACE_PERIOD', graceEndsAt: DATE });
        expect(rest.map(({ testId }) => testId)).toEqual(['my-subscription-grace-steps']);
        expect(rest[0]?.text).toContain('elegí otro medio de pago');
        expect(line?.testId).toBe('my-subscription-grace');
        expect(line?.text).toContain('13 de enero de 2027');
        expect(line?.text.indexOf('Cambiá la tarjeta')).toBeLessThan(
            line?.text.indexOf('no podés cambiar de plan') ?? -1
        );
    });

    it('P-016: a manual payer is told to pay the installment, never to change a card', () => {
        const [line, ...rest] = lines({ status: 'GRACE_PERIOD', paymentMethod: 'MANUAL' });
        expect(rest).toEqual([]);
        expect(line?.text).toContain('pagando tu cuota');
        expect(line?.text).not.toContain('tarjeta');
    });

    it.each([
        ['CARD', 'accommodation', 'tus fichas no se ven en el sitio', 'dala de baja'],
        ['MANUAL', 'venue', 'tus fichas no se ven en el sitio', 'pagá la cuota pendiente'],
        ['CARD', 'tourist', 'no tenés los beneficios', 'dala de baja']
    ] as const)('P-017: a suspended %s payer in %s reads cause, effect and way back', (paymentMethod, vertical, effect, wayBack) => {
        const [line] = lines({ status: 'SUSPENDED', paymentMethod, vertical });
        expect(line?.text).toContain('problema con el cobro');
        expect(line?.text).toContain(effect);
        expect(line?.text).toContain(wayBack);
    });

    describe('a free plan', () => {
        const FREE_UNTIL = 'Bonificada hasta el 13 de enero de 2027: no se te cobra';
        const free = (overrides: Partial<Row>, planChangeFrom?: string | null) =>
            lines({
                status: 'PAUSED',
                pause: { reason: 'COURTESY', expectedEndAt: DATE, planChangeFrom },
                ...overrides
            });
        beforeEach(() => {
            vi.useFakeTimers({ now: new Date('2027-01-02T15:00:00.000Z') });
        });
        afterEach(() => {
            vi.useRealTimers();
        });

        it.each([
            [
                'the date the server resolved',
                '2027-01-14T15:00:00.000Z',
                'Podés cambiarlo desde el 14 de enero de 2027.'
            ],
            [
                'no date when it is not known',
                null,
                'Vas a poder cambiarlo cuando termine la bonificación.'
            ],
            [
                'no date when it is already gone',
                '2027-01-01T15:00:00.000Z',
                'Vas a poder cambiarlo cuando termine la bonificación.'
            ],
            [
                'no date from an API that does not send it',
                undefined,
                'Vas a poder cambiarlo cuando termine la bonificación.'
            ]
        ])('P-018, HOS-4115: reads until when, and %s for the plan change', (_case, from, text) => {
            for (const vertical of ['accommodation', 'venue', 'experience', 'tourist'] as const) {
                const [line, change, ...rest] = free({ vertical }, from);
                expect(rest).toEqual([]);
                expect(line?.text).toContain(FREE_UNTIL);
                expect(line?.text.toLowerCase()).not.toContain('reanud');
                expect(change).toEqual({
                    testId: 'my-subscription-plan-change-courtesy',
                    text: `Tu plan está bonificado. ${text}`
                });
            }
        });

        it.each([
            ['a partner', { vertical: 'partner' }],
            ['a partner paying by hand', { vertical: 'partner', paymentMethod: 'MANUAL' }],
            ['a manual payer', { paymentMethod: 'MANUAL' }]
        ] as const)('HOS-4115: promises no plan change to %s', (_case, overrides) => {
            const result = free(overrides, null);
            expect(result.map(({ testId }) => testId)).toEqual(['my-subscription-paused']);
            expect(result[0]?.text).toContain(FREE_UNTIL);
        });
    });

    it('HOS-4115: a pause the customer asked for without a date still says to resume', () => {
        expect(
            lines({ status: 'PAUSED', pause: { reason: 'CUSTOMER_REQUEST', expectedEndAt: null } })
        ).toEqual([
            {
                testId: 'my-subscription-paused',
                text: 'Reanudá tu suscripción para cambiar de plan.'
            }
        ]);
    });

    it('P-123: a customer pause says until when, that it is not charged and what is hidden', () => {
        const [line] = lines({
            status: 'PAUSED',
            pause: { reason: 'CUSTOMER_REQUEST', expectedEndAt: DATE }
        });
        expect(line?.text).toContain(
            'En pausa hasta el 13 de enero de 2027: no se te cobra y tus fichas no se ven'
        );
    });

    it('P-122: a scheduled cancellation says when they can subscribe again', () => {
        const [line] = lines({ status: 'CANCEL_SCHEDULED', serviceEndsAt: DATE });
        expect(line?.text).toContain('13 de enero de 2027');
        expect(line?.text).toContain('podés suscribirte de nuevo');
    });

    it('keeps the paid-after-cancellation copy, with its add-ons line, as it was', () => {
        const result = lines({
            status: 'CANCEL_SCHEDULED',
            serviceEndsAt: DATE,
            paidAfterCancellation: { recurringAddonsCut: true }
        });
        expect(result.map(({ testId }) => testId)).toEqual([
            'my-subscription-scheduled-end',
            'my-subscription-scheduled-addons'
        ]);
        expect(result[0]?.text).not.toContain('no se puede deshacer');
    });

    it('P-130: an open plan change names plan, price and deadline in one sentence', () => {
        const result = lines({
            succession: { checkoutOpen: true, checkoutDeadline: DATE, target }
        });
        expect(result).toHaveLength(1);
        expect(result[0]?.text).toContain('Premium');
        expect(result[0]?.text).toMatch(/65\.000 por mes/u);
        expect(result[0]?.text).toContain('13 de enero de 2027');
        expect(result[0]?.text).toContain('seguís con tu plan actual');
    });

    it('P-130: over a suspended subscription it never promises the current plan', () => {
        const result = lines({
            status: 'SUSPENDED',
            succession: { checkoutOpen: true, checkoutDeadline: DATE, target }
        });
        expect(result).toHaveLength(1);
        expect(result[0]?.text).toContain('ya no da servicio');
        expect(result[0]?.text).not.toContain('seguís con tu plan actual');
    });

    it('P-131: a queued change names the plan, its price and the date', () => {
        const [line, ...rest] = lines({ scheduledChange: { effectiveAt: DATE, target } });
        expect(rest).toEqual([]);
        expect(line?.testId).toBe('my-subscription-scheduled-change');
        expect(line?.text).toMatch(
            /^Pasás a Premium \(\$\s?65\.000 por mes\) el 13 de enero de 2027\.$/u
        );
        // HOS-2381: only an ACTIVE subscription announces it; without a target, the date alone.
        expect(
            lines({ status: 'CANCEL_SCHEDULED', scheduledChange: { effectiveAt: DATE, target } })
        ).toEqual([]);
        expect(lines({ scheduledChange: { effectiveAt: DATE } })[0]?.text).toBe(
            'Tu plan cambia el 13 de enero de 2027.'
        );
    });

    it('falls back to the generic line when the API sends no target', () => {
        const [line] = lines({ succession: { checkoutOpen: true, checkoutDeadline: DATE } });
        expect(line?.text).toContain('Terminá o cancelá el pago en Mercado Pago');
    });
});

describe('hasOwnSubscriptionContent', () => {
    const empty = {
        subscriptions: [],
        deferredCourtesies: [],
        declinedSignups: [],
        expiredDeclinedSignups: []
    };
    it('is empty only when there is no card at all, an ended subscription included', () => {
        expect(hasOwnSubscriptionContent({ result: empty })).toBe(false);
        expect(hasOwnSubscriptionContent({ result: { ...empty, subscriptions: [row({})] } })).toBe(
            true
        );
        expect(
            hasOwnSubscriptionContent({
                result: {
                    ...empty,
                    endedSubscriptions: [
                        {
                            subscriptionId: row({}).id,
                            vertical: 'venue',
                            endedAt: DATE,
                            plan: { slug: 'venue-pro', name: 'Pro' }
                        }
                    ]
                }
            })
        ).toBe(true);
    });
});
