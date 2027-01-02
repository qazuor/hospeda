/**
 * Error Handling System
 *
 * Provides comprehensive error handling utilities including:
 * - ApiError class for typed API errors
 * - Type guards for error detection
 * - Error reporting (console in dev, Sentry in prod)
 * - Toast notifications for user feedback
 *
 * @example
 * ```typescript
 * import {
 *   ApiError,
 *   isApiError,
 *   isNetworkError,
 *   reportError,
 *   showErrorToast
 * } from '@/lib/errors';
 *
 * try {
 *   const result = await fetchApi({ path: '/api/accommodations' });
 * } catch (error) {
 *   if (isApiError(error)) {
 *     if (error.isNotFoundError()) {
 *       // Handle 404
 *     } else if (error.isValidationError()) {
 *       // Handle validation errors
 *       const fieldErrors = error.getValidationErrors();
 *     }
 *   }
 *
 *   // Show user feedback
 *   showErrorToast({ error, action: 'loading accommodations' });
 * }
 * ```
 */

// Error of an answer that does not have the declared shape (HOS-4318)
export {
    ApiContractError,
    type ApiContractErrorReason,
    type ApiContractIssue,
    isApiContractError
} from './api-contract-error';
// ApiError class and type guards
export {
    ApiError,
    type ApiErrorCode,
    type ApiErrorConfig,
    createApiError,
    isAbortError,
    isApiError,
    isNetworkError,
    isTimeoutError
} from './api-error';
// Field errors of a save refused before reaching the API (HOS-3904)
export { readClientFieldErrors } from './client-field-errors';
// Message of an answer that could not be read
export { contractErrorMessage } from './contract-error-message';
// Text a screen shows for a failure (HOS-4596)
export { describeError } from './describe-error';
// Error reporter
export {
    type ErrorReportInput,
    type ErrorSeverity,
    reportApiError,
    reportComponentError,
    reportError,
    reportNetworkError
} from './error-reporter';
// API validation error parser (GAP-032)
export {
    type ApiValidationDetail,
    ApiValidationDetailSchema,
    type ApiValidationError,
    ApiValidationErrorBodySchema,
    ApiValidationErrorSchema,
    ApiValidationSummarySchema,
    type ParseApiValidationErrorsInput,
    parseApiValidationErrors
} from './parse-api-validation-errors';
// Status, code, reason and details of a refusal (HOS-4154)
export { type ApiRefusal, readApiRefusal } from './read-api-refusal';
// Toast utilities
export {
    getFriendlyErrorInfo,
    type ShowErrorToastInput,
    setToastFunction,
    showErrorToast,
    showInfoToast,
    showSuccessToast
} from './toast-error';
// Admin-side adapter for translateApiError (SPEC-183)
export {
    type TranslateAdminApiErrorInput,
    translateAdminApiError,
    translateRefusalReason
} from './translate-api-error';
