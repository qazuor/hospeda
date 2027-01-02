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
import { ApiContractError, isApiError, readApiRefusal, translateAdminApiError } from '@/lib/errors';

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

/** Something could not be read. Nothing was sent. The cause is what the request gave. */
export class ConversionReadError extends Error {
    constructor({ cause }: { readonly cause?: unknown } = {}) {
        super('unread', { cause });
        this.name = 'ConversionReadError';
    }
}

/**
 * Why a plan does not fit its listings, as the API names it, and how to go on. With `edit` the
 * screen has what it takes. With `refit` the listings are not the ones the screen shows: they are
 * read again and the plan is adjusted to them.
 */
const PLAN_PROBLEMS = {
    TOO_MANY_GROUPS: 'edit',
    TOO_MANY_UNITS: 'edit',
    UNKNOWN_LISTING: 'refit',
    LISTING_WITHOUT_UNIT: 'refit',
    UNKNOWN_PHOTO: 'refit',
    PHOTO_WITHOUT_DESTINATION: 'refit',
    PHOTO_ALREADY_ARCHIVED: 'refit',
    COVER_NOT_APPROVED: 'refit',
    UNKNOWN_AMENITY: 'refit',
    AMENITY_WITHOUT_SCOPE: 'refit',
    UNKNOWN_FEATURE: 'refit',
    UNKNOWN_GROUP: 'refit',
    REPEATED_UNIT_NAME: 'edit',
    UNIT_WITHOUT_LISTING: 'refit',
    TARGET_CHANGED: 'refit'
} as const;

const isPlanProblem = (reason: unknown): reason is keyof typeof PLAN_PROBLEMS =>
    typeof reason === 'string' && Object.hasOwn(PLAN_PROBLEMS, reason);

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
    /**
     * How to go on. `edit`: correcting the plan, or trying again. `refit`: reading the listings
     * again, which keeps what was written. `reload`: only opening the last version, which loses it.
     */
    readonly exit: 'edit' | 'refit' | 'reload';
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
    return { messages: unique(messages), unitErrors, exit: 'edit' };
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
    let exit: PlanFailure['exit'] = 'edit';
    const messages = details.problems.filter(isRecord).map(({ reason, ids }) => {
        const known = isPlanProblem(reason) ? reason : null;
        // A reason nobody knows may be about what the screen does not show.
        if (!known || PLAN_PROBLEMS[known] === 'refit') exit = 'refit';
        const text = t(`${ROOT}.problems.${known ?? 'unknown'}`);
        if (known === 'REPEATED_UNIT_NAME' && Array.isArray(ids)) {
            for (const { id } of plan.units) if (ids.includes(id)) unitErrors[id] = text;
        }
        return text;
    });
    return messages.length > 0 ? { messages: unique(messages), unitErrors, exit } : null;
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

/** The API, or what is in front of it, asked to slow down. */
const isTooMany = (error: unknown): boolean => isApiError(error) && error.status === 429;

/** What to tell when something could not be read. */
export interface ReadFailure {
    readonly message: string;
    /** `false` when asking again answers the same. */
    readonly canRetry: boolean;
}

/** Explains why something could not be read. Nothing was being changed. */
export function describeReadError({
    error,
    t
}: {
    readonly error: unknown;
    readonly t: AdminTranslate;
}): ReadFailure {
    const cause = error instanceof ConversionReadError ? error.cause : error;
    if (isApiError(cause) && cause.status === 403) {
        return { message: t(`${ROOT}.readForbidden`), canRetry: false };
    }
    if (isTooMany(cause)) return { message: t(`${ROOT}.tooMany`), canRetry: true };
    const refusal = readApiRefusal(cause);
    if (!refusal || refusal.status >= 500) return { message: t(`${ROOT}.unread`), canRetry: true };
    return { message: describeConversionError({ error: cause, t }), canRetry: true };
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
    if (isTooMany(error)) return t(`${ROOT}.tooMany`);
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
        return { messages: [t(`${ROOT}.${error.kind}`)], unitErrors: {}, exit: 'reload' };
    }
    if (error instanceof ConversionReadError) {
        return {
            messages: [describeReadError({ error, t }).message],
            unitErrors: {},
            exit: 'edit'
        };
    }
    const refusal = readApiRefusal(error);
    const problems = describeProblems({ details: refusal?.details ?? null, plan, t });
    if (problems) return problems;
    const issues = readIssues(refusal?.details ?? null);
    if (issues.length > 0) return describePlanIssues({ issues, plan, t });
    return {
        messages: [describeConversionError({ error, t })],
        unitErrors: {},
        exit: [refusal?.reason, refusal?.code].includes('CONVERSION_STALE') ? 'reload' : 'edit'
    };
}
