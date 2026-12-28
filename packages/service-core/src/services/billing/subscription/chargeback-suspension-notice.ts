import type { SelectPayment, SelectSubscription } from '@repo/db';
import { getLocalDateString } from '@repo/utils';
import { z } from 'zod';
import {
    readAgreementSuspensionNoticeContent,
    readArrearsSuspensionNoticeContent
} from './arrears-suspension-notice';

const lossesShape = {
    touristVipLost: z.boolean(),
    oneTimeAddons: z.array(
        z.strictObject({
            name: z.string().min(1),
            remainingDays: z.number().int().positive()
        })
    )
};
const chargebackShape = {
    paymentMethod: z.literal('CARD'),
    chargedBackPayment: z.strictObject({
        amountMinor: z.number().int().nonnegative(),
        currency: z.string().min(1),
        chargedOn: z.iso.date()
    }),
    courtesyEnded: z.boolean()
};

/**
 * Chargeback notice facts, as plain JSON for the outbox (AC:B7:10, row 10-ter): one vertical, or
 * the lines of an agreement (HOS-3564).
 */
export const ChargebackSuspensionNoticeContentSchema = z.union([
    z.strictObject({ vertical: z.string().min(1), ...lossesShape, ...chargebackShape }),
    z.strictObject({
        locale: z.enum(['es', 'en', 'pt']),
        accountUnclaimed: z.boolean(),
        agreement: z.strictObject({
            tradeName: z.string().min(1),
            lines: z
                .array(
                    z.strictObject({
                        vertical: z.string().min(1),
                        planName: z.string().min(1),
                        ...lossesShape
                    })
                )
                .min(1)
        }),
        ...chargebackShape
    })
]);

/** Validated content for the chargeback suspension notice. */
export type ChargebackSuspensionNoticeContent = z.infer<
    typeof ChargebackSuspensionNoticeContentSchema
>;

/**
 * Reads tourist and addon losses with S6's existing reader. The payment day uses
 * Etc/GMT+4, meaning UTC-4 because the POSIX time-zone sign is inverted. An agreement payer has
 * no vertical: its lines answer for themselves. `undefined` means it has nobody to write to.
 */
export async function readChargebackSuspensionNoticeContent(input: {
    readonly subscription: SelectSubscription;
    readonly payment: SelectPayment;
    readonly courtesyEnded: boolean;
    readonly now: Date;
}): Promise<ChargebackSuspensionNoticeContent | undefined> {
    const { subscription, now } = input;
    const chargeback = {
        chargedBackPayment: {
            amountMinor: input.payment.amount,
            currency: input.payment.currency,
            chargedOn: getLocalDateString({ instant: input.payment.factAt, timeZone: 'Etc/GMT+4' })
        },
        courtesyEnded: input.courtesyEnded
    };
    if (subscription.class === 'ACUERDO') {
        const agreement = await readAgreementSuspensionNoticeContent({ subscription, now });
        return (
            agreement &&
            ChargebackSuspensionNoticeContentSchema.parse({ ...agreement, ...chargeback })
        );
    }
    const arrears = await readArrearsSuspensionNoticeContent({ subscription, now });
    return ChargebackSuspensionNoticeContentSchema.parse({
        vertical: arrears.vertical,
        paymentMethod: arrears.paymentMethod,
        touristVipLost: arrears.touristVipLost,
        oneTimeAddons: arrears.oneTimeAddons,
        ...chargeback
    });
}
