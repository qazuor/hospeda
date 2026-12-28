/** B3 UI (B3.md:1045-1053); rejection cases also cover AC:B3:28 (mitad web). */

import { VerticalEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    buildSignupCheckoutHref,
    formatSignupWindowEnd,
    isDisplayableCheckoutUrl,
    parseSignupOptionId,
    resolveDeclaredPayerEmail,
    resolveSignupManualPaymentOnly,
    resolveSignupPendingAttempt,
    resolveSignupPlanName,
    resolveSignupPlanSummary,
    resolveSignupRejection,
    resolveSignupTouristVipNotice,
    resolveSignupTrialNotice,
    resolveSignupUnconfirmedCharge,
    SIGNUP_CYCLE_LABEL_KEY,
    SIGNUP_VERTICAL_LABEL_KEY
} from '@/lib/billing/signup-checkout';
import { createTranslations } from '@/lib/i18n';

const validId = '123e4567-e89b-42d3-a456-426614174000';

describe('signup checkout helpers — B3 UI (B3.md:1045-1053)', () => {
    it('resolves a valid plan summary and fails closed for unreadable notices', () => {
        const data = {
            plan: { name: 'Básico', amount: 1500000, currency: 'ARS', cycle: 'monthly' },
            vertical: 'accommodation',
            touristVip: { status: 'NOT_AFFECTED' },
            trial: { status: 'NOT_RUNNING' }
        };
        expect(resolveSignupPlanSummary({ result: { ok: true, data } })).toEqual(data.plan);
        const withSlug = { ...data, plan: { ...data.plan, slug: 'owner-basico' } };
        expect(resolveSignupPlanSummary({ result: { ok: true, data: withSlug } })).toEqual(
            withSlug.plan
        );
        expect(resolveSignupPlanSummary({ result: { ok: false } })).toBeNull();
        expect(resolveSignupPlanSummary({ result: { ok: true } })).toBeNull();
        expect(
            resolveSignupPlanSummary({
                result: { ok: true, data: { ...data, plan: { ...data.plan, amount: -1 } } }
            })
        ).toBeNull();
    });

    it.each([
        ['PLAN_NOT_FOR_SALE', 'billing.checkout.signup.rejection.planNotForSale', false, true],
        [
            'PREVIOUS_ATTEMPT_CLOSING',
            'billing.checkout.signup.rejection.previousAttemptClosing',
            true,
            false
        ],
        [
            'PREVIOUS_ATTEMPT_IN_PROGRESS',
            'billing.checkout.signup.rejection.previousAttemptInProgress',
            true,
            false
        ],
        ['COMMITMENT_TAKEN', 'billing.checkout.signup.rejection.commitmentTaken', false, false],
        [
            'TOURIST_VIP_INHERITED',
            'billing.checkout.signup.rejection.touristVipInherited',
            false,
            false
        ],
        ['CREATION_NOT_APPLIED', 'billing.checkout.signup.rejection.generic', true, false],
        ['VERTICAL_IN_AGREEMENT', 'billing.agreements.errors.VERTICAL_IN_AGREEMENT', false, false],
        [
            'AGREEMENT_TOURIST_VIP_REDUNDANT',
            'billing.agreements.blocked.AGREEMENT_TOURIST_VIP_REDUNDANT',
            false,
            false
        ]
    ] as const)('maps %s to its localized rejection policy', (reason, messageKey, retryable, showPlansLink) => {
        expect(
            resolveSignupRejection({
                error: { status: 409, reason, message: 'API English message' }
            })
        ).toEqual({
            reason,
            messageKey,
            retryable,
            showPlansLink
        });
    });

    it.each([
        { status: 409, reason: 'FUTURE_REASON', message: 'Raw API English' },
        { status: 409, message: 'Raw API English' },
        { reason: 'PLAN_NOT_FOR_SALE', message: 'missing status' },
        { status: 503, reason: 'TOURIST_VIP_INHERITED', message: 'Raw API English' }
    ])('uses a generic translated message for non-contract errors', (error) => {
        const rejection = resolveSignupRejection({ error });
        expect(rejection).toEqual({
            reason: 'UNKNOWN',
            messageKey: 'billing.checkout.signup.rejection.generic',
            retryable: true,
            showPlansLink: false
        });
        expect(rejection.messageKey).not.toContain(error.message ?? 'Raw API English');
    });

    it('TEST:2728:7 sends the measured email refusal back to the email field', () => {
        expect(
            resolveSignupRejection({
                error: {
                    status: 422,
                    reason: 'PROVIDER_REJECTED',
                    details: { cause: 'PAYER_EMAIL_NOT_ACCEPTED' }
                }
            })
        ).toEqual({
            reason: 'PROVIDER_REJECTED',
            messageKey: 'billing.checkout.signup.rejection.payerEmailNotAccepted',
            retryable: true,
            showPlansLink: false,
            cause: 'PAYER_EMAIL_NOT_ACCEPTED'
        });
    });

    it.each([
        { status: 422, reason: 'PROVIDER_REJECTED', details: { cause: 'CREATION_FAILED' } },
        { status: 422, reason: 'PROVIDER_REJECTED', details: { cause: 'SOMETHING_NEW' } },
        { status: 422, reason: 'PROVIDER_REJECTED' }
    ])('TEST:2728:7 reads any other provider refusal as a generic creation failure', (error) => {
        expect(resolveSignupRejection({ error })).toEqual({
            reason: 'PROVIDER_REJECTED',
            messageKey: 'billing.checkout.signup.rejection.providerRejected',
            retryable: true,
            showPlansLink: false,
            cause: 'CREATION_FAILED'
        });
    });

    it('keeps a provider rejection generic when the HTTP status is a server error', () => {
        expect(
            resolveSignupRejection({ error: { status: 500, reason: 'PROVIDER_REJECTED' } })
        ).toEqual({
            reason: 'UNKNOWN',
            messageKey: 'billing.checkout.signup.rejection.generic',
            retryable: true,
            showPlansLink: false
        });
    });

    it.each([
        ['PROVIDER_RATE_LIMITED', 'PROVIDER_BUSY', 'providerBusy'],
        ['SERVICE_UNAVAILABLE', 'PROVIDER_UNAVAILABLE', 'providerUnavailable']
    ] as const)('maps a 503 %s/%s to its own message (HOS-1968)', (code, reason, key) => {
        expect(resolveSignupRejection({ error: { status: 503, code, reason } })).toEqual({
            reason,
            messageKey: `billing.checkout.signup.rejection.${key}`,
            retryable: true,
            showPlansLink: false
        });
    });

    it('honours the transient provider reasons only on a 503 (HOS-1968)', () => {
        for (const error of [
            { status: 500, reason: 'PROVIDER_BUSY' },
            { status: 500, reason: 'PROVIDER_UNAVAILABLE' },
            { status: 503, reason: 'SOMETHING_ELSE' },
            { status: 503 }
        ]) {
            expect(resolveSignupRejection({ error }).messageKey).toBe(
                'billing.checkout.signup.rejection.generic'
            );
        }
    });

    it('parses only UUID option values and builds the localized checkout URL', () => {
        expect(parseSignupOptionId({ search: `?opcion=${validId}` })).toBe(validId);
        expect(parseSignupOptionId({ search: '?opcion=not-a-uuid' })).toBeNull();
        expect(parseSignupOptionId({ search: '' })).toBeNull();
        expect(buildSignupCheckoutHref({ locale: 'es', billingOptionId: validId })).toBe(
            `/es/suscriptores/checkout/?opcion=${validId}`
        );
    });

    it.each([
        ['https://payments.example/continue', true],
        ['http://127.0.0.1:18090/continue', true],
        ['javascript:alert(1)', false],
        ['not a URL', false]
    ])('validates provider checkout URL %s', (checkoutUrl, displayable) => {
        expect(isDisplayableCheckoutUrl({ checkoutUrl })).toBe(displayable);
    });

    it('formats the authorization window using Buenos Aires local date', () => {
        const originalTimezone = process.env.TZ;
        process.env.TZ = 'UTC';
        try {
            const result = formatSignupWindowEnd({ iso: '2026-10-13T02:30:00.000Z', locale: 'es' });
            expect(result).toContain('12 de octubre de 2026');
            expect(result).not.toContain('13 de octubre de 2026');
        } finally {
            if (originalTimezone === undefined) delete process.env.TZ;
            else process.env.TZ = originalTimezone;
        }
    });

    it('maps all five schema verticals to complete translation keys', () => {
        expect(Object.keys(SIGNUP_VERTICAL_LABEL_KEY).sort()).toEqual(
            Object.values(VerticalEnum).sort()
        );
        expect(Object.values(SIGNUP_VERTICAL_LABEL_KEY)).toHaveLength(5);
        expect(SIGNUP_VERTICAL_LABEL_KEY.accommodation).toBe(
            'billing.checkout.signup.vertical.accommodation'
        );
    });

    it('maps every billing cycle to a translation key', () => {
        expect(SIGNUP_CYCLE_LABEL_KEY).toEqual({
            monthly: 'billing.checkout.signup.cycle.monthly',
            quarterly: 'billing.checkout.signup.cycle.quarterly',
            semiannual: 'billing.checkout.signup.cycle.semiannual',
            annual: 'billing.checkout.signup.cycle.annual'
        });
    });
});

describe('TEST:1759:3 resolveSignupPlanName', () => {
    it.each([
        ['es', 'Básico'],
        ['en', 'Basic'],
        ['pt', 'Básico']
    ] as const)('localizes owner-basico in %s', (locale, expected) => {
        expect(
            resolveSignupPlanName({
                plan: { slug: 'owner-basico', name: 'Basic' },
                t: createTranslations(locale).t
            })
        ).toBe(expected);
    });

    it('falls back to the stored name for unknown or absent slugs', () => {
        const t = createTranslations('es').t;
        expect(resolveSignupPlanName({ plan: { slug: 'no-such-plan', name: 'Raw name' }, t })).toBe(
            'Raw name'
        );
        expect(resolveSignupPlanName({ plan: { name: 'Raw name' }, t })).toBe('Raw name');
    });
});

describe('TEST:1735:11 resolveSignupPendingAttempt', () => {
    const attempt = {
        subscriptionId: '123e4567-e89b-42d3-a456-426614174001',
        plan: { name: 'Básico', amount: 1500000, currency: 'ARS', cycle: 'monthly' },
        checkoutUrl: 'https://payments.example/continue',
        authorizationWindowEndsAt: '2026-10-13T02:30:00.000Z'
    };

    it('parses a valid pending attempt from signupNotice', () => {
        expect(
            resolveSignupPendingAttempt({ result: { ok: true, data: { pendingAttempt: attempt } } })
        ).toEqual(attempt);
    });

    it.each([
        ['null', { ok: true, data: { pendingAttempt: null } }],
        ['legacy missing key', { ok: true, data: {} }],
        [
            'invalid attempt',
            { ok: true, data: { pendingAttempt: { ...attempt, checkoutUrl: 'javascript:bad' } } }
        ]
    ])('returns null for %s', (_label, result) => {
        expect(resolveSignupPendingAttempt({ result })).toBeNull();
    });
});

describe('TEST:B13a:21c AC:B13a:5 resolveSignupTrialNotice', () => {
    it('preserves a running trial end and day count', () => {
        expect(
            resolveSignupTrialNotice({
                result: {
                    ok: true,
                    data: {
                        pendingAttempt: null,
                        plan: {
                            name: 'Plan test',
                            amount: 100000,
                            currency: 'ARS',
                            cycle: 'monthly'
                        },
                        vertical: 'accommodation',
                        touristVip: { status: 'NOT_AFFECTED' },
                        trial: {
                            status: 'RUNNING',
                            endsAt: '2026-10-20T08:00:00.000Z',
                            daysLeft: 11
                        }
                    }
                }
            })
        ).toEqual({
            kind: 'RUNNING',
            daysLeft: 11,
            endsAt: '2026-10-20T08:00:00.000Z'
        });
    });

    it('omits a notice when the trial is not running', () => {
        expect(
            resolveSignupTrialNotice({
                result: {
                    ok: true,
                    data: {
                        pendingAttempt: null,
                        plan: {
                            name: 'Plan test',
                            amount: 100000,
                            currency: 'ARS',
                            cycle: 'monthly'
                        },
                        vertical: 'venue',
                        touristVip: { status: 'NOT_AFFECTED' },
                        trial: { status: 'NOT_RUNNING' }
                    }
                }
            })
        ).toBeNull();
    });

    it.each([
        ['server failure', { ok: false, error: { status: 503 } }],
        ['missing option', { ok: false, error: { status: 404 } }],
        ['invalid response body', { ok: true, data: { vertical: 'unknown', trial: {} } }]
    ])('shows the conditional notice for %s', (_label, result) => {
        expect(resolveSignupTrialNotice({ result })).toEqual({ kind: 'UNKNOWN' });
    });
});

describe('TEST:1623:6 resolveSignupTouristVipNotice', () => {
    it.each([
        [
            'affected',
            {
                ok: true,
                data: {
                    pendingAttempt: null,
                    plan: { name: 'Plan test', amount: 100000, currency: 'ARS', cycle: 'monthly' },
                    vertical: 'tourist',
                    touristVip: { status: 'CANCELLED_ON_RETURN' },
                    trial: { status: 'NOT_RUNNING' }
                }
            },
            { kind: 'CANCELLED_ON_RETURN' }
        ],
        [
            'cancelled on activation',
            {
                ok: true,
                data: {
                    pendingAttempt: null,
                    plan: { name: 'Owner', amount: 100000, currency: 'ARS', cycle: 'monthly' },
                    vertical: 'accommodation',
                    touristVip: {
                        status: 'CANCELLED_ON_ACTIVATION',
                        paidUntil: '2026-11-01T12:00:00.000Z'
                    },
                    trial: { status: 'NOT_RUNNING' }
                }
            },
            { kind: 'CANCELLED_ON_ACTIVATION', paidUntil: '2026-11-01T12:00:00.000Z' }
        ],
        [
            'unaffected',
            {
                ok: true,
                data: {
                    pendingAttempt: null,
                    plan: { name: 'Plan test', amount: 100000, currency: 'ARS', cycle: 'monthly' },
                    vertical: 'tourist',
                    touristVip: { status: 'NOT_AFFECTED' },
                    trial: { status: 'NOT_RUNNING' }
                }
            },
            null
        ],
        [
            'failed closed toward warning',
            { ok: false, error: { status: 503 } },
            { kind: 'UNKNOWN' }
        ],
        [
            'malformed response',
            {
                ok: true,
                data: {
                    vertical: 'tourist',
                    touristVip: { status: 'ACTIVE' },
                    trial: { status: 'NOT_RUNNING' }
                }
            },
            { kind: 'UNKNOWN' }
        ]
    ] as const)('resolves %s', (_label, result, expected) => {
        expect(resolveSignupTouristVipNotice({ result })).toEqual(expected);
    });

    it('preserves an unknown paid-through date', () => {
        const data = {
            pendingAttempt: null,
            plan: { name: 'Owner', amount: 100000, currency: 'ARS', cycle: 'monthly' },
            vertical: 'accommodation',
            touristVip: { status: 'CANCELLED_ON_ACTIVATION', paidUntil: null },
            trial: { status: 'NOT_RUNNING' }
        };
        expect(resolveSignupTouristVipNotice({ result: { ok: true, data } })).toEqual({
            kind: 'CANCELLED_ON_ACTIVATION',
            paidUntil: null
        });
    });

    it('fails toward a warning when data is missing', () => {
        expect(resolveSignupTouristVipNotice({ result: { ok: true } })).toEqual({
            kind: 'UNKNOWN'
        });
    });
});

describe('TEST:1739:6 resolveSignupManualPaymentOnly', () => {
    const data = {
        pendingAttempt: null,
        plan: { name: 'Partner Gold', amount: 3000000, currency: 'ARS', cycle: 'monthly' },
        vertical: 'partner',
        paymentMethods: ['CARD', 'MANUAL'],
        touristVip: { status: 'NOT_AFFECTED' },
        trial: { status: 'NOT_RUNNING' }
    };

    it('returns true only for a plan that is not card-only, whatever its vertical (HOS-2196)', () => {
        expect(resolveSignupManualPaymentOnly({ result: { ok: true, data } })).toBe(true);
        expect(
            resolveSignupManualPaymentOnly({
                result: {
                    ok: true,
                    data: { ...data, vertical: 'tourist', paymentMethods: ['CARD'] }
                }
            })
        ).toBe(false);
        expect(
            resolveSignupManualPaymentOnly({
                result: {
                    ok: true,
                    data: { ...data, vertical: 'tourist', paymentMethods: ['CARD', 'MANUAL'] }
                }
            })
        ).toBe(true);
        expect(resolveSignupManualPaymentOnly({ result: { ok: false } })).toBe(false);
        expect(
            resolveSignupManualPaymentOnly({ result: { ok: true, data: { vertical: 'partner' } } })
        ).toBe(false);
    });
});

describe('TEST:1730:5 helper declared payer email', () => {
    it('uses the request schema to validate and trim an email', () => {
        expect(resolveDeclaredPayerEmail({ value: '  payer@example.test  ' })).toEqual({
            ok: true,
            email: 'payer@example.test'
        });
    });

    it.each(['', 'not-an-email', null])('rejects invalid email value %s', (value) => {
        expect(resolveDeclaredPayerEmail({ value })).toEqual({ ok: false });
    });
});

describe('resolveSignupUnconfirmedCharge', () => {
    const data = {
        pendingAttempt: null,
        plan: { name: 'Básico', amount: 1500000, currency: 'ARS', cycle: 'monthly' },
        vertical: 'accommodation',
        touristVip: { status: 'NOT_AFFECTED' },
        trial: { status: 'NOT_RUNNING' }
    };

    it.each([
        [
            'the charge is unconfirmed',
            { ok: true, data: { ...data, unconfirmedCharge: true } },
            true
        ],
        ['every charge stopped', { ok: true, data: { ...data, unconfirmedCharge: false } }, false],
        ['an older API does not say', { ok: true, data }, false],
        ['the read failed', { ok: false }, false],
        ['the notice is unreadable', { ok: true, data: { unconfirmedCharge: true } }, false]
    ])('when %s', (_label, result, expected) => {
        expect(resolveSignupUnconfirmedCharge({ result })).toBe(expected);
    });
});
