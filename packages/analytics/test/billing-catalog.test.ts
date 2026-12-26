import { describe, expect, it } from 'vitest';
import { AnalyticsEventSchemas, AnalyticsEvents } from '../src/catalog.js';
import { prepareAnalyticsEvent } from '../src/shared.js';

const examples: Record<string, Record<string, unknown>> = {
    billing_checkout_started: {
        vertical: 'accommodation',
        subscription_class: 'PRINCIPAL',
        actor_kind: 'USER',
        subscription_id: 's1',
        plan_version_id: 'p1',
        billing_option_id: 'b1',
        cycle: 'monthly',
        amount_minor: 0,
        currency: 'ARS'
    },
    billing_checkout_abandoned: {
        vertical: 'accommodation',
        subscription_class: 'PRINCIPAL',
        actor_kind: 'SYSTEM',
        subscription_id: 's1',
        reason: 'WINDOW_EXPIRED'
    },
    billing_subscription_activated: {
        vertical: 'accommodation',
        subscription_class: 'PRINCIPAL',
        actor_kind: 'SYSTEM',
        subscription_id: 's1',
        plan_version_id: 'p1',
        billing_option_id: 'b1',
        cycle: 'annual',
        amount_minor: 10,
        currency: 'ARS'
    },
    billing_plan_changed: {
        vertical: 'accommodation',
        subscription_class: 'PRINCIPAL',
        actor_kind: 'SYSTEM',
        subscription_id: 's2',
        from_plan_version_id: 'p1',
        to_plan_version_id: 'p2',
        from_cycle: 'monthly',
        to_cycle: 'annual',
        direction: 'UPGRADE'
    },
    billing_charge_succeeded: {
        vertical: 'accommodation',
        subscription_class: 'PRINCIPAL',
        actor_kind: 'SYSTEM',
        subscription_id: 's1',
        payment_id: 'p1',
        amount_minor: 1,
        currency: 'ARS',
        is_first_charge: true,
        cycle: 'monthly'
    },
    billing_charge_declined: {
        vertical: 'accommodation',
        subscription_class: 'PRINCIPAL',
        actor_kind: 'SYSTEM',
        subscription_id: 's1',
        payment_id: 'p1',
        amount_minor: 1,
        currency: 'ARS',
        is_first_charge: false,
        next_state: 'UNCHANGED'
    },
    billing_grace_entered: {
        vertical: 'accommodation',
        subscription_class: 'PRINCIPAL',
        actor_kind: 'SYSTEM',
        subscription_id: 's1',
        grace_ends_at: '2026-01-01T00:00:00.000Z'
    },
    billing_subscription_suspended: {
        vertical: 'accommodation',
        subscription_class: 'PRINCIPAL',
        actor_kind: 'SYSTEM',
        subscription_id: 's1',
        trigger: 'GRACE_EXPIRED'
    },
    billing_subscription_recovered: {
        vertical: 'accommodation',
        subscription_class: 'PRINCIPAL',
        actor_kind: 'SYSTEM',
        subscription_id: 's1',
        recovered_from: 'SUSPENDED',
        payment_id: 'p1'
    },
    billing_cancel_scheduled: {
        vertical: 'accommodation',
        subscription_class: 'PRINCIPAL',
        actor_kind: 'USER',
        subscription_id: 's1',
        service_ends_at: '2026-01-01T00:00:00.000Z',
        basis: 'PAID_PERIOD'
    },
    billing_subscription_cancelled: {
        vertical: 'accommodation',
        subscription_class: 'PRINCIPAL',
        actor_kind: 'SYSTEM',
        subscription_id: 's1',
        cancelled_by: 'SYSTEM',
        path: 'SERVICE_END',
        was_scheduled: true
    },
    trial_started: {
        vertical: 'accommodation',
        actor_kind: 'SYSTEM',
        activation_event: 'listing_published'
    },
    trial_converted: {
        vertical: 'accommodation',
        actor_kind: 'SYSTEM',
        transition: 'T2',
        trial_state_before: 'ACTIVE'
    },
    trial_expired: { vertical: 'accommodation', actor_kind: 'SYSTEM', trial_days: 14 }
};

describe('billing analytics event schemas (TEST:1878:16)', () => {
    it('keeps retired event names out of the active catalog (TEST:1878:18)', () => {
        const retired = [
            'subscription_checkout_started',
            'subscription_created',
            'subscription_payment_succeeded',
            'subscription_payment_failed',
            'trial_converted_to_paid'
        ];
        expect(Object.values(AnalyticsEvents).filter((event) => retired.includes(event))).toEqual(
            []
        );
    });
    it('parses the complete required example for every new event', () => {
        for (const [name, properties] of Object.entries(examples)) {
            expect(
                prepareAnalyticsEvent({
                    name: name as keyof typeof AnalyticsEventSchemas,
                    properties
                } as never)
            ).toEqual(properties);
        }
    });
    it('accepts the inherited-by-plan cancellation path (HOS-1994)', () => {
        const parsed = AnalyticsEventSchemas.billing_subscription_cancelled.safeParse({
            ...examples.billing_subscription_cancelled,
            path: 'INHERITED_BY_PLAN'
        });
        expect(parsed.success).toBe(true);
    });
    it('accepts the S22 direct-from-paused cancellation path (TEST:B8b:25)', () => {
        const parsed = AnalyticsEventSchemas.billing_subscription_cancelled.safeParse({
            ...examples.billing_subscription_cancelled,
            path: 'DIRECT_FROM_PAUSED',
            was_scheduled: false
        });
        expect(parsed.success).toBe(true);
    });
    it('accepts the agreement-ended cancellation path (HOS-3541)', () => {
        const parsed = AnalyticsEventSchemas.billing_subscription_cancelled.safeParse({
            ...agreementExample('billing_subscription_cancelled'),
            path: 'AGREEMENT_ENDED'
        });
        expect(parsed.success).toBe(true);
    });
    it('rejects invalid closed enum values and forbidden property keys', () => {
        expect(
            AnalyticsEventSchemas.billing_checkout_started.safeParse({
                ...examples.billing_checkout_started,
                vertical: 'unknown'
            }).success
        ).toBe(false);
        expect(() =>
            prepareAnalyticsEvent({
                name: 'billing_checkout_started',
                properties: { ...examples.billing_checkout_started, email: 'a@b.c' }
            } as never)
        ).toThrow(/Forbidden analytics property key/);
        for (const schema of Object.entries(AnalyticsEventSchemas)
            .filter(([name]) => name.startsWith('billing_') || name.startsWith('trial_'))
            .map(([, schema]) => schema)) {
            for (const key of Object.keys(schema.shape))
                expect(
                    /(^|_)(email|phone|tel|message|password|token|secret|address|full_name|guest_name|guest_email|guest_phone|card)(_|$)/i.test(
                        key
                    )
                ).toBe(false);
        }
    });
});

const billingEvents = [
    'billing_checkout_started',
    'billing_checkout_abandoned',
    'billing_subscription_activated',
    'billing_plan_changed',
    'billing_charge_succeeded',
    'billing_charge_declined',
    'billing_grace_entered',
    'billing_subscription_suspended',
    'billing_subscription_recovered',
    'billing_cancel_scheduled',
    'billing_subscription_cancelled'
] as const;
type BillingEvent = (typeof billingEvents)[number];

/** The valid example of an event, as its agreement payer would emit it. */
function agreementExample(name: BillingEvent): Record<string, unknown> {
    const { vertical: _vertical, ...rest } = examples[name] ?? {};
    const example: Record<string, unknown> = {
        ...rest,
        subscription_class: 'ACUERDO',
        agreement_verticals: 'accommodation,venue',
        line_count: 2
    };
    if (name === 'billing_subscription_activated') {
        delete example.plan_version_id;
        delete example.billing_option_id;
    }
    return example;
}

/** The keys an invalid payload is rejected for; empty when it is accepted. */
function rejectedKeys(name: BillingEvent, properties: Record<string, unknown>): string[] {
    const parsed = AnalyticsEventSchemas[name].safeParse(properties);
    return parsed.success ? [] : parsed.error.issues.map((issue) => issue.path.join('.'));
}

/** Drops one key of a payload. */
function without(properties: Record<string, unknown>, key: string): Record<string, unknown> {
    const { [key]: _dropped, ...rest } = properties;
    return rest;
}

describe('HOS-3541 a billing event names one vertical or an agreement (AC-11.3, AC-11.4)', () => {
    it('covers every billing event of the catalog', () => {
        const inCatalog = Object.keys(AnalyticsEventSchemas).filter((name) =>
            name.startsWith('billing_')
        );
        expect([...billingEvents].sort()).toEqual(inCatalog.sort());
    });
    it.each(billingEvents)('%s requires subscription_class', (name) => {
        expect(rejectedKeys(name, without(examples[name] ?? {}, 'subscription_class'))).toContain(
            'subscription_class'
        );
    });
    it.each(
        billingEvents.flatMap((name) =>
            (['PRINCIPAL', 'COMPLEMENTO'] as const).map((rowClass) => ({ name, rowClass }))
        )
    )('$name as $rowClass requires vertical and forbids the agreement keys', ({
        name,
        rowClass
    }) => {
        const valid = { ...examples[name], subscription_class: rowClass };
        expect(rejectedKeys(name, valid)).toEqual([]);
        expect(rejectedKeys(name, without(valid, 'vertical'))).toEqual(['vertical']);
        expect(rejectedKeys(name, { ...valid, agreement_verticals: 'venue' })).toEqual([
            'agreement_verticals'
        ]);
        expect(rejectedKeys(name, { ...valid, line_count: 1 })).toEqual(['line_count']);
    });
    it.each(
        billingEvents
    )('%s as ACUERDO forbids vertical and requires the agreement keys', (name) => {
        const valid = agreementExample(name);
        expect(rejectedKeys(name, valid)).toEqual([]);
        expect(rejectedKeys(name, { ...valid, vertical: 'venue' })).toEqual(['vertical']);
        expect(rejectedKeys(name, without(valid, 'agreement_verticals'))).toEqual([
            'agreement_verticals'
        ]);
        expect(rejectedKeys(name, without(valid, 'line_count'))).toEqual(['line_count']);
    });
    it.each(billingEvents)('%s bounds line_count to 50 and agreement_verticals to 500', (name) => {
        const valid = agreementExample(name);
        expect(rejectedKeys(name, { ...valid, line_count: 50 })).toEqual([]);
        expect(rejectedKeys(name, { ...valid, line_count: 51 })).toEqual(['line_count']);
        expect(rejectedKeys(name, { ...valid, line_count: 0 })).toEqual(['line_count']);
        expect(rejectedKeys(name, { ...valid, agreement_verticals: 'v'.repeat(500) })).toEqual([]);
        expect(rejectedKeys(name, { ...valid, agreement_verticals: 'v'.repeat(501) })).toEqual([
            'agreement_verticals'
        ]);
        expect(rejectedKeys(name, { ...valid, agreement_verticals: '' })).toEqual([
            'agreement_verticals'
        ]);
    });
    it.each([
        'plan_version_id',
        'billing_option_id'
    ])('an activation needs %s, except an agreement, which cannot carry it', (key) => {
        const name = 'billing_subscription_activated';
        expect(rejectedKeys(name, without(examples[name] ?? {}, key))).toEqual([key]);
        expect(rejectedKeys(name, { ...agreementExample(name), [key]: 'x' })).toEqual([key]);
    });
    it.each(billingEvents)('%s never declares pf_entity_id', (name) => {
        expect(Object.keys(AnalyticsEventSchemas[name].shape)).not.toContain('pf_entity_id');
    });
});
