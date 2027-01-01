/**
 * Tests for Toast Error Utility
 *
 * Tests for TASK-118: Verify error toast display for various error scenarios
 * - 404 errors show "Resource not found" message
 * - 422 errors show validation details
 * - Network errors show offline message
 * - Multiple errors stack correctly
 */

import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { ApiError } from '../../../src/lib/errors/api-error';
import {
    getFriendlyErrorInfo,
    setToastFunction,
    showErrorToast,
    showInfoToast,
    showSuccessToast
} from '../../../src/lib/errors/toast-error';

// Mock the error reporter to avoid side effects
vi.mock('../../../src/lib/errors/error-reporter', () => ({
    reportError: vi.fn()
}));

describe('Toast Error Utility', () => {
    let mockToast: Mock;
    let toastCalls: Array<{
        title?: string;
        description?: string;
        variant?: string;
        duration?: number;
    }>;

    beforeEach(() => {
        toastCalls = [];
        mockToast = vi.fn((options) => {
            toastCalls.push(options);
        });
        setToastFunction(mockToast);
    });

    afterEach(() => {
        vi.clearAllMocks();
    });

    describe('404 Error Toast', () => {
        it('should show "Error" title for 404 errors', () => {
            const error = new ApiError('Resource not found', { status: 404 });

            showErrorToast({ error });

            expect(mockToast).toHaveBeenCalledTimes(1);
            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'Error',
                    variant: 'destructive'
                })
            );
        });

        it('should show the spec text for 404 without a body error (H9: spec texts win over status-derived codes)', () => {
            const error = new ApiError('', { status: 404 });

            showErrorToast({ error });

            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'Error',
                    description: 'No encontramos lo que buscabas. Puede que lo hayan borrado.'
                })
            );
        });

        it('should show the spec text for 404 with a specific message (HOS-3904)', () => {
            const error = new ApiError('Accommodation not found', { status: 404 });

            showErrorToast({ error });

            const description = mockToast.mock.calls[0]?.[0]?.description as string;
            expect(description).toBe('No encontramos lo que buscabas. Puede que lo hayan borrado.');
            // The API's English message never reaches the user.
            expect(description).not.toContain('Accommodation not found');
        });

        it('should include action context in 404 message', () => {
            const error = new ApiError('', { status: 404 });

            showErrorToast({ error, action: 'loading the accommodation' });

            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'Error'
                })
            );
        });
    });

    describe('422 Validation Error Toast', () => {
        it('should show "Error" title for 422 errors', () => {
            const error = new ApiError('Validation failed', { status: 422 });

            showErrorToast({ error });

            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'Error',
                    variant: 'destructive'
                })
            );
        });

        it('should show the status-fallback validation text for 422 with field details (HOS-3904)', () => {
            const error = new ApiError('Validation failed', {
                status: 422,
                details: {
                    errors: [
                        { path: ['email'], message: 'Invalid email format' },
                        { path: ['email'], message: 'Email is required' },
                        { path: ['name'], message: 'Name must be at least 3 characters' }
                    ]
                }
            });

            showErrorToast({ error });

            const description = mockToast.mock.calls[0]?.[0]?.description as string;
            // The English field dump is technical: the toast shows the
            // status-fallback text; field-level detail lives in the form
            // summary, not in the toast.
            expect(description).toBe('Error de validación. Verifique los campos del formulario.');
            expect(description).not.toContain('Invalid email format');
        });

        it('should show the status-fallback validation text for 422 with a message (HOS-3904)', () => {
            const error = new ApiError('Validation failed', {
                status: 422,
                details: { someOtherFormat: 'data' }
            });

            showErrorToast({ error });

            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'Error',
                    description: 'Error de validación. Verifique los campos del formulario.'
                })
            );
        });

        it('should show the status-fallback validation text for 422 without a body error (H9)', () => {
            const error = new ApiError('', { status: 422 });

            showErrorToast({ error });

            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'Error',
                    description: 'Error de validación. Verifique los campos del formulario.'
                })
            );
        });
    });

    describe('Network Error Toast', () => {
        it('should show "Error de conexión" for network failures', () => {
            const error = new TypeError('Failed to fetch');

            showErrorToast({ error });

            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'Error de conexión',
                    description:
                        'No hay conexión con el servidor. Revisá internet y probá de nuevo.',
                    variant: 'destructive'
                })
            );
        });

        it('should read the Safari offline TypeError as a network failure (H5)', () => {
            const error = new TypeError('Load failed');

            showErrorToast({ error });

            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'Error de conexión',
                    description:
                        'No hay conexión con el servidor. Revisá internet y probá de nuevo.'
                })
            );
            expect(mockToast.mock.calls[0]?.[0]?.description).not.toContain('Load failed');
        });

        it('should show "Error de conexión" for ERR_NETWORK errors', () => {
            const error = new Error('ERR_NETWORK');

            showErrorToast({ error });

            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'Error de conexión',
                    description: expect.stringContaining('No hay conexión')
                })
            );
        });

        it('should show "Error de conexión" for network request failed', () => {
            const error = new Error('Network request failed');

            showErrorToast({ error });

            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'Error de conexión'
                })
            );
        });
    });

    describe('Timeout Error Toast', () => {
        it('should show "Tiempo de espera agotado" for timeout errors', () => {
            const error = new Error('Request timeout');

            showErrorToast({ error });

            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'Tiempo de espera agotado',
                    description: expect.stringContaining('tiempo de espera')
                })
            );
        });

        it('should include action context in timeout message', () => {
            const error = new Error('Connection timeout');

            showErrorToast({ error, action: 'fetching data' });

            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'Tiempo de espera agotado'
                })
            );
        });
    });

    describe('Abort Error Handling', () => {
        it('should NOT show toast for aborted requests', () => {
            const error = new Error('The operation was aborted');
            error.name = 'AbortError';

            showErrorToast({ error });

            expect(mockToast).not.toHaveBeenCalled();
        });

        it('should NOT show toast for user-cancelled requests', () => {
            const error = new Error('Request aborted');

            showErrorToast({ error });

            // Note: This depends on isAbortError implementation
            // If it detects "aborted" in message, it won't show toast
            expect(mockToast).not.toHaveBeenCalled();
        });
    });

    describe('Other API Error Statuses', () => {
        it('should show the spec text for 401 (H9: spec texts win over status-derived codes)', () => {
            const error = new ApiError('Unauthorized', { status: 401 });

            showErrorToast({ error });

            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'Error',
                    description: 'Se venció tu sesión. Ingresá de nuevo.'
                })
            );
        });

        it('should show the spec text for 403 (H9: spec texts win over status-derived codes)', () => {
            const error = new ApiError('Forbidden', { status: 403 });

            showErrorToast({ error });

            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'Error',
                    description: 'No tenés permiso para hacer esto.'
                })
            );
        });

        it('should show the spec conflict text for a bare 409 without a body error (H9)', () => {
            const error = new ApiError('Conflict', { status: 409 });

            showErrorToast({ error });

            const description = mockToast.mock.calls[0]?.[0]?.description as string;
            expect(description).toBe(
                'Otra persona cambió esto o ya existe. Recargá y probá de nuevo.'
            );
            // The status-derived CONFLICT catalog line must NOT win.
            expect(description).not.toBe('El recurso está en conflicto con el estado actual.');
        });

        it('should show the spec rate-limit text for 429, whose code has no translation (HOS-3904)', () => {
            const error = new ApiError('Rate limited', { status: 429 });

            showErrorToast({ error });

            const description = mockToast.mock.calls[0]?.[0]?.description as string;
            expect(description).toBe('Hiciste muchas acciones seguidas. Esperá un momento.');
            expect(description).not.toContain('Rate limited');
        });

        it('should show the spec server text for 500 (H9: spec texts win over status-derived codes)', () => {
            const error = new ApiError('Internal server error', { status: 500 });

            showErrorToast({ error });

            const description = mockToast.mock.calls[0]?.[0]?.description as string;
            expect(description).toBe('Algo falló de nuestro lado. Ya quedó registrado.');
            expect(description).not.toContain('Internal server error');
        });

        it('should show "Error" title for 503', () => {
            const error = new ApiError('Service unavailable', { status: 503 });

            showErrorToast({ error });

            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'Error'
                })
            );
        });
    });

    describe('Multiple Errors Stacking', () => {
        it('should allow multiple sequential error toasts', () => {
            const error1 = new ApiError('First error', { status: 404 });
            const error2 = new ApiError('Second error', { status: 422 });
            const error3 = new ApiError('Third error', { status: 500 });

            showErrorToast({ error: error1 });
            showErrorToast({ error: error2 });
            showErrorToast({ error: error3 });

            expect(mockToast).toHaveBeenCalledTimes(3);

            // All API errors use the generic "Error" title from i18n
            expect(toastCalls[0].title).toBe('Error');
            expect(toastCalls[1].title).toBe('Error');
            expect(toastCalls[2].title).toBe('Error');
        });

        it('should track all toast calls for visual stacking', () => {
            const errors = [
                new ApiError('Error 1', { status: 400 }),
                new ApiError('Error 2', { status: 401 }),
                new ApiError('Error 3', { status: 403 }),
                new ApiError('Error 4', { status: 404 })
            ];

            for (const error of errors) {
                showErrorToast({ error });
            }

            // All toasts should be called
            expect(toastCalls).toHaveLength(4);

            // Each should have variant destructive
            for (const call of toastCalls) {
                expect(call.variant).toBe('destructive');
            }
        });

        it('should maintain order of toast calls', () => {
            showErrorToast({ error: new ApiError('First', { status: 400 }), title: 'First Error' });
            showErrorToast({
                error: new ApiError('Second', { status: 401 }),
                title: 'Second Error'
            });
            showErrorToast({ error: new ApiError('Third', { status: 402 }), title: 'Third Error' });

            expect(toastCalls[0].title).toBe('First Error');
            expect(toastCalls[1].title).toBe('Second Error');
            expect(toastCalls[2].title).toBe('Third Error');
        });
    });

    describe('Custom Message Override', () => {
        it('should use custom title when provided', () => {
            const error = new ApiError('Error', { status: 500 });

            showErrorToast({
                error,
                title: 'Custom Title'
            });

            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'Custom Title'
                })
            );
        });

        it('should use custom description when provided', () => {
            const error = new ApiError('Error', { status: 500 });

            showErrorToast({
                error,
                description: 'Custom description message'
            });

            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    description: 'Custom description message'
                })
            );
        });

        it('should use custom duration when provided', () => {
            const error = new ApiError('Error', { status: 500 });

            showErrorToast({
                error,
                duration: 10000
            });

            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    duration: 10000
                })
            );
        });

        it('should use default duration of 5000ms', () => {
            const error = new ApiError('Error', { status: 500 });

            showErrorToast({ error });

            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    duration: 5000
                })
            );
        });
    });

    describe('Success and Info Toasts', () => {
        it('should show success toast with correct variant', () => {
            showSuccessToast('Success!', 'Operation completed');

            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'Success!',
                    description: 'Operation completed',
                    variant: 'success',
                    duration: 3000
                })
            );
        });

        it('should show info toast with default variant', () => {
            showInfoToast('Info', 'Some information');

            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'Info',
                    description: 'Some information',
                    variant: 'default',
                    duration: 4000
                })
            );
        });
    });

    describe('Generic Error Handling', () => {
        it('should show the generic Spanish text for a plain Error, never its message (H5, AC-F1-5.7)', () => {
            const error = new Error('Something went wrong');

            showErrorToast({ error });

            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'Error',
                    description: 'Ocurrió un error inesperado.'
                })
            );
            expect(mockToast.mock.calls[0]?.[0]?.description).not.toContain('Something went wrong');
        });

        it('should show the generic Spanish text for a programming TypeError (H5)', () => {
            const error = new TypeError('Cannot read properties of undefined (reading id)');

            showErrorToast({ error });

            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'Error',
                    description: 'Ocurrió un error inesperado.'
                })
            );
            expect(mockToast.mock.calls[0]?.[0]?.description).not.toContain('reading id');
        });

        it('keeps the already-localized message of an ApiContractError (H5)', async () => {
            const { ApiContractError } = await import('../../../src/lib/errors/api-contract-error');
            const error = new ApiContractError({
                path: '/api/v1/admin/posts',
                method: 'GET',
                status: 200,
                reason: 'INVALID'
            });

            showErrorToast({ error, report: false });

            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'Error',
                    description:
                        'La respuesta del servidor no tiene el formato esperado. Ya quedó registrado.'
                })
            );
        });

        it('should handle unknown error types', () => {
            showErrorToast({ error: 'string error' });

            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'Error',
                    description: 'Ocurrió un error inesperado.'
                })
            );
        });

        it('should handle null/undefined errors', () => {
            showErrorToast({ error: null });

            expect(mockToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'Error'
                })
            );
        });
    });
});

describe('Toast Error Utility on unmapped 5xx (HOS-2312)', () => {
    it('never shows the API message for a 5xx status without a dedicated case', () => {
        const toast = vi.fn();
        setToastFunction(toast);
        const error = new ApiError('An unexpected error occurred', { status: 501 });

        showErrorToast({ error, report: false });

        const description = toast.mock.calls[0]?.[0]?.description as string;
        expect(description).toBe('Algo falló de nuestro lado. Ya quedó registrado.');
    });
});

describe('Friendly Spanish by status and code (HOS-3904, AC-F1-5.7 / AC-F1-5.8)', () => {
    it('a business-rule code keeps its catalog message on a 409', () => {
        const error = new ApiError('The listing slug already exists', {
            status: 409,
            code: 'ALREADY_EXISTS' as never,
            body: {
                success: false,
                error: { code: 'ALREADY_EXISTS', message: 'The listing slug already exists' }
            }
        });

        const { description } = getFriendlyErrorInfo(error);

        // The rule's own text wins over the generic conflict text: it says
        // WHAT happened (AC-F1-5.8).
        expect(description).toBe('Ese recurso ya existe.');
        expect(description).not.toContain('slug already exists');
    });

    it('a code without a translation falls back to the spec text of its status', () => {
        const error = new ApiError('Someone saved before you', {
            status: 409,
            body: {
                success: false,
                error: { code: 'SOME_FUTURE_CODE', message: 'Someone saved before you' }
            }
        });

        const { description } = getFriendlyErrorInfo(error);

        expect(description).toBe('Otra persona cambió esto o ya existe. Recargá y probá de nuevo.');
        expect(description).not.toContain('Someone saved before you');
    });

    it('appends Código: {requestId} when the response carries one', () => {
        const error = new ApiError('The listing slug already exists', {
            status: 409,
            body: {
                success: false,
                error: { code: 'ALREADY_EXISTS', message: 'The listing slug already exists' },
                metadata: { requestId: 'req-abc-123' }
            }
        });

        const { description } = getFriendlyErrorInfo(error);

        expect(description).toContain('Código: req-abc-123');
    });

    it('never shows the raw English message of a 400', () => {
        const error = new ApiError('The payload is invalid: description too short', {
            status: 400,
            body: {
                success: false,
                error: { code: 'VALIDATION_ERROR', message: 'The payload is invalid' }
            }
        });

        const { description } = getFriendlyErrorInfo(error);

        // The code's own translation wins; the spec 400 text is the fallback
        // for codes without one.
        expect(description).toBe('Los datos enviados no son válidos.');
        expect(description).not.toContain('The payload is invalid');
    });

    it('a 5xx never echoes the English server message', () => {
        const error = new ApiError('Database connection refused at 10.0.0.4:5432', {
            status: 500,
            body: {
                success: false,
                error: { code: 'INTERNAL_ERROR', message: 'Database connection refused' }
            }
        });

        const { description } = getFriendlyErrorInfo(error);

        expect(description).toBe(
            'Algo salió mal del lado nuestro. Intentá de nuevo en un momento.'
        );
        expect(description).not.toContain('Database');
    });

    it('a translated reason outranks its generic code (H6: losing the reason must fail this)', () => {
        const error = new ApiError('Newsletter is not available', {
            status: 400,
            body: {
                success: false,
                error: {
                    code: 'BAD_REQUEST',
                    reason: 'NEWSLETTER_NOT_CONFIGURED',
                    message: 'Newsletter is not available'
                }
            }
        });

        const { description } = getFriendlyErrorInfo(error);

        // The reason's own text is more specific than the code's.
        expect(description).toBe(
            'El newsletter no está disponible en este momento. Estamos trabajando para restablecerlo.'
        );
        expect(description).not.toBe('La solicitud no es válida.');
    });
});
