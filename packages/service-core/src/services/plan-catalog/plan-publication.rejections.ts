import type { BillingCycle } from '@repo/schemas';

/**
 * The message of each rejection of AC:V2:7. Each cause has its OWN message —
 * never one message for several causes. The four halves of G-R3 keep the exact
 * wording the spec fixes (V2.md:507-520).
 */
export const PLAN_PUBLICATION_REJECTIONS = {
    sellableNonSellableRole:
        'un plan no vendible por construcción no puede publicar una versión vendible',
    // Own message, NOT G-R3(a): a trial plan's effects are derived, never
    // stored (V2.md:412-416,457-462). G-R3(a) covers only pre_trial and floor.
    trialStoresEffects: 'los limits y entitlements del plan de trial no se guardan: se derivan',
    // Trial accepts limits only from the closed override list (Coord-22, HOS-2783, HOS-2280, HOS-2283, HOS-55).
    trialLimitOutsideOverrides:
        'el plan de trial sólo guarda como override la cantidad de fichas, el límite de WhatsApp de la prueba y los demás límites permitidos de su vertical (en alojamiento, los de unidades, habitaciones y fotos por unidad)',
    // HOS-2783: a key counted over the trial window only makes sense on the trial plan.
    trialWindowOutsideTrialPlan: 'una clave con ventana de prueba sólo va en el plan de prueba',
    extraKey: 'clave de más',
    // DO exception for the Tourist floor: a required entitlement or limit is
    // missing from the request (touristFloorMissingExceptionKey).
    touristFloorMissingExceptionKey:
        'el piso de Turista debe otorgar exactamente la lista cerrada: falta [clave]',
    floorKeyMissing: 'clave de piso que falta',
    activationIff: 'activación fuera del si y sólo si',
    vipInheritance: 'herencia de VIP fuera de una versión vendible',
    duplicateRank: 'rank repetido entre las versiones vendibles y vigentes de la vertical',
    // HOS-55 (AC-19.5): the free trial takes its entitlements from the highest-rank plan on sale.
    topRankMissingEntitlements:
        'el plan de alojamiento de mayor rank a la venta tiene que incluir todos los permisos de los demás, porque la prueba gratis los toma de ahí: a «[plan]» le falta [claves]',
    planWithoutCurrent: 'el plan no queda con exactamente una versión vigente',
    trialDaysFlip: 'los días de prueba de la vertical no pueden pasar de cero a más, ni al revés',
    // HOS-4516: a version is born with its prices, or the plan leaves the public page.
    sellableWithoutPrice:
        'una versión vendible necesita un precio en cada ciclo que ofrece, y al menos un ciclo',
    priceOutsideCycles: 'hay un precio para un ciclo que la versión no ofrece',
    priceOnNonSellableRole: 'un plan no vendible por construcción no lleva precios',
    graceNotShorter: 'la gracia debe ser menor que el ciclo más corto que la versión ofrece'
} as const;

/**
 * Closed list of trial overrides by vertical (Coord-22, DEC-TRIAL-001).
 * The FIRST key of each list is the number of listings of that vertical
 * (DEC-TRIAL-001). The owner decision of 2026-12-06 (HOS-2783) adds the
 * WhatsApp trial limit `max_whatsapp_interactions_per_trial` to the three
 * listing verticals. HOS-2280 (owner decision 27) adds one active event to the
 * venue trial through `max_venue_active_events`; it never adds a trial entitlement.
 * HOS-2283 (owner, 16/11/2026) adds the 10-place guest list through `max_venue_guest_list_size`,
 * also an override only. The owner decision of 20/12/2026 (HOS-2281) adds the 2-notice monthly
 * cap through `max_venue_event_notifications_per_month`, again an override only.
 * HOS-55 adds the three unit limits to the accommodation trial (`max_complex_units`,
 * `max_hotel_rooms`, `max_photos_per_unit`), so complex and hotel plans never change them.
 * Adding a key is a recorded decision, not a config change.
 * `tourist` and `partner` have no listings, so they do not appear.
 */
export const TRIAL_OVERRIDE_LIMIT_KEYS_BY_VERTICAL = {
    accommodation: [
        'max_accommodations',
        'max_whatsapp_interactions_per_trial',
        'max_complex_units',
        'max_hotel_rooms',
        'max_photos_per_unit'
    ],
    venue: [
        'max_venues',
        'max_whatsapp_interactions_per_trial',
        'max_venue_active_events',
        'max_venue_guest_list_size',
        'max_venue_event_notifications_per_month'
    ],
    experience: ['max_experiences', 'max_whatsapp_interactions_per_trial']
} as const satisfies Readonly<Record<string, readonly [string, ...string[]]>>;

/**
 * The two keys the floor version must grant (G-R3 half (b)).
 */
export const FLOOR_REQUIRED_KEYS = ['subscribe_to_plan', 'recover_own_listing'] as const;

/**
 * DO exception for the Tourist floor only. A single data object — no branches —
 * that replaces the (a) rule when `role === 'floor'` and `vertical === 'tourist'`.
 *
 * Entitlements without quotas (BASE keys with no commercial effect).
 * Entitlements with quotas (measured): H-2 — the catalog uses `ai_search` and
 * `ai_chat` as measured entitlement keys; their limit counterparts are
 * `max_ai_search_per_month` and `max_ai_chat_consumer_per_month` respectively.
 * The coordinator must confirm these mappings before V2.4b.
 * `read_reviews` joined the DO list by owner decision (HOS-1626 D-1/D-4, 2026-10-19).
 * `max_free_visible_promotions = 3` (HOS-2589 M-4, 2026-11-24) has lived on every
 * floor version since data-migration 0191, so a republished floor must carry it.
 * `can_compare_accommodations` with `max_compare_items = 2` joined by owner decision
 * (HOS-2961, 2026-12-10): the free tourist compares two listings, VIP keeps five.
 * Limits (COMMERCIAL keys with fixed values).
 */
export const TOURIST_FLOOR_EXCEPTION = {
    entitlements: [
        { key: 'save_favorites' as const },
        { key: 'write_reviews' as const },
        { key: 'read_reviews' as const },
        { key: 'can_compare_accommodations' as const },
        { key: 'ai_search' as const, planQuota: 10, trialQuota: 10 },
        { key: 'ai_chat' as const, planQuota: 10, trialQuota: 10 }
    ],
    limits: [
        { key: 'max_favorites' as const, value: 5 },
        { key: 'max_ai_search_per_month' as const, value: 10 },
        { key: 'max_ai_chat_consumer_per_month' as const, value: 10 },
        { key: 'max_free_visible_promotions' as const, value: 3 },
        { key: 'max_compare_items' as const, value: 2 }
    ]
} as const;

/**
 * The minimum length in days of each cycle. Cause (h) compares the grace
 * against the shortest cycle the version offers: a grace that is not strictly
 * shorter would outlive the cycle it is meant to bridge.
 */
export const CYCLE_MINIMUM_DAYS: Readonly<Record<BillingCycle, number>> = {
    monthly: 28,
    quarterly: 89,
    semiannual: 181,
    annual: 365
};

/** The confirmation message ACC:18 fixes. */
export const CONFIRMATION_MESSAGE =
    'Publicar no mueve a los clientes anclados: cambian por un aumento o por la acción 17.';
