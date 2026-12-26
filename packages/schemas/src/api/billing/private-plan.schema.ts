import { z } from 'zod';
import { VerticalEnumSchema } from '../../enums/vertical.schema.js';

/**
 * Contracts of administrative action 28 over private plans (HOS-2211): creating
 * one from a base version and publishing further versions.
 *
 * Every body is closed (`z.strictObject`): the values agreements fix
 * (`trialDays`, `allowsPause`, `graceDays`, `paymentMethods`, `originPlanId`,
 * `rank`, `sellable`, `trialQuota`) do not exist in them. `entitlements` and
 * `limits` are always the values WITHOUT complements; the server folds once.
 */

/** Largest value of a Postgres `integer` column. */
const PG_INT_MAX = 2_147_483_647;

/**
 * Closed set of private plan refusals (`error.reason`). The API maps each to
 * its HTTP status and code.
 */
export const PRIVATE_PLAN_REJECTIONS = [
    'ADMINISTRATIVE_ACTION_FORBIDDEN',
    'PRIVATE_PLAN_NOT_FOUND',
    'PRIVATE_PLAN_BASE_NOT_FOUND',
    'PRIVATE_PLAN_SLUG_TAKEN',
    'PRIVATE_PLAN_CONCURRENT_PUBLISH',
    'PRIVATE_PLAN_BASE_VERTICAL_MISMATCH',
    'PRIVATE_PLAN_BASE_HAS_ROLE',
    'PRIVATE_PLAN_COMPLEMENT_NOT_APPLICABLE',
    'PRIVATE_PLAN_INVALID_VALUES'
] as const;
/** One private plan refusal. */
export type PrivatePlanRejection = (typeof PRIVATE_PLAN_REJECTIONS)[number];

/** Why an add-on version cannot be folded into a private plan, in check order. */
export const PRIVATE_PLAN_COMPLEMENT_REFUSALS = [
    'USER_SCOPE',
    'VERTICAL_NOT_COMPATIBLE',
    'NOT_ON_SALE',
    'QUANTITY_NOT_ALLOWED',
    'MISSING_CAPABILITY',
    'NEEDS_EVENT'
] as const;
/** One complement refusal (`details.why`). */
export type PrivatePlanComplementRefusal = (typeof PRIVATE_PLAN_COMPLEMENT_REFUSALS)[number];

const catalogKey = z.string().min(1).max(64);
/** Signed on purpose: a negative value is a business refusal (422), not a shape error. */
const storedInt = z
    .number()
    .int()
    .min(-PG_INT_MAX - 1)
    .max(PG_INT_MAX);

/** Refuses a list naming the same id twice. */
function unique<T>(input: {
    readonly schema: z.ZodType<T[]>;
    readonly id: (item: T) => string;
    readonly message: string;
}) {
    return input.schema.refine(
        (items) => new Set(items.map(input.id)).size === items.length,
        input.message
    );
}

const entitlements = unique({
    schema: z.array(
        z.strictObject({ key: catalogKey, planQuota: storedInt.nullable().optional() })
    ),
    id: (item) => item.key,
    message: 'zodError.billing.privatePlan.entitlements.duplicate'
});

const limits = unique({
    schema: z.array(z.strictObject({ key: catalogKey, value: storedInt })),
    id: (item) => item.key,
    message: 'zodError.billing.privatePlan.limits.duplicate'
});

const complements = unique({
    schema: z.array(
        z.strictObject({
            addonVersionId: z.string().uuid(),
            quantity: z.number().int().min(1).max(PG_INT_MAX)
        })
    ),
    id: (item) => item.addonVersionId.toLowerCase(),
    message: 'zodError.billing.privatePlan.complements.duplicate'
});

/** What both writes declare about the version itself. */
const versionContent = {
    entitlements,
    limits,
    inheritsTouristVip: z.boolean(),
    complements
};

/** Body of `POST /private-plans`. */
export const CreatePrivatePlanRequestSchema = z.strictObject({
    vertical: VerticalEnumSchema,
    name: z.string().min(1).max(120),
    slug: z.string().min(1).max(64),
    /** Omitted copies the base plan's description. */
    description: z.string().max(2000).nullable().optional(),
    basePlanVersionId: z.string().uuid(),
    ...versionContent
});
/** Parsed body of `POST /private-plans`. */
export type CreatePrivatePlanRequest = z.infer<typeof CreatePrivatePlanRequestSchema>;

/** Body of `POST /private-plans/:planId/versions`. */
export const PublishPrivatePlanVersionRequestSchema = z.strictObject({
    /** Omitted starts from the plan's current version. */
    basePlanVersionId: z.string().uuid().optional(),
    ...versionContent
});
/** Parsed body of `POST /private-plans/:planId/versions`. */
export type PublishPrivatePlanVersionRequest = z.infer<
    typeof PublishPrivatePlanVersionRequestSchema
>;

/** Answer of both writes. */
export const PrivatePlanWriteResponseSchema = z.object({
    planId: z.string().uuid(),
    planVersionId: z.string().uuid()
});
/** Answer of both writes. */
export type PrivatePlanWriteResponse = z.infer<typeof PrivatePlanWriteResponseSchema>;

const storedEntitlement = z.strictObject({
    key: z.string(),
    planQuota: z.number().int().nullable()
});
const storedLimit = z.strictObject({ key: z.string(), value: z.number().int() });

/** Query of `GET /private-plans`. */
export const PrivatePlanListQuerySchema = z.strictObject({
    vertical: VerticalEnumSchema.optional()
});

/** Query of `GET /private-plans/options`. */
export const PrivatePlanOptionsQuerySchema = z.strictObject({ vertical: VerticalEnumSchema });

/** Answer of `GET /private-plans`. */
export const PrivatePlanListResponseSchema = z.strictObject({
    plans: z.array(
        z.strictObject({
            planId: z.string().uuid(),
            vertical: VerticalEnumSchema,
            slug: z.string(),
            name: z.string(),
            originPlan: z.strictObject({ planId: z.string().uuid(), name: z.string() }),
            currentVersion: z.strictObject({
                planVersionId: z.string().uuid(),
                createdAt: z.string().datetime(),
                inheritsTouristVip: z.boolean(),
                /** Stored values, complements included. */
                entitlements: z.array(storedEntitlement),
                limits: z.array(storedLimit),
                /** Values without complements: what a form starts from. */
                ownEntitlements: z.array(
                    storedEntitlement.extend({ alsoFromComplement: z.boolean() })
                ),
                ownLimits: z.array(storedLimit.extend({ alsoFromComplement: z.boolean() })),
                complements: z.array(
                    z.strictObject({
                        addonVersionId: z.string().uuid(),
                        addonId: z.string().uuid(),
                        slug: z.string(),
                        name: z.string(),
                        quantity: z.number().int()
                    })
                )
            }),
            /** Agreements `OFFERED` or `ACTIVE` with a line on any version of the plan. */
            liveAgreementCount: z.number().int().nonnegative()
        })
    )
});
/** Answer of `GET /private-plans`. */
export type PrivatePlanListResponse = z.infer<typeof PrivatePlanListResponseSchema>;

/** Answer of `GET /private-plans/options`. */
export const PrivatePlanOptionsResponseSchema = z.strictObject({
    basePlans: z.array(
        z.strictObject({
            planId: z.string().uuid(),
            planVersionId: z.string().uuid(),
            slug: z.string(),
            name: z.string(),
            visibility: z.enum(['PUBLIC', 'PRIVATE']),
            entitlements: z.array(storedEntitlement),
            limits: z.array(storedLimit),
            inheritsTouristVip: z.boolean()
        })
    ),
    complements: z.array(
        z.strictObject({
            addonVersionId: z.string().uuid(),
            slug: z.string(),
            name: z.string(),
            /** 1 when units do not add up, `null` when any quantity is allowed. */
            maxQuantity: z.literal(1).nullable(),
            grants: z.strictObject({
                entitlements: z.array(z.string()),
                limits: z.array(storedLimit)
            })
        })
    )
});
/** Answer of `GET /private-plans/options`. */
export type PrivatePlanOptionsResponse = z.infer<typeof PrivatePlanOptionsResponseSchema>;
