import { EntitlementKeyEnum, LimitKeyEnum } from './key-enums.js';

/**
 * The capability entitlement a limit key depends on (HOS-2292).
 *
 * An add-on that raises a limit is eligible only when the owner's plan already
 * grants the CAPABILITY behind that limit (the general rule "an add-on is offered
 * when the plan already has the base capacity, never by plan name"). For example
 * the events pack raises `max_venue_active_events` and is eligible only when the
 * plan grants `manage_venue_events`.
 *
 * Typed over the two key enums, so an entry cannot name a key outside the catalog.
 * A limit without a declared capability (for example a photo cap that is its own
 * base) is absent from this table and asks no capability.
 */
export const LIMIT_KEY_CAPABILITY: Readonly<Partial<Record<LimitKeyEnum, EntitlementKeyEnum>>> = {
    [LimitKeyEnum.MAX_VENUE_ACTIVE_EVENTS]: EntitlementKeyEnum.MANAGE_VENUE_EVENTS,
    [LimitKeyEnum.MAX_EXPERIENCE_DEPARTURES]: EntitlementKeyEnum.MANAGE_EXPERIENCE_DEPARTURES,
    [LimitKeyEnum.MAX_ACTIVE_PROMOTIONS]: EntitlementKeyEnum.CREATE_PROMOTIONS,
    [LimitKeyEnum.MAX_VENUE_GUEST_LIST_SIZE]: EntitlementKeyEnum.VENUE_GUEST_LIST,
    [LimitKeyEnum.MAX_VENUE_EVENT_NOTIFICATIONS_PER_MONTH]:
        EntitlementKeyEnum.VENUE_EVENT_NOTIFICATIONS,
    [LimitKeyEnum.MAX_ACTIVE_PRIVATE_GALLERIES]:
        EntitlementKeyEnum.MANAGE_EXPERIENCE_PRIVATE_GALLERIES,
    [LimitKeyEnum.MAX_STAFF_ACCOUNTS]: EntitlementKeyEnum.STAFF_MANAGEMENT,
    // HOS-3253: the +150 WhatsApp interactions pack needs the assistant (plan or enabler add-on).
    [LimitKeyEnum.MAX_WHATSAPP_INTERACTIONS_PER_MONTH]: EntitlementKeyEnum.WHATSAPP_ASSISTANT_ACCESS
};

const BY_KEY: ReadonlyMap<string, EntitlementKeyEnum> = new Map(
    Object.entries(LIMIT_KEY_CAPABILITY) as readonly (readonly [string, EntitlementKeyEnum])[]
);

/**
 * The capability entitlement a limit key asks for, or `undefined` when the limit
 * declares none.
 *
 * @param input.key - The limit key name.
 * @returns The capability entitlement key, or `undefined`.
 */
export function getLimitKeyCapability({
    key
}: {
    readonly key: string;
}): EntitlementKeyEnum | undefined {
    return BY_KEY.get(key);
}
