/**
 * Integration tests for the WhatsApp spend alert models (HOS-3020): the
 * out-of-order callback merge and the one-alert-per-month-and-threshold claim.
 * They commit rows, deleted in `afterEach`.
 */
import { inArray, like } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setDb } from '../../src/client.ts';
import { WhatsappMessagePricingModel } from '../../src/models/whatsapp/whatsapp-message-pricing.model.ts';
import { WhatsappSpendAlertModel } from '../../src/models/whatsapp/whatsapp-spend-alert.model.ts';
import { whatsappMessagePricings } from '../../src/schemas/whatsapp/whatsapp-message-pricing.dbschema.ts';
import { whatsappSpendAlerts } from '../../src/schemas/whatsapp/whatsapp-spend-alert.dbschema.ts';
import { closeTestPool, getTestDb } from './helpers.ts';

const pricing = new WhatsappMessagePricingModel();
const alerts = new WhatsappSpendAlertModel();
/** A year no other data uses, so counts are exact. */
const MONTH = '1999-03';
const range = { from: new Date('1999-03-01T03:00:00Z'), to: new Date('1999-04-01T03:00:00Z') };
const inMonth = new Date('1999-03-10T12:00:00Z');

beforeAll(() => {
    setDb(getTestDb());
});

afterEach(async () => {
    const db = getTestDb();
    await db.delete(whatsappMessagePricings).where(like(whatsappMessagePricings.wamidHash, 'it-%'));
    await db.delete(whatsappSpendAlerts).where(inArray(whatsappSpendAlerts.month, [MONTH]));
});

afterAll(async () => {
    await closeTestPool();
});

describe('WhatsappMessagePricingModel', () => {
    it('counts one message once, whatever order its callbacks arrive in', async () => {
        const priced = { billable: true, category: 'utility' };
        await pricing.recordStatus({ wamidHash: 'it-a', ...priced });
        await pricing.recordStatus({ wamidHash: 'it-a', deliveredAt: inMonth });
        await pricing.recordStatus({ wamidHash: 'it-b', deliveredAt: inMonth });
        await pricing.recordStatus({ wamidHash: 'it-b', ...priced });
        // Redelivery, and a later `read` that must not move the delivery time.
        await pricing.recordStatus({
            wamidHash: 'it-b',
            deliveredAt: new Date('1999-04-05T00:00:00Z')
        });

        expect(await pricing.countBillableByCategory(range)).toEqual([
            { category: 'utility', messages: 2 }
        ]);
    });

    it('leaves out free and undelivered messages', async () => {
        await pricing.recordStatus({
            wamidHash: 'it-free',
            billable: false,
            category: 'service',
            deliveredAt: inMonth
        });
        await pricing.recordStatus({ wamidHash: 'it-sent', billable: true, category: 'marketing' });

        expect(await pricing.countBillableByCategory(range)).toEqual([]);
    });

    it('counts a regular message whose `billable` never arrived', async () => {
        const base = { category: 'utility', deliveredAt: inMonth };
        await pricing.recordStatus({ wamidHash: 'it-null', pricingType: 'regular', ...base });
        await pricing.recordStatus({
            wamidHash: 'it-null-free',
            pricingType: 'free_customer_service',
            ...base
        });
        await pricing.recordStatus({ wamidHash: 'it-null-untyped', ...base });
        await pricing.recordStatus({
            wamidHash: 'it-not-billable',
            billable: false,
            pricingType: 'regular',
            ...base
        });

        expect(await pricing.countBillableByCategory(range)).toEqual([
            { category: 'utility', messages: 1 }
        ]);
    });
});

describe('WhatsappSpendAlertModel', () => {
    const claim = { month: MONTH, spendMicroUsd: 6_000_000, unpricedMessages: 0 };

    it('claims a month and threshold only once, also concurrently', async () => {
        const results = await Promise.all([
            alerts.claim({ ...claim, thresholdMicroUsd: 5_000_000 }),
            alerts.claim({ ...claim, thresholdMicroUsd: 5_000_000 })
        ]);

        expect(results.filter(Boolean)).toHaveLength(1);
        expect(await alerts.claim({ ...claim, thresholdMicroUsd: 10_000_000 })).toBe(true);
    });

    it('stops listing an alert as unsent once its email went out', async () => {
        await alerts.claim({ ...claim, thresholdMicroUsd: 5_000_000 });
        const [row] = await alerts.listByMonth({ month: MONTH, unsentOnly: true });

        await alerts.markEmailSent({ id: row?.id as string, sentAt: inMonth });

        expect(await alerts.listByMonth({ month: MONTH, unsentOnly: true })).toEqual([]);
        expect(await alerts.listByMonth({ month: MONTH })).toHaveLength(1);
    });
});
