/**
 * HOS-4543 (A8-EXPIRY): a blocker whose age is unknown (signup freeze) cannot revive an offer
 * whose deadline already passed while the last evaluation found it free.
 */
import * as db from '@repo/db';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    agreementOf,
    blockOf,
    day,
    offered,
    stateOf
} from './support/agreement-expiry-fixtures.js';
import { retireAgreements } from './support/agreement-lifecycle-fixtures.js';
import { cleanOffers } from './support/agreement-offer-harness.js';
import { seedBillingDeadlines } from './support/billing-deadline-fixtures.js';

beforeAll(seedBillingDeadlines);
afterEach(async () => {
    await cleanOffers();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

const FROZEN = 'billing.paidSignupsFreeze';
const freeze = (updatedBy: string) =>
    getServiceTestDb()
        .insert(db.platformSettings)
        .values({ key: FROZEN, value: { frozen: true }, updatedBy });
const unfreeze = () =>
    getServiceTestDb().delete(db.platformSettings).where(db.eq(db.platformSettings.key, FROZEN));

describe('A8-EXPIRY a signup freeze and the deadline', () => {
    it('expires an offer frozen only after its deadline, and unfreezing opens no window', async () => {
        const o = await offered();
        await freeze(o.actor.id);

        expect(await blockOf(o.userId, day(16))).toBeNull();
        expect(await o.run(day(16))).toBe(true);
        expect(await agreementOf(o.agreementId)).toMatchObject({
            status: 'WITHDRAWN',
            endReason: 'OFFER_EXPIRED'
        });

        await unfreeze();
        expect(await o.run(day(17))).toBe(false);
        expect((await stateOf(o.versionId))?.responseExpiresAt).toEqual(day(14));
    });

    it('pauses on a freeze the job saw before the deadline and restarts a full window', async () => {
        const o = await offered();
        await freeze(o.actor.id);

        expect(await o.run(day(10))).toBe(false);
        expect(await stateOf(o.versionId)).toMatchObject({
            waitingForTitles: true,
            responseExpiresAt: null
        });
        expect(await o.run(day(20))).toBe(false);

        await unfreeze();
        expect(await o.run(day(21))).toBe(false);
        expect((await stateOf(o.versionId))?.responseExpiresAt).toEqual(day(35));
    });
});
