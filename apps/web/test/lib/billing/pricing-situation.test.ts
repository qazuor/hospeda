import { type PricingSituationResponse, PublicationStatusEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    hasBillingUnpublishedListing,
    isGrantedPlan,
    PRICING_PLAN_CHANGE_OFFER,
    resolvePlanCardCta,
    resolvePlanCardTrialOffer
} from '../../../src/lib/billing/pricing-situation';

const plan = {
    planVersionId: 'version-a',
    billingOptions: { monthly: 'monthly-a', annual: 'annual-a' }
};
const resolve = (data: PricingSituationResponse, version = plan.planVersionId) =>
    resolvePlanCardCta({
        locale: 'es',
        vertical: 'accommodation',
        plan: { ...plan, planVersionId: version },
        result: { ok: true, data }
    });

describe('TEST:1621:5 pricing card CTA situation resolver', () => {
    it.each([
        [{ situation: 'CHECKOUT' }, 'checkout'],
        [{ situation: 'TRIAL' }, 'checkout'],
        [{ situation: 'FIRST_USE', trialDays: 14 }, 'none'],
        [{ situation: 'NO_PLANS' }, 'none'],
        [{ situation: 'COVERED' }, 'none'],
        [{ situation: 'TOURIST_VIP_INHERITED' }, 'vipInherited']
    ] as const)('maps %s to %s', (raw, kind) => {
        expect(resolve(raw as PricingSituationResponse).kind).toBe(kind);
    });

    it.each([
        'ACTIVE',
        'GRACE_PERIOD',
        'PAUSED',
        'SUSPENDED',
        'CANCEL_SCHEDULED'
    ] as const)('maps the anchored plan in %s to current', (status) => {
        const result = resolve({
            situation: 'SUBSCRIBED',
            status,
            planVersionId: plan.planVersionId,
            billingOptionId: 'monthly-a'
        });
        expect(result.kind).toBe('current');
        if (result.kind === 'current')
            expect(result.changeOptions).toEqual(status === 'ACTIVE' ? ['annual-a'] : []);
    });

    it('TEST:1735:14 offers all checkout options during a pending authorization', () => {
        const pending: PricingSituationResponse = {
            situation: 'SUBSCRIBED',
            status: 'PENDING_AUTHORIZATION',
            planVersionId: 'version-a',
            billingOptionId: 'annual-a'
        };
        expect(resolve(pending)).toEqual({
            kind: 'checkout',
            links: [
                {
                    cycle: 'monthly',
                    href: '/es/suscriptores/checkout/?opcion=monthly-a',
                    resumes: false
                },
                {
                    cycle: 'annual',
                    href: '/es/suscriptores/checkout/?opcion=annual-a',
                    resumes: true
                }
            ]
        });
        expect(resolve(pending, 'version-b')).toEqual({
            kind: 'checkout',
            links: [
                {
                    cycle: 'monthly',
                    href: '/es/suscriptores/checkout/?opcion=monthly-a',
                    resumes: false
                },
                {
                    cycle: 'annual',
                    href: '/es/suscriptores/checkout/?opcion=annual-a',
                    resumes: false
                }
            ]
        });
        const active: PricingSituationResponse = {
            situation: 'SUBSCRIBED',
            status: 'ACTIVE',
            planVersionId: 'version-a',
            billingOptionId: 'monthly-a'
        };
        expect(resolve(active, 'version-b')).toEqual({
            kind: 'planChange',
            optionIds: ['annual-a']
        });
        const mismatchedCard = resolvePlanCardCta({
            locale: 'es',
            vertical: 'accommodation',
            plan: {
                planVersionId: 'version-b',
                billingOptions: { monthly: 'monthly-a', annual: null }
            },
            result: { ok: true, data: active }
        });
        expect(mismatchedCard).toEqual({ kind: 'none' });
    });

    it('builds monthly and annual checkout links from their exact option ids', () => {
        const result = resolve({ situation: 'CHECKOUT' });
        expect(result).toEqual({
            kind: 'checkout',
            links: [
                {
                    cycle: 'monthly',
                    href: '/es/suscriptores/checkout/?opcion=monthly-a',
                    resumes: false
                },
                {
                    cycle: 'annual',
                    href: '/es/suscriptores/checkout/?opcion=annual-a',
                    resumes: false
                }
            ]
        });
    });

    it('fails closed for read errors, except a tourist guest can enter checkout', () => {
        const error = { ok: false as const, error: { status: 500, message: 'failed' } };
        expect(
            resolvePlanCardCta({ locale: 'es', vertical: 'accommodation', plan, result: error })
        ).toEqual({ kind: 'none' });
        expect(
            resolvePlanCardCta({
                locale: 'es',
                vertical: 'tourist',
                plan,
                result: { ok: false, error: { status: 401, message: 'guest' } }
            }).kind
        ).toBe('checkout');
        expect(
            resolvePlanCardCta({
                locale: 'es',
                vertical: 'accommodation',
                plan,
                result: { ok: false, error: { status: 401, message: 'guest' } }
            }).kind
        ).toBe('none');
    });

    it('TEST:B8b:14 offers changes only for ACTIVE', () => {
        expect(
            Object.entries(PRICING_PLAN_CHANGE_OFFER)
                .filter(([, value]) => value)
                .map(([key]) => key)
        ).toEqual(['ACTIVE']);
        const grace: PricingSituationResponse = {
            situation: 'SUBSCRIBED',
            status: 'GRACE_PERIOD',
            planVersionId: 'version-a',
            billingOptionId: 'monthly-a'
        };
        expect(resolve(grace, 'version-b')).toEqual({ kind: 'none' });
    });
});

describe('TEST:1758:2 HOS-1967 pricing card trial offer', () => {
    it('promises nothing on a failed read or with no read at all', () => {
        // Arrange
        const failed = { ok: false as const, error: { status: 500, message: 'failed' } };

        // Act + Assert
        expect(resolvePlanCardTrialOffer({ result: null })).toBe(false);
        expect(resolvePlanCardTrialOffer({ result: failed })).toBe(false);
        expect(
            resolvePlanCardTrialOffer({
                result: { ok: false, error: { status: 0, message: 'network' } }
            })
        ).toBe(false);
    });

    it('keeps the catalog offer for an anonymous visitor (401)', () => {
        expect(
            resolvePlanCardTrialOffer({
                result: { ok: false, error: { status: 401, message: 'guest' } }
            })
        ).toBe(true);
    });

    it('keeps the offer only in FIRST_USE, CHECKOUT included among the ones that drop it', () => {
        const expected: Record<string, boolean> = {
            FIRST_USE: true,
            TRIAL: false,
            CHECKOUT: false,
            SUBSCRIBED: false,
            COVERED: false,
            GRANTED: false,
            NO_PLANS: false,
            TOURIST_VIP_INHERITED: false,
            AGREEMENT: false
        };

        for (const [situation, eligible] of Object.entries(expected)) {
            const data =
                situation === 'SUBSCRIBED'
                    ? {
                          situation: 'SUBSCRIBED' as const,
                          status: 'ACTIVE' as const,
                          planVersionId: 'version-a',
                          billingOptionId: 'monthly-a'
                      }
                    : situation === 'FIRST_USE'
                      ? { situation: 'FIRST_USE' as const, trialDays: 14 }
                      : ({ situation } as PricingSituationResponse);
            expect(resolvePlanCardTrialOffer({ result: { ok: true, data } }), situation).toBe(
                eligible
            );
        }
    });
});

describe('HOS-2665 GRANTED pricing card CTA', () => {
    const granted: PricingSituationResponse = {
        situation: 'GRANTED',
        planId: 'plan-a',
        planVersionId: 'older-floor',
        planName: 'Turista VIP',
        since: '2026-11-01T10:00:00.000Z'
    };
    const cta = (planId: string | undefined, planVersionId = 'version-a') =>
        resolvePlanCardCta({
            locale: 'es',
            vertical: 'tourist',
            plan: { planId, planVersionId, billingOptions: plan.billingOptions },
            result: { ok: true, data: granted }
        });

    it('marks the granted plan as granted, never as a checkout', () => {
        expect(cta('plan-a')).toEqual({ kind: 'granted' });
    });

    it('offers nothing on any other card, as COVERED did', () => {
        expect(cta('plan-b')).toEqual({ kind: 'none' });
    });

    it('falls back to the floor version when the card carries no plan id', () => {
        expect(cta(undefined, 'older-floor')).toEqual({ kind: 'granted' });
        expect(cta(undefined, 'version-a')).toEqual({ kind: 'none' });
    });

    it('prefers the plan id over the version: a newer catalog version is still the granted plan', () => {
        expect(
            isGrantedPlan({
                plan: { planId: 'plan-a', planVersionId: 'current-version' },
                granted: granted as Extract<PricingSituationResponse, { situation: 'GRANTED' }>
            })
        ).toBe(true);
    });
});

describe('HOS-1977 FIRST_USE republish CTA', () => {
    const firstUse = { ok: true, data: { situation: 'FIRST_USE', trialDays: 30 } } as const;
    const cta = (
        owns: boolean,
        vertical: 'accommodation' | 'venue' | 'experience' | 'tourist' = 'accommodation',
        situation: PricingSituationResponse = firstUse.data as PricingSituationResponse
    ) =>
        resolvePlanCardCta({
            locale: 'es',
            vertical,
            plan,
            result: { ok: true, data: situation },
            ownsBillingUnpublishedListing: owns
        });

    it('leads FIRST_USE with a billing-unpublished listing to Mis propiedades', () => {
        expect(cta(true)).toEqual({ kind: 'republish', href: '/es/mi-cuenta/propiedades/' });
    });
    it('keeps FIRST_USE without such a listing as no CTA', () => {
        expect(cta(false).kind).toBe('none');
    });
    it.each([
        ['venue', '/es/mi-cuenta/comercio/'],
        ['experience', '/es/mi-cuenta/comercio/']
    ] as const)('leads a %s host to Mi cuenta listings (HOS-1998)', (vertical, href) => {
        expect(cta(true, vertical)).toEqual({ kind: 'republish', href });
    });
    it('has nothing to republish for the tourist vertical', () => {
        expect(cta(true, 'tourist').kind).toBe('none');
    });
    it('ignores the flag in every other situation', () => {
        expect(cta(true, 'accommodation', { situation: 'CHECKOUT' }).kind).toBe('checkout');
        expect(cta(true, 'accommodation', { situation: 'COVERED' }).kind).toBe('none');
    });

    const notices = (statuses: readonly PublicationStatusEnum[]) =>
        ({
            ok: true,
            data: {
                trialRunning: false,
                items: statuses.map((publicationStatus, i) => ({
                    listingId: `l${i}`,
                    publicationStatus,
                    notices: [],
                    recurringAddons: 0
                }))
            }
        }) as never;
    it('detects a billing-unpublished listing among the notices', () => {
        expect(
            hasBillingUnpublishedListing({
                result: notices([
                    PublicationStatusEnum.DRAFT,
                    PublicationStatusEnum.UNPUBLISHED_BY_BILLING
                ])
            })
        ).toBe(true);
        expect(
            hasBillingUnpublishedListing({ result: notices([PublicationStatusEnum.PUBLISHED]) })
        ).toBe(false);
    });
    it('fails closed on a failed read', () => {
        expect(
            hasBillingUnpublishedListing({
                result: { ok: false, error: { status: 500, code: 'X', message: 'x' } } as never
            })
        ).toBe(false);
    });
});

describe('HOS-3443 AGREEMENT pricing card CTA', () => {
    const cta = (
        agreementState: 'PENDING_AUTHORIZATION' | 'INCLUDED',
        paymentMethod: 'CARD' | 'MANUAL'
    ) =>
        resolvePlanCardCta({
            locale: 'es',
            vertical: 'accommodation',
            plan,
            result: {
                ok: true,
                data: {
                    situation: 'AGREEMENT',
                    agreementId: '11111111-1111-4111-8111-111111111111',
                    agreementState,
                    paymentMethod
                }
            }
        });

    it('renders no checkout, trial or plan change for an agreement', () => {
        expect(cta('PENDING_AUTHORIZATION', 'CARD')).toEqual({
            kind: 'agreement',
            agreementState: 'PENDING_AUTHORIZATION',
            paymentMethod: 'CARD'
        });
        expect(cta('INCLUDED', 'CARD')).toEqual({
            kind: 'agreement',
            agreementState: 'INCLUDED',
            paymentMethod: 'CARD'
        });
        expect(cta('PENDING_AUTHORIZATION', 'MANUAL')).toEqual({
            kind: 'agreement',
            agreementState: 'PENDING_AUTHORIZATION',
            paymentMethod: 'MANUAL'
        });
    });
});
