import { expect, it } from 'vitest';
import { resolveManualInstallmentDueAt } from '../../../../src/services/billing/insights/manual-installment-due-at';

const authorizationWindowEndsAt = new Date('2026-12-05T03:00:00Z');
const graceEndsAt = new Date('2026-12-10T03:00:00Z');

it.each([
    ['PENDING_AUTHORIZATION', authorizationWindowEndsAt],
    ['GRACE_PERIOD', graceEndsAt],
    ['ACTIVE', null]
])('returns the existing due date for %s', (status, dueAt) => {
    expect(resolveManualInstallmentDueAt({ status, authorizationWindowEndsAt, graceEndsAt })).toBe(
        dueAt
    );
});
