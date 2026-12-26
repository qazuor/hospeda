/**
 * @file commercial-catalog.ts
 * @description The money half of the production catalog: the price of every
 * sellable plan (`billing_option`) and the add-on catalog (`addon`,
 * `addon_version` with what it grants, `addon_product` with its price).
 *
 * `catalog.ts` declares WHAT each plan grants; this file declares WHAT IT COSTS
 * and the add-ons sold at the cutover. Both travel to the database as SQL that
 * `scripts/generate-catalog-sql.ts` generates and GUARD:G18 compares
 * (spec `30-el-corte.md` step 3/3a; `10-corte/B2.md` AC:B2:8: "las
 * `billing_option` tienen los precios vigentes hoy, que carga la migración
 * estructural del paso 3").
 *
 * ## Money unit
 *
 * Every amount is in MINOR units (centavos of ARS): `billing_option.amount`
 * becomes `amountMinor` in `start-subscription.service.ts`, and the
 * MercadoPago adapter sends `amountMinor / 100` as `transaction_amount`. So
 * ARS 18.000 is `1_800_000`. `addon_product.price` follows the same money rule
 * (integer centavos, repo-wide policy).
 *
 * ## Values
 *
 * The prices are the ones live in production at the cutover (owner decision,
 * 2026-10-20): monthly and annual cycles only. Role plans (`trial`,
 * `pre_trial`, `floor`) carry no option: nobody subscribes to them
 * (`startSubscription` rejects a version that is not current AND sellable, and
 * the floor is read as a coverage floor, never anchored by a subscription).
 *
 * The add-ons are the active production add-ons that have a faithful
 * equivalent in the new model. Left out on purpose: "Extra Properties Pack
 * (+5)" (`extra-properties-5`), sold only to the retired `complex` customer
 * category, and its key `max_properties` is granted by no plan of the new
 * catalog, so what "+5" adds to has no meaning there.
 */

/** A billing cycle the catalog prices. */
export type CatalogBillingCycle = 'monthly' | 'annual';

/** The prices of one sellable plan, in ARS minor units (centavos). */
export interface PlanPriceDefinition {
    /** Vertical of the priced plan (with `slug`, the plan's natural key). */
    readonly vertical: 'accommodation' | 'venue' | 'experience' | 'tourist' | 'partner';
    /** Slug of the priced plan. */
    readonly slug: string;
    /** Amount per cycle, in centavos. */
    readonly amounts: Readonly<Record<CatalogBillingCycle, number>>;
}

/** Converts whole ARS pesos to centavos. */
const ars = ({ pesos }: { readonly pesos: number }): number => pesos * 100;

/** One plan's monthly and annual price, given in whole pesos. */
const priced = (input: {
    readonly vertical: PlanPriceDefinition['vertical'];
    readonly slug: string;
    readonly monthly: number;
    readonly annual: number;
}): PlanPriceDefinition => ({
    vertical: input.vertical,
    slug: input.slug,
    amounts: { monthly: ars({ pesos: input.monthly }), annual: ars({ pesos: input.annual }) }
});

/** Live production prices of every sellable plan of `PRODUCTION_PLAN_CATALOG`. */
export const PRODUCTION_PLAN_PRICES: readonly PlanPriceDefinition[] = [
    priced({ vertical: 'accommodation', slug: 'owner-basico', monthly: 18_000, annual: 180_000 }),
    priced({ vertical: 'accommodation', slug: 'owner-pro', monthly: 35_000, annual: 350_000 }),
    priced({ vertical: 'accommodation', slug: 'owner-premium', monthly: 65_000, annual: 650_000 }),
    priced({ vertical: 'venue', slug: 'venue-basico', monthly: 30_000, annual: 300_000 }),
    priced({ vertical: 'venue', slug: 'venue-pro', monthly: 65_000, annual: 650_000 }),
    priced({
        vertical: 'venue',
        slug: 'venue-premium',
        monthly: 80_000,
        annual: 800_000
    }),
    priced({ vertical: 'experience', slug: 'experience-basico', monthly: 15_000, annual: 150_000 }),
    priced({ vertical: 'experience', slug: 'experience-pro', monthly: 35_000, annual: 350_000 }),
    priced({
        vertical: 'experience',
        slug: 'experience-premium',
        monthly: 50_000,
        annual: 500_000
    }),
    priced({ vertical: 'tourist', slug: 'tourist-vip', monthly: 15_000, annual: 150_000 }),
    priced({ vertical: 'partner', slug: 'partner-silver', monthly: 15_000, annual: 150_000 }),
    priced({ vertical: 'partner', slug: 'partner-gold', monthly: 30_000, annual: 300_000 })
];

/** One add-on of the catalog: identity, its version 1 and its product. */
export interface AddonCatalogDefinition {
    /** Stable slug (the production slug, kept). */
    readonly slug: string;
    /** Display name (the production name, kept). */
    readonly name: string;
    /** Description (the production description, kept). */
    readonly description: string;
    /** Version 1: what it grants, for how long and over what. */
    readonly version: {
        readonly validity: 'FIXED_DAYS' | 'WHILE_SUBSCRIPTION_ALIVE';
        readonly validityDays: number | null;
        readonly scopeType: 'LISTING' | 'VERTICAL_SUBSCRIPTION' | 'USER';
        readonly entitlements: readonly string[];
        readonly limits: readonly { readonly key: string; readonly value: number }[];
    };
    /**
     * The product billing sells: price in centavos, charge kind and verticals.
     * `null` ships the add-on (identity and grants) with NO `addon_product` row, so
     * billing cannot sell it until a later migration adds the priced product.
     */
    readonly product: {
        /**
         * Product number on the add-on's version (default 1). A re-price publishes the
         * next number on the SAME version and retires the earlier ones (HOS-2742): the
         * price lives on the product, so a buyer's instance keeps pointing at the
         * product, and the price, they contracted.
         */
        readonly number?: number;
        readonly price: number;
        readonly chargeKind: 'UNA_VEZ' | 'PERIODICO';
        readonly cycle: 'monthly' | null;
        readonly compatibleVerticals: readonly ('accommodation' | 'venue' | 'experience')[];
        /**
         * Earlier products of this add-on, retired by the migration that publishes the
         * current one. They stay here so the generated rows keep matching the rows the
         * migrations already inserted (G18 reads the cumulative history).
         */
        readonly retiredProducts?: readonly {
            readonly number: number;
            readonly price: number;
        }[];
    } | null;
}

/** A recurring pack that raises one limit while the vertical subscription lives. */
const limitPack = (input: {
    readonly slug: string;
    readonly name: string;
    readonly description: string;
    readonly key: string;
    readonly value: number;
    readonly monthlyPesos: number;
    readonly vertical: 'accommodation' | 'venue' | 'experience';
    /** The monthly price of the product this one replaces (HOS-2742), when it is a re-price. */
    readonly previousMonthlyPesos?: number;
}): AddonCatalogDefinition => ({
    slug: input.slug,
    name: input.name,
    description: input.description,
    version: {
        validity: 'WHILE_SUBSCRIPTION_ALIVE',
        validityDays: null,
        scopeType: 'VERTICAL_SUBSCRIPTION',
        entitlements: [],
        limits: [{ key: input.key, value: input.value }]
    },
    product: {
        ...(input.previousMonthlyPesos === undefined
            ? {}
            : {
                  number: 2,
                  retiredProducts: [
                      { number: 1, price: ars({ pesos: input.previousMonthlyPesos }) }
                  ]
              }),
        price: ars({ pesos: input.monthlyPesos }),
        chargeKind: 'PERIODICO',
        cycle: 'monthly',
        compatibleVerticals: [input.vertical]
    }
});

/**
 * A recurring add-on that grants entitlements and limits together while the vertical
 * subscription lives (HOS-2287 .. HOS-3156). Same shape as `limitPack`, any grants.
 */
const recurringAddon = (input: {
    readonly slug: string;
    readonly name: string;
    readonly description: string;
    readonly entitlements: readonly string[];
    readonly limits: readonly { readonly key: string; readonly value: number }[];
    readonly monthlyPesos: number;
    /** One vertical, or several for an add-on compatible with more than one (HOS-2706). */
    readonly vertical?: 'accommodation' | 'venue' | 'experience';
    readonly verticals?: readonly ('accommodation' | 'venue' | 'experience')[];
}): AddonCatalogDefinition => ({
    slug: input.slug,
    name: input.name,
    description: input.description,
    version: {
        validity: 'WHILE_SUBSCRIPTION_ALIVE',
        validityDays: null,
        scopeType: 'VERTICAL_SUBSCRIPTION',
        entitlements: input.entitlements,
        limits: input.limits
    },
    product: {
        price: ars({ pesos: input.monthlyPesos }),
        chargeKind: 'PERIODICO',
        cycle: 'monthly',
        compatibleVerticals: input.verticals ?? (input.vertical ? [input.vertical] : [])
    }
});

/** A one-time boost that features ONE listing for a fixed number of days. */
const visibilityBoost = (input: {
    readonly slug: string;
    readonly name: string;
    readonly noun: string;
    readonly days: 7 | 30;
    readonly pesos: number;
    readonly vertical: 'accommodation' | 'venue' | 'experience';
}): AddonCatalogDefinition => ({
    slug: input.slug,
    name: input.name,
    description: `Your ${input.noun} appears featured in search results for ${input.days} days.`,
    version: {
        validity: 'FIXED_DAYS',
        validityDays: input.days,
        scopeType: 'LISTING',
        entitlements: ['featured_listing'],
        limits: []
    },
    product: {
        price: ars({ pesos: input.pesos }),
        chargeKind: 'UNA_VEZ',
        cycle: null,
        compatibleVerticals: [input.vertical]
    }
});

/**
 * HOS-2288: a one-time boost that features ONE event of a venue's agenda for a fixed number of
 * days. Scope `LISTING` (the venue); the chosen event travels in `addon_instance.event_id`.
 * Carries `featured_event`, never `featured_listing`, so it does not feature the venue itself.
 */
const featuredEventBoost = (input: {
    readonly slug: string;
    readonly name: string;
    readonly days: 7 | 30;
    readonly pesos: number;
    readonly vertical: 'venue';
}): AddonCatalogDefinition => ({
    slug: input.slug,
    name: input.name,
    description: `One event of your agenda appears featured on your page for ${input.days} days, or until the event date if it comes first.`,
    version: {
        validity: 'FIXED_DAYS',
        validityDays: input.days,
        scopeType: 'LISTING',
        entitlements: ['featured_event'],
        limits: []
    },
    product: {
        price: ars({ pesos: input.pesos }),
        chargeKind: 'UNA_VEZ',
        cycle: null,
        compatibleVerticals: [input.vertical]
    }
});

/**
 * HOS-2938: the recurring advanced-statistics add-on of one vertical. Grants
 * `view_advanced_stats` over every listing the owner has in that vertical (scope
 * `VERTICAL_SUBSCRIPTION`, the same reach the limit packs have), valid while the
 * subscription lives, for Basico and Pro owners (Premium carries the key in its plan).
 */
const advancedStatsAddon = (input: {
    readonly slug: string;
    readonly name: string;
    readonly noun: string;
    readonly monthlyPesos: number;
    readonly vertical: 'accommodation' | 'venue' | 'experience';
}): AddonCatalogDefinition => ({
    slug: input.slug,
    name: input.name,
    description: `See contact taps and favorites for every ${input.noun} listing you own. Renews monthly.`,
    version: {
        validity: 'WHILE_SUBSCRIPTION_ALIVE',
        validityDays: null,
        scopeType: 'VERTICAL_SUBSCRIPTION',
        entitlements: ['view_advanced_stats'],
        limits: []
    },
    product: {
        price: ars({ pesos: input.monthlyPesos }),
        chargeKind: 'PERIODICO',
        cycle: 'monthly',
        compatibleVerticals: [input.vertical]
    }
});

/**
 * Production add-ons: ten migrated offers, two listing photo packs, the unpriced WhatsApp
 * assistant and its two sold add-ons (HOS-3253), the three own-video uploads and the three
 * advanced-statistics packs.
 */
export const PRODUCTION_ADDON_CATALOG: readonly AddonCatalogDefinition[] = [
    limitPack({
        slug: 'extra-accommodations-5',
        name: 'Extra Accommodations Pack (+5)',
        description: 'Adds 5 additional accommodations to your plan. Renews monthly.',
        key: 'max_accommodations',
        value: 5,
        monthlyPesos: 30_000,
        previousMonthlyPesos: 13_000,
        vertical: 'accommodation'
    }),
    limitPack({
        slug: 'extra-accommodations-1',
        name: 'Extra Accommodation (+1)',
        description: 'Adds 1 additional accommodation to your plan. Renews monthly.',
        key: 'max_accommodations',
        value: 1,
        monthlyPesos: 8_000,
        vertical: 'accommodation'
    }),
    limitPack({
        slug: 'extra-photos-20',
        name: 'Extra Photos Pack (+20 photos)',
        description: 'Adds 20 additional photos to each accommodation. Renews monthly.',
        key: 'max_photos_per_accommodation',
        value: 20,
        monthlyPesos: 5_000,
        vertical: 'accommodation'
    }),
    limitPack({
        slug: 'extra-photos-venue-20',
        name: 'Extra Venue Photos Pack (+20 photos)',
        description: 'Adds 20 additional gallery photos to each venue listing. Renews monthly.',
        key: 'max_photos_per_venue',
        value: 20,
        monthlyPesos: 5_000,
        vertical: 'venue'
    }),
    limitPack({
        slug: 'extra-photos-experience-20',
        name: 'Extra Experience Photos Pack (+20 photos)',
        description:
            'Adds 20 additional gallery photos to each experience listing. Renews monthly.',
        key: 'max_photos_per_experience',
        value: 20,
        monthlyPesos: 5_000,
        vertical: 'experience'
    }),
    limitPack({
        slug: 'extra-venues-1',
        name: 'Extra Comer y salir Listing (+1)',
        description: 'Adds 1 additional venue listing to your plan. Renews monthly.',
        key: 'max_venues',
        value: 1,
        monthlyPesos: 15_000,
        vertical: 'venue'
    }),
    limitPack({
        slug: 'extra-experiences-1',
        name: 'Extra Experience Listing (+1)',
        description: 'Adds 1 additional experience listing to your plan. Renews monthly.',
        key: 'max_experiences',
        value: 1,
        monthlyPesos: 8_000,
        previousMonthlyPesos: 15_000,
        vertical: 'experience'
    }),
    limitPack({
        slug: 'extra-experiences-2',
        name: 'Extra Experience Listings (+2)',
        description: 'Adds 2 additional experience listings to your plan. Renews monthly.',
        key: 'max_experiences',
        value: 2,
        monthlyPesos: 14_000,
        vertical: 'experience'
    }),
    limitPack({
        slug: 'extra-experiences-10',
        name: 'Extra Experience Listings (+10)',
        description: 'Adds 10 additional experience listings to your plan. Renews monthly.',
        key: 'max_experiences',
        value: 10,
        monthlyPesos: 50_000,
        vertical: 'experience'
    }),
    // HOS-2738 (owner decision 2026-11-30): the +50 photo packs. HOS-2738 D20b: ARS 10.000 is
    // PROVISIONAL, the owner reviews every price before production (HOS-3155).
    limitPack({
        slug: 'extra-photos-50',
        name: 'Extra Photos Pack (+50 photos)',
        description: 'Adds 50 additional photos to each accommodation. Renews monthly.',
        key: 'max_photos_per_accommodation',
        value: 50,
        monthlyPesos: 10_000,
        vertical: 'accommodation'
    }),
    limitPack({
        slug: 'extra-photos-venue-50',
        name: 'Extra Venue Photos Pack (+50 photos)',
        description: 'Adds 50 additional gallery photos to each venue listing. Renews monthly.',
        key: 'max_photos_per_venue',
        value: 50,
        monthlyPesos: 10_000,
        vertical: 'venue'
    }),
    limitPack({
        slug: 'extra-photos-experience-50',
        name: 'Extra Experience Photos Pack (+50 photos)',
        description:
            'Adds 50 additional gallery photos to each experience listing. Renews monthly.',
        key: 'max_photos_per_experience',
        value: 50,
        monthlyPesos: 10_000,
        vertical: 'experience'
    }),
    // HOS-2285 / HOS-2287 (D6, D20b): venue event and promotion packs. PROVISIONAL prices
    // (HOS-3155 reviews them before production): +5 events ARS 5.000, +3 promotions ARS 7.000.
    limitPack({
        slug: 'extra-venue-events-5',
        name: 'Extra Venue Events Pack (+5)',
        description: 'Adds 5 active events to your plan for each venue. Renews monthly.',
        key: 'max_venue_active_events',
        value: 5,
        monthlyPesos: 5_000,
        vertical: 'venue'
    }),
    // HOS-2286 (D20b, PROVISIONAL ARS 7.000; HOS-3155 reviews it before production): +100 guest-list
    // places per event for a Pro venue with a strong date. Monthly and not stackable, like every pack.
    limitPack({
        slug: 'extra-guest-list-100',
        name: 'Extra Guest List Pack (+100)',
        description: 'Adds 100 places per event to your guest list. Renews monthly.',
        key: 'max_venue_guest_list_size',
        value: 100,
        monthlyPesos: 7_000,
        vertical: 'venue'
    }),
    // HOS-2288 (owner decision 16/11): the featured-event boost for venues. PROVISIONAL ARS 3.000; HOS-3155 reviews it before production.
    featuredEventBoost({
        slug: 'featured-event-venue-7d',
        name: 'Featured Event (7 days)',
        days: 7,
        pesos: 3_000,
        vertical: 'venue'
    }),
    limitPack({
        slug: 'extra-venue-promotions-3',
        name: 'Extra Venue Promotions Pack (+3)',
        description: 'Adds 3 active promotions to your plan. Renews monthly.',
        key: 'max_active_promotions',
        value: 3,
        monthlyPesos: 7_000,
        vertical: 'venue'
    }),
    // HOS-2289 (D20b, PROVISIONAL ARS 9.000): the translated menu for venues that have a menu.
    recurringAddon({
        slug: 'venue-menu-translations',
        name: 'Multilingual Menu',
        description:
            'Show your menu in English and Portuguese. Available to venues with a menu. Renews monthly.',
        entitlements: ['multilingual_venue_menu'],
        limits: [],
        monthlyPesos: 9_000,
        vertical: 'venue'
    }),
    // HOS-2737 (D15, D20b PROVISIONAL ARS 7.000): manual named PDF certificates with QR for
    // the experience plan that does not carry them. Automatic issuance is out of scope.
    recurringAddon({
        slug: 'experience-certificates',
        name: 'Experience Certificates',
        description:
            'Issue named PDF certificates with a QR code to the people who took your experience. Renews monthly.',
        entitlements: ['issue_experience_certificate'],
        limits: [],
        monthlyPesos: 7_000,
        vertical: 'experience'
    }),
    // HOS-3156 (D23, PROVISIONAL ARS 7.000 each; the quota values 5 and +5 are provisional too):
    // the two phase 2 departure add-ons. The quota is per owner, not per listing.
    recurringAddon({
        slug: 'experience-departures',
        name: 'Experience Departures',
        description:
            'Publish scheduled departures with capacity on your experience listings. Renews monthly.',
        entitlements: ['manage_experience_departures'],
        limits: [{ key: 'max_experience_departures', value: 5 }],
        monthlyPesos: 7_000,
        vertical: 'experience'
    }),
    // HOS-2706 (owner 2026-12-18): «Solo VIP» is in Premium only; Basico and Pro get it with this
    // add-on, in the three verticals. PROVISIONAL price ARS 7.000 / month (D20b, HOS-3155 reviews
    // it before production).
    recurringAddon({
        slug: 'solo-vip',
        name: 'Solo VIP promotions',
        description:
            'Publish promotions reserved for your VIP guests in every vertical you list. Renews monthly.',
        entitlements: ['vip_only_promotions'],
        limits: [],
        monthlyPesos: 7_000,
        verticals: ['accommodation', 'venue', 'experience']
    }),
    limitPack({
        slug: 'extra-experience-departures-5',
        name: 'Extra Experience Departures (+5)',
        description: 'Adds 5 upcoming departures to your plan. Renews monthly.',
        key: 'max_experience_departures',
        value: 5,
        monthlyPesos: 7_000,
        vertical: 'experience'
    }),
    visibilityBoost({
        slug: 'visibility-boost-7d',
        name: 'Visibility Boost (7 days)',
        noun: 'accommodation',
        days: 7,
        pesos: 5_000,
        vertical: 'accommodation'
    }),
    visibilityBoost({
        slug: 'visibility-boost-30d',
        name: 'Visibility Boost (30 days)',
        noun: 'accommodation',
        days: 30,
        pesos: 15_000,
        vertical: 'accommodation'
    }),
    visibilityBoost({
        slug: 'visibility-boost-venue-7d',
        name: 'Visibility Boost — Comer y salir (7 days)',
        noun: 'restaurant',
        days: 7,
        pesos: 5_000,
        vertical: 'venue'
    }),
    visibilityBoost({
        slug: 'visibility-boost-venue-30d',
        name: 'Visibility Boost — Comer y salir (30 days)',
        noun: 'restaurant',
        days: 30,
        pesos: 15_000,
        vertical: 'venue'
    }),
    visibilityBoost({
        slug: 'visibility-boost-experience-7d',
        name: 'Visibility Boost — Experience (7 days)',
        noun: 'experience',
        days: 7,
        pesos: 5_000,
        vertical: 'experience'
    }),
    visibilityBoost({
        slug: 'visibility-boost-experience-30d',
        name: 'Visibility Boost — Experience (30 days)',
        noun: 'experience',
        days: 30,
        pesos: 15_000,
        vertical: 'experience'
    }),
    /*
     * HOS-2185 T-042. Owner decisions (2026-12-05): user-wide, grants the access key
     * and 300 interactions a month (same as Premium), shipped WITHOUT a product so it
     * is not sellable until priced after the pilot (G7: the price is a catalog value,
     * never a constant here). `compatible_verticals` lives on `addon_product`, so the
     * intended accommodation, venue and experience reach is recorded by that later
     * migration, together with the price.
     */
    {
        slug: 'whatsapp-assistant',
        name: 'WhatsApp Assistant',
        description:
            'Use the Hospeda assistant from WhatsApp: ask about your listings and act on them from chat.',
        version: {
            validity: 'WHILE_SUBSCRIPTION_ALIVE',
            validityDays: null,
            scopeType: 'USER',
            entitlements: ['whatsapp_assistant_access'],
            limits: [{ key: 'max_whatsapp_interactions_per_month', value: 300 }]
        },
        product: null
    },
    /*
     * HOS-3253 (owner decision, 2026-12-26): the two WhatsApp assistant add-ons, the same pair as
     * «experience-departures» + «extra-experience-departures-5». The unpriced user-wide
     * `whatsapp-assistant` above stays unsold: its version 1 (300 interactions, scope USER) is
     * immutable and is not the offer the owner chose, so the sold enabler is a new add-on.
     *
     * - The enabler grants the access key and 150 interactions a month, per vertical
     *   subscription (ARS 9.000 a month). A plan that already grants both (Premium) makes it
     *   ALREADY_GRANTED.
     * - The pack adds 150 interactions a month (ARS 5.000). `LIMIT_KEY_CAPABILITY` declares
     *   `whatsapp_assistant_access` as the capability of the limit, so the pack is NOT eligible
     *   (NO_BASE_CAPACITY) until the vertical has the access, from its plan or from the enabler.
     */
    recurringAddon({
        slug: 'whatsapp-assistant-access',
        name: 'WhatsApp Assistant',
        description:
            'Use the Hospeda assistant from WhatsApp, with 150 interactions a month included. Renews monthly.',
        entitlements: ['whatsapp_assistant_access'],
        limits: [{ key: 'max_whatsapp_interactions_per_month', value: 150 }],
        monthlyPesos: 9_000,
        verticals: ['accommodation', 'venue', 'experience']
    }),
    recurringAddon({
        slug: 'extra-whatsapp-interactions-150',
        name: 'Extra WhatsApp Interactions (+150)',
        description:
            'Adds 150 WhatsApp assistant interactions a month to your plan. Requires the WhatsApp assistant. Renews monthly.',
        entitlements: [],
        limits: [{ key: 'max_whatsapp_interactions_per_month', value: 150 }],
        monthlyPesos: 5_000,
        verticals: ['accommodation', 'venue', 'experience']
    }),
    /*
     * HOS-2033 (owner decision, 2026-12-06): the own-MP4 upload of an accommodation, sold as
     * an add-on for Basico (Pro and Premium carry the key in their plan versions). Scope
     * LISTING: the video belongs to one listing. Valid while the subscription lives. Shipped
     * WITHOUT a product by 0278; HOS-2957 (owner decision, 2026-12-09) prices it at ARS 7.000
     * a month, and migration 0287 adds the product row.
     */
    {
        slug: 'accommodation-video-upload',
        name: 'Accommodation Video Upload',
        description: 'Upload your own MP4 video (up to 60 seconds) to an accommodation listing.',
        version: {
            validity: 'WHILE_SUBSCRIPTION_ALIVE',
            validityDays: null,
            scopeType: 'LISTING',
            entitlements: ['can_upload_accommodation_video'],
            limits: []
        },
        product: {
            price: ars({ pesos: 7_000 }),
            chargeKind: 'PERIODICO',
            cycle: 'monthly',
            compatibleVerticals: ['accommodation']
        }
    },
    /*
     * HOS-3066 (owner decision, 2026-12-15): the own-MP4 upload of a venue and of an
     * experience, sold as an add-on for Basico exactly as `accommodation-video-upload` is
     * (Pro and Premium carry the key in their plan versions, seed data-migration 0220).
     * Scope LISTING, valid while the subscription lives. Shipped WITHOUT a product by 0298 (as
     * 0278 did for accommodation); HOS-3120 (owner decision, 2026-12-16) prices both at ARS 7.000
     * a month, like HOS-2957, and migration 0300 adds the product rows.
     */
    {
        slug: 'venue-video-upload',
        name: 'Comer y salir Video Upload',
        description: 'Upload your own MP4 video (up to 60 seconds) to a Comer y salir listing.',
        version: {
            validity: 'WHILE_SUBSCRIPTION_ALIVE',
            validityDays: null,
            scopeType: 'LISTING',
            entitlements: ['can_upload_venue_video'],
            limits: []
        },
        product: {
            price: ars({ pesos: 7_000 }),
            chargeKind: 'PERIODICO',
            cycle: 'monthly',
            compatibleVerticals: ['venue']
        }
    },
    {
        slug: 'experience-video-upload',
        name: 'Experience Video Upload',
        description: 'Upload your own MP4 video (up to 60 seconds) to an experience listing.',
        version: {
            validity: 'WHILE_SUBSCRIPTION_ALIVE',
            validityDays: null,
            scopeType: 'LISTING',
            entitlements: ['can_upload_experience_video'],
            limits: []
        },
        product: {
            price: ars({ pesos: 7_000 }),
            chargeKind: 'PERIODICO',
            cycle: 'monthly',
            compatibleVerticals: ['experience']
        }
    },
    /*
     * HOS-2938 (owner decision, 2026-12-09): advanced statistics as an add-on in each of the
     * three listing verticals, ARS 8.000 a month, for Basico and Pro (Premium includes the key).
     * It covers every listing of the owner in the vertical, never one listing.
     */
    advancedStatsAddon({
        slug: 'advanced-stats-accommodation',
        name: 'Advanced Statistics — Accommodation',
        noun: 'accommodation',
        monthlyPesos: 8_000,
        vertical: 'accommodation'
    }),
    advancedStatsAddon({
        slug: 'advanced-stats-venue',
        name: 'Advanced Statistics — Comer y salir',
        noun: 'Comer y salir',
        monthlyPesos: 8_000,
        vertical: 'venue'
    }),
    advancedStatsAddon({
        slug: 'advanced-stats-experience',
        name: 'Advanced Statistics — Experience',
        noun: 'experience',
        monthlyPesos: 8_000,
        vertical: 'experience'
    })
];
