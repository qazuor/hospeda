import {
    AGREEMENT_CYCLE_MIN_DAYS,
    type AgreementDefaultsValue,
    PROVIDER_AMOUNT_FLOOR_MINOR
} from '@repo/schemas';
import { parseMajorToMinor } from '@/lib/format-helpers';

/** The most whole pesos a PostgreSQL integer column of centavos holds, for CARD and MANUAL. */
export const MAX_AGREEMENT_AMOUNT_MINOR = 2_147_483_600;

/** Integer pesos only, converted without accepting decimal or exponent notation. */
export function parseAgreementAmount({ text }: { readonly text: string }): number | null {
    if (!/^\d+$/.test(text.trim())) return null;
    const amount = parseMajorToMinor({ text: text.trim() });
    return amount !== null && amount > 0 && amount <= MAX_AGREEMENT_AMOUNT_MINOR ? amount : null;
}

/** Charging constraints, separate from the request's structural validation. */
export function validateAgreementCharge({
    paymentMethod,
    amount,
    cycle,
    grace,
    defaults,
    previousNotEnded
}: {
    readonly paymentMethod: 'CARD' | 'MANUAL' | null;
    readonly amount: string;
    readonly cycle: 'monthly' | 'annual' | '';
    readonly grace: string;
    readonly defaults: AgreementDefaultsValue;
    readonly previousNotEnded: boolean;
}) {
    const amountMinor = parseAgreementAmount({ text: amount });
    const amountInvalid = amountMinor === null;
    const rangeInvalid =
        paymentMethod === 'CARD' &&
        amountMinor !== null &&
        (amountMinor < PROVIDER_AMOUNT_FLOOR_MINOR || amountMinor > defaults.maxChargeMinor);
    const graceDays = /^\d+$/.test(grace) ? Number(grace) : null;
    const graceInvalid =
        paymentMethod === 'CARD' &&
        (graceDays === null ||
            !Number.isSafeInteger(graceDays) ||
            (cycle !== '' && graceDays >= AGREEMENT_CYCLE_MIN_DAYS[cycle]));
    const previousInvalid = paymentMethod === 'MANUAL' && previousNotEnded;
    return {
        amountMinor,
        graceDays: paymentMethod === 'MANUAL' ? null : graceDays,
        amountInvalid,
        rangeInvalid,
        graceInvalid,
        previousInvalid,
        valid:
            paymentMethod !== null &&
            cycle !== '' &&
            !amountInvalid &&
            !rangeInvalid &&
            !graceInvalid &&
            !previousInvalid
    };
}
