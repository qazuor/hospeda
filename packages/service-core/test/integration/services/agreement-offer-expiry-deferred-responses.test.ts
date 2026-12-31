/**
 * HOS-4543 (A8-EXPIRY): while a checkout or installment inside its own window defers the expiry,
 * interest and adjustment stay available, exactly like the publication block says.
 */
import * as db from '@repo/db';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { recordAgreementInterest } from '../../../src/services/billing/agreement/record-agreement-interest.service.js';
import { requestAgreementAdjustment } from '../../../src/services/billing/agreement/request-agreement-adjustment.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { blockOf, day, MANUAL, offered } from './support/agreement-expiry-fixtures.js';
import { linkedAgreement, retireAgreements } from './support/agreement-lifecycle-fixtures.js';
import { cleanOffers } from './support/agreement-offer-harness.js';
import { seedBillingDeadlines } from './support/billing-deadline-fixtures.js';

beforeAll(seedBillingDeadlines);
afterEach(async () => {
    await cleanOffers();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

const deadlineAt = (versionId: string, at: Date) =>
    getServiceTestDb()
        .insert(db.agreementResponseStates)
        .values({ agreementVersionId: versionId, waitingForTitles: false, responseExpiresAt: at })
        .onConflictDoUpdate({
            target: db.agreementResponseStates.agreementVersionId,
            set: { responseExpiresAt: at }
        });

/** A live installment or checkout on an offer whose deadline is already behind. */
const DEFERRED = {
    'a MANUAL installment': async () => {
        const o = await offered(MANUAL);
        await deadlineAt(o.versionId, day(3));
        return o;
    },
    'a CARD checkout': async () => {
        const f = await linkedAgreement({ state: 'PENDING', approved: false });
        await deadlineAt(f.versionId, day(1));
        return f;
    }
} as const;

const ports = { now: () => day(4), recipients: async () => [] };

describe.each(Object.entries(DEFERRED))('A8-EXPIRY past the deadline with %s', (_name, seed) => {
    const act = async () => {
        const o = await seed();
        const input = {
            agreementId: o.agreementId,
            actor: { userId: o.userId, impersonated: false }
        };
        const request = { versionId: o.versionId, requestId: crypto.randomUUID() };
        return { o, input, request };
    };

    it('still records interest', async () => {
        const { o, input, request } = await act();

        expect(await blockOf(o.userId, day(4))).toBe('AGREEMENT_RESPONSE_REQUIRED');
        await expect(recordAgreementInterest({ ...input, request }, ports)).resolves.toEqual({
            recorded: true
        });
    });

    it('still takes an adjustment request', async () => {
        const { input, request } = await act();

        await expect(
            requestAgreementAdjustment(
                { ...input, request: { ...request, message: 'Another amount, please' } },
                ports
            )
        ).resolves.toMatchObject({ replay: false });
    });
});
