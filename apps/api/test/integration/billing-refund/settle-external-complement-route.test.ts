/**
 * HOS-2929 AC-2: admin action 14 (`POST /api/v1/admin/billing-refunds/external`) settles a refund
 * made in the MercadoPago panel on the payment of a COMPLEMENTO subscription, exactly as it does
 * on a principal's: the refund is EXECUTED (`OUT_OF_FLOW_REFUND`) and the payment REFUNDED.
 */
import { ExternalRefundSettlementResponseSchema, PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    cleanupSettleExternalRows,
    coveredPeriodRow,
    moneyState,
    seedPaidComplement,
    seedUser
} from './settle-external-fixtures';

let app: ReturnType<typeof initApp>;
let superAdminId: string;

describe('HOS-2929 action 14 on a complement payment', () => {
    beforeAll(async () => {
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        await testDb.setup();
        validateApiEnv();
        app = initApp();
        superAdminId = await seedUser('super-admin');
    });
    afterAll(async () => {
        await cleanupSettleExternalRows();
        await testDb.teardown();
    });

    it('records a panel refund on a complement payment as EXECUTED and marks the payment REFUNDED', async () => {
        const seeded = await seedPaidComplement(10000);

        const response = await app.request('/api/v1/admin/billing-refunds/external', {
            method: 'POST',
            headers: actorHeaders({
                id: superAdminId,
                role: 'SUPER_ADMIN',
                permissions: [
                    PermissionEnum.ACCESS_PANEL_ADMIN,
                    PermissionEnum.BILLING_SETTLE_EXTERNAL
                ]
            }),
            body: JSON.stringify({
                paymentId: seeded.paymentId,
                amount: 10000,
                channel: 'PROVIDER_PANEL',
                reference: `mp-panel-${crypto.randomUUID()}`,
                reason: 'OUT_OF_FLOW_REFUND'
            })
        });

        expect(response.status).toBe(200);
        expect(ExternalRefundSettlementResponseSchema.parse((await response.json()).data)).toEqual({
            refundId: expect.any(String),
            status: 'EXECUTED',
            closedRequestedRefund: false,
            paymentOutcome: 'P3',
            coverageReleased: true
        });
        const after = await moneyState(seeded.paymentId);
        expect(after.payment).toMatchObject({ status: 'REFUNDED', refundedAmount: 10000 });
        expect(after.refunds).toHaveLength(1);
        expect(after.refunds[0]).toMatchObject({
            status: 'EXECUTED',
            reason: 'OUT_OF_FLOW_REFUND',
            executedVia: 'EXTERNAL',
            externalChannel: 'PROVIDER_PANEL',
            settledBy: superAdminId,
            amount: 10000
        });
        expect((await coveredPeriodRow(seeded.coveredPeriodId))?.releasedAt).not.toBeNull();
    });
});
