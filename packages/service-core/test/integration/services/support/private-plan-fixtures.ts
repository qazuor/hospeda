import { plans, planVersions } from '@repo/db';
import { getServiceTestDb } from '../helpers.js';

/** A committed private catalog fixture in this run's disposable worker database. */
export async function seedPrivatePlan() {
    const db = getServiceTestDb();
    const origin = crypto.randomUUID();
    const planId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    await db
        .insert(plans)
        .values({ id: origin, vertical: 'venue', slug: origin, name: 'Public origin' });
    await db.insert(plans).values({
        id: planId,
        vertical: 'venue',
        slug: planId,
        name: 'Private test',
        visibility: 'PRIVATE',
        originPlanId: origin
    });
    await db.insert(planVersions).values({
        id: versionId,
        planId,
        visibility: 'PRIVATE',
        vertical: 'venue',
        rank: 0,
        current: true,
        sellable: true,
        trialDays: 0,
        allowsPause: false
    });
    return { origin, planId, versionId };
}
