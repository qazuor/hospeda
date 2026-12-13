/**
 * @file ImportFromUrl.test.tsx
 * @description Component tests for the ImportFromUrl host island (SPEC-222 T-023):
 * the submit button is gated on the legal checkbox (AC-1.1) and a valid submit
 * calls the import endpoint with the validated request body.
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRICING_PAGE_PATH_BY_AUDIENCE } from '@/lib/pricing-plans';

const { mockImportFromUrl, mockGetAccess, mockGetStatus, mockUseImportStatus } = vi.hoisted(() => ({
    mockImportFromUrl: vi.fn(),
    mockGetAccess: vi.fn(),
    mockGetStatus: vi.fn(),
    mockUseImportStatus: vi.fn()
}));

// HOS-775: a key with no fallback resolves to a DISTINGUISHABLE stand-in, not to
// the key itself. The real `t` echoes the raw key in a production build, and
// `isMissingTranslation` (correctly) reads that echo as "key absent" — so a mock
// that echoed the key made every lookup here look missing and collapsed the
// reason rail into the code-level fallback. The `copy:` prefix keeps these tests
// able to observe WHICH key won the chain while still modelling a key that
// resolves. The real strings are covered by the catalog test below.
vi.mock('@/lib/i18n', () => ({
    createTranslations: (_locale: string) => ({
        t: (key: string, fallback?: string) => fallback ?? `copy:${key}`
    })
}));

vi.mock('@/lib/api/endpoints-protected', () => ({
    accommodationsImportApi: {
        importFromUrl: (...args: unknown[]) => mockImportFromUrl(...args),
        getAccess: (...args: unknown[]) => mockGetAccess(...args),
        getStatus: (...args: unknown[]) => mockGetStatus(...args)
    },
    // Mirrors the real structural guard: only the async `202` shape has `runId`.
    isAsyncImportStart: (data: unknown) =>
        typeof data === 'object' && data !== null && 'runId' in data
}));

// HOS-50 T-013: the polling hook is exercised in its own test suite
// (use-import-status.test.ts) — here it's mocked so ImportFromUrl's tests
// stay focused on the wiring (dispatch to polling mode, settle handling).
vi.mock('@/hooks/use-import-status', () => ({
    useImportStatus: (...args: unknown[]) => mockUseImportStatus(...args)
}));

import { ImportFromUrl } from '../../../src/components/host/ImportFromUrl.client';

async function renderAndWait(ui: ReactElement) {
    const result = render(ui);
    await screen.findByRole('button', { name: /Importar/i });
    return result;
}

/** Default no-op poll result — used by every test that doesn't reach the async branch. */
const IDLE_POLL_RESULT = {
    draft: null,
    failureCode: null,
    settled: false,
    isPolling: false,
    error: null
};

describe('ImportFromUrl', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetAccess.mockResolvedValue({
            ok: true,
            data: {
                aiEntitlementAllowed: true,
                isNewUser: true,
                hasEntitlement: false,
                remainingNewUserImports: 5
            }
        });
        mockUseImportStatus.mockReturnValue(IDLE_POLL_RESULT);
    });

    it('shows the importer when the server says a new user is allowed', async () => {
        await renderAndWait(<ImportFromUrl locale="es" />);
        expect(mockGetAccess).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        const button = screen.getByRole('button', { name: /Importar/i });
        fireEvent.click(screen.getByRole('checkbox', { name: /Confirmo/i }));
        expect(button).toBeEnabled();
    });

    it('keeps the importer non-actionable while the server access decision is pending', () => {
        mockGetAccess.mockReturnValue(new Promise(() => {}));
        render(<ImportFromUrl locale="es" />);
        expect(screen.getByRole('status')).toHaveTextContent('Verificando disponibilidad');
        expect(screen.queryByLabelText('URL del alojamiento')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Importar/i })).not.toBeInTheDocument();
    });

    it('shows the importer with no banner when the access precheck cannot be read', async () => {
        mockGetAccess.mockRejectedValueOnce(new Error('network'));
        await renderAndWait(<ImportFromUrl locale="es" />);
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.getByLabelText('URL del alojamiento')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('checkbox', { name: /Confirmo/i }));
        expect(screen.getByRole('button', { name: /Importar/i })).toBeEnabled();
    });

    it('shows the importer with no banner when the access endpoint answers not-ok', async () => {
        mockGetAccess.mockResolvedValueOnce({ ok: false });
        await renderAndWait(<ImportFromUrl locale="es" />);
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.getByLabelText('URL del alojamiento')).toBeInTheDocument();
    });

    it('shows dedicated copy when a new user has reached the 24-hour cap', async () => {
        mockGetAccess.mockResolvedValueOnce({
            ok: true,
            data: {
                aiEntitlementAllowed: false,
                isNewUser: true,
                hasEntitlement: false,
                remainingNewUserImports: 0,
                reason: 'new_user_cap'
            }
        });
        await renderAndWait(<ImportFromUrl locale="es" />);
        expect(await screen.findByRole('alert')).toHaveTextContent('últimas 24 horas');
        // The server still serves the structured import to a capped user.
        expect(screen.getByLabelText('URL del alojamiento')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('checkbox', { name: /Confirmo/i }));
        expect(screen.getByRole('button', { name: /Importar/i })).toBeEnabled();
        expect(screen.queryByRole('link', { name: /Ver planes/i })).not.toBeInTheDocument();
    });

    it('shows the plan message when the server denies a returning user', async () => {
        mockGetAccess.mockResolvedValueOnce({
            ok: true,
            data: {
                aiEntitlementAllowed: false,
                isNewUser: false,
                hasEntitlement: false,
                remainingNewUserImports: null,
                reason: 'entitlement'
            }
        });
        await renderAndWait(<ImportFromUrl locale="es" />);
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'Tu plan no incluye la extracción de datos con IA para importar desde una URL.'
        );
        expect(screen.getByLabelText('URL del alojamiento')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: /Ver planes/i })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('checkbox', { name: /Confirmo/i }));
        expect(screen.getByRole('button', { name: /Importar/i })).toBeEnabled();
    });

    it('keeps the Importar button disabled until the legal checkbox is ticked', async () => {
        // Arrange
        await renderAndWait(<ImportFromUrl locale="es" />);
        const button = screen.getByRole('button', { name: /Importar/i });

        // Assert (initial)
        expect(button).toBeDisabled();

        // Act
        fireEvent.click(screen.getByRole('checkbox', { name: /Confirmo/i }));

        // Assert
        expect(button).not.toBeDisabled();
    });

    it('calls the import endpoint with the validated body on a valid submit', async () => {
        // Arrange
        mockImportFromUrl.mockResolvedValueOnce({
            ok: true,
            data: { draft: {}, source: 'generic', methodsUsed: [], partial: true }
        });
        const onImported = vi.fn();
        await renderAndWait(
            <ImportFromUrl
                locale="es"
                onImported={onImported}
            />
        );

        // Act
        fireEvent.click(screen.getByRole('checkbox', { name: /Confirmo/i }));
        fireEvent.change(screen.getByRole('textbox', { name: /URL/i }), {
            target: { value: 'https://www.airbnb.com.ar/rooms/123' }
        });
        fireEvent.click(screen.getByRole('button', { name: /Importar/i }));

        // Assert
        await waitFor(() => {
            expect(mockImportFromUrl).toHaveBeenCalledWith({
                url: 'https://www.airbnb.com.ar/rooms/123',
                locale: 'es',
                legalConfirmed: true
            });
        });
        await waitFor(() => {
            expect(onImported).toHaveBeenCalledTimes(1);
        });
    });

    it('shows an error and does not call the endpoint when the URL is empty', async () => {
        // Arrange
        await renderAndWait(<ImportFromUrl locale="es" />);

        // Act: tick legal, leave URL empty, submit.
        fireEvent.click(screen.getByRole('checkbox', { name: /Confirmo/i }));
        fireEvent.click(screen.getByRole('button', { name: /Importar/i }));

        // Assert
        expect(await screen.findByRole('alert')).toBeInTheDocument();
        expect(mockImportFromUrl).not.toHaveBeenCalled();
    });

    it('surfaces a server notice from the response message', async () => {
        // Arrange
        mockImportFromUrl.mockResolvedValueOnce({
            ok: true,
            data: {
                draft: {},
                source: 'generic',
                methodsUsed: [],
                partial: true,
                message: 'La extracción asistida por IA no está incluida en tu plan.'
            }
        });
        await renderAndWait(<ImportFromUrl locale="es" />);

        // Act
        fireEvent.click(screen.getByRole('checkbox', { name: /Confirmo/i }));
        fireEvent.change(screen.getByRole('textbox', { name: /URL/i }), {
            target: { value: 'https://example.com/listing/1' }
        });
        fireEvent.click(screen.getByRole('button', { name: /Importar/i }));

        // Assert
        expect(await screen.findByRole('status')).toHaveTextContent(/no está incluida en tu plan/i);
    });

    it('toggles the URL-acquisition help panel (US-7)', async () => {
        // Arrange
        await renderAndWait(<ImportFromUrl locale="es" />);
        expect(screen.queryByText(/Cómo copiar la URL/i)).not.toBeInTheDocument();

        // Act: open the help panel.
        fireEvent.click(screen.getByRole('button', { name: /Cómo obtengo la URL/i }));

        // Assert: title + the four platforms are listed.
        expect(screen.getByText(/Cómo copiar la URL/i)).toBeInTheDocument();
        expect(screen.getByText('airbnb')).toBeInTheDocument();
        expect(screen.getByText('booking')).toBeInTheDocument();
        expect(screen.getByText('mercadolibre')).toBeInTheDocument();
        expect(screen.getByText('google')).toBeInTheDocument();
    });
});

describe('ImportFromUrl — failureCode branch (SPEC-258 C.1)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockUseImportStatus.mockReturnValue(IDLE_POLL_RESULT);
    });

    /** Helper: fill URL, tick legal, click submit, wait for mock to resolve. */
    async function submitWithFailureCode(failureCode: string) {
        mockImportFromUrl.mockResolvedValueOnce({
            ok: true,
            data: {
                draft: {},
                source: 'generic',
                methodsUsed: [],
                partial: false,
                failureCode
            }
        });
        const onImported = vi.fn();
        const onError = vi.fn();
        await renderAndWait(
            <ImportFromUrl
                locale="es"
                onImported={onImported}
                onError={onError}
            />
        );

        fireEvent.click(screen.getByRole('checkbox', { name: /Confirmo/i }));
        fireEvent.change(screen.getByRole('textbox', { name: /URL/i }), {
            target: { value: 'https://www.airbnb.com.ar/rooms/123' }
        });
        fireEvent.click(screen.getByRole('button', { name: /Importar/i }));

        // Wait for async submission to complete
        await waitFor(() => expect(mockImportFromUrl).toHaveBeenCalledTimes(1));

        return { onImported, onError };
    }

    it.each([
        ['invalid_url', 'invalid_url'],
        ['source_blocked', 'source_blocked'],
        ['credentials_missing', 'credentials_missing'],
        ['provider_error', 'provider_error'],
        ['timeout', 'timeout'],
        ['nothing_found', 'nothing_found']
    ])('renders an error alert (not a success notice) for failureCode "%s"', async (failureCode) => {
        // Arrange + Act
        const { onImported, onError } = await submitWithFailureCode(failureCode);

        // Assert: error alert is shown
        const alert = await screen.findByRole('alert');
        expect(alert).toBeInTheDocument();

        // Assert: onImported was NOT called
        expect(onImported).not.toHaveBeenCalled();

        // Assert: onError was called with the failureCode
        await waitFor(() => expect(onError).toHaveBeenCalledWith(failureCode));
    });

    it('reports a synchronous source:none response without a failure code as nothing found', async () => {
        mockImportFromUrl.mockResolvedValueOnce({
            ok: true,
            data: { draft: {}, source: 'none', methodsUsed: [], partial: true }
        });
        const onImported = vi.fn();
        const onError = vi.fn();
        await renderAndWait(
            <ImportFromUrl
                locale="es"
                onImported={onImported}
                onError={onError}
            />
        );

        fireEvent.click(screen.getByRole('checkbox', { name: /Confirmo/i }));
        fireEvent.change(screen.getByRole('textbox', { name: /URL/i }), {
            target: { value: 'https://www.booking.com/hotel/ar/example.html' }
        });
        fireEvent.click(screen.getByRole('button', { name: /Importar/i }));

        expect(await screen.findByRole('alert')).toHaveTextContent('nothing_found');
        expect(onError).toHaveBeenCalledExactlyOnceWith('nothing_found');
        expect(onImported).not.toHaveBeenCalled();
    });

    it('does NOT render a success notice when failureCode is present', async () => {
        // Arrange
        mockImportFromUrl.mockResolvedValueOnce({
            ok: true,
            data: {
                draft: {},
                source: 'generic',
                methodsUsed: [],
                partial: false,
                failureCode: 'nothing_found',
                message: 'some server message'
            }
        });
        await renderAndWait(<ImportFromUrl locale="es" />);

        // Act
        fireEvent.click(screen.getByRole('checkbox', { name: /Confirmo/i }));
        fireEvent.change(screen.getByRole('textbox', { name: /URL/i }), {
            target: { value: 'https://www.airbnb.com.ar/rooms/123' }
        });
        fireEvent.click(screen.getByRole('button', { name: /Importar/i }));

        // Assert: wait for error alert to appear, then verify no <output> notice
        await screen.findByRole('alert');
        expect(screen.queryByRole('status')).not.toBeInTheDocument();
    });
});

describe('R5 manual path invariant (SPEC-277)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockUseImportStatus.mockReturnValue(IDLE_POLL_RESULT);
    });

    /**
     * Sets up mockImportFromUrl to return a 200 with failureCode, renders the
     * component, fills the URL, ticks legal, clicks submit, and waits for the
     * async call to settle.
     *
     * @param failureCode - The failure code returned in the 200 response.
     */
    async function submitWithClassifiedFailure(failureCode: string) {
        mockImportFromUrl.mockResolvedValueOnce({
            ok: true,
            data: {
                draft: {},
                source: 'generic',
                methodsUsed: [],
                partial: false,
                failureCode
            }
        });
        await renderAndWait(<ImportFromUrl locale="es" />);

        fireEvent.click(screen.getByRole('checkbox', { name: /Confirmo/i }));
        fireEvent.change(screen.getByRole('textbox', { name: /URL/i }), {
            target: { value: 'https://www.airbnb.com.ar/rooms/123' }
        });
        fireEvent.click(screen.getByRole('button', { name: /Importar/i }));

        // Wait for the async call to settle
        await waitFor(() => expect(mockImportFromUrl).toHaveBeenCalledTimes(1));
    }

    it('re-enables submit and shows error after source_blocked failure — URL input stays editable', async () => {
        // Arrange + Act
        await submitWithClassifiedFailure('source_blocked');

        // Assert: error alert is shown (non-blaming fallback text is the failureCode key)
        const alert = await screen.findByRole('alert');
        expect(alert).toBeInTheDocument();

        // Assert: submit button is re-enabled (not disabled after failure)
        const button = screen.getByRole('button', { name: /Importar/i });
        expect(button).not.toBeDisabled();

        // Assert: URL input is still editable (not disabled, value preserved)
        const urlInput = screen.getByRole('textbox', { name: /URL/i });
        expect(urlInput).not.toBeDisabled();
        expect(urlInput).toHaveValue('https://www.airbnb.com.ar/rooms/123');
    });

    it('re-enables submit and shows error after timeout failure — URL input stays editable', async () => {
        // Arrange + Act
        await submitWithClassifiedFailure('timeout');

        // Assert: error alert is shown
        const alert = await screen.findByRole('alert');
        expect(alert).toBeInTheDocument();

        // Assert: submit button is re-enabled
        const button = screen.getByRole('button', { name: /Importar/i });
        expect(button).not.toBeDisabled();

        // Assert: URL input is still editable with its value intact
        const urlInput = screen.getByRole('textbox', { name: /URL/i });
        expect(urlInput).not.toBeDisabled();
        expect(urlInput).toHaveValue('https://www.airbnb.com.ar/rooms/123');
    });

    it('re-enables submit and shows network error after non-200 HTTP failure — URL input stays editable', async () => {
        // Arrange: mock returns a non-ok response (HTTP error path)
        mockImportFromUrl.mockResolvedValueOnce({ ok: false });
        await renderAndWait(<ImportFromUrl locale="es" />);

        fireEvent.click(screen.getByRole('checkbox', { name: /Confirmo/i }));
        fireEvent.change(screen.getByRole('textbox', { name: /URL/i }), {
            target: { value: 'https://www.airbnb.com.ar/rooms/456' }
        });

        // Act
        fireEvent.click(screen.getByRole('button', { name: /Importar/i }));
        await waitFor(() => expect(mockImportFromUrl).toHaveBeenCalledTimes(1));

        // Assert: a non-blaming error alert is shown
        const alert = await screen.findByRole('alert');
        expect(alert).toBeInTheDocument();

        // Assert: submit button is re-enabled
        const button = screen.getByRole('button', { name: /Importar/i });
        expect(button).not.toBeDisabled();

        // Assert: URL input is still editable with its value intact
        const urlInput = screen.getByRole('textbox', { name: /URL/i });
        expect(urlInput).not.toBeDisabled();
        expect(urlInput).toHaveValue('https://www.airbnb.com.ar/rooms/456');
    });

    it('disables submit and shows no error while the request is in flight', async () => {
        // Arrange: deferred promise so we can assert mid-flight state
        let resolveImport!: (value: unknown) => void;
        const pendingPromise = new Promise((resolve) => {
            resolveImport = resolve;
        });
        mockImportFromUrl.mockReturnValueOnce(pendingPromise);

        await renderAndWait(<ImportFromUrl locale="es" />);
        fireEvent.click(screen.getByRole('checkbox', { name: /Confirmo/i }));
        fireEvent.change(screen.getByRole('textbox', { name: /URL/i }), {
            target: { value: 'https://www.airbnb.com.ar/rooms/789' }
        });

        // Act: click submit — the promise is still pending
        fireEvent.click(screen.getByRole('button', { name: /Importar/i }));

        // Assert in-flight: button disabled, no error alert
        await waitFor(() => {
            expect(screen.getByRole('button', { name: /Importando/i })).toBeDisabled();
        });
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();

        // Cleanup: resolve the promise so the component settles before teardown
        resolveImport({ ok: false });
        await waitFor(() => expect(mockImportFromUrl).toHaveBeenCalledTimes(1));
    });
});

describe('HOS-50 T-013: async 202+poll flow', () => {
    const ASYNC_START = {
        runId: 'run-abc123',
        datasetId: 'dataset-xyz789',
        source: 'airbnb',
        startedAt: '2026-07-02T09:20:00.000Z',
        url: 'https://www.airbnb.com/rooms/12345'
    };

    beforeEach(() => {
        vi.clearAllMocks();
        mockUseImportStatus.mockReturnValue(IDLE_POLL_RESULT);
    });

    /** Fills the URL, ticks legal, and clicks submit. */
    async function submitAirbnbUrl(url = ASYNC_START.url) {
        fireEvent.click(screen.getByRole('checkbox', { name: /Confirmo/i }));
        fireEvent.change(screen.getByRole('textbox', { name: /URL/i }), {
            target: { value: url }
        });
        fireEvent.click(screen.getByRole('button', { name: /Importar/i }));
        await waitFor(() => expect(mockImportFromUrl).toHaveBeenCalledTimes(1));
    }

    it('regression: a 200 response never switches to polling mode (useImportStatus stays disabled)', async () => {
        // Arrange
        mockImportFromUrl.mockResolvedValueOnce({
            ok: true,
            data: { draft: {}, source: 'generic', methodsUsed: [], partial: true }
        });
        const onImported = vi.fn();
        await renderAndWait(
            <ImportFromUrl
                locale="es"
                onImported={onImported}
            />
        );

        // Act
        await submitAirbnbUrl();

        // Assert — the hook is always called, but `enabled` (2nd arg) stays
        // false because a 200 response never sets a run handle.
        await waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
        for (const call of mockUseImportStatus.mock.calls) {
            expect(call[1]).toBe(false);
        }
    });

    it('202 response switches to polling mode and keeps the spinner active', async () => {
        // Arrange — the run never settles for this test (poll in progress).
        mockImportFromUrl.mockResolvedValueOnce({ ok: true, data: ASYNC_START });
        mockUseImportStatus.mockImplementation(function (_runHandle: unknown, enabled: boolean) {
            return enabled
                ? { draft: null, failureCode: null, settled: false, isPolling: true, error: null }
                : IDLE_POLL_RESULT;
        });
        await renderAndWait(<ImportFromUrl locale="es" />);

        // Act
        await submitAirbnbUrl();

        // Assert — the spinner label stays active, button stays disabled, and
        // the hook was invoked with the run handle from the 202 response.
        const button = await screen.findByRole('button', { name: /Importando/i });
        expect(button).toBeDisabled();
        expect(mockUseImportStatus).toHaveBeenCalledWith(
            expect.objectContaining({ runId: 'run-abc123' }),
            true
        );
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('202 -> poll -> settle-success calls onImported with the finalized draft', async () => {
        // Arrange — the mocked hook reports "settled" as soon as it's enabled,
        // simulating the poll having already resolved.
        mockImportFromUrl.mockResolvedValueOnce({ ok: true, data: ASYNC_START });
        const finalDraft = {
            draft: { name: { value: 'Cabaña del Río', source: 'jsonld' } },
            source: 'airbnb',
            methodsUsed: ['jsonld'],
            partial: true
        };
        mockUseImportStatus.mockImplementation(function (_runHandle: unknown, enabled: boolean) {
            return enabled
                ? {
                      draft: finalDraft,
                      failureCode: null,
                      settled: true,
                      isPolling: false,
                      error: null
                  }
                : IDLE_POLL_RESULT;
        });
        const onImported = vi.fn();
        await renderAndWait(
            <ImportFromUrl
                locale="es"
                onImported={onImported}
            />
        );

        // Act
        await submitAirbnbUrl();

        // Assert
        await waitFor(() => expect(onImported).toHaveBeenCalledWith(finalDraft));
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        // Spinner clears once settled.
        expect(screen.getByRole('button', { name: /Importar/i })).not.toBeDisabled();
    });

    it('202 -> poll -> settle-failure shows the i18n error banner (not onImported)', async () => {
        // Arrange
        mockImportFromUrl.mockResolvedValueOnce({ ok: true, data: ASYNC_START });
        mockUseImportStatus.mockImplementation(function (_runHandle: unknown, enabled: boolean) {
            return enabled
                ? {
                      draft: null,
                      failureCode: 'source_blocked',
                      settled: true,
                      isPolling: false,
                      error: null
                  }
                : IDLE_POLL_RESULT;
        });
        const onImported = vi.fn();
        const onError = vi.fn();
        await renderAndWait(
            <ImportFromUrl
                locale="es"
                onImported={onImported}
                onError={onError}
            />
        );

        // Act
        await submitAirbnbUrl();

        // Assert
        const alert = await screen.findByRole('alert');
        expect(alert).toBeInTheDocument();
        expect(onImported).not.toHaveBeenCalled();
        await waitFor(() => expect(onError).toHaveBeenCalledWith('source_blocked'));
        // Submit re-enabled after the failed settle.
        expect(screen.getByRole('button', { name: /Importar/i })).not.toBeDisabled();
    });

    it.each([
        {
            draft: {
                draft: {},
                source: 'none',
                methodsUsed: [],
                partial: true,
                failureCode: 'nothing_found'
            }
        },
        { draft: null }
    ])('reports an empty Booking result as a failure ($draft)', async ({ draft }) => {
        const url = 'https://www.booking.com/hotel/ar/example.html';
        mockImportFromUrl.mockResolvedValueOnce({
            ok: true,
            data: { ...ASYNC_START, source: 'booking', url }
        });
        mockUseImportStatus.mockImplementation((_handle: unknown, enabled: boolean) =>
            enabled ? { ...IDLE_POLL_RESULT, settled: true, draft } : IDLE_POLL_RESULT
        );
        const onImported = vi.fn();
        const onError = vi.fn();
        await renderAndWait(
            <ImportFromUrl
                locale="es"
                onImported={onImported}
                onError={onError}
            />
        );

        await submitAirbnbUrl(url);

        expect(await screen.findByRole('alert')).toHaveTextContent('nothing_found');
        expect(onError).toHaveBeenCalledExactlyOnceWith('nothing_found');
        expect(onImported).not.toHaveBeenCalled();
        expect(screen.getByRole('button', { name: /Importar/i })).not.toBeDisabled();
    });

    it('shows the polling timeout translation and lets the host retry', async () => {
        mockImportFromUrl.mockResolvedValueOnce({ ok: true, data: ASYNC_START });
        mockUseImportStatus.mockImplementation((_handle: unknown, enabled: boolean) =>
            enabled ? { ...IDLE_POLL_RESULT, error: 'poll_timeout' } : IDLE_POLL_RESULT
        );
        const onError = vi.fn();
        await renderAndWait(
            <ImportFromUrl
                locale="es"
                onError={onError}
            />
        );

        await submitAirbnbUrl();

        expect(await screen.findByRole('alert')).toHaveTextContent(
            'host.importFromUrl.errors.pollTimeout'
        );
        expect(onError).toHaveBeenCalledExactlyOnceWith('poll_timeout');
        expect(screen.getByRole('button', { name: /Importar/i })).not.toBeDisabled();
    });

    it('does not reuse the failure from a previous run when the host retries', async () => {
        const { useImportStatus } = await vi.importActual<
            typeof import('@/hooks/use-import-status')
        >('@/hooks/use-import-status');
        mockUseImportStatus.mockImplementation(useImportStatus);
        const url = 'https://www.booking.com/hotel/ar/example.html';
        const firstRun = { ...ASYNC_START, source: 'booking', url };
        const secondRun = { ...firstRun, runId: 'run-retry' };
        const draft = {
            draft: { name: { value: 'Hotel del Río', confidence: 95, source: 'official_api' } },
            source: 'booking',
            methodsUsed: ['official_api'],
            partial: true
        };
        mockImportFromUrl
            .mockResolvedValueOnce({ ok: true, data: firstRun })
            .mockResolvedValueOnce({ ok: true, data: secondRun });
        mockGetStatus
            .mockResolvedValueOnce({
                ok: true,
                data: { settled: true, failureCode: 'nothing_found' }
            })
            .mockResolvedValueOnce({ ok: true, data: { settled: true, draft } });
        const onImported = vi.fn();
        await renderAndWait(
            <ImportFromUrl
                locale="es"
                onImported={onImported}
            />
        );
        await submitAirbnbUrl(url);
        expect(await screen.findByRole('alert')).toHaveTextContent('nothing_found');

        fireEvent.click(screen.getByRole('button', { name: /Importar/i }));

        await waitFor(() => expect(onImported).toHaveBeenCalledExactlyOnceWith(draft));
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('unmounting mid-poll does not call onImported and does not throw', async () => {
        // Arrange — poll never settles (still in flight when unmounted).
        mockImportFromUrl.mockResolvedValueOnce({ ok: true, data: ASYNC_START });
        mockUseImportStatus.mockImplementation(function (_runHandle: unknown, enabled: boolean) {
            return enabled
                ? { draft: null, failureCode: null, settled: false, isPolling: true, error: null }
                : IDLE_POLL_RESULT;
        });
        const onImported = vi.fn();
        const { unmount } = await renderAndWait(
            <ImportFromUrl
                locale="es"
                onImported={onImported}
            />
        );

        // Act
        await submitAirbnbUrl();
        await screen.findByRole('button', { name: /Importando/i });

        expect(() => unmount()).not.toThrow();

        // Assert — never settled, so onImported must never fire.
        expect(onImported).not.toHaveBeenCalled();
    });
});

describe('ImportFromUrl i18n keys', () => {
    const localesDir = resolve(
        dirname(fileURLToPath(import.meta.url)),
        '../../../../../packages/i18n/src/locales'
    );

    for (const locale of ['es', 'en', 'pt'] as const) {
        it(`defines the importFromUrl.* keys in ${locale}/host.json`, () => {
            // Arrange
            const host = JSON.parse(
                readFileSync(resolve(localesDir, locale, 'host.json'), 'utf8')
            ) as Record<string, unknown>;

            // Act
            const block = host.importFromUrl as
                | {
                      fields?: Record<string, string>;
                      actions?: Record<string, string>;
                      errors?: {
                          urlInvalid?: string;
                          newUserCap?: string;
                          pollTimeout?: string;
                          failure?: Record<string, string>;
                      };
                      help?: {
                          toggle?: string;
                          title?: string;
                          platforms?: Record<
                              string,
                              { name?: string; steps?: string; example?: string }
                          >;
                      };
                  }
                | undefined;

            // Assert
            expect(block).toBeDefined();
            expect(block?.fields?.url).toBeTruthy();
            expect(block?.fields?.legalConfirm).toBeTruthy();
            expect(block?.actions?.submit).toBeTruthy();
            expect(block?.actions?.checkingAccess).toBeTruthy();
            expect(block?.errors?.urlInvalid).toBeTruthy();
            expect(block?.errors?.newUserCap).toBeTruthy();
            expect(block?.errors?.pollTimeout).toBeTruthy();
            // SPEC-258 C.1: every failure-mode key must exist in each locale so a
            // classified failure always resolves to localized text.
            for (const key of [
                'invalidUrl',
                'sourceBlocked',
                'credentialsMissing',
                'providerError',
                'timeout',
                'nothingFound'
            ]) {
                expect(block?.errors?.failure?.[key]).toBeTruthy();
            }
            expect(block?.help?.toggle).toBeTruthy();
            for (const platform of ['airbnb', 'booking', 'mercadolibre', 'google']) {
                const entry = block?.help?.platforms?.[platform];
                expect(entry?.name).toBeTruthy();
                expect(entry?.steps).toBeTruthy();
                expect(entry?.example).toBeTruthy();
            }
            // HOS-283: upgrade CTA shown next to an entitlement error.
            expect((block?.errors as Record<string, unknown>)?.entitlementCta).toBeTruthy();
        });

        // HOS-283: the component test mocks `t`, so it can never prove the real
        // strings exist. Without this, the first `reason` the API emits without a
        // matching key would silently degrade to the code-level "your plan does
        // not include this" copy, losing the cause-specific message. (Before
        // HOS-775 it was worse: the raw dotted key reached the user.)
        it(`defines every entitlement 402 reason key in ${locale}/common.json`, () => {
            // Arrange
            const common = JSON.parse(
                readFileSync(resolve(localesDir, locale, 'common.json'), 'utf8')
            ) as { apiError?: Record<string, string> };

            // Act
            const apiError = common.apiError;

            // Assert — one per cause whitelisted in the API's 402 branch
            // (`readEntitlementCause` in apps/api/src/middlewares/response.ts),
            // plus the code-level copy they fall back to.
            expect(apiError?.ENTITLEMENT_REQUIRED).toBeTruthy();
            for (const reason of [
                'TRIAL_EXPIRED',
                'GRACE_PERIOD_EXPIRED',
                'NO_ACTIVE_SUBSCRIPTION',
                'NO_BILLING_ACCOUNT'
            ]) {
                expect(apiError?.[reason]).toBeTruthy();
            }
        });
    }
});

// ---------------------------------------------------------------------------
// BETA-154: non-ok error mapping (403 / 429 / other) instead of one generic msg
// ---------------------------------------------------------------------------

describe('ImportFromUrl — non-ok error mapping (BETA-154)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockUseImportStatus.mockReturnValue(IDLE_POLL_RESULT);
    });

    /** Fill URL, tick legal, submit against a mocked non-ok result, return the alert. */
    async function submitWithError(error: unknown) {
        mockImportFromUrl.mockResolvedValueOnce({ ok: false, error });
        await renderAndWait(<ImportFromUrl locale="es" />);
        fireEvent.click(screen.getByRole('checkbox', { name: /Confirmo/i }));
        fireEvent.change(screen.getByRole('textbox', { name: /URL/i }), {
            target: { value: 'https://www.airbnb.com.ar/rooms/789' }
        });
        fireEvent.click(screen.getByRole('button', { name: /Importar/i }));
        await waitFor(() => expect(mockImportFromUrl).toHaveBeenCalledTimes(1));
        return screen.findByRole('alert');
    }

    it('labels an entitlement gate as its own cause, not "unknown" (HOS-283)', async () => {
        // Arrange
        const onError = vi.fn();
        mockImportFromUrl.mockResolvedValueOnce({
            ok: false,
            error: { status: 402, code: 'ENTITLEMENT_REQUIRED', reason: 'TRIAL_EXPIRED' }
        });
        await renderAndWait(
            <ImportFromUrl
                locale="es"
                onError={onError}
            />
        );

        // Act
        fireEvent.click(screen.getByRole('checkbox', { name: /Confirmo/i }));
        fireEvent.change(screen.getByRole('textbox', { name: /URL/i }), {
            target: { value: 'https://www.airbnb.com.ar/rooms/789' }
        });
        fireEvent.click(screen.getByRole('button', { name: /Importar/i }));

        // Assert
        await waitFor(() => expect(onError).toHaveBeenCalledWith('entitlement_required'));
    });

    it('shows the permission-specific message on a 403', async () => {
        const alert = await submitWithError({ status: 403, code: 'FORBIDDEN' });
        expect(alert).toHaveTextContent(/no tenés permiso para importar/i);
    });

    it('shows the rate-limit message on a 429', async () => {
        const alert = await submitWithError({ status: 429 });
        expect(alert).toHaveTextContent(/demasiadas importaciones/i);
    });

    it('surfaces the specific API error for other statuses via translateApiError', async () => {
        const alert = await submitWithError({ status: 400, message: 'Bad specific input' });
        expect(alert).toHaveTextContent('Bad specific input');
    });

    it('fires onError("unknown") on a non-ok result that is not an entitlement gate', async () => {
        const onError = vi.fn();
        mockImportFromUrl.mockResolvedValueOnce({ ok: false, error: { status: 403 } });
        await renderAndWait(
            <ImportFromUrl
                locale="es"
                onError={onError}
            />
        );
        fireEvent.click(screen.getByRole('checkbox', { name: /Confirmo/i }));
        fireEvent.change(screen.getByRole('textbox', { name: /URL/i }), {
            target: { value: 'https://www.airbnb.com.ar/rooms/789' }
        });
        fireEvent.click(screen.getByRole('button', { name: /Importar/i }));
        await waitFor(() => expect(onError).toHaveBeenCalledWith('unknown'));
    });
});

// ---------------------------------------------------------------------------
// HOS-283: a 402 entitlement gate must NOT read as a server fault
// ---------------------------------------------------------------------------

describe('ImportFromUrl — entitlement gate (HOS-283)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockUseImportStatus.mockReturnValue(IDLE_POLL_RESULT);
    });

    /** Fill URL, tick legal, submit against a mocked non-ok result, return the alert. */
    async function submitWithError(error: unknown) {
        mockImportFromUrl.mockResolvedValueOnce({ ok: false, error });
        await renderAndWait(<ImportFromUrl locale="es" />);
        fireEvent.click(screen.getByRole('checkbox', { name: /Confirmo/i }));
        fireEvent.change(screen.getByRole('textbox', { name: /URL/i }), {
            target: { value: 'https://www.airbnb.com.ar/rooms/789' }
        });
        fireEvent.click(screen.getByRole('button', { name: /Importar/i }));
        await waitFor(() => expect(mockImportFromUrl).toHaveBeenCalledTimes(1));
        return screen.findByRole('alert');
    }

    // NOTE on what these assert: the `@/lib/i18n` mock resolves a key with no
    // fallback to `copy:<key>`, so the banner renders a stand-in naming the key
    // the component picked. That is the useful observation here — WHICH key won
    // the reason → code → status chain. Asserting on Spanish prose instead would
    // be vacuous: the mock can never produce it, so a negative match against the
    // old copy would hold no matter how broken the component was. The real
    // strings are covered by the catalog test below.
    //
    // HOS-775: these used to assert the BARE dotted key, because the mock echoed
    // it back and `translateApiErrorWithT` had no way to tell that echo apart
    // from a resolved value. That made them assert the production bug as the
    // expected outcome — a raw key rendered to the user. The chain being
    // observed is unchanged; only the stand-in the mock returns is.
    it('resolves the message through the `reason` rail, not INTERNAL_ERROR', async () => {
        // Arrange / Act
        const alert = await submitWithError({
            status: 402,
            code: 'ENTITLEMENT_REQUIRED',
            reason: 'TRIAL_EXPIRED',
            details: { upgradeAudience: 'host' }
        });

        // Assert — the cause-specific key, not the code-level one and not the
        // INTERNAL_ERROR that produced "Algo salió mal del lado nuestro".
        expect(alert).toHaveTextContent('copy:common.apiError.TRIAL_EXPIRED');
        expect(alert).not.toHaveTextContent('copy:common.apiError.INTERNAL_ERROR');
        expect(alert).not.toHaveTextContent('copy:common.apiError.GENERIC');
    });

    it('falls back to the entitlement copy when the API sends no reason', async () => {
        // Arrange / Act
        const alert = await submitWithError({ status: 402, code: 'ENTITLEMENT_REQUIRED' });

        // Assert — `code` resolves via `t(key, fallback)`, so the mock returns
        // the component's own fallback string rather than the key.
        expect(alert).toHaveTextContent(/tu plan no incluye la extracción de datos con IA/i);
    });

    it('renders an upgrade CTA pointing at the owner plans page', async () => {
        // Arrange / Act
        await submitWithError({
            status: 402,
            code: 'ENTITLEMENT_REQUIRED',
            reason: 'TRIAL_EXPIRED',
            details: { upgradeAudience: 'host' }
        });

        // Assert
        const cta = await screen.findByRole('link', { name: /ver planes/i });
        expect(cta.getAttribute('href')).toContain(PRICING_PAGE_PATH_BY_AUDIENCE.owner);
    });

    it('targets the tourist plans page when the server says so', async () => {
        // Arrange / Act
        await submitWithError({
            status: 402,
            code: 'ENTITLEMENT_REQUIRED',
            reason: 'NO_ACTIVE_SUBSCRIPTION',
            details: { upgradeAudience: 'tourist' }
        });

        // Assert
        const cta = await screen.findByRole('link', { name: /ver planes/i });
        expect(cta.getAttribute('href')).toContain(PRICING_PAGE_PATH_BY_AUDIENCE.tourist);
    });

    it('falls back to the owner plans page when the audience is missing', async () => {
        // Arrange / Act — this island only renders inside the host publish flow
        await submitWithError({ status: 402, code: 'ENTITLEMENT_REQUIRED' });

        // Assert
        const cta = await screen.findByRole('link', { name: /ver planes/i });
        expect(cta.getAttribute('href')).toContain(PRICING_PAGE_PATH_BY_AUDIENCE.owner);
    });

    it('renders an update-payment-method CTA pointing at the account subscription page for an overdue payment (HOS-348 Part C)', async () => {
        // Arrange / Act — HOS-348 Part B built a real destination (the account
        // subscription page can mint a replacement preapproval), so this now
        // gets its OWN CTA with copy that says what it does — never the
        // generic "Ver planes" (a past-due customer isn't shopping for a plan).
        await submitWithError({
            status: 402,
            code: 'ENTITLEMENT_REQUIRED',
            reason: 'GRACE_PERIOD_EXPIRED',
            details: { daysOverdue: 3 }
        });

        // Assert
        const cta = await screen.findByRole('link', { name: /actualizar medio de pago/i });
        expect(cta.getAttribute('href')).toContain('mi-cuenta/suscripcion');
    });

    it('shows the overdue-payment copy, not the plan copy', async () => {
        // Arrange / Act
        const alert = await submitWithError({
            status: 402,
            code: 'ENTITLEMENT_REQUIRED',
            reason: 'GRACE_PERIOD_EXPIRED',
            details: { daysOverdue: 3 }
        });

        // Assert — the reason rail picks the overdue key (see the note above on
        // why this asserts the key stand-in rather than the prose).
        expect(alert).toHaveTextContent('copy:common.apiError.GRACE_PERIOD_EXPIRED');
        expect(alert).not.toHaveTextContent('copy:common.apiError.TRIAL_EXPIRED');
    });

    it('does NOT render the CTA on a 403', async () => {
        // Arrange / Act — a permission error is not an upsell moment
        const alert = await submitWithError({ status: 403, code: 'FORBIDDEN' });

        // Assert
        expect(alert).toHaveTextContent(/no tenés permiso para importar/i);
        expect(screen.queryByRole('link', { name: /ver planes/i })).toBeNull();
    });
});
