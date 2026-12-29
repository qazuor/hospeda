import type { EXPERIENCE_DEPARTURE_STATUSES } from '@repo/schemas';

/**
 * Seats still free on a departure, as the public page may show them.
 *
 * @param input.capacity - Declared capacity, or `null` when the owner loaded none.
 * @param input.confirmed - Seats taken by confirmed reservations.
 * @param input.status - Stored departure status; `FULL` always means zero seats.
 * @returns `null` without a capacity (nothing to count), otherwise a number `>= 0`.
 */
export function remainingSeats({
    capacity,
    confirmed,
    status
}: {
    readonly capacity: number | null;
    readonly confirmed: number;
    readonly status: (typeof EXPERIENCE_DEPARTURE_STATUSES)[number];
}): { readonly remaining: number | null } {
    if (capacity === null) return { remaining: null };
    if (status === 'FULL') return { remaining: 0 };
    return { remaining: Math.max(0, capacity - confirmed) };
}
