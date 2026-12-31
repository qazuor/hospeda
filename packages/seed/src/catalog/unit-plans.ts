import { UNLIMITED_LIMIT_VALUE } from './next-version-promotion-grants.js';

/** Vertical of the six unit plans: the accommodation one, there is no new vertical. */
export const UNIT_PLAN_VERTICAL = 'accommodation';

/**
 * Keys a unit plan declares by itself. They are never copied from the common plan of the tier;
 * every other key is.
 */
export const UNIT_PLAN_OWN_LIMIT_KEYS = [
    'max_complex_units',
    'max_hotel_rooms',
    'max_photos_per_unit'
] as const;
export const UNIT_PLAN_OWN_ENTITLEMENT_KEYS = ['view_unit_stats'] as const;

/** One complex or hotel plan, with only what differs from the common plan of its tier. */
export interface UnitPlanDefinition {
    /** Fixed `plan.id`, the same in every database. */
    readonly planId: string;
    /** Fixed `plan_version.id` of its first, not sellable version. */
    readonly versionId: string;
    readonly slug: string;
    readonly name: string;
    readonly family: 'COMPLEX' | 'HOTEL';
    readonly rank: number;
    readonly pricingOrder: number;
    /** Common plan of the same tier: everything not declared here is copied from it. */
    readonly sourceSlug: 'owner-basico' | 'owner-pro' | 'owner-premium';
    readonly limits: Readonly<Partial<Record<(typeof UNIT_PLAN_OWN_LIMIT_KEYS)[number], number>>>;
    readonly entitlements: readonly (typeof UNIT_PLAN_OWN_ENTITLEMENT_KEYS)[number][];
}

/**
 * The six complex and hotel plans (HOS-55, U10.1), the single place their values are written.
 *
 * Data-migration 0266 creates them on every database, fresh ones included (`contentOnly`). They
 * start hidden (`sellable = false`) and without a price: the owner publishes a sellable version
 * and loads its prices from the admin.
 */
export const UNIT_PLANS: readonly UnitPlanDefinition[] = [
    {
        planId: '0db55a88-b1a1-4340-b9f9-b622834ca1c8',
        versionId: '947f662e-e208-4d9c-b72d-4464daaf711b',
        slug: 'complejo-basico',
        name: 'Complejo Básico',
        family: 'COMPLEX',
        rank: 40,
        pricingOrder: 4,
        sourceSlug: 'owner-basico',
        limits: { max_complex_units: 2, max_photos_per_unit: 5 },
        entitlements: []
    },
    {
        planId: '6c4e3fe1-22b8-43a4-8c57-c3c59ac0bf22',
        versionId: '46f0a7f9-477e-4dba-bd6b-e121f208e816',
        slug: 'complejo-pro',
        name: 'Complejo Profesional',
        family: 'COMPLEX',
        rank: 50,
        pricingOrder: 5,
        sourceSlug: 'owner-pro',
        limits: { max_complex_units: 8, max_photos_per_unit: 10 },
        entitlements: ['view_unit_stats']
    },
    {
        planId: '8f4403a4-7661-42d2-8f99-8d7624cd463b',
        versionId: '4d53a81c-5785-464f-8929-5cb060f90d69',
        slug: 'complejo-premium',
        name: 'Complejo Premium',
        family: 'COMPLEX',
        rank: 60,
        pricingOrder: 6,
        sourceSlug: 'owner-premium',
        limits: { max_complex_units: UNLIMITED_LIMIT_VALUE, max_photos_per_unit: 15 },
        entitlements: ['view_unit_stats']
    },
    {
        planId: '8f63759e-4b89-4fbe-b347-9ab6483cecc2',
        versionId: 'f1f5e00e-76f3-4dcf-816f-e72dd2b65384',
        slug: 'hotel-basico',
        name: 'Hotel Básico',
        family: 'HOTEL',
        rank: 70,
        pricingOrder: 7,
        sourceSlug: 'owner-basico',
        limits: { max_complex_units: 2, max_hotel_rooms: 8, max_photos_per_unit: 5 },
        entitlements: []
    },
    {
        planId: '89323acc-10b9-434e-ab3d-d7bd35d140aa',
        versionId: '9a0cad3d-2248-4a9b-a6bb-ee5a015671fd',
        slug: 'hotel-pro',
        name: 'Hotel Profesional',
        family: 'HOTEL',
        rank: 80,
        pricingOrder: 8,
        sourceSlug: 'owner-pro',
        limits: { max_complex_units: 8, max_hotel_rooms: 15, max_photos_per_unit: 10 },
        entitlements: ['view_unit_stats']
    },
    {
        planId: 'f1fdee7c-6bda-465c-94e4-439f0e91dbc6',
        versionId: '135499bf-66b2-4653-a9f7-f0dc59cf90ca',
        slug: 'hotel-premium',
        name: 'Hotel Premium',
        family: 'HOTEL',
        rank: 90,
        pricingOrder: 9,
        sourceSlug: 'owner-premium',
        limits: {
            max_complex_units: UNLIMITED_LIMIT_VALUE,
            max_hotel_rooms: UNLIMITED_LIMIT_VALUE,
            max_photos_per_unit: 15
        },
        entitlements: ['view_unit_stats']
    }
];
