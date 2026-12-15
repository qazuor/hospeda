/** Public discovery verticals that share destination and featured surfaces. */
export const DISCOVERY_VERTICALS = {
    venue: { segment: 'comer-y-salir', crumb: 'eatAndDrink', resultKind: 'venues' },
    experience: { segment: 'experiencias', crumb: 'experiences', resultKind: 'experiences' }
} as const;

/** A discovery vertical other than accommodation. */
export type DiscoveryVertical = keyof typeof DISCOVERY_VERTICALS;

/** Return the locale-independent listing path, following the destination stays route. */
export function destinationDiscoveryPath({
    slug,
    vertical
}: {
    readonly slug: string;
    readonly vertical: DiscoveryVertical;
}): string {
    return `destinos/${slug}/${DISCOVERY_VERTICALS[vertical].segment}`;
}
