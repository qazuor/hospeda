/**
 * @file tool-errors.ts
 * @description Maps tool errors to the Spanish message the user sees
 * (HOS-2184 T-012, spec §8 "Tool responses and errors are in Spanish").
 *
 * Transport-agnostic: the MCP binding renders a {@link ToolFailure} as an
 * `isError` result, and HOS-2185 can send the same text over WhatsApp.
 *
 * Rules (API error contract, `apps/api/docs/error-contract.md`):
 * - A missing and a foreign resource produce the SAME message: the error
 *   contract answers "not found" for both, and so does a tool.
 * - The internal `message` of an error never reaches the user. It may carry
 *   ids, SQL or English internals. Only field names and validator messages
 *   from structured `details`, and Spanish `reasonMessages`, are shown.
 */

import { resolveValidationMessage, trans } from '@repo/i18n';
import { ServiceErrorCode } from '@repo/schemas';
import type { ToolAction, ToolErrorCode, ToolErrorPayload } from './tool-definition';

/** Message for a missing or foreign resource. Identical for both on purpose. */
export const TOOL_NOT_FOUND_MESSAGE =
    'No encontrado: no existe o no pertenece a tu cuenta. Revisá el identificador.';

/** Message for anything unexpected. Says nothing about the cause. */
export const TOOL_UNEXPECTED_ERROR_MESSAGE =
    'Ocurrió un error inesperado en Hospeda. Probá de nuevo en unos minutos.';

/**
 * Message for a write refused because the account is a sandbox (demo) account
 * (HOS-2184). States that nothing changed, so the model does not retry.
 */
export const TOOL_SANDBOX_ACCOUNT_MESSAGE =
    'Esta es una cuenta de demostración: esta acción está deshabilitada. No se hizo ningún cambio.';

/** Base message for invalid input; field details are appended. */
export const TOOL_VALIDATION_MESSAGE = 'Los datos enviados no son válidos';

/**
 * How an audit record classifies a failure: `denied` when Hospeda refused the
 * call (authorization, plan, limits), `error` when it could not carry it out.
 */
export type ToolFailureKind = 'denied' | 'error';

/** A refused or failed tool call, ready to show to the user. */
export interface ToolFailure {
    /** Audit classification. */
    readonly kind: ToolFailureKind;
    /** The code behind it; `UNEXPECTED` for a non-`ServiceError` throw. */
    readonly code: ToolErrorCode | 'UNEXPECTED';
    /** Spanish, user-facing. */
    readonly message: string;
    /** The caller must re-authenticate (MCP: `_meta['mcp/www_authenticate']`). */
    readonly requiresReauthentication: boolean;
    /** No specific mapping exists: the failure deserves a server-side log. */
    readonly unexpected: boolean;
    /** Portal page where the user can resolve it (HOS-2326). Absent when none helps. */
    readonly action?: ToolAction;
    /** Id of the help topic that explains it. */
    readonly helpTopicId?: string;
    /**
     * The code the audit row records instead of {@link code} (HOS-2375): the
     * tool's named reason, when the tool classified the failure itself. The
     * answer to the model keeps `code`.
     */
    readonly auditCode?: string;
}

/** One mapped code: its message and audit classification. */
interface CodeMapping {
    readonly message: string;
    readonly kind: ToolFailureKind;
}

const RATE_LIMIT_MAPPING: CodeMapping = {
    message: 'Hiciste demasiadas solicitudes seguidas. Esperá un momento y volvé a intentar.',
    kind: 'denied'
};

const UNAVAILABLE_MAPPING: CodeMapping = {
    message:
        'Un servicio de Hospeda no está disponible en este momento. Probá de nuevo en unos minutos.',
    kind: 'error'
};

const NOT_FOUND_MAPPING: CodeMapping = { message: TOOL_NOT_FOUND_MESSAGE, kind: 'denied' };

/**
 * Codes with a specific message. Anything absent (INTERNAL_ERROR,
 * CONFIGURATION_ERROR, NOT_IMPLEMENTED, domain codes no tool expects) falls
 * back to {@link TOOL_UNEXPECTED_ERROR_MESSAGE} and is flagged `unexpected`.
 * VALIDATION_ERROR is handled apart because it carries field details.
 */
const CODE_MAPPINGS: Readonly<Partial<Record<ToolErrorCode, CodeMapping>>> = {
    [ServiceErrorCode.NOT_FOUND]: NOT_FOUND_MAPPING,
    [ServiceErrorCode.GONE]: NOT_FOUND_MAPPING,
    [ServiceErrorCode.UNAUTHORIZED]: {
        message: 'Tu conexión con Hospeda venció o fue revocada. Volvé a conectar tu cuenta.',
        kind: 'denied'
    },
    [ServiceErrorCode.FORBIDDEN]: {
        message: 'Tu cuenta no tiene permiso para hacer esta acción.',
        kind: 'denied'
    },
    [ServiceErrorCode.EMAIL_NOT_VERIFIED]: {
        message:
            'Tenés que verificar tu email en Hospeda antes de hacer esta acción. Revisá tu casilla o pedí un nuevo email desde tu panel.',
        kind: 'denied'
    },
    [ServiceErrorCode.ENTITLEMENT_REQUIRED]: {
        message: 'Tu plan de Hospeda no incluye esta acción.',
        kind: 'denied'
    },
    [ServiceErrorCode.LIMIT_REACHED]: {
        message: 'Llegaste al límite de tu plan para esta acción.',
        kind: 'denied'
    },
    [ServiceErrorCode.SANDBOX_ACCOUNT_READ_ONLY]: {
        message: TOOL_SANDBOX_ACCOUNT_MESSAGE,
        kind: 'denied'
    },
    [ServiceErrorCode.QUOTA_EXCEEDED]: RATE_LIMIT_MAPPING,
    RATE_LIMIT_EXCEEDED: RATE_LIMIT_MAPPING,
    // HOS-2247: the human answered the client's confirmation form. Nothing was written.
    USER_DECLINED: {
        message:
            'El usuario no confirmó la acción en el formulario de su aplicación. No se hizo ningún cambio.',
        kind: 'denied'
    },
    USER_CANCELLED: {
        message:
            'La confirmación se cerró sin respuesta. No se hizo ningún cambio. Si el usuario todavía quiere hacerlo, volvé a llamar a la herramienta.',
        kind: 'denied'
    },
    [ServiceErrorCode.ALREADY_EXISTS]: {
        message: 'Eso ya existe en Hospeda; no hizo falta crearlo de nuevo.',
        kind: 'error'
    },
    [ServiceErrorCode.SERVICE_UNAVAILABLE]: UNAVAILABLE_MAPPING,
    [ServiceErrorCode.PROVIDER_ERROR]: UNAVAILABLE_MAPPING,
    [ServiceErrorCode.PROVIDER_RATE_LIMITED]: UNAVAILABLE_MAPPING,
    [ServiceErrorCode.PROVIDER_TIMEOUT]: UNAVAILABLE_MAPPING
};

/** Codes treated as invalid input. */
const VALIDATION_CODES: ReadonlySet<ToolErrorCode> = new Set<ToolErrorCode>([
    ServiceErrorCode.VALIDATION_ERROR,
    ServiceErrorCode.INVALID_PAGINATION_PARAMS
]);

/** Upper bound of field details listed, so a huge payload stays readable. */
const MAX_FIELD_DETAILS = 10;

/** One field-level problem. */
interface FieldDetail {
    readonly field: string;
    readonly message: string;
}

/** Narrows to a plain object. */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Message shown for an i18n key that has no translation (never the raw key). */
const UNTRANSLATED_MESSAGE = 'valor inválido';

/** Matches the `zodError.*` / `validationError.*` keys schemas emit as messages. */
const VALIDATION_KEY_PATTERN = /^(zodError|validationError)\.[\w.]+$/;

/**
 * Spanish `t` over the `@repo/i18n` catalogue. The MCP surface always answers
 * in Spanish (see `SPANISH_PARSE_PARAMS`), so there is no locale to select.
 * An absent key is echoed back, which `resolveValidationMessage` detects.
 */
function translateEs(key: string, params?: Record<string, unknown>): string {
    const text = trans.es?.[key];
    if (typeof text !== 'string' || text.length === 0) {
        return key;
    }
    return params === undefined
        ? text
        : text.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name: string) =>
              name in params ? String(params[name]) : match
          );
}

/**
 * Resolves a validator message to Spanish with the same resolver the web form
 * uses (`resolveValidationMessage`). A message that is not a validation key
 * passes through unchanged; a key with no translation, or one whose
 * placeholders could not be filled, becomes {@link UNTRANSLATED_MESSAGE}.
 */
function localizeMessage({
    message,
    params
}: {
    readonly message: string;
    readonly params?: Record<string, unknown>;
}): string {
    if (!VALIDATION_KEY_PATTERN.test(message)) {
        return message;
    }
    const resolved = resolveValidationMessage({ key: message, t: translateEs, params });
    return resolved === message || resolved.includes('{{') ? UNTRANSLATED_MESSAGE : resolved;
}

/** Interpolation params a Zod issue can supply to a message. */
function issueParams(issue: Readonly<Record<string, unknown>>): Record<string, unknown> {
    const params: Record<string, unknown> = isRecord(issue.params) ? { ...issue.params } : {};
    if (issue.minimum !== undefined) params.min = issue.minimum;
    if (issue.maximum !== undefined) params.max = issue.maximum;
    return params;
}

/**
 * The `params` a re-added `custom` issue must carry so the original issue's
 * `min`/`max` still fill the message placeholders (`addIssue({ code: 'custom' })`
 * drops `minimum`/`maximum`). Spread it into the re-added issue.
 *
 * @param args - The issue being re-added
 * @returns `{ params }` when it has bounds, otherwise an empty object
 */
export function carryIssueParams({ issue }: { readonly issue: object }): {
    readonly params?: Record<string, unknown>;
} {
    const params = issueParams(issue as Readonly<Record<string, unknown>>);
    return Object.keys(params).length > 0 ? { params } : {};
}

/** Reads `[{ path, message }]` (Zod issues). */
function readIssueList(details: unknown): FieldDetail[] {
    if (!Array.isArray(details)) {
        return [];
    }
    return details.flatMap((issue): FieldDetail[] => {
        if (!isRecord(issue) || typeof issue.message !== 'string') {
            return [];
        }
        const path = Array.isArray(issue.path) ? issue.path.map(String).join('.') : '';
        return [
            {
                field: path,
                message: localizeMessage({ message: issue.message, params: issueParams(issue) })
            }
        ];
    });
}

/** Reads `{ fieldErrors: { field: [messages] } }` (Zod `flatten()`). */
function readFlattened(details: Readonly<Record<string, unknown>>): FieldDetail[] {
    const { fieldErrors } = details;
    if (!isRecord(fieldErrors)) {
        return [];
    }
    return Object.entries(fieldErrors).flatMap(([field, messages]): FieldDetail[] =>
        Array.isArray(messages)
            ? messages
                  .filter((m): m is string => typeof m === 'string')
                  .map((message) => ({ field, message: localizeMessage({ message }) }))
            : []
    );
}

/**
 * Extracts field-level problems from a validation error's `details`. Accepts
 * the shapes service-core and Zod produce: an issue list, a `flatten()`
 * result, `{ issues }`, or `{ field, message? }`. Unknown shapes yield none.
 */
function extractFieldDetails(details: unknown): FieldDetail[] {
    const seen = new Set<string>();
    return extractRawFieldDetails(details).filter(({ field, message }) => {
        const id = `${field}\u0000${message}`;
        if (seen.has(id)) {
            return false;
        }
        seen.add(id);
        return true;
    });
}

/** Reads the field problems of every supported `details` shape, duplicates included. */
function extractRawFieldDetails(details: unknown): FieldDetail[] {
    if (Array.isArray(details)) {
        return readIssueList(details);
    }
    if (!isRecord(details)) {
        return [];
    }
    if (Array.isArray(details.issues)) {
        return readIssueList(details.issues);
    }
    const flattened = readFlattened(details);
    if (flattened.length > 0) {
        return flattened;
    }
    if (typeof details.field === 'string') {
        const message =
            typeof details.message === 'string'
                ? localizeMessage({ message: details.message })
                : UNTRANSLATED_MESSAGE;
        return [{ field: details.field, message }];
    }
    return [];
}

/**
 * Builds the validation message: the base sentence plus up to
 * {@link MAX_FIELD_DETAILS} `campo «x»: problema` entries.
 *
 * @param args - Validation `details`
 * @returns The Spanish message
 */
export function formatValidationMessage({ details }: { readonly details: unknown }): string {
    const fields = extractFieldDetails(details).slice(0, MAX_FIELD_DETAILS);
    if (fields.length === 0) {
        return `${TOOL_VALIDATION_MESSAGE}.`;
    }
    const parts = fields.map(({ field, message }) => {
        const text = message.replace(/[.\s]+$/u, '');
        return field ? `campo «${field}»: ${text}` : text;
    });
    const joined = parts.join('; ');
    // Messages already end with their own terminator, so only add the final period when absent.
    return `${TOOL_VALIDATION_MESSAGE}: ${/[?!]$/u.test(joined) ? joined : `${joined}.`}`;
}

/** Arguments for {@link toToolFailure}. RO-RO. */
export interface ToToolFailureArgs {
    /** The error a handler returned or threw. */
    readonly error: ToolErrorPayload;
    /** The tool's per-reason Spanish messages. */
    readonly reasonMessages?: Readonly<Record<string, string>>;
}

/**
 * Maps a tool error to the failure shown to the user.
 *
 * Precedence: a matching `reasonMessages` entry, then validation (with field
 * details), then the code's mapping, then the generic unexpected message.
 * The payload's `helpTopicId` is kept; the portal `action` is never copied from
 * the payload: only the executor builds it, from a destination (`refusal-action.ts`).
 *
 * @param args - The error and the tool's reason messages
 * @returns The user-facing failure
 *
 * @example
 * ```typescript
 * toToolFailure({ error: { code: ServiceErrorCode.NOT_FOUND, message: 'Accommodation 42 not found' } });
 * // { kind: 'denied', code: 'NOT_FOUND', message: TOOL_NOT_FOUND_MESSAGE, ... }
 * ```
 */
export function toToolFailure({ error, reasonMessages }: ToToolFailureArgs): ToolFailure {
    const isValidation = VALIDATION_CODES.has(error.code);
    const mapping = CODE_MAPPINGS[error.code];
    const base = {
        code: error.code,
        requiresReauthentication: error.code === ServiceErrorCode.UNAUTHORIZED,
        ...(error.helpTopicId === undefined ? {} : { helpTopicId: error.helpTopicId })
    };

    const reasonMessage =
        error.reason !== undefined && reasonMessages !== undefined
            ? reasonMessages[error.reason]
            : undefined;
    if (reasonMessage !== undefined) {
        return {
            ...base,
            kind: error.kind ?? mapping?.kind ?? (isValidation ? 'error' : 'denied'),
            message: reasonMessage,
            unexpected: false,
            ...(error.kind === undefined || error.reason === undefined
                ? {}
                : { auditCode: error.reason })
        };
    }

    if (isValidation) {
        return {
            ...base,
            kind: 'error',
            message: formatValidationMessage({ details: error.details }),
            unexpected: false
        };
    }

    if (mapping) {
        return { ...base, kind: mapping.kind, message: mapping.message, unexpected: false };
    }

    return { ...base, kind: 'error', message: TOOL_UNEXPECTED_ERROR_MESSAGE, unexpected: true };
}

/**
 * The failure for a throw that is not a `ServiceError` (a bug, a driver
 * error). Generic by design.
 *
 * @returns The user-facing failure
 */
export function unexpectedToolFailure(): ToolFailure {
    return {
        kind: 'error',
        code: 'UNEXPECTED',
        message: TOOL_UNEXPECTED_ERROR_MESSAGE,
        requiresReauthentication: false,
        unexpected: true
    };
}
