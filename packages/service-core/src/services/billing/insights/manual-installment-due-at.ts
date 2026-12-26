/** Resolve the due date for a manual installment's supported open state. */
export function resolveManualInstallmentDueAt(input: {
    readonly status: string;
    readonly authorizationWindowEndsAt: Date | null;
    readonly graceEndsAt: Date | null;
}): Date | null {
    if (input.status === 'PENDING_AUTHORIZATION') return input.authorizationWindowEndsAt;
    if (input.status === 'GRACE_PERIOD') return input.graceEndsAt;
    return null;
}
