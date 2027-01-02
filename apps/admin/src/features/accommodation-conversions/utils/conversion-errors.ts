/**
 * Why a conversion, or its plan, was refused (HOS-55, U13.14). What the API gives as a reason is
 * always told, never a generic text.
 */
import {
    ACCOMMODATION_CONVERSION_SOURCE_REASONS,
    type AccommodationConversionStatus,
    type ConversionPlan
} from '@repo/schemas';
import type { AdminTranslate } from '@/features/accommodations/utils/unit-errors';
import { mayHaveHappened, UnitWriteError } from '@/features/accommodations/utils/unit-write-error';
import { ApiContractError, readApiRefusal, translateAdminApiError } from '@/lib/errors';

const ROOT = 'admin-pages.accommodationConversions.errors';

/** What the panel found out before sending the plan. */
export type ConversionSaveErrorKind = 'changed' | 'closed' | 'moved';

/** A plan that was not sent, because the conversion is not the one the person was looking at. */
export class ConversionSaveError extends Error {
    readonly kind: ConversionSaveErrorKind;
    /** Where it is now, when it `moved`. */
    readonly status: AccommodationConversionStatus | null;

    constructor({
        kind,
        status = null
    }: {
        readonly kind: ConversionSaveErrorKind;
        readonly status?: AccommodationConversionStatus | null;
    }) {
        super(kind);
        this.name = 'ConversionSaveError';
        this.kind = kind;
        this.status = status;
    }
}

/** Why a plan does not fit its listings, as the API names it. */
const PLAN_PROBLEMS = [
    'TOO_MANY_GROUPS',
    'TOO_MANY_UNITS',
    'UNKNOWN_LISTING',
    'LISTING_WITHOUT_UNIT',
    'UNKNOWN_PHOTO',
    'PHOTO_WITHOUT_DESTINATION',
    'PHOTO_ALREADY_ARCHIVED',
    'COVER_NOT_APPROVED',
    'UNKNOWN_AMENITY',
    'AMENITY_WITHOUT_SCOPE',
    'UNKNOWN_FEATURE',
    'UNKNOWN_GROUP',
    'REPEATED_UNIT_NAME',
    'UNIT_WITHOUT_LISTING',
    'TARGET_CHANGED'
] as const;

/** A part of a Zod issue, of the panel or of the API. */
export interface PlanIssue {
    readonly path: readonly PropertyKey[];
    readonly message: string;
}

/** What is wrong with a plan, ready to show. */
export interface PlanFailure {
    readonly messages: readonly string[];
    /** The message of each unit whose name is wrong, by the id of the unit. */
    readonly unitErrors: Readonly<Record<string, string>>;
    /** The plan shown is not the last one: it can be loaded again. */
    readonly isStale: boolean;
}

const unique = (messages: readonly string[]): readonly string[] => [...new Set(messages)];

/** Explains what the schema of the plan found. The texts of that schema are in English. */
export function describePlanIssues({
    issues,
    plan,
    t
}: {
    readonly issues: readonly PlanIssue[];
    readonly plan: ConversionPlan;
    readonly t: AdminTranslate;
}): PlanFailure {
    const unitErrors: Record<string, string> = {};
    const messages = issues.map(({ path, message }) => {
        const [section, index, field] = path;
        if (section === 'units' && field === 'name' && typeof index === 'number') {
            const isRepeated = message === 'Repeated in the plan.';
            const text = t(`${ROOT}.issues.${isRepeated ? 'unitNameRepeated' : 'unitName'}`);
            const unit = plan.units[index];
            if (unit) unitErrors[unit.id] ??= text;
            return text;
        }
        if (section === 'groups' && typeof index === 'number') {
            return t(`${ROOT}.issues.group`, { name: plan.groups[index]?.name ?? '' });
        }
        if (section === 'type') return t(`${ROOT}.issues.type`);
        if (section === 'coverPhotoId') return t(`${ROOT}.issues.cover`);
        if (section === 'verifiedAddresses') return t(`${ROOT}.issues.address`);
        if (section === 'priceCorrections') return t(`${ROOT}.issues.price`);
        return t(`${ROOT}.issues.other`, { field: path.map(String).join('.') });
    });
    return { messages: unique(messages), unitErrors, isStale: false };
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
    typeof value === 'object' && value !== null;

/** The issues in the details of a refused plan. */
function readIssues(details: Readonly<Record<string, unknown>> | null): readonly PlanIssue[] {
    if (!Array.isArray(details?.issues)) return [];
    return details.issues.filter(isRecord).map(({ path, message }) => ({
        path: Array.isArray(path)
            ? path
            : String(path ?? '')
                  .split('.')
                  .map(toPathPart),
        message: String(message ?? '')
    }));
}

const toPathPart = (part: string): string | number => (/^\d+$/.test(part) ? Number(part) : part);

/** The problems in the details of a plan that does not fit, as texts. */
function describeProblems({
    details,
    plan,
    t
}: {
    readonly details: Readonly<Record<string, unknown>> | null;
    readonly plan: ConversionPlan;
    readonly t: AdminTranslate;
}): PlanFailure | null {
    if (!Array.isArray(details?.problems)) return null;
    const unitErrors: Record<string, string> = {};
    const messages = details.problems.filter(isRecord).map(({ reason, ids }) => {
        const known = PLAN_PROBLEMS.find((one) => one === reason);
        const text = known ? t(`${ROOT}.problems.${known}`) : t(`${ROOT}.problems.unknown`);
        if (known === 'REPEATED_UNIT_NAME' && Array.isArray(ids)) {
            for (const { id } of plan.units) if (ids.includes(id)) unitErrors[id] = text;
        }
        return text;
    });
    return messages.length > 0 ? { messages: unique(messages), unitErrors, isStale: false } : null;
}

/** The text of a listing that cannot take part, or `null` for a reason nobody knows. */
export function describeSourceReason({
    reason,
    t
}: {
    readonly reason: unknown;
    readonly t: AdminTranslate;
}): string | null {
    const known = ACCOMMODATION_CONVERSION_SOURCE_REASONS.find((one) => one === reason);
    return known ? t(`${ROOT}.sources.${known}`) : null;
}

/** Explains any other refusal of the conversion routes. */
export function describeConversionError({
    error,
    t
}: {
    readonly error: unknown;
    readonly t: AdminTranslate;
}): string {
    if (error instanceof UnitWriteError) return t(`${ROOT}.offline`);
    const refusal = readApiRefusal(error);
    if (
        refusal?.code === 'CONVERSION_SOURCES_INVALID' ||
        refusal?.reason === 'CONVERSION_SOURCES_INVALID'
    ) {
        const text = describeSourceReason({ reason: refusal.details?.reason, t });
        if (text) return text;
    }
    // The answer of a proxy, or none: nobody knows whether it was done.
    if (error instanceof ApiContractError || (!refusal && mayHaveHappened(error))) {
        return t(`${ROOT}.unconfirmed`);
    }
    return translateAdminApiError({
        error: refusal && { code: refusal.code, reason: refusal.reason ?? undefined },
        t
    });
}

/** Explains why a plan was not saved. */
export function describeSaveError({
    error,
    plan,
    t
}: {
    readonly error: unknown;
    readonly plan: ConversionPlan;
    readonly t: AdminTranslate;
}): PlanFailure {
    if (error instanceof ConversionSaveError) {
        return { messages: [t(`${ROOT}.${error.kind}`)], unitErrors: {}, isStale: true };
    }
    const refusal = readApiRefusal(error);
    const problems = describeProblems({ details: refusal?.details ?? null, plan, t });
    if (problems) return problems;
    const issues = readIssues(refusal?.details ?? null);
    if (issues.length > 0) return describePlanIssues({ issues, plan, t });
    return {
        messages: [describeConversionError({ error, t })],
        unitErrors: {},
        isStale: [refusal?.reason, refusal?.code].includes('CONVERSION_STALE')
    };
}
