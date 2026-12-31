import type { CardUnits } from '@/data/types';

/**
 * The first groups of units of a complex or hotel and, when the search needs it, how many people
 * they add up to (HOS-55). Same markup and shared styles as `AccommodationCard.astro`.
 *
 * @param props.units - What the card says about the units
 */
export function MapUnitRows({ units }: { readonly units: CardUnits }) {
    return (
        <>
            {units.groups.length > 0 ? (
                <ul className="unit-rows">
                    {units.groups.map((group, index) => (
                        <li
                            // biome-ignore lint/suspicious/noArrayIndexKey: two groups may share a name and the API sends no id; the order is the owner's
                            key={`${index}-${group.name}`}
                            className="unit-rows__row"
                        >
                            <span
                                className="unit-rows__name"
                                title={group.name}
                            >
                                {group.name}
                            </span>
                            {group.priceLabel ? (
                                <span className="unit-rows__price">
                                    {group.priceLabel}
                                    {group.priceUnitLabel ? (
                                        <small> {group.priceUnitLabel}</small>
                                    ) : null}
                                </span>
                            ) : null}
                        </li>
                    ))}
                </ul>
            ) : null}
            {units.combinedLabel ? (
                <p className="unit-rows__combined">{units.combinedLabel}</p>
            ) : null}
        </>
    );
}
