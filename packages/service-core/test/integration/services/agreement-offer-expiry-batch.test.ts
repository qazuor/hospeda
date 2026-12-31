/**
 * HOS-4543 (A8.4): the window length comes from the `linkExpiryDays` setting, and one offer that
 * cannot be expired never stops the rest of the run.
 */
import * as db from '@repo/db';
import { AGREEMENT_DEFAULTS } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { expireAgreementOffers } from '../../../src/services/billing/agreement/expire-agreement-offers.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { agreementOf, day, offered, stateOf } from './support/agreement-expiry-fixtures.js';
import { retireAgreements } from './support/agreement-lifecycle-fixtures.js';
import { cleanOffers } from './support/agreement-offer-harness.js';
import { seedBillingDeadlines } from './support/billing-deadline-fixtures.js';

const SETTING = 'billing.agreementDefaults';

beforeAll(seedBillingDeadlines);
afterEach(async () => {
    await getServiceTestDb()
        .delete(db.platformSettings)
        .where(db.eq(db.platformSettings.key, SETTING));
    await cleanOffers();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

describe('A8-EXPIRY the window length', () => {
    it('is the configured linkExpiryDays', async () => {
        const first = await offered();
        await getServiceTestDb()
            .insert(db.platformSettings)
            .values({
                key: SETTING,
                value: { ...AGREEMENT_DEFAULTS, linkExpiryDays: 3 },
                updatedBy: first.actor.id
            });

        const o = await offered();

        expect((await stateOf(o.versionId))?.responseExpiresAt).toEqual(day(3));
    });
});

describe('A8-EXPIRY one failing offer in the batch', () => {
    it('is reported and the others still expire', async () => {
        const broken = await offered();
        const healthy = await offered();
        const find = db.agreementModel.findVersionWithLines.bind(db.agreementModel);
        vi.spyOn(db.agreementModel, 'findVersionWithLines').mockImplementation(async (query) => {
            if (query.versionId === broken.versionId) throw new Error('broken offer');
            return find(query);
        });
        healthy.clock.set({ at: day(20) });

        const result = await expireAgreementOffers({ dryRun: false }, healthy.ports);

        expect(result.failedAgreementIds).toContain(broken.agreementId);
        expect(result.agreementIds).toContain(healthy.agreementId);
        expect((await agreementOf(healthy.agreementId))?.status).toBe('WITHDRAWN');
        expect((await agreementOf(broken.agreementId))?.status).toBe('OFFERED');
    });
});
