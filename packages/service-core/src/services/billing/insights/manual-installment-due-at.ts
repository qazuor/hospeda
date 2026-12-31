import { sql } from '@repo/db';
import type { SQLWrapper } from 'drizzle-orm';

const dueField = {
    PENDING_AUTHORIZATION: 'authorizationWindowEndsAt',
    GRACE_PERIOD: 'graceEndsAt'
} as const;
const awaiting = 'AWAITING';
const installment = 'INSTALLMENT';

/** Resolve the due date for a manual installment's supported open state. */
export function resolveManualInstallmentDueAt(input: {
    readonly status: string;
    readonly authorizationWindowEndsAt: Date | null;
    readonly graceEndsAt: Date | null;
}): Date | null {
    if (input.status === 'PENDING_AUTHORIZATION' || input.status === 'GRACE_PERIOD') {
        return input[dueField[input.status]];
    }
    return null;
}

/** Whether the manual payment row can have an installment due date. */
export function isOpenManualInstallment(input: {
    readonly status: string;
    readonly entry: string | null;
}): boolean {
    return input.status === awaiting && input.entry === installment;
}

/** The due-date expression used to filter and order open manual installments. */
export function manualInstallmentDueAtSql(input: {
    readonly status: SQLWrapper;
    readonly paymentStatus: SQLWrapper;
    readonly paymentEntry: SQLWrapper;
    readonly authorizationWindowEndsAt: SQLWrapper;
    readonly graceEndsAt: SQLWrapper;
}) {
    const branches = Object.entries(dueField).map(
        ([status, field]) => sql`WHEN ${status} THEN ${input[field]}`
    );
    return sql`CASE WHEN ${input.paymentStatus} = ${awaiting} AND ${input.paymentEntry} = ${installment}
        THEN CASE ${input.status} ${sql.join(branches, sql` `)} END END`;
}
