/** The billing deadlines a MANUAL offer reads, seeded once per worker database. */
import { billingDeadlineVersions } from '@repo/db';
import type { BillingDeadlineValues } from '@repo/schemas';
import { getServiceTestDb } from '../helpers.js';

const deadlines = {
    '10': { cardHours: 72, manualDays: 7 },
    '11': { noticeDays: 60, contactDays: [30, 7] },
    '12': { noticeDays: 60, contactDays: [30, 7] },
    '13': { daysBefore: [5, 1] },
    '14': { daysBefore: 7 },
    '15': { hoursRemaining: 24 },
    '16': { days: 7 },
    '17': { days: 7 },
    '18': { days: 180 },
    '19': { minutes: 60 }
} satisfies BillingDeadlineValues;

/** Inserts version 1 of the billing deadlines unless another case already did. */
export async function seedBillingDeadlines(): Promise<void> {
    await getServiceTestDb()
        .insert(billingDeadlineVersions)
        .values({ version: 1, values: deadlines })
        .onConflictDoNothing();
}
