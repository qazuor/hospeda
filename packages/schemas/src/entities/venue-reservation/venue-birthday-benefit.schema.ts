import { z } from 'zod';
import { BaseAuditFields } from '../../common/audit.schema.js';
import { I18nTextSchema } from '../../common/i18n.schema.js';
import {
    VENUE_BIRTHDAY_BENEFIT_DESCRIPTION_MAX,
    VENUE_BIRTHDAY_BENEFIT_MIN_PARTY_MAX,
    VENUE_BIRTHDAY_BENEFIT_MIN_PARTY_MIN,
    VENUE_BIRTHDAY_BENEFIT_TITLE_MAX
} from './venue-reservation.constants.js';

/**
 * @file venue-birthday-benefit.schema.ts
 * @description The birthday benefit of a venue (HOS-2278): ONE per venue, shown on
 * the listing like a sign and claimed at the venue. It does not need an accepted
 * reservation (owner decision #43/#44).
 */

/**
 * A localized text for the benefit. Spanish is the source and is required; `en` and
 * `pt` may be empty (the translation flow fills them) but every language respects
 * the same ceiling.
 */
const benefitText = ({
    max,
    tooLongKey,
    requiredKey
}: {
    readonly max: number;
    readonly tooLongKey: string;
    readonly requiredKey: string;
}) =>
    I18nTextSchema.extend({
        es: z.string().trim().min(1, { message: requiredKey }).max(max, { message: tooLongKey }),
        en: z.string().trim().max(max, { message: tooLongKey }),
        pt: z.string().trim().max(max, { message: tooLongKey })
    });

/** Title of the benefit, each language up to 80 characters. */
export const VenueBirthdayBenefitTitleSchema = benefitText({
    max: VENUE_BIRTHDAY_BENEFIT_TITLE_MAX,
    tooLongKey: 'zodError.venueBirthdayBenefit.title.max',
    requiredKey: 'zodError.venueBirthdayBenefit.title.required'
});

/** Description of the benefit, each language up to 300 characters. */
export const VenueBirthdayBenefitDescriptionSchema = benefitText({
    max: VENUE_BIRTHDAY_BENEFIT_DESCRIPTION_MAX,
    tooLongKey: 'zodError.venueBirthdayBenefit.description.max',
    requiredKey: 'zodError.venueBirthdayBenefit.description.required'
});

/** Smallest party the benefit applies to: 2..50. `null` means no minimum. */
export const VenueBirthdayBenefitMinPartySizeSchema = z
    .number({ message: 'zodError.venueBirthdayBenefit.minPartySize.range' })
    .int({ message: 'zodError.venueBirthdayBenefit.minPartySize.range' })
    .min(VENUE_BIRTHDAY_BENEFIT_MIN_PARTY_MIN, {
        message: 'zodError.venueBirthdayBenefit.minPartySize.range'
    })
    .max(VENUE_BIRTHDAY_BENEFIT_MIN_PARTY_MAX, {
        message: 'zodError.venueBirthdayBenefit.minPartySize.range'
    });

/**
 * Weekdays the benefit covers, `0` = Sunday .. `6` = Saturday: 1 to 7 unique
 * values. `null` means every day.
 */
export const VenueBirthdayBenefitWeekdaysSchema = z
    .array(
        z
            .number({ message: 'zodError.venueBirthdayBenefit.validWeekdays.invalid' })
            .int({ message: 'zodError.venueBirthdayBenefit.validWeekdays.invalid' })
            .min(0, { message: 'zodError.venueBirthdayBenefit.validWeekdays.invalid' })
            .max(6, { message: 'zodError.venueBirthdayBenefit.validWeekdays.invalid' }),
        { message: 'zodError.venueBirthdayBenefit.validWeekdays.invalid' }
    )
    .min(1, { message: 'zodError.venueBirthdayBenefit.validWeekdays.invalid' })
    .max(7, { message: 'zodError.venueBirthdayBenefit.validWeekdays.invalid' })
    .refine((days) => new Set(days).size === days.length, {
        message: 'zodError.venueBirthdayBenefit.validWeekdays.invalid'
    });

/** `venue_birthday_benefit` row. It mirrors the table. */
export const VenueBirthdayBenefitSchema = z.object({
    id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    venueId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    isActive: z.boolean(),
    titleI18n: VenueBirthdayBenefitTitleSchema,
    descriptionI18n: VenueBirthdayBenefitDescriptionSchema,
    minPartySize: VenueBirthdayBenefitMinPartySizeSchema.nullable(),
    requiresId: z.boolean(),
    validWeekdays: VenueBirthdayBenefitWeekdaysSchema.nullable(),
    ...BaseAuditFields
});

/** Inferred type of {@link VenueBirthdayBenefitSchema}. */
export type VenueBirthdayBenefit = z.infer<typeof VenueBirthdayBenefitSchema>;

/**
 * Body of `PUT /protected/venues/:id/birthday-benefit` (strict: an injected key is
 * rejected). The venue id comes from the path, never from the body.
 */
export const VenueBirthdayBenefitBodySchema = z
    .object({
        titleI18n: VenueBirthdayBenefitTitleSchema,
        descriptionI18n: VenueBirthdayBenefitDescriptionSchema,
        minPartySize: VenueBirthdayBenefitMinPartySizeSchema.nullable().default(null),
        requiresId: z
            .boolean({ message: 'zodError.venueBirthdayBenefit.requiresId.invalid' })
            .default(false),
        validWeekdays: VenueBirthdayBenefitWeekdaysSchema.nullable().default(null),
        isActive: z
            .boolean({ message: 'zodError.venueBirthdayBenefit.isActive.invalid' })
            .default(true)
    })
    .strict();

/** Inferred type of {@link VenueBirthdayBenefitBodySchema} (after parsing). */
export type VenueBirthdayBenefitBody = z.infer<typeof VenueBirthdayBenefitBodySchema>;

/** The benefit as its OWNER reads it: the editable fields, no audit columns. */
export const VenueBirthdayBenefitOwnerSchema = VenueBirthdayBenefitSchema.pick({
    venueId: true,
    isActive: true,
    titleI18n: true,
    descriptionI18n: true,
    minPartySize: true,
    requiresId: true,
    validWeekdays: true
});

/** Inferred type of {@link VenueBirthdayBenefitOwnerSchema}. */
export type VenueBirthdayBenefitOwner = z.infer<typeof VenueBirthdayBenefitOwnerSchema>;

/** `GET|PUT /protected/venues/:id/birthday-benefit` answer; `benefit` is `null` when unset. */
export const VenueBirthdayBenefitOwnerOutputSchema = z.object({
    benefit: VenueBirthdayBenefitOwnerSchema.nullable()
});

/** Inferred type of {@link VenueBirthdayBenefitOwnerOutputSchema}. */
export type VenueBirthdayBenefitOwnerOutput = z.infer<typeof VenueBirthdayBenefitOwnerOutputSchema>;

/**
 * The PUBLIC projection carried by the venue payload (`birthdayBenefit`): only
 * what the sign shows. Never the venue id, the audit columns or `isActive`
 * (it is only ever published while active).
 */
export const VenueBirthdayBenefitPublicSchema = z.object({
    title: I18nTextSchema,
    description: I18nTextSchema,
    minPartySize: VenueBirthdayBenefitMinPartySizeSchema.nullable(),
    requiresId: z.boolean(),
    validWeekdays: VenueBirthdayBenefitWeekdaysSchema.nullable()
});

/** Inferred type of {@link VenueBirthdayBenefitPublicSchema}. */
export type VenueBirthdayBenefitPublic = z.infer<typeof VenueBirthdayBenefitPublicSchema>;
