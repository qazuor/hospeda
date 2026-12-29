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

/** The due-date expression used to order manual installments before pagination. */
export function manualInstallmentDueAtSql(input: {
    readonly status: SQLWrapper;
    readonly authorizationWindowEndsAt: SQLWrapper;
    readonly graceEndsAt: SQLWrapper;
}) {
    const branches = Object.entries(dueField).map(
        ([status, field]) => sql`WHEN ${status} THEN ${input[field]}`
    );
    return sql`CASE ${input.status} ${sql.join(branches, sql` `)} END`;
}

import { sql } from '@repo/db';
import type { SQLWrapper } from 'drizzle-orm';

const dueField = {
    PENDING_AUTHORIZATION: 'authorizationWindowEndsAt',
    GRACE_PERIOD: 'graceEndsAt'
} as const;
