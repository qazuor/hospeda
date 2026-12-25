import {
    type SelectWhatsappSpendAlert,
    type WhatsappMessagePricingModel,
    type WhatsappSpendAlertModel,
    whatsappMessagePricingModel,
    whatsappSpendAlertModel
} from '@repo/db';
import {
    PermissionEnum,
    ServiceErrorCode,
    type WhatsAppSpendAlert,
    type WhatsAppSpendStatus
} from '@repo/schemas';
import { z } from 'zod';
import { BaseService } from '../../base/base.service.js';
import type { Actor, ServiceConfig, ServiceContext, ServiceOutput } from '../../types';
import { ServiceError } from '../../types';
import { PlatformSettingsService } from '../platformSettings/platform-settings.service.js';
import { estimateWhatsAppSpend } from './whatsapp-spend.js';

/** A market-time calendar month and its instants, resolved by the caller. */
export interface WhatsAppSpendMonth {
    /** `YYYY-MM`. */
    readonly month: string;
    /** Inclusive start of the month. */
    readonly from: Date;
    /** Exclusive end of the month. */
    readonly to: Date;
}

/** Collaborators, injectable in tests. */
export interface WhatsAppSpendServiceDeps {
    readonly pricing: Pick<WhatsappMessagePricingModel, 'countBillableByCategory'>;
    readonly alerts: Pick<WhatsappSpendAlertModel, 'listByMonth'>;
    readonly settings: Pick<PlatformSettingsService, 'getWhatsAppSpendAlertSettings'>;
}

const GetStatusSchema = z.object({
    period: z.object({ month: z.string(), from: z.date(), to: z.date() })
});

/** Maps a stored alert to its API shape. */
function toAlert(row: SelectWhatsappSpendAlert): WhatsAppSpendAlert {
    return {
        thresholdMicroUsd: row.thresholdMicroUsd,
        spendMicroUsd: row.spendMicroUsd,
        unpricedMessages: row.unpricedMessages,
        triggeredAt: row.createdAt.toISOString(),
        emailSentAt: row.emailSentAt?.toISOString() ?? null
    };
}

/** Read side of the WhatsApp monthly spend alert (HOS-3020). */
export class WhatsAppSpendService extends BaseService {
    private readonly deps: WhatsAppSpendServiceDeps;

    constructor(config: ServiceConfig, deps?: WhatsAppSpendServiceDeps) {
        super(config, 'whatsapp_spend');
        this.deps = deps ?? {
            pricing: whatsappMessagePricingModel,
            alerts: whatsappSpendAlertModel,
            settings: new PlatformSettingsService(config)
        };
    }

    /**
     * The estimated spend of one month, its thresholds and the alerts fired.
     * Requires `AI_SETTINGS_MANAGE`.
     *
     * @param input.actor - The staff member.
     * @param input.period - The month to report.
     * @returns The status shown in the admin.
     */
    async getStatus(
        input: { actor: Actor; period: WhatsAppSpendMonth },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<WhatsAppSpendStatus>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getStatus',
            input,
            schema: GetStatusSchema,
            ctx,
            execute: async ({ period }, actor) => {
                if (!actor.permissions.includes(PermissionEnum.AI_SETTINGS_MANAGE)) {
                    throw new ServiceError(
                        ServiceErrorCode.FORBIDDEN,
                        `Permission denied: ${PermissionEnum.AI_SETTINGS_MANAGE} required`
                    );
                }
                const [settings, counts, alerts] = await Promise.all([
                    this.deps.settings.getWhatsAppSpendAlertSettings(),
                    this.deps.pricing.countBillableByCategory({
                        from: period.from,
                        to: period.to
                    }),
                    this.deps.alerts.listByMonth({ month: period.month })
                ]);
                return {
                    month: period.month,
                    ...estimateWhatsAppSpend({
                        counts,
                        pricesMicroUsd: settings?.pricesMicroUsd ?? {}
                    }),
                    thresholdsMicroUsd: settings?.thresholdsMicroUsd ?? null,
                    alerts: alerts.map(toAlert)
                };
            }
        });
    }
}
