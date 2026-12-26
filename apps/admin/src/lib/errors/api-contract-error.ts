/**
 * @file api-contract-error.ts
 * @description The error of an answer that does not have the declared shape (HOS-4318).
 *
 * It says where the contract broke and never what the API sent: no body, no value, no query
 * string and no id of the address. That makes it safe to log or to report.
 */

import { defaultLocale, trans } from '@repo/i18n';
import type { z } from 'zod';

const MESSAGE_KEY = 'admin-common.toastErrors.api.unexpectedFormat';

/**
 * Why the answer was refused: no body, a body that is not JSON, an envelope with
 * `success: false`, or data that does not match its schema.
 */
export type ApiContractErrorReason = 'EMPTY' | 'MALFORMED' | 'UNSUCCESSFUL' | 'INVALID';

/** A field that did not match. */
export interface ApiContractIssue {
    /** Where the field is, for example `items.0.owner.email`. A key of a map is `*`. */
    readonly path: string;
    /** The code of the check that failed, for example `invalid_type`. */
    readonly code: string;
}

/** Arguments of {@link ApiContractError}. */
export interface ApiContractErrorInput {
    /** The requested path. Its query string and ids are dropped. */
    readonly path: string;
    readonly method: string;
    readonly status: number;
    readonly reason: ApiContractErrorReason;
    readonly issues?: readonly ApiContractIssue[];
}

/**
 * Keeps the lowercase words of an address: an id, an email or anything else becomes `*`. A slug
 * made only of words cannot be told from a fixed segment, so it stays.
 */
function describePath(path: string): string {
    const pathname = path.replace(/^https?:\/\/[^/?#]*/, '').split(/[?#]/)[0] ?? '';
    return pathname
        .split('/')
        .map((part) => (/^([a-z]+(-[a-z]+)*|v\d+)?$/.test(part) ? part : '*'))
        .join('/');
}

/** Never throws: a missing catalog, as in a partly mocked test, falls back to English. */
function operatorMessage(): string {
    const fallback = 'The server answer does not have the expected format.';
    try {
        return trans[defaultLocale]?.[MESSAGE_KEY] ?? fallback;
    } catch {
        return fallback;
    }
}

/** An answer of the API that does not have the declared shape. */
export class ApiContractError extends Error {
    readonly path: string;
    readonly method: string;
    readonly status: number;
    readonly reason: ApiContractErrorReason;
    readonly issues: readonly ApiContractIssue[];

    constructor({ path, method, status, reason, issues = [] }: ApiContractErrorInput) {
        super(operatorMessage());
        this.name = 'ApiContractError';
        this.path = describePath(path);
        this.method = method;
        this.status = status;
        this.reason = reason;
        this.issues = issues;
    }
}

/** Whether an error is an {@link ApiContractError}. */
export function isApiContractError(error: unknown): error is ApiContractError {
    return error instanceof ApiContractError;
}

type SchemaDef = z.core.$ZodTypes['_zod']['def'];

/** A schema without its wrappers, and every option of a union or an intersection. */
function shapesOf(schema: z.core.$ZodType): readonly SchemaDef[] {
    const { def } = (schema as z.core.$ZodTypes)._zod;
    switch (def.type) {
        case 'optional':
        case 'nullable':
        case 'default':
        case 'prefault':
        case 'nonoptional':
        case 'readonly':
        case 'catch':
            return shapesOf(def.innerType);
        case 'lazy':
            return shapesOf(def.getter());
        case 'pipe':
            return [...shapesOf(def.in), ...shapesOf(def.out)];
        case 'union':
            return def.options.flatMap(shapesOf);
        case 'intersection':
            return [...shapesOf(def.left), ...shapesOf(def.right)];
        default:
            return [def];
    }
}

/**
 * Turns the issues of Zod into fields. A name is kept only when the schema declares it: any
 * other key came in the answer, as the keys of a map do, and becomes `*`.
 *
 * @param args.schema - The schema that refused the data
 * @param args.issues - The issues of that schema
 */
export function toContractIssues({
    schema,
    issues
}: {
    readonly schema: z.ZodType;
    readonly issues: readonly z.core.$ZodIssue[];
}): ApiContractIssue[] {
    return issues.map((issue) => {
        let shapes = shapesOf(schema);
        const path = issue.path.map((key) => {
            const next: z.core.$ZodType[] = [];
            let isDeclared = false;
            for (const shape of shapes) {
                if (shape.type === 'object') {
                    const field = Object.hasOwn(shape.shape, key)
                        ? shape.shape[String(key)]
                        : undefined;
                    if (field) next.push(field);
                    else if (shape.catchall) next.push(shape.catchall);
                    isDeclared ||= field !== undefined;
                } else if (shape.type === 'array') {
                    next.push(shape.element);
                    isDeclared ||= typeof key === 'number';
                } else if (shape.type === 'tuple') {
                    const item = shape.items[Number(key)] ?? shape.rest;
                    if (item) next.push(item);
                    isDeclared ||= typeof key === 'number';
                } else if (shape.type === 'record' || shape.type === 'map')
                    next.push(shape.valueType);
            }
            shapes = next.flatMap(shapesOf);
            return isDeclared ? String(key) : '*';
        });
        return { path: path.join('.'), code: issue.code ?? 'custom' };
    });
}
