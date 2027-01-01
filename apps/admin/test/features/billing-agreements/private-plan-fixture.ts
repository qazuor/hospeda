import {
    type PrivatePlanListResponse,
    type PrivatePlanOptionsResponse,
    VerticalEnum
} from '@repo/schemas';

export const BASE = '11111111-1111-4111-8111-111111111111';
export const PLAN = '22222222-2222-4222-8222-222222222222';
export const VERSION = '33333333-3333-4333-8333-333333333333';
export const ADDON = '44444444-4444-4444-8444-444444444444';
export const FEATURED = '55555555-5555-4555-8555-555555555555';
export const options: PrivatePlanOptionsResponse = {
    basePlans: [
        {
            planId: BASE,
            planVersionId: BASE,
            slug: 'base',
            name: 'Base diez fotos',
            visibility: 'PUBLIC',
            entitlements: [],
            limits: [{ key: 'max_photos_per_venue', value: 10 }],
            inheritsTouristVip: false
        }
    ],
    complements: [
        {
            addonVersionId: ADDON,
            slug: 'photos',
            name: 'Veinte fotos',
            maxQuantity: null,
            grants: { entitlements: [], limits: [{ key: 'max_photos_per_venue', value: 20 }] }
        },
        {
            addonVersionId: FEATURED,
            slug: 'featured',
            name: 'Destacado',
            maxQuantity: 1,
            grants: { entitlements: ['featured_listing'], limits: [] }
        }
    ]
};
export const privatePlan: PrivatePlanListResponse['plans'][number] = {
    planId: PLAN,
    vertical: VerticalEnum.VENUE,
    slug: 'private',
    name: 'Plan negociado',
    originPlan: { planId: BASE, name: 'Base' },
    liveAgreementCount: 0,
    currentVersion: {
        planVersionId: VERSION,
        createdAt: '2027-01-01T00:00:00.000Z',
        inheritsTouristVip: false,
        entitlements: [{ key: 'featured_listing', planQuota: null }],
        limits: [{ key: 'max_photos_per_venue', value: 50 }],
        ownEntitlements: [{ key: 'featured_listing', planQuota: null, alsoFromComplement: true }],
        ownLimits: [{ key: 'max_photos_per_venue', value: 10, alsoFromComplement: false }],
        complements: [
            {
                addonVersionId: ADDON,
                addonId: ADDON,
                slug: 'photos',
                name: 'Veinte fotos',
                quantity: 2
            },
            {
                addonVersionId: FEATURED,
                addonId: FEATURED,
                slug: 'featured',
                name: 'Destacado',
                quantity: 1
            }
        ]
    }
};
