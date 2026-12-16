import type { VerticalEnum } from '@repo/schemas';
import { getUtcInstantForLocalEndOfDay, getUtcInstantForLocalMidnight } from '@repo/utils';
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
