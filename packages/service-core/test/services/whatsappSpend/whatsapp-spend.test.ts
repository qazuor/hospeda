/** HOS-3020: spend estimate and the admin status read. */
import { PermissionEnum, RoleEnum, ServiceErrorCode } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { estimateWhatsAppSpend } from '../../../src/services/whatsappSpend/whatsapp-spend';
import { WhatsAppSpendService } from '../../../src/services/whatsappSpend/whatsapp-spend.service';
import type { Actor } from '../../../src/types';

const period = {
    month: '2026-12',
    from: new Date('2026-12-01T03:00:00Z'),
    to: new Date('2027-01-01T03:00:00Z')
};

const actor = (permissions: PermissionEnum[]): Actor => ({
    id: '00000000-0000-4000-8000-000000000001',
    roles: [RoleEnum.ADMIN],
    permissions
});

const service = () =>
    new WhatsAppSpendService(
        {},
        {
            settings: {
                getWhatsAppSpendAlertSettings: vi.fn(async () => ({
                    thresholdsMicroUsd: [5_000_000],
                    pricesMicroUsd: { utility: 30_000 },
                    recipients: []
                }))
            },
            pricing: {
                countBillableByCategory: vi.fn(async () => [{ category: 'utility', messages: 4 }])
            },
            alerts: {
                listByMonth: vi.fn(async () => [
                    {
                        id: 'a',
                        month: '2026-12',
                        thresholdMicroUsd: 5_000_000,
                        spendMicroUsd: 5_100_000,
                        unpricedMessages: 0,
                        emailSentAt: null,
                        createdAt: new Date('2026-12-09T10:00:00Z')
                    }
                ])
            }
        }
    );

describe('estimateWhatsAppSpend', () => {
    it('prices each category and counts unpriced messages apart', () => {
        const result = estimateWhatsAppSpend({
            counts: [
                { category: 'marketing', messages: 2 },
                { category: 'brand_new', messages: 3 }
            ],
            pricesMicroUsd: { marketing: 61_800 }
        });

        expect(result.estimatedSpendMicroUsd).toBe(123_600);
        expect(result.billableMessages).toBe(5);
        expect(result.unpricedMessages).toBe(3);
        expect(result.categories[1]?.priceMicroUsd).toBeNull();
    });

    it('treats a price of zero as a price, not as missing', () => {
        const result = estimateWhatsAppSpend({
            counts: [{ category: 'service', messages: 2 }],
            pricesMicroUsd: { service: 0 }
        });

        expect(result.unpricedMessages).toBe(0);
    });

    it('does not read prototype keys as prices', () => {
        const result = estimateWhatsAppSpend({
            counts: [{ category: 'constructor', messages: 1 }],
            pricesMicroUsd: {}
        });

        expect(result.unpricedMessages).toBe(1);
        expect(result.estimatedSpendMicroUsd).toBe(0);
    });
});

describe('WhatsAppSpendService.getStatus', () => {
    it('returns the estimate, thresholds and fired alerts', async () => {
        const result = await service().getStatus({
            actor: actor([PermissionEnum.AI_SETTINGS_MANAGE]),
            period
        });

        expect(result.data).toMatchObject({
            month: '2026-12',
            estimatedSpendMicroUsd: 120_000,
            thresholdsMicroUsd: [5_000_000],
            alerts: [{ thresholdMicroUsd: 5_000_000, triggeredAt: '2026-12-09T10:00:00.000Z' }]
        });
    });

    it('refuses an actor without AI_SETTINGS_MANAGE', async () => {
        const result = await service().getStatus({ actor: actor([]), period });

        expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
    });
});
