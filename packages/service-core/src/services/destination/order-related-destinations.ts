import type { Destination } from '@repo/schemas';

/** Hides deleted destinations and restores the default destination list order after a bulk ID read. */
export function orderRelatedDestinations({
    destinations
}: {
    destinations: readonly Destination[];
}) {
    return {
        destinations: destinations
            .filter((destination) => destination.deletedAt == null)
            .sort(
                (left, right) =>
                    Number(right.isFeatured) - Number(left.isFeatured) ||
                    left.name.toLowerCase().localeCompare(right.name.toLowerCase())
            )
    };
}
