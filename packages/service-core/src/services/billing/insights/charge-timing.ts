type ChargeTiming = { readonly status: string; readonly nextChargeAt: Date | null };

/** Whether a subscription has an upcoming charge in the half-open window. */
export function isUpcomingCharge(charge: ChargeTiming, now: Date, nextMonthStart: Date): boolean {
    return (
        (charge.status === 'ACTIVE' || charge.status === 'GRACE_PERIOD') &&
        charge.nextChargeAt !== null &&
        charge.nextChargeAt >= now &&
        charge.nextChargeAt < nextMonthStart
    );
}

/** Whether a subscription is still charging but its due date has passed. */
export function isOverdueCharge(charge: ChargeTiming, now: Date): boolean {
    return (
        (charge.status === 'ACTIVE' || charge.status === 'GRACE_PERIOD') &&
        charge.nextChargeAt !== null &&
        charge.nextChargeAt < now
    );
}
