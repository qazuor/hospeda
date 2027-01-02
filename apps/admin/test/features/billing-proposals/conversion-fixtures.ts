/** Data and a fake admin API for the conversion of a proposal (HOS-3330, HOS-3331). */

import type {
    CommercialProposalLine,
    PrivatePlanListResponse,
    PrivatePlanOptionsResponse
} from '@repo/schemas';

export const PROPOSAL = '99999999-9999-4999-8999-999999999999';
export const PUBLIC_PLAN = '11111111-1111-4111-8111-111111111111';
export const QUOTED_VERSION = '12121212-1212-4212-8212-121212121212';
export const PRIVATE_PLAN = '22222222-2222-4222-8222-222222222222';
export const PRIVATE_VERSION = '33333333-3333-4333-8333-333333333333';
export const ADDON_VERSION = '44444444-4444-4444-8444-444444444444';
export const USER = '55555555-5555-4555-8555-555555555555';
export const AGREEMENT = '66666666-6666-4666-8666-666666666666';

/** An adjusted line with one complement. */
export const line: CommercialProposalLine = {
    vertical: 'accommodation' as CommercialProposalLine['vertical'],
    planId: PUBLIC_PLAN,
    planVersionId: QUOTED_VERSION,
    planName: 'Pro',
    adjusted: true,
    entitlements: [{ key: 'featured_listing', label: 'Destacado', quota: null }],
    limits: [{ key: 'max_photos_per_accommodation', label: 'Fotos', value: 30 }],
    complements: [
        {
            addonId: ADDON_VERSION,
            addonVersionId: ADDON_VERSION,
            slug: 'photos',
            name: 'Veinte fotos',
            quantity: 2
        }
    ]
};

/** The public plan as the server offers it, with a key a proposal never quotes. */
export const options: PrivatePlanOptionsResponse = {
    basePlans: [
        {
            planId: PUBLIC_PLAN,
            planVersionId: PUBLIC_PLAN,
            slug: 'pro',
            name: 'Pro',
            visibility: 'PUBLIC',
            entitlements: [
                { key: 'recover_own_listing', planQuota: null },
                { key: 'priority_support', planQuota: null }
            ],
            limits: [{ key: 'max_photos_per_accommodation', value: 10 }],
            inheritsTouristVip: true
        }
    ],
    complements: [
        {
            addonVersionId: ADDON_VERSION,
            slug: 'photos',
            name: 'Veinte fotos',
            maxQuantity: null,
            grants: {
                entitlements: [],
                limits: [{ key: 'max_photos_per_accommodation', value: 20 }]
            }
        }
    ]
};

/** A private plan that holds exactly what {@link line} creates: 30 + 2 x 20 photos. */
export const equalPlan: PrivatePlanListResponse['plans'][number] = {
    planId: PRIVATE_PLAN,
    vertical: line.vertical,
    slug: 'igual',
    name: 'Plan igual',
    originPlan: { planId: PUBLIC_PLAN, name: 'Pro' },
    liveAgreementCount: 0,
    currentVersion: {
        planVersionId: PRIVATE_VERSION,
        createdAt: '2027-01-01T00:00:00.000Z',
        inheritsTouristVip: true,
        entitlements: [
            { key: 'featured_listing', planQuota: null },
            { key: 'recover_own_listing', planQuota: null }
        ],
        limits: [{ key: 'max_photos_per_accommodation', value: 70 }],
        ownEntitlements: [],
        ownLimits: [],
        complements: [
            {
                addonVersionId: ADDON_VERSION,
                addonId: ADDON_VERSION,
                slug: 'photos',
                name: 'Veinte fotos',
                quantity: 2
            }
        ]
    }
};

/** What the server read from the version the line was quoted on. */
export const quotedPlan = {
    planVersionId: QUOTED_VERSION,
    inheritsTouristVip: true,
    entitlements: [{ key: 'recover_own_listing', quota: null }],
    limits: [] as { key: string; value: number }[]
};

/** The plan a confirmation of the suggested name writes. */
export const writtenPlan: PrivatePlanListResponse['plans'][number] = {
    ...equalPlan,
    slug: 'hosteria-sol-alojamiento',
    name: 'Hostería Sol · Alojamiento'
};

/** `GET /{id}/conversion` as the API sends it. */
export const conversion = {
    id: PROPOSAL,
    number: 7,
    versionNumber: 1,
    customer: {
        linkedUserId: null as string | null,
        recipientEmail: 'ana@example.com',
        recipientName: 'Ana Pérez'
    },
    tradeName: 'Hostería Sol',
    lines: [line],
    quotedPlans: [quotedPlan],
    items: ['Fotos profesionales'],
    amountMinor: 150000,
    currency: 'ARS',
    cycle: 'annual',
    paymentMethod: 'CARD',
    acceptedAt: '2026-10-01T15:00:00.000Z',
    issuedAt: '2026-09-01T15:00:00.000Z',
    priceAgeDays: 123,
    problems: [] as { code: string; path: string }[]
};

const ok = (data: unknown) => new Response(JSON.stringify({ success: true, data }));
export const refusal = (status: number, reason: string) =>
    new Response(JSON.stringify({ error: { reason } }), { status });

/** What a test can steer in the fake API. */
export interface ConversionServer {
    conversion: typeof conversion;
    plans: PrivatePlanListResponse['plans'];
    options: PrivatePlanOptionsResponse;
    lookup: unknown;
    /** What a plan creation does; by default it writes the plan it was asked for. */
    create: (() => Response | Promise<Response>) | null;
    offer: (() => Response) | null;
}

export function conversionState(): ConversionServer {
    return {
        conversion: structuredClone(conversion),
        plans: [],
        options: structuredClone(options),
        lookup: { found: false },
        create: null,
        offer: null
    };
}

export function conversionApi(state: ConversionServer) {
    return async ({ url, init }: { url: string; init: RequestInit }) => {
        if (url.endsWith('/conversion')) return ok(state.conversion);
        if (url.endsWith('/customers/lookup')) return ok(state.lookup);
        if (url.endsWith('/eligibility'))
            return ok({
                accountLocale: 'es',
                claimed: true,
                hasPartnerProfile: false,
                warnings: [],
                blocking: [],
                currentAgreement: null,
                publicationBlock: null
            });
        if (url.includes('/private-plans/options')) return ok(state.options);
        if (url.includes('/private-plans')) {
            if (init.method !== 'POST') return ok({ plans: state.plans });
            if (state.create) return state.create();
            const { name, slug } = JSON.parse(String(init.body));
            state.plans = [...state.plans, { ...equalPlan, name, slug }];
            return ok({ planId: PRIVATE_PLAN, planVersionId: PRIVATE_VERSION });
        }
        if (url.endsWith('/preview'))
            return ok({ valid: true, problems: [], blocking: [], warnings: [] });
        if (url.endsWith('/agreements'))
            return state.offer?.() ?? ok({ agreementId: AGREEMENT, versionId: AGREEMENT });
        throw new Error(`Unexpected request: ${url}`);
    };
}
