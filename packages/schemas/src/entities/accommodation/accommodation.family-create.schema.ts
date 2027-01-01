/**
 * What the creation of a listing accepts about its family (HOS-55): a common listing (`SINGLE`), a
 * complex or a hotel. One rule for the three HTTP doors and for the service.
 *
 * It lives apart from the create schemas because a schema that carries a cross-field rule cannot be
 * picked, omitted nor extended, and the edit is built from the create fields.
 *
 * @module entities/accommodation/family-create
 */
import { z } from 'zod';
import { ACCOMMODATION_FAMILIES } from '../../enums/accommodation-family.enum.js';
import { UNIT_NOUNS } from '../../enums/accommodation-unit.enum.js';

/** The most units an owner can say they have when creating the listing. */
export const PLANNED_UNIT_COUNT_MAX = 300;

/** The family fields of a creation. They are never accepted by an edit. */
export const AccommodationFamilyCreateShape = {
    /** What is being published. Absent means `SINGLE`, a common listing. */
    family: z.enum(ACCOMMODATION_FAMILIES).optional(),
    /** The owner's word for the units. Required in a complex or hotel, rejected in `SINGLE`. */
    unitNoun: z.enum(UNIT_NOUNS).optional(),
    /** How many units the owner says they have. Only shows progress. Rejected in `SINGLE`. */
    plannedUnitCount: z
        .number({ message: 'zodError.accommodation.plannedUnitCount.range' })
        .int({ message: 'zodError.accommodation.plannedUnitCount.range' })
        .min(1, { message: 'zodError.accommodation.plannedUnitCount.range' })
        .max(PLANNED_UNIT_COUNT_MAX, { message: 'zodError.accommodation.plannedUnitCount.range' })
        .optional()
} as const;

/** Query of `GET /admin/accommodations/family-availability`: the account that would own the listing. */
export const AccommodationFamilyAvailabilityQuerySchema = z.object({
    ownerId: z.uuid({ message: 'zodError.common.id.invalidUuid' })
});

/** Whether an account can have a complex or hotel created in its name. */
export const AccommodationFamilyAvailabilitySchema = z.object({ isAvailable: z.boolean() });
export type AccommodationFamilyAvailability = z.infer<typeof AccommodationFamilyAvailabilitySchema>;

/** One field that does not fit the family. */
export interface AccommodationFamilyCreateProblem {
    readonly field: string;
    /** i18n key of the message. */
    readonly message: string;
}

/**
 * Lists what does not fit the family in a creation.
 *
 * @param input.data - The creation
 * @param input.derivedFields - The fields of `data` that a complex or hotel works out from its units
 * @returns The problems, empty when there is none
 */
export function listFamilyCreateProblems({
    data,
    derivedFields
}: {
    readonly data: Readonly<Record<string, unknown>>;
    readonly derivedFields: readonly string[];
}): readonly AccommodationFamilyCreateProblem[] {
    const isGiven = (field: string) => data[field] !== undefined && data[field] !== null;
    if ((data.family ?? 'SINGLE') === 'SINGLE') {
        return ['unitNoun', 'plannedUnitCount'].filter(isGiven).map((field) => ({
            field,
            message: `zodError.accommodation.${field}.onlyWithUnits`
        }));
    }
    return [
        ...(isGiven('unitNoun')
            ? []
            : [{ field: 'unitNoun', message: 'zodError.accommodation.unitNoun.required' }]),
        ...derivedFields.filter(isGiven).map((field) => ({
            field,
            message: 'zodError.accommodation.family.derivedFromUnits'
        }))
    ];
}

/**
 * Adds the family rule to the schema of a creation.
 *
 * It also runs when another field is wrong, so the owner sees every problem at once. For a `SINGLE`
 * listing the errors are the same ones the schema gave before the families existed.
 *
 * @param input.schema - The object schema, with {@link AccommodationFamilyCreateShape} in it
 * @param input.derivedFields - The fields a complex or hotel works out from its units
 * @param input.requiredInSingle - Fields that are optional in `schema` and required in `SINGLE`,
 *   each with its required schema
 * @returns The schema with the rule. It cannot be picked, omitted nor extended
 */
export function withFamilyCreateRule<T extends z.ZodObject>({
    schema,
    derivedFields,
    requiredInSingle = {}
}: {
    readonly schema: T;
    readonly derivedFields: readonly string[];
    readonly requiredInSingle?: Readonly<Record<string, z.ZodType>>;
}): T {
    return schema.superRefine(
        (value, ctx) => {
            const data = value as Readonly<Record<string, unknown>>;
            for (const { field, message } of listFamilyCreateProblems({ data, derivedFields })) {
                ctx.addIssue({ code: 'custom', path: [field], message });
            }
            if ((data.family ?? 'SINGLE') !== 'SINGLE') return;
            for (const [field, required] of Object.entries(requiredInSingle)) {
                const alreadyReported = ctx.issues.some(({ path }) => path?.[0] === field);
                if (data[field] !== undefined || alreadyReported) continue;
                for (const issue of required.safeParse(undefined).error?.issues ?? []) {
                    ctx.addIssue({ ...issue, path: [field] });
                }
            }
        },
        { when: ({ value }) => typeof value === 'object' && value !== null }
    );
}
