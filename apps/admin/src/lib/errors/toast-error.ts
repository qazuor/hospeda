/**
 * Toast Error Utility - User-friendly error display
 *
 * Provides consistent error toasts across the application with
 * appropriate messages based on error type.
 *
 * @example
 * ```typescript
 * import { showErrorToast } from '@/lib/errors';
 *
 * try {
 *   await saveAccommodation(data);
 * } catch (error) {
 *   showErrorToast({ error, action: 'save' });
 * }
 * ```
 */

import { type ApiErrorShape, defaultLocale, type TranslationKey, trans } from '@repo/i18n';
import { adminLogger } from '@/utils/logger';
import { isApiContractError } from './api-contract-error';
import {
    type ApiError,
    isAbortError,
    isApiError,
    isNetworkError,
    isTimeoutError
} from './api-error';
import { contractErrorMessage } from './contract-error-message';
import { reportError } from './error-reporter';
import { translateAdminApiError } from './translate-api-error';

/**
 * Get a translation string from admin-common namespace.
 * Used in non-React contexts where hooks are not available.
 */
function tt(key: string, params?: Record<string, unknown>): string {
    const fullKey = `admin-common.toastErrors.${key}`;
    const value = trans[defaultLocale]?.[fullKey] ?? `[MISSING: ${fullKey}]`;
    if (!params) return value;
    return value.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name: string) =>
        name in params ? String(params[name]) : match
    );
}

/**
 * Non-React `t` for the API error translation chain: reads the admin catalog
 * directly and reports absent keys with the canonical missing marker, which
 * `translateAdminApiError` substitutes with the caller fallback. Interpolates
 * `{{param}}` placeholders the way the admin `t` does.
 */
function catalogT(key: TranslationKey, params?: Record<string, unknown>): string {
    const value = trans[defaultLocale]?.[key];
    if (typeof value !== 'string' || value.length === 0) return `[MISSING: ${key}]`;
    if (!params) return value;
    return value.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name: string) =>
        name in params ? String(params[name]) : match
    );
}

/** The spec's text for a status, or `undefined` for a status with none of its own. */
export function statusText(status: number): string | undefined {
    if (status === 401) return tt('status.sessionExpired');
    if (status === 403) return tt('status.forbidden');
    if (status === 404) return tt('status.notFound');
    if (status === 409) return tt('status.conflict');
    if (status === 413) return tt('status.tooLarge');
    if (status === 429) return tt('status.rateLimit');
    if (status >= 500) return tt('status.server');
    if (status === 422) return tt('api.validation');
    if (status === 400) return tt('api.badRequest');
    return undefined;
}

/**
 * The per-status text, used when neither the business `reason` nor the
 * `code` has a catalog translation. Never the API's English message.
 */
function statusFallbackText(status: number): string {
    return statusText(status) ?? tt('generic.description');
}

/** The `requestId` of the failed response, for the «Código:» footer. */
function readRequestId(body: unknown): string | undefined {
    const requestId = (body as { metadata?: { requestId?: unknown } } | null | undefined)?.metadata
        ?.requestId;
    return typeof requestId === 'string' && requestId.length > 0 ? requestId : undefined;
}

/**
 * Toast notification function type (provided by ToastProvider)
 */
type ToastFn = (options: {
    title?: string;
    description?: string;
    variant?: 'default' | 'destructive' | 'success';
    duration?: number;
}) => void;

/**
 * Global toast function reference (set by ToastProvider)
 */
let globalToast: ToastFn | null = null;

/**
 * Set the global toast function (called by ToastProvider)
 */
export function setToastFunction(toast: ToastFn): void {
    globalToast = toast;
}

/**
 * Configuration for showing an error toast
 */
export interface ShowErrorToastInput {
    /** The error to display */
    readonly error: unknown;
    /** Action that was being performed (for context) */
    readonly action?: string;
    /** Custom title override */
    readonly title?: string;
    /** Custom description override */
    readonly description?: string;
    /** Duration in milliseconds (default: 5000) */
    readonly duration?: number;
    /** Whether to report to error tracking (default: true) */
    readonly report?: boolean;
    /** Additional context for error reporting */
    readonly context?: Record<string, unknown>;
}

/**
 * Resolve any thrown value to a user-friendly `{ title, description }` pair,
 * translated to the active locale via `admin-common.toastErrors.*` keys.
 *
 * Used internally by `showErrorToast` and exported for inline error display
 * (e.g. error states inside a page Card instead of a toast).
 *
 * @param error - The thrown value (ApiError, Error, string, or unknown)
 * @param action - Optional action context (e.g. "saving the plan")
 */
export function getFriendlyErrorInfo(
    error: unknown,
    action?: string
): { title: string; description: string } {
    const actionContext = action ? ` while ${action}` : '';

    // Handle abort errors (user cancelled)
    if (isAbortError(error)) {
        return {
            title: tt('cancelled.title'),
            description: tt('cancelled.description')
        };
    }

    // Handle timeout errors
    if (isTimeoutError(error)) {
        return {
            title: tt('timeout.title'),
            description: tt('timeout.description')
        };
    }

    // Handle network errors
    if (isNetworkError(error)) {
        return {
            title: tt('connectionError.title'),
            description: tt('connectionError.description')
        };
    }

    // Handle API errors
    if (isApiError(error)) {
        return getApiErrorMessage(error, actionContext);
    }

    // Handle generic errors
    if (error instanceof Error) {
        // HOS-3904 H5: an error the panel itself builds already carries a
        // user-facing Spanish message (the contract resolver localizes through
        // the catalog) — keep it.
        if (isApiContractError(error)) {
            return {
                title: tt('generic.title'),
                description: contractErrorMessage({ error, t: catalogT })
            };
        }
        // HOS-3904 (AC-F1-5.7): any other thrown value is a programming or
        // browser failure — «Load failed», «Cannot read properties of
        // undefined» — and its message is technical. Never echo it raw.
        return {
            title: tt('generic.title'),
            description: tt('generic.description')
        };
    }

    // Unknown error type
    return {
        title: tt('generic.title'),
        description: tt('generic.description')
    };
}

/**
 * Get user-friendly message for API errors
 *
 * HOS-3904: the API's English `message` NEVER reaches the user. The chain is
 * the one `translateAdminApiError` already implements — business `reason`
 * first, then `code` (a translated business rule keeps its own text, e.g. the
 * 409 "already exists" refusal) — and falls back to the spec's per-status
 * text. The response's `requestId`, when present, is appended as a
 * `Código:` footer so support can trace the failure.
 */
function getApiErrorMessage(
    error: ApiError,
    _actionContext: string
): { title: string; description: string } {
    const requestId = readRequestId(error.body);
    const withFooter = (text: string) => ({
        title: tt('generic.title'),
        description: requestId ? `${text}\n${tt('requestIdFooter', { requestId })}` : text
    });

    // Upstream returned an invalid response (e.g. frontend Zod parse failures
    // we surface as 502 to distinguish from real 5xx), or the service is
    // explicitly unavailable / not configured (503). Both carry user-facing
    // meaning the generic chain does not, so they resolve first.
    if (error.status === 502) return withFooter(tt('api.invalidResponse'));
    if (error.status === 503) return withFooter(tt('api.serviceUnavailable'));

    const bodyError = (error.body as { error?: ApiErrorShape } | null | undefined)?.error;

    // HOS-3904 H9: without a body `error` object, the only `code` available is
    // the one mapped from the HTTP status. Letting it through the chain lets
    // the catalog line outrank the spec's per-status wording (a bare 409 read
    // «El recurso está en conflicto…» instead of «Otra persona cambió esto o
    // ya existe…»). The spec text wins for these code-less answers.
    if (!bodyError) {
        return withFooter(statusFallbackText(error.status));
    }

    const translated = translateAdminApiError({
        error: {
            code: bodyError.code ?? undefined,
            reason: bodyError.reason ?? undefined,
            status: error.status,
            details: bodyError.details ?? error.details ?? undefined,
            message: null
        },
        t: catalogT,
        fallback: statusFallbackText(error.status)
    });

    return withFooter(translated);
}

/**
 * Show an error toast notification
 *
 * Displays a user-friendly error message and optionally reports
 * the error to the error tracking system.
 *
 * @example
 * ```typescript
 * // Basic usage
 * showErrorToast({ error });
 *
 * // With action context
 * showErrorToast({
 *   error,
 *   action: 'saving the accommodation'
 * });
 *
 * // With custom message
 * showErrorToast({
 *   error,
 *   title: 'Upload Failed',
 *   description: 'The image could not be uploaded.'
 * });
 *
 * // Without reporting
 * showErrorToast({
 *   error,
 *   report: false
 * });
 * ```
 */
export function showErrorToast(input: ShowErrorToastInput): void {
    const {
        error,
        action,
        title: customTitle,
        description: customDescription,
        duration = 5000,
        report = true,
        context
    } = input;

    // Don't show toast for aborted requests
    if (isAbortError(error)) {
        return;
    }

    // Get appropriate message
    const { title, description } = getFriendlyErrorInfo(error, action);

    // Show toast
    if (globalToast) {
        globalToast({
            title: customTitle || title,
            description: customDescription || description,
            variant: 'destructive',
            duration
        });
    } else {
        // Fallback to logger if toast not available
        adminLogger.error(
            `Toast Error - ${customTitle || title}: ${customDescription || description}`
        );
    }

    // Report error
    if (report) {
        reportError({
            error,
            context: {
                ...context,
                action,
                toastShown: true
            },
            source: 'Toast'
        });
    }
}

/**
 * Show a success toast (for completeness)
 */
export function showSuccessToast(title: string, description?: string, duration = 3000): void {
    if (globalToast) {
        globalToast({
            title,
            description,
            variant: 'success',
            duration
        });
    }
}

/**
 * Show an info toast
 */
export function showInfoToast(title: string, description?: string, duration = 4000): void {
    if (globalToast) {
        globalToast({
            title,
            description,
            variant: 'default',
            duration
        });
    }
}
