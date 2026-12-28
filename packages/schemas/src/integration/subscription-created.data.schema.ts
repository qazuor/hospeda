import { z } from 'zod';
import {
    IntegrationAddonChargeKindSchema,
    IntegrationAmountMinorSchema,
    IntegrationBillingCycleSchema,
    IntegrationCurrencySchema,
    IntegrationIdSchema,
    IntegrationSubscriptionClassSchema,
    IntegrationSubscriptionStatusSchema,
    IntegrationVerticalSchema
} from './integration-common.schema.js';
import { IntegrationPlanRefSchema } from './plan-ref.schema.js';

/** The addon a `COMPLEMENTO` subscription sells (contract v1, event 6). */
export const IntegrationSubscriptionAddonSchema = z
    .object({
        addonId: IntegrationIdSchema,
        slug: z.string().min(1),
        name: z.string().min(1),
        chargeKind: IntegrationAddonChargeKindSchema,
        cycle: IntegrationBillingCycleSchema.nullable(),
        priceMinor: IntegrationAmountMinorSchema
    })
    .strict();

/** One complement folded into a private agreement plan (contract v1, HOS-2211). */
export const IntegrationAgreementComplementSchema = z
    .object({
        slug: z.string().min(1),
        name: z.string().min(1),
        quantity: z.number().int().positive()
    })
    .strict();

/** One line of an agreement: a private plan version of a vertical (HOS-2211). */
export const IntegrationAgreementLineSchema = z
    .object({
        vertical: IntegrationVerticalSchema,
        planId: IntegrationIdSchema,
        planName: z.string().min(1),
        planVersionId: IntegrationIdSchema,
        complements: z.array(IntegrationAgreementComplementSchema)
    })
    .strict();

/** The `agreement` block of an `ACUERDO` `subscription.created` (contract v1, HOS-2211). */
export const IntegrationAgreementSchema = z
    .object({
        agreementId: IntegrationIdSchema,
        agreementVersionId: IntegrationIdSchema,
        tradeName: z.string().min(1),
        amountMinor: z.number().int().positive(),
        currency: IntegrationCurrencySchema,
        cycleMonths: z.number().int().positive(),
        lines: z.array(IntegrationAgreementLineSchema),
        items: z.array(z.string())
    })
    .strict();

/**
 * `data` of `subscription.created` (contract v1, event 6). Never for a `LAPIDA`.
 * Class `ACUERDO` if and only if `agreement` is present, and then `plan` and
 * `addon` are null: the verticals live inside `agreement.lines` (AC-15.1).
 */
export const SubscriptionCreatedDataSchema = z
    .object({
        subscriptionId: IntegrationIdSchema,
        class: IntegrationSubscriptionClassSchema,
        chainId: IntegrationIdSchema,
        succeedsSubscriptionId: IntegrationIdSchema.nullable(),
        plan: IntegrationPlanRefSchema.nullable(),
        addon: IntegrationSubscriptionAddonSchema.nullable(),
        agreement: IntegrationAgreementSchema.optional(),
        paymentMethod: z.enum(['CARD', 'MANUAL']),
        status: IntegrationSubscriptionStatusSchema
    })
    .strict()
    .superRefine((data, ctx) => {
        if (data.class === 'ACUERDO') {
            if (data.agreement === undefined) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['agreement'],
                    message: 'ACUERDO requires an agreement block'
                });
            }
            if (data.plan !== null) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['plan'],
                    message: 'ACUERDO requires plan to be null'
                });
            }
            if (data.addon !== null) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['addon'],
                    message: 'ACUERDO requires addon to be null'
                });
            }
        } else if (data.agreement !== undefined) {
            ctx.addIssue({
                code: 'custom',
                path: ['agreement'],
                message: 'only ACUERDO carries an agreement block'
            });
        }
    });

/** `data` of `subscription.created`. */
export type SubscriptionCreatedData = z.infer<typeof SubscriptionCreatedDataSchema>;
