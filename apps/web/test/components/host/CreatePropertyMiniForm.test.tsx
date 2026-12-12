/**
 * @file CreatePropertyMiniForm.test.tsx
 * @description Tests for CreatePropertyMiniForm — focus on post-submit redirect
 * behaviour and import prefill (T-025).
 *
 * SPEC-258 B-web: adds test coverage for imported extras (progressive
 * disclosure section), manual-path visibility guard, and submit payload
 * shape including the new optional flat fields.
 *
 * The form's validation requires all four fields (name, summary, type, city)
 * to be filled before the API is reached. SearchableSelect is mocked to a
 * simple `<button>` that fires `onChange` with a fixed item so tests can
 * bypass the async autocomplete UI without duplicating that component's own
 * test suite.
 *
 * ImportFromUrl is mocked with a stub that exposes a button calling `onImported`
 * with a fixture response, so tests can drive the prefill deterministically
 * without going through the real island's fetch.
 */

import type { AccommodationImportResponse } from '@repo/schemas';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CreatePropertyMiniForm } from '../../../src/components/host/CreatePropertyMiniForm.client';
import { trackEvent } from '../../../src/lib/analytics/umami-client';

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------

/**
 * Fixture import response used by the ImportFromUrl stub.
 * Provides name, summary, type with confidence metadata, and a destination hint.
 */
const FIXTURE_IMPORT_RESPONSE: AccommodationImportResponse = {
    draft: {
        name: { value: 'Casa Importada', confidence: 90, source: 'jsonld' },
        summary: { value: 'Descripción importada desde URL.', confidence: 75, source: 'opengraph' },
        type: { value: 'CABIN', confidence: 80, source: 'text' }
    },
    source: 'generic',
    methodsUsed: ['jsonld', 'opengraph', 'text'],
    partial: false,
    destinationHint: {
        scrapedLocality: 'Concepción del Uruguay',
        candidates: [
            { id: '00000000-0000-4000-8000-000000000001', name: 'Concepción del Uruguay' }
        ],
        confident: true
    }
};

/**
 * Extended fixture that includes ALL optional extra fields (SPEC-258 B-web).
 * Used to verify progressive disclosure and submit payload.
 */
const FIXTURE_IMPORT_RESPONSE_FULL: AccommodationImportResponse = {
    draft: {
        name: { value: 'Casa Importada', confidence: 90, source: 'jsonld' },
        summary: { value: 'Descripción importada desde URL.', confidence: 75, source: 'opengraph' },
        type: { value: 'CABIN', confidence: 80, source: 'text' },
        // HOS-190 slice 3: the submit payload is now validated against
        // `AccommodationCreateDraftHttpSchema`, whose `description` field
        // requires a 30-char minimum (domain bound) — this value must stay
        // at or above that length or the "submit payload with extras" test
        // fails validation and the fetch mock is never called.
        description: {
            value: 'Descripción larga importada desde una URL de ejemplo.',
            confidence: 70,
            source: 'text'
        },
        extraInfo: {
            capacity: { value: 4, confidence: 85, source: 'jsonld' },
            bedrooms: { value: 2, confidence: 80, source: 'jsonld' },
            beds: { value: 3, confidence: 75, source: 'text' },
            bathrooms: { value: 1, confidence: 70, source: 'text' }
        },
        price: {
            price: { value: 5000, confidence: 65, source: 'text' },
            currency: { value: 'ARS', confidence: 65, source: 'text' }
        },
        location: {
            coordinates: {
                value: { lat: '-32.4849', long: '-58.2336' },
                confidence: 90,
                source: 'jsonld'
            },
            street: { value: 'Av. Belgrano', confidence: 60, source: 'text' },
            number: { value: '123', confidence: 55, source: 'text' }
        },
        contactInfo: {
            mobilePhone: { value: '+54 3442 123456', confidence: 70, source: 'text' },
            website: { value: 'https://ejemplo.com', confidence: 75, source: 'jsonld' }
        }
    },
    source: 'booking',
    methodsUsed: ['jsonld', 'text'],
    partial: false,
    resolvedAmenityIds: [
        '11111111-1111-4111-8111-111111111111',
        '22222222-2222-4222-8222-222222222222',
        '33333333-3333-4333-8333-333333333333'
    ],
    destinationHint: {
        scrapedLocality: 'Concepción del Uruguay',
        candidates: [
            { id: '00000000-0000-4000-8000-000000000001', name: 'Concepción del Uruguay' }
        ],
        confident: true
    }
};

/**
 * Fixture import response for a USD price that was auto-converted to ARS by
 * the API (BETA-181). Mirrors the FULL fixture's price/extras shape, but
 * `draft.price` already carries the CONVERTED ARS value (as the real API
 * rewrites it server-side) plus the advisory `priceConversion` object.
 */
const FIXTURE_IMPORT_RESPONSE_PRICE_CONVERTED: AccommodationImportResponse = {
    draft: {
        name: { value: 'Casa Importada', confidence: 90, source: 'jsonld' },
        summary: { value: 'Descripción importada desde URL.', confidence: 75, source: 'opengraph' },
        type: { value: 'CABIN', confidence: 80, source: 'text' },
        price: {
            price: { value: 150000, confidence: 65, source: 'text' },
            currency: { value: 'ARS', confidence: 65, source: 'text' }
        }
    },
    source: 'airbnb',
    methodsUsed: ['jsonld', 'text'],
    partial: false,
    priceConversion: {
        originalPrice: 100,
        originalCurrency: 'USD',
        convertedPrice: 150000,
        currency: 'ARS',
        rate: 1500,
        rateType: 'oficial'
    }
};

/**
 * Fixture whose locality resolved to SEVERAL destinations (HOS-286).
 *
 * The destination search does not rank by relevance, so with more than one
 * candidate there is no "best" one to pick — the form must leave the City field
 * for the host instead of seeding a coin-flip guess.
 */
const FIXTURE_IMPORT_RESPONSE_AMBIGUOUS_DESTINATION: AccommodationImportResponse = {
    draft: {
        name: { value: 'Casa Importada', confidence: 90, source: 'jsonld' },
        summary: { value: 'Descripción importada desde URL.', confidence: 75, source: 'opengraph' },
        type: { value: 'CABIN', confidence: 80, source: 'text' }
    },
    source: 'generic',
    methodsUsed: ['jsonld'],
    partial: false,
    destinationHint: {
        scrapedLocality: 'Villa',
        candidates: [
            { id: '00000000-0000-4000-8000-000000000002', name: 'Villa Elisa' },
            { id: '00000000-0000-4000-8000-000000000003', name: 'Villa Paranacito' }
        ],
        confident: false
    }
};

/**
 * Fixture whose locality resolved CONFIDENTLY but to SEVERAL destinations
 * (HOS-286).
 *
 * Producible whenever two catalog rows share a normalized name: the `exact`
 * tier returns every one of them. This pins the OTHER half of the
 * `candidates.length === 1 && confident` conjunction — without it, a mutant
 * that drops the uniqueness check passes the whole suite.
 */
const FIXTURE_IMPORT_RESPONSE_CONFIDENT_BUT_AMBIGUOUS: AccommodationImportResponse = {
    draft: {
        name: { value: 'Casa Importada', confidence: 90, source: 'jsonld' },
        summary: { value: 'Descripción importada desde URL.', confidence: 75, source: 'opengraph' },
        type: { value: 'CABIN', confidence: 80, source: 'text' }
    },
    source: 'generic',
    methodsUsed: ['jsonld'],
    partial: false,
    destinationHint: {
        scrapedLocality: 'Santa Ana',
        candidates: [
            { id: '00000000-0000-4000-8000-000000000005', name: 'Santa Ana' },
            { id: '00000000-0000-4000-8000-000000000006', name: 'Santa Ana' }
        ],
        confident: true
    }
};

/**
 * Fixture whose locality resolved to exactly ONE destination, but only through
 * a heuristic (HOS-286).
 *
 * This is the dangerous shape: `"San José de Feliciano"` is a real Entre Ríos
 * city that merely CONTAINS the catalog entry `"San José"`, so the API returns
 * a single candidate. Uniqueness alone would pre-fill the wrong city and
 * announce it as auto-selected — `confident: false` is what must stop it.
 */
const FIXTURE_IMPORT_RESPONSE_UNCONFIDENT_DESTINATION: AccommodationImportResponse = {
    draft: {
        name: { value: 'Casa Importada', confidence: 90, source: 'jsonld' },
        summary: { value: 'Descripción importada desde URL.', confidence: 75, source: 'opengraph' },
        type: { value: 'CABIN', confidence: 80, source: 'text' }
    },
    source: 'generic',
    methodsUsed: ['jsonld'],
    partial: false,
    destinationHint: {
        scrapedLocality: 'San José de Feliciano',
        candidates: [{ id: '00000000-0000-4000-8000-000000000004', name: 'San José' }],
        confident: false
    }
};

/**
 * Mock ImportFromUrl with a stub that renders three buttons:
 * - "Importar desde una URL" toggles the section (mirrors the toggle button the
 *   real component renders).
 * - "Simular importación" calls `onImported` with the fixture response so the
 *   test can drive the prefill without a real HTTP request.
 * - "Simular importación completa" calls `onImported` with the full fixture (extras).
 * - "Simular importación con conversión de precio" calls `onImported` with the
 *   USD→ARS price-conversion fixture (BETA-181).
 */
vi.mock('../../../src/components/host/ImportFromUrl.client', () => ({
    ImportFromUrl: ({
        onImported,
        onError
    }: {
        locale: string;
        onImported?: (response: AccommodationImportResponse) => void;
        onAttempt?: (source: string) => void;
        onError?: (source: string) => void;
    }) => (
        <div data-testid="import-from-url-stub">
            <button
                type="button"
                onClick={() => onError?.('nothing_found')}
            >
                Simulate import failure
            </button>
            <button
                type="button"
                data-testid="stub-trigger-import"
                onClick={() => onImported?.(FIXTURE_IMPORT_RESPONSE)}
            >
                Simular importación
            </button>
            <button
                type="button"
                data-testid="stub-trigger-import-full"
                onClick={() => onImported?.(FIXTURE_IMPORT_RESPONSE_FULL)}
            >
                Simular importación completa
            </button>
            <button
                type="button"
                data-testid="stub-trigger-import-price-conversion"
                onClick={() => onImported?.(FIXTURE_IMPORT_RESPONSE_PRICE_CONVERTED)}
            >
                Simular importación con conversión de precio
            </button>
            <button
                type="button"
                data-testid="stub-trigger-import-ambiguous-destination"
                onClick={() => onImported?.(FIXTURE_IMPORT_RESPONSE_AMBIGUOUS_DESTINATION)}
            >
                Simular importación con destino ambiguo
            </button>
            <button
                type="button"
                data-testid="stub-trigger-import-unconfident-destination"
                onClick={() => onImported?.(FIXTURE_IMPORT_RESPONSE_UNCONFIDENT_DESTINATION)}
            >
                Simular importación con destino heurístico
            </button>
            <button
                type="button"
                data-testid="stub-trigger-import-confident-ambiguous"
                onClick={() => onImported?.(FIXTURE_IMPORT_RESPONSE_CONFIDENT_BUT_AMBIGUOUS)}
            >
                Simular importación confiable pero ambigua
            </button>
        </div>
    )
}));

/**
 * Replace SearchableSelect with a plain button so the tests can drive the
 * type and city fields without the async combobox UI. Clicking the button
 * fires `onChange` with a fixed item, simulating a selection.
 *
 * HOS-190 slice 3: the form now validates the FULL submit payload against
 * `AccommodationCreateDraftHttpSchema` (`type` must be a real
 * `AccommodationTypeEnum` value, `destinationId` must be a UUID) before
 * calling the API. A single shared `id: 'mock-id'` for every select used to
 * be harmless when only presence was checked; it now fails real content
 * validation and silently blocks submission. Branch on `testId` so each
 * mocked select returns a schema-valid value for its field.
 */
vi.mock('../../../src/components/form/SearchableSelect.client', () => ({
    SearchableSelect: ({
        onChange,
        testId,
        label,
        value,
        error
    }: {
        onChange: (item: { id: string; label: string }) => void;
        testId?: string;
        label: string;
        value?: { id: string; label: string } | null;
        error?: string | null;
        [key: string]: unknown;
    }) => {
        const mockItem =
            testId === 'property-type'
                ? { id: 'APARTMENT', label: 'Apartamento' }
                : testId === 'property-city'
                  ? { id: '11111111-1111-4111-8111-111111111111', label: 'Mock City' }
                  : { id: 'mock-id', label: 'Mock Option' };
        return (
            <>
                {error ? (
                    <span data-testid={testId ? `${testId}-error` : 'mock-select-error'}>
                        {error}
                    </span>
                ) : null}
                <button
                    type="button"
                    data-testid={testId ? `${testId}-mock-select` : 'mock-select'}
                    aria-label={`select-${label}`}
                    // Expose the CURRENT selection, not just the field label. Without
                    // this the mock can never reflect a programmatic `setCity`, which
                    // is how the auto-select assertions below stayed green for months
                    // while the opposite behaviour shipped (HOS-286).
                    data-selected-id={value?.id ?? ''}
                    data-selected-label={value?.label ?? ''}
                    onClick={() => onChange(mockItem)}
                >
                    {value?.label ?? label}
                </button>
            </>
        );
    }
}));

/**
 * Mock i18n to return the fallback string directly without loading locale
 * files. All `t()` calls in the component pass a fallback string second arg.
 *
 * Interpolation is reproduced here on purpose (HOS-331): the real `resolve()`
 * substitutes `{{name}}` / `{name}` into the FALLBACK as well as into a catalog
 * hit, so a mock that drops `params` renders a literal `{{trialDays}}` and makes
 * the placeholder untestable — which is exactly how this file went red when the
 * trial copy stopped hardcoding its number.
 */
vi.mock('../../../src/lib/i18n', () => {
    const t = (_key: string, fallback?: string, params?: Record<string, unknown>) => {
        const raw = fallback ?? _key;
        if (!params) return raw;
        return Object.keys(params).reduce(
            (acc, k) =>
                acc
                    .replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), String(params[k]))
                    .replace(new RegExp(`\\{${k}\\}`, 'g'), String(params[k])),
            raw
        );
    };
    // Real `_other` fallback text for the keys this file asserts on by exact
    // string (the trial callout, HOS plural audit) — everything else falls
    // back to echoing the key + values, which is all the OTHER assertions in
    // this file need (e.g. the amenity-count chip just checks the number
    // appears in the text).
    const PLURAL_FALLBACKS: Record<string, string> = {
        'host.pages.nueva.trialCalloutTitle': '{{trialDays}} días gratis en tu primera suscripción',
        'host.pages.nueva.trialNote':
            'Podés armar tu propiedad ahora. La prueba gratis de {{trialDays}} días arranca cuando elegís tu plan: cargás tu tarjeta y no se cobra nada hasta que termina. Solo aplica a tu primera suscripción.'
    };
    const tPlural = (key: string, count: number, params?: Record<string, unknown>) => {
        const template = PLURAL_FALLBACKS[key];
        if (template) return t(key, template, { ...params, count });
        return `${key} ${Object.values({ ...params, count })
            .map(String)
            .join(' ')}`;
    };
    return {
        createTranslations: (_locale: string) => ({ t, tPlural })
    };
});

/** Mock logger to suppress output in tests. */
vi.mock('../../../src/lib/logger', () => ({
    webLogger: {
        warn: vi.fn(),
        error: vi.fn(),
        info: vi.fn()
    }
}));

/**
 * Partial mock of the urls module: only `buildUrlWithParams` is stubbed (it
 * feeds an unrelated contact link). `buildUrl` is deliberately left REAL —
 * it builds the post-submit redirect the tests below assert on, so stubbing
 * it would make those assertions describe the stub instead of the URL
 * production actually navigates to.
 */
vi.mock('../../../src/lib/urls', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/lib/urls')>()),
    buildUrlWithParams: vi.fn(() => '/es/contacto')
}));

/** Mock toast store — not under test here. */
vi.mock('../../../src/store/toast-store', () => ({
    addToast: vi.fn()
}));

/** Mock accommodation-type-icons — returns a consistent value. */
vi.mock('../../../src/lib/accommodation-type-icons', () => ({
    getAccommodationTypeIcon: vi.fn(() => '🏠')
}));

/** Mock Umami analytics — capture calls for SPEC-258 A7 verification. */
vi.mock('../../../src/lib/analytics/umami-client', () => ({
    trackEvent: vi.fn()
}));

/** Mock api-errors — returns fallback string. */
vi.mock('../../../src/lib/api-errors', () => ({
    translateApiError: vi.fn(({ fallback }: { fallback?: string }) => fallback ?? 'Error')
}));

/** Mock billing-limit-error — not under test here. */
vi.mock('../../../src/lib/billing-limit-error', () => ({
    buildLimitReachedPayloadFromDetails: vi.fn(() => ({ message: 'Limit', action: undefined }))
}));

/** Mock destinations API — not under test here. */
vi.mock('../../../src/lib/api/endpoints', () => ({
    destinationsApi: {
        list: vi.fn().mockResolvedValue({ ok: false, error: { message: 'mocked' } })
    }
}));

/**
 * Mock the protected API. The mini-form reads exactly one endpoint, the publish
 * destination, to decide whether the trial box is shown (HOS-2747).
 */
const { mockSubscribeDestination } = vi.hoisted(() => ({ mockSubscribeDestination: vi.fn() }));
vi.mock('../../../src/lib/api/endpoints-protected', () => ({
    publishApi: { subscribeDestination: mockSubscribeDestination }
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Default props passed to every render call. */
const DEFAULT_PROPS = {
    locale: 'es' as const,
    apiUrl: 'http://localhost:3001',
    // Deliberately NOT `OWNER_TRIAL_DAYS`: asserting against the same constant
    // the component renders would pass whatever the value is. A fixed number
    // different from the real one proves the prop reaches the copy.
    trialDays: 21
} as const;

/** Build a mock Response-like object that `fetch` can resolve to. */
function buildFetchResponse(opts: { ok?: boolean; status?: number; body?: unknown }): Response {
    const { ok = true, status = 200, body = {} } = opts;
    return {
        ok,
        status,
        json: () => Promise.resolve(body)
    } as unknown as Response;
}

// ---------------------------------------------------------------------------
// Setup / teardown
// ---------------------------------------------------------------------------

beforeEach(() => {
    vi.clearAllMocks();

    // JSDOM does not allow direct assignment to window.location.href in strict
    // mode. Use Object.defineProperty to provide a writable stub — same
    // pattern as PlanPurchaseButton.test.tsx.
    Object.defineProperty(window, 'location', {
        value: { href: '' },
        writable: true,
        configurable: true
    });
});

afterEach(() => {
    vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Helpers to fill mandatory fields
// ---------------------------------------------------------------------------

/**
 * Fill the name and summary inputs and click the mocked type + city selects
 * so the form's `validate()` passes.
 */
async function fillAllFields(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    // The name label text is "Nombre del alojamiento *" — use a partial match.
    const nameInput = screen.getByRole('textbox', { name: /Nombre del alojamiento/i });
    // The summary is a <textarea>; getByRole('textbox') matches both <input type=text>
    // and <textarea>. Use label partial text to disambiguate.
    const summaryInput = screen.getByRole('textbox', { name: /Descripción corta/i });

    await user.type(nameInput, 'Mi Alojamiento Test');
    await user.type(summaryInput, 'Descripción de prueba para el alojamiento.');

    // Click the mocked SearchableSelect buttons to set type and city state.
    const typeSelect = screen.getByTestId('property-type-mock-select');
    const citySelect = screen.getByTestId('property-city-mock-select');
    await user.click(typeSelect);
    await user.click(citySelect);
}

/** Get the submit button — text is "Crear borrador y seguir al paso 2" (HOS-456). */
function getSubmitButton(): HTMLElement {
    return screen.getByRole('button', { name: /Crear borrador y seguir al paso 2/i });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('CreatePropertyMiniForm — step indicator (HOS-456)', () => {
    // Creating an accommodation is two stages, and nothing on this screen said
    // so. Hosts looked for the photo upload inside a form that has no such
    // field and never will. Two notices already existed and both missed: the
    // hero is read once before the question exists, and the only text naming
    // photos sat below the submit button, after 1.770 lines, under a callout
    // that took the attention.
    it('should announce step 1 of 2', () => {
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        expect(screen.getByTestId('step-indicator')).toBeVisible();
        expect(screen.getByText(/Paso 1 de 2/i)).toBeVisible();
    });

    it('should name the photos as belonging to the next step', () => {
        // The load-bearing word is "fotos": that is what the host is hunting
        // for. A step indicator that only said "1 de 2" would not answer it.
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        expect(screen.getByTestId('step-indicator')).toHaveTextContent(/fotos/i);
    });

    it('should render the indicator before the fields, not after the submit', () => {
        // Placement IS the fix. The previous notice was correct and unread
        // because of where it sat, so asserting the text alone would pass on
        // the broken version too.
        const { container } = render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        const form = container.querySelector('form');
        const indicator = screen.getByTestId('step-indicator');
        expect(form?.firstElementChild).toBe(indicator);
    });
});

describe('CreatePropertyMiniForm — select errors clear on pick (HOS-2447)', () => {
    it('clears the type error once a valid type is chosen', async () => {
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        await user.click(getSubmitButton());
        expect(await screen.findByTestId('property-type-error')).toBeInTheDocument();

        await user.click(screen.getByTestId('property-type-mock-select'));

        expect(screen.queryByTestId('property-type-error')).not.toBeInTheDocument();
        // The city was not picked, so its own error must stay.
        expect(screen.getByTestId('property-city-error')).toBeInTheDocument();
    });

    it('clears the city error once a city is chosen', async () => {
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        await user.click(getSubmitButton());
        expect(await screen.findByTestId('property-city-error')).toBeInTheDocument();

        await user.click(screen.getByTestId('property-city-mock-select'));

        expect(screen.queryByTestId('property-city-error')).not.toBeInTheDocument();
    });
});

describe('CreatePropertyMiniForm — character counters (HOS-783 B5)', () => {
    it('should show a live counter for the name field', async () => {
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        expect(screen.getByTestId('name-char-counter')).toHaveTextContent(
            '0 de 100 caracteres · mín. 3'
        );
        expect(screen.getByTestId('name-char-counter')).toHaveAttribute('data-state', 'normal');

        await user.type(
            screen.getByRole('textbox', { name: /Nombre del alojamiento/i }),
            'A'.repeat(85)
        );

        expect(screen.getByTestId('name-char-counter')).toHaveTextContent(
            '85 de 100 caracteres · mín. 3'
        );
        expect(screen.getByTestId('name-char-counter')).toHaveAttribute('data-state', 'warning');
    });

    it('should mark the short-description counter as danger at the max length', async () => {
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        await user.type(
            screen.getByRole('textbox', { name: /Descripción corta/i }),
            'B'.repeat(300)
        );

        expect(screen.getByTestId('summary-char-counter')).toHaveTextContent(
            '300 de 300 caracteres · mín. 10'
        );
        expect(screen.getByTestId('summary-char-counter')).toHaveAttribute('data-state', 'danger');
    });

    it('should show a counter for the imported long description textarea', async () => {
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        await triggerFullImport(user);

        expect(screen.getByTestId('extras-description-char-counter')).toHaveTextContent(
            `${FIXTURE_IMPORT_RESPONSE_FULL.draft.description?.value.length ?? 0} de 2000 caracteres · mín. 30`
        );
        expect(screen.getByTestId('extras-description-char-counter')).toHaveAttribute(
            'data-state',
            'normal'
        );
    });
});

describe('CreatePropertyMiniForm — post-submit redirect', () => {
    it("redirects to the created listing's editor on created status (HOS-801)", async () => {
        // Regression guard: `created` must land on the editor of the listing
        // that was just created, NOT on the generic property list.
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                // First call: session refresh (refreshSessionFromDatabase)
                .mockResolvedValueOnce(buildFetchResponse({ ok: true, body: {} }))
                // Second call: the actual onboarding start
                .mockResolvedValueOnce(
                    buildFetchResponse({
                        ok: true,
                        body: {
                            data: {
                                status: 'created',
                                accommodationId: 'abc-123',
                                accommodationSlug: 'mi-alojamiento'
                            }
                        }
                    })
                )
        );

        // The component calls refreshSessionFromDatabase before the onboarding
        // endpoint, so we need fetch to respond twice. However, the form itself
        // calls the onboarding endpoint first, THEN refreshSessionFromDatabase.
        // Re-wire: onboarding is the FIRST fetch, refresh is the SECOND.
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValueOnce(
                    buildFetchResponse({
                        ok: true,
                        body: {
                            data: {
                                status: 'created',
                                accommodationId: 'abc-123',
                                accommodationSlug: 'mi-alojamiento'
                            }
                        }
                    })
                )
                .mockResolvedValueOnce(buildFetchResponse({ ok: true, body: {} }))
        );

        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        await fillAllFields(user);

        await act(async () => {
            await user.click(getSubmitButton());
        });

        await waitFor(() => {
            expect(window.location.href).toBe('/es/mi-cuenta/propiedades/abc-123/editar/');
        });
    });

    it('never redirects to the admin panel, and builds the URL from the ID rather than the slug (HOS-152 + HOS-801)', async () => {
        // Two regressions in one destination. HOS-152: HOST/VENUE_OWNER
        // users do not have `access.panelAdmin`, so any redirect into
        // `/admin/*` bounces them to `/auth/forbidden` — an earlier bug did
        // exactly that for every actor. HOS-801: the editor route resolves by
        // ID, and entering it with a slug is silently redirected back to the
        // list, so the response's `accommodationSlug` must never reach the URL.
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValueOnce(
                    buildFetchResponse({
                        ok: true,
                        body: {
                            data: {
                                status: 'created',
                                accommodationId: 'abc-123',
                                accommodationSlug: 'mi-alojamiento'
                            }
                        }
                    })
                )
                .mockResolvedValueOnce(buildFetchResponse({ ok: true, body: {} }))
        );

        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        await fillAllFields(user);

        await act(async () => {
            await user.click(getSubmitButton());
        });

        await waitFor(() => {
            expect(window.location.href).toBe('/es/mi-cuenta/propiedades/abc-123/editar/');
        });

        expect(window.location.href).not.toContain('mi-alojamiento');
        expect(window.location.href).not.toContain('/admin');
        expect(window.location.href).not.toContain('localhost:3000');
    });
});

// ---------------------------------------------------------------------------
// T-025: import prefill tests
// ---------------------------------------------------------------------------

/**
 * Open the import section by clicking the toggle button, then fire a simulated
 * import via the stub's "Simular importación" button.
 */
async function triggerImport(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    await user.click(screen.getByTestId('import-toggle'));
    await user.click(screen.getByTestId('stub-trigger-import'));
}

/**
 * Open the import section and fire a full import (with all extra fields)
 * via the stub's "Simular importación completa" button.
 */
async function triggerFullImport(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    await user.click(screen.getByTestId('import-toggle'));
    await user.click(screen.getByTestId('stub-trigger-import-full'));
}

/**
 * Open the import section and fire an import whose price was auto-converted
 * from USD to ARS (BETA-181), via the stub's price-conversion fixture button.
 */
async function triggerPriceConversionImport(
    user: ReturnType<typeof userEvent.setup>
): Promise<void> {
    await user.click(screen.getByTestId('import-toggle'));
    await user.click(screen.getByTestId('stub-trigger-import-price-conversion'));
}

/**
 * Open the import section and fire an import whose locality resolved to
 * several destinations (HOS-286), via the stub's ambiguous-destination fixture.
 */
async function triggerAmbiguousDestinationImport(
    user: ReturnType<typeof userEvent.setup>
): Promise<void> {
    await user.click(screen.getByTestId('import-toggle'));
    await user.click(screen.getByTestId('stub-trigger-import-ambiguous-destination'));
}

/**
 * Open the import section and fire an import whose locality resolved to a
 * SINGLE but heuristic destination (HOS-286).
 */
async function triggerUnconfidentDestinationImport(
    user: ReturnType<typeof userEvent.setup>
): Promise<void> {
    await user.click(screen.getByTestId('import-toggle'));
    await user.click(screen.getByTestId('stub-trigger-import-unconfident-destination'));
}

describe('CreatePropertyMiniForm — import prefill (T-025)', () => {
    it('submits manual edits without stale imported extras after a failed re-import', async () => {
        const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
        fetchMock.mockResolvedValue(buildFetchResponse({ ok: false, body: {} }));
        vi.stubGlobal('fetch', fetchMock);
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);
        await triggerFullImport(user);
        const city = screen.getByTestId('property-city-mock-select');
        await user.click(city);
        const description = screen.getByDisplayValue(
            'Descripción larga importada desde una URL de ejemplo.'
        );
        fireEvent.change(description, {
            target: { value: 'Manually edited description of the property' }
        });
        fireEvent.change(screen.getByRole('textbox', { name: /Nombre del alojamiento/i }), {
            target: { value: 'Manually edited name' }
        });
        expect(screen.getByTestId('import-badge-description')).toBeInTheDocument();
        expect(screen.getByTestId('import-review-notice')).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'Simulate import failure' }));

        expect(screen.queryAllByTestId(/^import-badge-/)).toHaveLength(0);
        expect(screen.queryByTestId('import-review-notice')).not.toBeInTheDocument();
        expect(city).toHaveAttribute('data-selected-id', '11111111-1111-4111-8111-111111111111');
        expect(
            screen.getByDisplayValue('Manually edited description of the property')
        ).toBeInTheDocument();

        await user.click(getSubmitButton());

        const requestBody = fetchMock.mock.calls[0]?.[1].body;
        expect(typeof requestBody).toBe('string');
        expect(JSON.parse(String(requestBody))).toEqual({
            name: 'Manually edited name',
            summary: 'Descripción importada desde URL.',
            type: 'CABIN',
            destinationId: '11111111-1111-4111-8111-111111111111',
            description: 'Manually edited description of the property'
        });
        expect(screen.queryByTestId('extras-coordinates')).not.toBeInTheDocument();
    });

    it('pre-fills the name input from the import draft', async () => {
        // Arrange
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        // Act
        await triggerImport(user);

        // Assert: name input reflects the imported value.
        const nameInput = screen.getByRole('textbox', { name: /Nombre del alojamiento/i });
        expect(nameInput).toHaveValue('Casa Importada');
    });

    it('pre-fills the summary textarea from the import draft', async () => {
        // Arrange
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        // Act
        await triggerImport(user);

        // Assert
        const summaryInput = screen.getByRole('textbox', { name: /Descripción corta/i });
        expect(summaryInput).toHaveValue('Descripción importada desde URL.');
    });

    it('pre-fills the type picker from the import draft (uses existing typeItems label)', async () => {
        // Arrange — the mocked SearchableSelect renders a button, the mock records
        // the item via `onChange`. After import, the value prop is the typeItem state.
        // We verify by checking that the mocked type SearchableSelect received the
        // prefilled value — indirectly observed by the stub's onChange being called
        // when the import fires and the component passing typeItem down.
        // The simplest assertion: the CABIN value is now tracked in state, which we
        // can confirm by verifying that the confidence badge for type renders.
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        // Act
        await triggerImport(user);

        // Assert: badge for the type field is present.
        expect(screen.getByTestId('import-badge-type')).toBeInTheDocument();
        expect(screen.getByTestId('import-badge-type')).toHaveTextContent('80%');
    });

    it('renders confidence badges for all prefilled fields', async () => {
        // Arrange
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        // Act
        await triggerImport(user);

        // Assert: three badges must appear (name, summary, type).
        const nameBadge = screen.getByTestId('import-badge-name');
        const summaryBadge = screen.getByTestId('import-badge-summary');
        const typeBadge = screen.getByTestId('import-badge-type');

        expect(nameBadge).toBeInTheDocument();
        expect(nameBadge).toHaveTextContent('Importado');
        expect(nameBadge).toHaveTextContent('90%');
        expect(nameBadge).toHaveTextContent('jsonld');

        expect(summaryBadge).toBeInTheDocument();
        expect(summaryBadge).toHaveTextContent('75%');
        expect(summaryBadge).toHaveTextContent('opengraph');

        expect(typeBadge).toBeInTheDocument();
        expect(typeBadge).toHaveTextContent('80%');
        expect(typeBadge).toHaveTextContent('text');
    });

    it('shows the review notice after a successful import', async () => {
        // Arrange
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        // Assert notice is absent before import.
        expect(screen.queryByTestId('import-review-notice')).not.toBeInTheDocument();

        // Act
        await triggerImport(user);

        // Assert notice appears after import.
        expect(screen.getByTestId('import-review-notice')).toBeInTheDocument();
        expect(screen.getByTestId('import-review-notice')).toHaveTextContent(
            /Revisá y confirmá los datos importados/i
        );
    });

    it('surfaces the destination hint near the city picker when response carries destinationHint', async () => {
        // Arrange
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        // Act
        await triggerImport(user);

        // Assert: hint block is rendered.
        const hint = screen.getByTestId('destination-hint');
        expect(hint).toBeInTheDocument();
        expect(hint).toHaveTextContent('Concepción del Uruguay');
    });

    it('auto-selects the city when the locality resolved to exactly one destination', async () => {
        // Arrange
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        // Assert: nothing selected before the import.
        expect(screen.getByTestId('property-city-mock-select')).toHaveAttribute(
            'data-selected-id',
            ''
        );

        // Act
        await triggerImport(user);

        // Assert: the single candidate was pre-filled into the (still editable)
        // City picker.
        const citySelect = screen.getByTestId('property-city-mock-select');
        expect(citySelect).toHaveAttribute(
            'data-selected-id',
            '00000000-0000-4000-8000-000000000001'
        );
        expect(citySelect).toHaveAttribute('data-selected-label', 'Concepción del Uruguay');
    });

    it('does NOT auto-select the city when the single match is only a heuristic guess', async () => {
        // Arrange
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        // Act
        await triggerUnconfidentDestinationImport(user);

        // Assert — one candidate, so uniqueness alone would have pre-filled it.
        // "San José de Feliciano" is NOT "San José": a confident-only gate is
        // what keeps the wrong destinationId out of the payload (HOS-286).
        expect(screen.getByTestId('property-city-mock-select')).toHaveAttribute(
            'data-selected-id',
            ''
        );
        const hint = screen.getByTestId('destination-hint');
        expect(hint).toHaveTextContent('San José');
        // ...and the UI must NOT claim it auto-selected anything.
        expect(hint).not.toHaveTextContent(/Autoseleccionamos/i);
        expect(hint).toHaveTextContent(/Elegí el destino manualmente/i);
    });

    it('clears a previously auto-selected city when a later import is not confident', async () => {
        // Arrange — the host imports one URL, then a different one. Making the
        // auto-select conditional introduced a stale-state path: the field kept
        // the FIRST city while the banner below told the host to pick one, and
        // that stale destinationId is what would be submitted (HOS-286).
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        await triggerImport(user);
        expect(screen.getByTestId('property-city-mock-select')).toHaveAttribute(
            'data-selected-id',
            '00000000-0000-4000-8000-000000000001'
        );

        // Act — second import, heuristic match only.
        await act(async () => {
            await user.click(screen.getByTestId('stub-trigger-import-unconfident-destination'));
        });

        // Assert — the field agrees with the banner: nothing selected.
        expect(screen.getByTestId('property-city-mock-select')).toHaveAttribute(
            'data-selected-id',
            ''
        );
        expect(screen.getByTestId('destination-hint')).toHaveTextContent(
            /Elegí el destino manualmente/i
        );
    });

    it('does NOT clear the city when a later import carries no destination hint', async () => {
        // Arrange — a blocked site / `source: 'none'` response has no hint at
        // all. Clearing on it would wipe a city the host had just picked by
        // hand, with the banner disappearing at the same moment so there is no
        // visible explanation (HOS-286 judgment-day).
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        await user.click(screen.getByTestId('import-toggle'));
        // Host picks a city manually.
        await user.click(screen.getByTestId('property-city-mock-select'));
        expect(screen.getByTestId('property-city-mock-select')).toHaveAttribute(
            'data-selected-id',
            '11111111-1111-4111-8111-111111111111'
        );

        // Act — an import whose response carries no destinationHint.
        await act(async () => {
            await user.click(screen.getByTestId('stub-trigger-import-price-conversion'));
        });

        // Assert — the manual choice survives.
        expect(screen.getByTestId('property-city-mock-select')).toHaveAttribute(
            'data-selected-id',
            '11111111-1111-4111-8111-111111111111'
        );
    });

    it('does NOT auto-select the city when a CONFIDENT match is still ambiguous', async () => {
        // Arrange — the other half of the `length === 1 && confident` gate.
        // Two catalog rows share a normalized name, so the exact tier returns
        // both: confident, but there is still nothing to pick (HOS-286).
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        // Act
        await user.click(screen.getByTestId('import-toggle'));
        await act(async () => {
            await user.click(screen.getByTestId('stub-trigger-import-confident-ambiguous'));
        });

        // Assert
        expect(screen.getByTestId('property-city-mock-select')).toHaveAttribute(
            'data-selected-id',
            ''
        );
        expect(screen.getByTestId('destination-hint')).toHaveTextContent(
            /Elegí el destino manualmente/i
        );
    });

    it('does NOT auto-select the city when the locality resolved to several destinations', async () => {
        // Arrange
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        // Act
        await triggerAmbiguousDestinationImport(user);

        // Assert: no guess was made — the search does not rank, so picking the
        // first of two would seed the wrong city (HOS-286).
        expect(screen.getByTestId('property-city-mock-select')).toHaveAttribute(
            'data-selected-id',
            ''
        );
        // Both candidates are still offered as suggestions.
        const hint = screen.getByTestId('destination-hint');
        expect(hint).toHaveTextContent('Villa Elisa');
        expect(hint).toHaveTextContent('Villa Paranacito');
        expect(hint).toHaveTextContent(/Elegí el destino manualmente/i);
    });

    it('surfaces the price-conversion advisory banner when response carries priceConversion (BETA-181)', async () => {
        // Arrange
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        // Assert: banner absent before import.
        expect(screen.queryByTestId('price-conversion-hint')).not.toBeInTheDocument();

        // Act
        await triggerPriceConversionImport(user);

        // Assert: banner renders with the original USD amount and converted ARS amount.
        const banner = screen.getByTestId('price-conversion-hint');
        expect(banner).toBeInTheDocument();
        expect(banner).toHaveTextContent('150.000');
        // The pre-filled base-price input already holds the CONVERTED ARS value,
        // not the original USD one — conversion never forces anything, it's advisory.
        expect(screen.getByTestId('extras-basePrice')).toHaveValue(150000);
    });

    it('does NOT surface the price-conversion banner when the import has no priceConversion', async () => {
        // Arrange
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        // Act
        await triggerFullImport(user);

        // Assert: FIXTURE_IMPORT_RESPONSE_FULL has an ARS price with no conversion.
        expect(screen.queryByTestId('price-conversion-hint')).not.toBeInTheDocument();
    });

    it('does NOT call the create endpoint as a result of import (no auto-save)', async () => {
        // Arrange: stub fetch so we can verify it is never invoked during import.
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        // Act: trigger the import only, do not click submit.
        await triggerImport(user);

        // Assert: fetch must NOT have been called (no submit fired).
        expect(fetchMock).not.toHaveBeenCalled();
    });
});

// ---------------------------------------------------------------------------
// SPEC-258 B-web: progressive disclosure (imported extras section)
// ---------------------------------------------------------------------------

describe('CreatePropertyMiniForm — imported extras (SPEC-258)', () => {
    it('does NOT render the extras section when no import has occurred (manual path)', () => {
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        // The extra fields section must NOT be visible on the manual path.
        expect(screen.queryByTestId('imported-extras-section')).not.toBeInTheDocument();
        expect(screen.queryByTestId('extras-description')).not.toBeInTheDocument();
        expect(screen.queryByTestId('extras-maxGuests')).not.toBeInTheDocument();
    });

    it('does NOT render the extras section when import returns only core fields (no extras)', async () => {
        // FIXTURE_IMPORT_RESPONSE has only name/summary/type — no extras.
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);
        await triggerImport(user);

        expect(screen.queryByTestId('imported-extras-section')).not.toBeInTheDocument();
    });

    it('renders the extras section when import returns extra fields', async () => {
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);
        await triggerFullImport(user);

        expect(screen.getByTestId('imported-extras-section')).toBeInTheDocument();
    });

    it('renders description textarea when import provides description', async () => {
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);
        await triggerFullImport(user);

        // Open the extras section if collapsed (it defaults to open)
        const textarea = screen.getByTestId('extras-description') as HTMLTextAreaElement;
        expect(textarea).toBeInTheDocument();
        expect(textarea.value).toBe('Descripción larga importada desde una URL de ejemplo.');
    });

    it('renders number inputs for capacity fields when imported', async () => {
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);
        await triggerFullImport(user);

        const maxGuests = screen.getByTestId('extras-maxGuests') as HTMLInputElement;
        const bedrooms = screen.getByTestId('extras-bedrooms') as HTMLInputElement;
        const beds = screen.getByTestId('extras-beds') as HTMLInputElement;
        const bathrooms = screen.getByTestId('extras-bathrooms') as HTMLInputElement;

        expect(maxGuests.value).toBe('4');
        expect(bedrooms.value).toBe('2');
        expect(beds.value).toBe('3');
        expect(bathrooms.value).toBe('1');
    });

    it('renders base price input with currency adornment when imported', async () => {
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);
        await triggerFullImport(user);

        const priceInput = screen.getByTestId('extras-basePrice') as HTMLInputElement;
        expect(priceInput.value).toBe('5000');

        const currencyAdornment = screen.getByTestId('extras-currency-adornment');
        expect(currencyAdornment).toHaveTextContent('ARS');
    });

    it('renders read-only coordinates indicator when imported', async () => {
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);
        await triggerFullImport(user);

        const coords = screen.getByTestId('extras-coordinates');
        expect(coords).toBeInTheDocument();
        expect(coords).toHaveTextContent('-32.4849');
        expect(coords).toHaveTextContent('-58.2336');
    });

    it('renders street and number inputs when imported', async () => {
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);
        await triggerFullImport(user);

        const street = screen.getByTestId('extras-street') as HTMLInputElement;
        const number = screen.getByTestId('extras-number') as HTMLInputElement;

        expect(street.value).toBe('Av. Belgrano');
        expect(number.value).toBe('123');
    });

    it('renders phone and website inputs when imported', async () => {
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);
        await triggerFullImport(user);

        const phone = screen.getByTestId('extras-phone') as HTMLInputElement;
        const website = screen.getByTestId('extras-website') as HTMLInputElement;

        expect(phone.value).toBe('+54 3442 123456');
        expect(website.value).toBe('https://ejemplo.com');
    });

    it('renders amenity count chip when resolvedAmenityIds are present', async () => {
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);
        await triggerFullImport(user);

        const chip = screen.getByTestId('extras-amenities');
        expect(chip).toBeInTheDocument();
        expect(chip).toHaveTextContent('3');
    });

    it('confidence badges render for extra imported fields', async () => {
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);
        await triggerFullImport(user);

        expect(screen.getByTestId('import-badge-description')).toBeInTheDocument();
        expect(screen.getByTestId('import-badge-maxGuests')).toBeInTheDocument();
        expect(screen.getByTestId('import-badge-basePrice')).toBeInTheDocument();
        expect(screen.getByTestId('import-badge-coordinates')).toBeInTheDocument();
        expect(screen.getByTestId('import-badge-street')).toBeInTheDocument();
        expect(screen.getByTestId('import-badge-phone')).toBeInTheDocument();
        expect(screen.getByTestId('import-badge-website')).toBeInTheDocument();
    });

    it('collapses the extras section when the toggle is clicked', async () => {
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);
        await triggerFullImport(user);

        // Section is open by default — extras visible
        expect(screen.getByTestId('extras-description')).toBeInTheDocument();

        // Click toggle to close
        await user.click(screen.getByTestId('extras-toggle'));

        // Extras body hidden (collapsed)
        expect(screen.queryByTestId('extras-description')).not.toBeInTheDocument();
    });
});

// ---------------------------------------------------------------------------
// SPEC-258 B-web: submit payload includes optional flat fields
// ---------------------------------------------------------------------------

describe('CreatePropertyMiniForm — submit payload with extras (SPEC-258)', () => {
    it('includes imported extra fields in the submit payload when present', async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(
                buildFetchResponse({
                    ok: true,
                    body: {
                        data: {
                            status: 'created',
                            accommodationId: 'abc-999',
                            accommodationSlug: 'casa-importada'
                        }
                    }
                })
            )
            .mockResolvedValueOnce(buildFetchResponse({ ok: true, body: {} }));

        vi.stubGlobal('fetch', fetchMock);

        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        // Trigger a full import (name, summary, type + all extras)
        await triggerFullImport(user);

        // Fill the required city field via the mock select
        await user.click(screen.getByTestId('property-city-mock-select'));

        // Submit
        await act(async () => {
            await user.click(getSubmitButton());
        });

        await waitFor(() => {
            expect(fetchMock).toHaveBeenCalled();
        });

        // Extract the body of the first fetch call (the onboarding start endpoint)
        const firstCall = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [
            string,
            RequestInit
        ];
        const body = JSON.parse(firstCall[1].body as string) as Record<string, unknown>;

        // Core fields
        expect(body.name).toBe('Casa Importada');
        expect(body.summary).toBe('Descripción importada desde URL.');
        expect(body.type).toBe('CABIN');

        // Optional flat extras
        expect(body.maxGuests).toBe(4);
        expect(body.bedrooms).toBe(2);
        expect(body.beds).toBe(3);
        expect(body.bathrooms).toBe(1);
        expect(body.basePrice).toBe(5000);
        expect(body.currency).toBe('ARS');
        expect(body.latitude).toBe('-32.4849');
        expect(body.longitude).toBe('-58.2336');
        expect(body.street).toBe('Av. Belgrano');
        expect(body.number).toBe('123');
        expect(body.phone).toBe('+54 3442 123456');
        expect(body.website).toBe('https://ejemplo.com');
        expect(body.amenityIds).toEqual([
            '11111111-1111-4111-8111-111111111111',
            '22222222-2222-4222-8222-222222222222',
            '33333333-3333-4333-8333-333333333333'
        ]);
    });

    it('does NOT include extra fields in the payload when no import occurred', async () => {
        // Use a `resumed` response with a valid id so the form progresses past
        // the null-id guard and we can inspect the request payload cleanly.
        const fetchMock = vi
            .fn()
            // First call: onboarding endpoint
            .mockResolvedValueOnce(
                buildFetchResponse({
                    ok: true,
                    body: {
                        data: {
                            status: 'resumed',
                            accommodationId: 'acc-manual-test',
                            accommodationSlug: 'acc-manual-test-slug'
                        }
                    }
                })
            )
            // Second call: refreshSessionFromDatabase (best-effort, swallows errors)
            .mockResolvedValueOnce(buildFetchResponse({ ok: true, body: {} }));

        vi.stubGlobal('fetch', fetchMock);

        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        // Fill the form manually (no import)
        await fillAllFields(user);

        await act(async () => {
            await user.click(getSubmitButton());
        });

        await waitFor(() => {
            expect(fetchMock).toHaveBeenCalled();
        });

        const firstCall = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [
            string,
            RequestInit
        ];
        const body = JSON.parse(firstCall[1].body as string) as Record<string, unknown>;

        // Extra fields must NOT appear in the payload on the manual path
        expect(body.maxGuests).toBeUndefined();
        expect(body.bedrooms).toBeUndefined();
        expect(body.basePrice).toBeUndefined();
        expect(body.latitude).toBeUndefined();
        expect(body.amenityIds).toBeUndefined();
    });

    it('blocks submit and shows a field error when the imported description is edited below the domain minimum (HOS-190 regression)', async () => {
        // Regression guard: `validate()` previously only checked 4 of ~15
        // payload fields by hand (name/summary/type/destinationId) — the
        // imported extras (description, maxGuests, bathrooms, street,
        // number, website, ...) reached the API completely unvalidated.
        // `AccommodationCreateDraftHttpSchema.description` requires a
        // 30-char minimum; editing the imported description down below
        // that must now block submit client-side instead of only failing
        // against the real API.
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);

        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        // Full import auto-fills name/summary/type AND auto-selects the
        // destination from `destinationHint.candidates[0]` — all four
        // required fields are already valid after this.
        await triggerFullImport(user);

        const descriptionTextarea = screen.getByTestId('extras-description') as HTMLTextAreaElement;
        await user.clear(descriptionTextarea);
        await user.type(descriptionTextarea, 'Muy corta');

        await act(async () => {
            await user.click(getSubmitButton());
        });

        // The API must never be called — validation blocks submit client-side.
        expect(fetchMock).not.toHaveBeenCalled();
        expect(await screen.findByRole('alert')).toBeInTheDocument();
    });
});

// ---------------------------------------------------------------------------
// SPEC-258 A7: Umami import analytics
// ---------------------------------------------------------------------------

describe('CreatePropertyMiniForm — import analytics (SPEC-258 A7)', () => {
    it('fires PropertyImportSucceeded event when import succeeds with extras', async () => {
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        await triggerFullImport(user);

        // trackEvent should have been called with the success event
        expect(trackEvent).toHaveBeenCalledWith('accommodation_import_completed', {
            import_source: 'booking',
            prefilled_field_count: expect.any(Number)
        });
    });

    it('fires PropertyImportSucceeded with source from the response', async () => {
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        // Base fixture has source: 'generic'
        await triggerImport(user);

        expect(trackEvent).toHaveBeenCalledWith('accommodation_import_completed', {
            import_source: 'generic',
            prefilled_field_count: expect.any(Number)
        });
    });
});

describe('CreatePropertyMiniForm — trial callout (HOS-2747)', () => {
    const TRIAL_TITLE = '21 días gratis en tu primera suscripción';

    beforeEach(() => {
        mockSubscribeDestination.mockReset();
    });

    it('shows the trial box with the interpolated length when publishing starts a trial (PUBLISH)', async () => {
        mockSubscribeDestination.mockResolvedValue({
            ok: true,
            data: { destination: 'PUBLISH', trialDays: 30 }
        });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        expect(await screen.findByText(TRIAL_TITLE)).toBeInTheDocument();
        expect(mockSubscribeDestination).toHaveBeenCalledWith({ vertical: 'accommodation' });
    });

    it('hides the trial box when the account is no longer eligible (CHECKOUT)', async () => {
        mockSubscribeDestination.mockResolvedValue({
            ok: true,
            data: { destination: 'CHECKOUT', reason: 'EMAIL_PSEUDONYM_ALREADY_USED' }
        });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        await waitFor(() => expect(mockSubscribeDestination).toHaveBeenCalled());
        await new Promise((r) => setTimeout(r, 0));
        expect(screen.queryByText(TRIAL_TITLE)).not.toBeInTheDocument();
    });

    it('hides the trial box for an owner already covered (COVERED)', async () => {
        mockSubscribeDestination.mockResolvedValue({ ok: true, data: { destination: 'COVERED' } });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        await waitFor(() => expect(mockSubscribeDestination).toHaveBeenCalled());
        await new Promise((r) => setTimeout(r, 0));
        expect(screen.queryByText(TRIAL_TITLE)).not.toBeInTheDocument();
    });

    it('fails open when the read is unresolved (signed out or failed), like the hero callout', async () => {
        mockSubscribeDestination.mockResolvedValue({ ok: false, error: { message: '401' } });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        expect(await screen.findByText(TRIAL_TITLE)).toBeInTheDocument();
    });

    it('fails open when the request throws', async () => {
        mockSubscribeDestination.mockRejectedValue(new Error('network'));
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        expect(await screen.findByText(TRIAL_TITLE)).toBeInTheDocument();
    });

    it('does not show the box before the read settles', () => {
        mockSubscribeDestination.mockReturnValue(new Promise(() => {}));
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);

        expect(screen.queryByText(TRIAL_TITLE)).not.toBeInTheDocument();
    });
});

describe('CreatePropertyMiniForm — double submit guard (HOS-2745)', () => {
    const startCalls = (fetchMock: ReturnType<typeof vi.fn>) =>
        fetchMock.mock.calls.filter(([url]) => String(url).includes('/host-onboarding/start'));

    const createdResponse = () =>
        buildFetchResponse({
            ok: true,
            body: {
                data: { status: 'created', accommodationId: 'abc-123', accommodationSlug: 's' }
            }
        });

    it('sends ONE start request when several submit events fire before the next render', async () => {
        // Arrange: a start request that never settles keeps the form mid-flight
        const fetchMock = vi.fn().mockImplementation(() => new Promise(() => {}));
        vi.stubGlobal('fetch', fetchMock);
        const user = userEvent.setup({ delay: null });
        const { container } = render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);
        await fillAllFields(user);
        const form = container.querySelector('form') as HTMLFormElement;

        // Act: 4 submits dispatched synchronously, i.e. from the same closure
        act(() => {
            for (let i = 0; i < 4; i++) fireEvent.submit(form);
        });

        // Assert
        expect(startCalls(fetchMock)).toHaveLength(1);
    });

    it('keeps the submit button busy after success while the browser navigates', async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(createdResponse())
            .mockResolvedValueOnce(buildFetchResponse({ ok: true, body: {} }));
        vi.stubGlobal('fetch', fetchMock);
        const user = userEvent.setup({ delay: null });
        const { container } = render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);
        await fillAllFields(user);

        await act(async () => {
            await user.click(getSubmitButton());
        });
        await waitFor(() => {
            expect(window.location.href).toBe('/es/mi-cuenta/propiedades/abc-123/editar/');
        });
        await act(async () => {
            fireEvent.submit(container.querySelector('form') as HTMLFormElement);
        });

        // The label changes while pending, so look the button up by its type.
        expect(container.querySelector('button[type="submit"]')).toHaveAttribute(
            'aria-busy',
            'true'
        );
        expect(startCalls(fetchMock)).toHaveLength(1);
    });

    it('releases the lock after a failed request so the host can retry', async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(buildFetchResponse({ ok: false, status: 500, body: {} }))
            .mockResolvedValueOnce(createdResponse())
            .mockResolvedValueOnce(buildFetchResponse({ ok: true, body: {} }));
        vi.stubGlobal('fetch', fetchMock);
        const user = userEvent.setup({ delay: null });
        render(<CreatePropertyMiniForm {...DEFAULT_PROPS} />);
        await fillAllFields(user);

        await act(async () => {
            await user.click(getSubmitButton());
        });
        await waitFor(() => expect(getSubmitButton()).not.toHaveAttribute('aria-busy', 'true'));
        await act(async () => {
            await user.click(getSubmitButton());
        });

        await waitFor(() => expect(startCalls(fetchMock)).toHaveLength(2));
    });
});
