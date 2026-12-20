import { EntitlementKeyEnum } from './key-enums.js';

/**
 * The capability entitlement an ENTITLEMENT key depends on (HOS-2288 / HOS-2292).
 *
 * The entitlement-side twin of `LIMIT_KEY_CAPABILITY`: an add-on that grants one of
 * these keys is eligible only when the owner's full effective set already carries
 * the capability (`NO_BASE_CAPACITY` otherwise). For example the featured event
 * boost features an event of the venue agenda, so it needs `manage_venue_events`.
 *
 * Typed over the key enum, so an entry cannot name a key outside the catalog.
 */
export const ENTITLEMENT_KEY_CAPABILITY: Readonly<
    Partial<Record<EntitlementKeyEnum, EntitlementKeyEnum>>
> = {
    [EntitlementKeyEnum.FEATURED_EVENT]: EntitlementKeyEnum.MANAGE_VENUE_EVENTS
};

/**
 * The entitlement whose presence in the PLAN already delivers what an entitlement
 * key sells (HOS-2288 / HOS-2279). A featured venue (`featured_listing` > 0 in the
 * plan, today Premium) already shows its events as "Destacado", so buying the
 * featured event boost adds nothing: the key is "already granted" (`ALREADY_GRANTED`).
 * Declarative: it names a capability, never a plan or a role.
 */
export const ENTITLEMENT_KEY_GRANTED_BY: Readonly<
    Partial<Record<EntitlementKeyEnum, EntitlementKeyEnum>>
> = {
    [EntitlementKeyEnum.FEATURED_EVENT]: EntitlementKeyEnum.FEATURED_LISTING
};

/**
 * The capability entitlement an entitlement key asks for, or `undefined` when none.
 *
 * @param input.key - The entitlement key name.
 * @returns The capability entitlement key, or `undefined`.
 */
export function getEntitlementKeyCapability({
    key
}: {
    readonly key: string;
}): EntitlementKeyEnum | undefined {
    return (ENTITLEMENT_KEY_CAPABILITY as Readonly<Record<string, EntitlementKeyEnum | undefined>>)[
        key
    ];
}

/**
 * The plan entitlement that already delivers the given entitlement key, or
 * `undefined` when the key is only granted by itself.
 *
 * @param input.key - The entitlement key name.
 * @returns The entitlement key whose plan value makes this one "already granted", or `undefined`.
 */
export function getEntitlementKeyGrantedBy({
    key
}: {
    readonly key: string;
}): EntitlementKeyEnum | undefined {
    return (ENTITLEMENT_KEY_GRANTED_BY as Readonly<Record<string, EntitlementKeyEnum | undefined>>)[
        key
    ];
}
