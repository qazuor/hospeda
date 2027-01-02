import { AdminPromoCodeCreateRequestSchema, VerticalEnum } from '@repo/schemas';
import { getUtcInstantForLocalEndOfDay, getUtcInstantForLocalMidnight } from '@repo/utils';
import { z } from 'zod';
import { toMinorUnits } from '../promo-code-draft';

export type PromoCodeFormValues = {
    code: string;
    kind: 'DISCOUNT' | 'TRIAL_EXTENSION';
    discountKind: 'PERCENTAGE' | 'FIXED';
    value: string;
    durationKind: 'FIRST_CHARGE' | 'N_CHARGES' | 'FOREVER';
    durationCharges: string;
    extensionDays: string;
    allVerticals: boolean;
    verticals: VerticalEnum[];
    totalQuota: string;
    validFrom: string;
    validUntil: string;
    stackable: boolean;
    usableWithAnotherActive: boolean;
    /** HOS-3104: reserve the code for the referral program (only valid for a discount). */
    referralReferee: boolean;
};

export const initialPromoCodeFormValues: PromoCodeFormValues = {
    code: '',
    kind: 'DISCOUNT',
    discountKind: 'PERCENTAGE',
    value: '',
    durationKind: 'N_CHARGES',
    durationCharges: '3',
    extensionDays: '30',
    allVerticals: true,
    verticals: [],
    totalQuota: '',
    validFrom: '',
    validUntil: '',
    stackable: false,
    usableWithAnotherActive: false,
    referralReferee: false
};

/** Validate the editable fields before constructing the existing two-step request. */
export const promoCodeFormSchema = z
    .object({
        code: z.string(),
        kind: z.enum(['DISCOUNT', 'TRIAL_EXTENSION']),
        discountKind: z.enum(['PERCENTAGE', 'FIXED']),
        value: z.string(),
        durationKind: z.enum(['FIRST_CHARGE', 'N_CHARGES', 'FOREVER']),
        durationCharges: z.string(),
        extensionDays: z.string(),
        allVerticals: z.boolean(),
        verticals: z.array(z.enum(VerticalEnum)),
        totalQuota: z.string(),
        validFrom: z.string(),
        validUntil: z.string(),
        stackable: z.boolean(),
        usableWithAnotherActive: z.boolean(),
        referralReferee: z.boolean()
    })
    .transform((value, ctx): z.input<typeof AdminPromoCodeCreateRequestSchema> => {
        if (value.kind === 'DISCOUNT' && value.discountKind === 'FIXED') {
            try {
                toMinorUnits({ pesos: value.value });
            } catch {
                ctx.issues.push({
                    code: 'custom',
                    input: value.value,
                    path: ['value'],
                    message: 'admin-billing.promoCodes.editor.form.invalid'
                });
                return z.NEVER;
            }
        }
        for (const field of ['validFrom', 'validUntil'] as const) {
            if (
                /^\d{4}-\d{2}-\d{2}$/.test(value[field]) &&
                !z.iso.date().safeParse(value[field]).success
            ) {
                ctx.issues.push({
                    code: 'custom',
                    input: value[field],
                    path: [field],
                    message: 'admin-billing.promoCodes.editor.form.invalid'
                });
            }
        }
        return ctx.issues.length ? z.NEVER : makePromoCodeCreateRequest(value);
    })
    .pipe(AdminPromoCodeCreateRequestSchema);

/** Builds the request shape from the fields shown in the create form. */
export function makePromoCodeCreateRequest(value: PromoCodeFormValues) {
    const effect =
        value.kind === 'TRIAL_EXTENSION'
            ? { kind: 'TRIAL_EXTENSION' as const, extensionDays: Number(value.extensionDays) }
            : {
                  kind: 'DISCOUNT' as const,
                  discountKind: value.discountKind,
                  value:
                      value.discountKind === 'FIXED'
                          ? toMinorUnits({ pesos: value.value })
                          : Number(value.value),
                  durationKind: value.durationKind,
                  durationCharges:
                      value.durationKind === 'N_CHARGES' ? Number(value.durationCharges) : null
              };
    return {
        code: value.code,
        effect,
        allVerticals: value.allVerticals,
        verticals: value.allVerticals ? null : value.verticals,
        totalQuota: value.totalQuota === '' ? null : Number(value.totalQuota),
        ...(value.validFrom
            ? {
                  validFrom: /^\d{4}-\d{2}-\d{2}$/.test(value.validFrom)
                      ? getUtcInstantForLocalMidnight({ date: value.validFrom }).toISOString()
                      : value.validFrom
              }
            : {}),
        validUntil: value.validUntil
            ? /^\d{4}-\d{2}-\d{2}$/.test(value.validUntil)
                ? getUtcInstantForLocalEndOfDay({ date: value.validUntil }).toISOString()
                : value.validUntil
            : null,
        stackable: value.stackable,
        usableWithAnotherActive: value.usableWithAnotherActive,
        ...(value.kind === 'DISCOUNT' && value.referralReferee
            ? { systemPurpose: 'REFERRAL_REFEREE' as const }
            : {})
    };
}
