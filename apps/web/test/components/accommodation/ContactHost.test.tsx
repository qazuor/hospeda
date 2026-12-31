/**
 * @file ContactHost.test.tsx
 * @description Unit tests for the ContactHost React island.
 * Tests all three rendering modes, accessibility features, and error paths.
 */

import { AnalyticsEventSchemas } from '@repo/analytics';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContactHost } from '../../../src/components/accommodation/ContactHost.client';
import { buildAuthSnapshot } from '../../helpers/auth-session';

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------

vi.mock('../../../src/lib/i18n', () => ({
    createTranslations: (_locale: string) => ({
        t: (_key: string, fallback?: string, params?: Record<string, unknown>) => {
            if (_key === 'conversations.form.charCount') return `${params?.current}/${params?.max}`;
            if (params && fallback) {
                return Object.entries(params).reduce(
                    (acc, [k, v]) => acc.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v)),
                    fallback
                );
            }
            return fallback ?? _key;
        },
        tPlural: (_key: string, _count: number, fallback?: string) => fallback ?? _key
    })
}));

vi.mock('../../../src/lib/urls', () => ({
    buildUrl: ({ locale, path }: { locale: string; path?: string }) => `/${locale}/${path ?? ''}/`
}));

vi.mock('../../../src/components/accommodation/ContactHost.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));

vi.mock('../../../src/components/shared/feedback/Spinner.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));

vi.mock('../../../src/components/shared/feedback/LoadingButton.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));

const trackEventSpy = vi.fn();

vi.mock('../../../src/lib/analytics/umami-client', () => ({
    trackEvent: (...args: unknown[]) => trackEventSpy(...args)
}));

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const ACCOMMODATION_META = {
    type: 'CABIN',
    destinationId: 'dest-colon',
    destinationName: 'Colón',
    price: 12000,
    currency: 'ARS',
    ownerId: 'owner-9'
} as const;

const ACTIVE_ACCOMMODATION = {
    id: 'acc-001',
    deletedAt: null,
    ...ACCOMMODATION_META
};

const DELETED_ACCOMMODATION = {
    id: 'acc-001',
    deletedAt: '2024-01-01T00:00:00Z',
    ...ACCOMMODATION_META
};

const CURRENT_USER = { id: 'user-001', name: 'Ana', email: 'ana@example.com' };

const LOCALE = 'es' as const;

// HOS-369 WB0-4: the island resolves the visitor client-side via
// `useAccountPermissions`, which reads `auth-cache`. The `currentUser` prop is
// gone — a visitor's name and e-mail must never be baked into cacheable HTML.
// See test/helpers/auth-session.ts.
const mockReadCachedAuthMe = vi.fn();

vi.mock('@/lib/auth-cache', () => ({
    readCachedAuthMe: () => mockReadCachedAuthMe(),
    fetchAuthMe: () => new Promise(() => undefined),
    writeCachedAuthMe: () => undefined,
    resetInFlightAuthMe: () => undefined
}));

// HOS-369 WB0-7: `existingConversationId` stopped being an SSR prop too — it is
// the same per-visitor lookup, now shared with ReviewSidebarCard through the
// store. Default: no conversation, which is the guest and fail-closed answer.
const mockConversation = vi.fn(() => ({
    conversationId: null as string | null,
    hasConversation: false,
    isResolving: false
}));

vi.mock('@/store/accommodation-conversation-store', () => ({
    useAccommodationConversation: (params: { readonly accommodationId: string }) =>
        mockConversation(params)
}));

/** Arrange the session the island will resolve. */
function arrangeSession(isAuthenticated: boolean): void {
    mockReadCachedAuthMe.mockReturnValue(
        buildAuthSnapshot({
            isAuthenticated,
            id: CURRENT_USER.id,
            name: CURRENT_USER.name,
            email: CURRENT_USER.email
        })
    );
}

/**
 * Arrange the visitor's existing conversation with this accommodation.
 *
 * HOS-369 WB0-7: this used to be the SSR `existingConversationId` prop. It is
 * now resolved client-side and shared with `ReviewSidebarCard` through the
 * store, so tests control it by mocking the store rather than passing a prop.
 * Defaults to "none", which is both the guest answer and the fail-closed one.
 */
function arrangeConversation(conversationId: string | null = null): void {
    mockConversation.mockReturnValue({
        conversationId,
        hasConversation: conversationId !== null,
        isResolving: false
    });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('ContactHost', () => {
    it.each([
        ['venue', 'venueId'],
        ['experience', 'experienceId']
    ] as const)('submits an anonymous inquiry to the %s FK only', async (vertical, key) => {
        const fetchMock = vi
            .spyOn(globalThis, 'fetch')
            .mockResolvedValue(
                new Response(
                    JSON.stringify({ success: true, data: { status: 'pending_verification' } }),
                    { status: 200 }
                )
            );
        render(
            <ContactHost
                accommodation={ACTIVE_ACCOMMODATION}
                locale={LOCALE}
                vertical={vertical}
            />
        );
        fireEvent.change(screen.getByLabelText(/name/i), { target: { value: 'Ana' } });
        fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'ana@example.org' } });
        fireEvent.change(screen.getByRole('textbox', { name: /message/i }), {
            target: { value: 'Hola' }
        });

        const form = screen.getByRole('textbox', { name: /message/i }).closest('form');
        if (!form) throw new Error('Contact form missing');
        await act(async () => {
            fireEvent.submit(form);
        });

        const [, request] =
            fetchMock.mock.calls.find(([url]) =>
                String(url).endsWith('/public/conversations/initiate')
            ) ?? [];
        expect(JSON.parse(String(request?.body))).toMatchObject({
            [key]: ACTIVE_ACCOMMODATION.id,
            message: 'Hola'
        });
        expect(JSON.parse(String(request?.body))).not.toHaveProperty('accommodationId');
    });
    beforeEach(() => {
        // Default: an anonymous visitor — the variant a cached page must render.
        // Tests covering the signed-in modes call `arrangeSession(true)`.
        arrangeSession(false);
        // Reset explicitly: `mockReturnValue` persists across tests, so without
        // this the one Mode C case would put its conversation id into every
        // later test and silently turn Mode B assertions into Mode C ones.
        arrangeConversation(null);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    // -------------------------------------------------------------------------
    // Mode determination
    // -------------------------------------------------------------------------

    describe('rendering modes', () => {
        it('Mode A: renders 4 fields when no currentUser prop', () => {
            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );
            expect(screen.getByLabelText(/name/i, { exact: false })).toBeInTheDocument();
            expect(screen.getByLabelText(/email/i, { exact: false })).toBeInTheDocument();
            expect(screen.getByLabelText(/phone/i, { exact: false })).toBeInTheDocument();
            expect(screen.getByRole('textbox', { name: /message/i })).toBeInTheDocument();
        });

        it('Mode B: renders only the message field for a signed-in visitor with no conversation', () => {
            arrangeSession(true);
            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );
            // Name and email inputs should NOT be present
            expect(screen.queryByLabelText(/name/i, { exact: false })).not.toBeInTheDocument();
            expect(screen.queryByLabelText(/email/i, { exact: false })).not.toBeInTheDocument();
            // But message textarea should be present
            expect(screen.getByRole('textbox')).toBeInTheDocument();
        });

        it('Mode C: renders the view-existing link when the store resolves a conversation', () => {
            arrangeSession(true);
            arrangeConversation('conv-999');
            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );
            const link = screen.getByRole('link');
            expect(link).toBeInTheDocument();
            expect(link).toHaveAttribute('href', expect.stringContaining('conv-999'));
        });

        it('does NOT render when accommodation.deletedAt is set', () => {
            const { container } = render(
                <ContactHost
                    accommodation={DELETED_ACCOMMODATION}
                    locale={LOCALE}
                />
            );
            expect(container.firstChild).toBeNull();
        });
    });

    // -------------------------------------------------------------------------
    // Character counter + submit disable
    // -------------------------------------------------------------------------

    describe('character counter', () => {
        it('describes the message length only from 90% of the limit', () => {
            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );
            // The char count span has aria-live="polite"
            const message = screen.getByRole('textbox', { name: /message/i });
            fireEvent.change(message, { target: { value: 'a'.repeat(4499) } });
            expect(message).not.toHaveAccessibleDescription();
            expect(screen.queryByText(/4499\/5000/)).not.toBeInTheDocument();

            fireEvent.change(message, { target: { value: 'a'.repeat(4500) } });
            expect(message).toHaveAccessibleDescription(/4500\/5000/);
        });

        it('disables submit button when message exceeds 5000 characters', () => {
            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );
            const textarea = screen.getByRole('textbox', { name: /message/i });
            const longMessage = 'a'.repeat(5001);
            fireEvent.change(textarea, { target: { value: longMessage } });

            const submitBtn = screen.getByRole('button');
            expect(submitBtn).toBeDisabled();
        });

        it('lists the missing fields only after a send attempt, without sending', () => {
            const fetchMock = vi.fn();
            vi.stubGlobal('fetch', fetchMock);
            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );
            const submitBtn = screen.getByRole('button');
            expect(submitBtn).toBeEnabled();
            expect(submitBtn).not.toHaveAccessibleDescription();

            fireEvent.click(submitBtn);

            expect(submitBtn).toHaveAccessibleDescription(/.+/);
            expect(screen.getByLabelText(/name/i, { exact: false })).toHaveFocus();
            expect(screen.getByLabelText(/name/i, { exact: false })).toHaveAttribute(
                'aria-invalid',
                'true'
            );
            expect(fetchMock).not.toHaveBeenCalled();
        });

        it('marks and focuses the empty message of a signed-in visitor after a send attempt', async () => {
            arrangeSession(true);
            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );
            await waitFor(() => expect(screen.queryByLabelText(/name/i)).toBeNull());
            const message = screen.getByRole('textbox', { name: /message/i });
            expect(message).toHaveAttribute('aria-invalid', 'false');

            fireEvent.click(screen.getByRole('button'));

            expect(message).toHaveFocus();
            expect(message).toHaveAttribute('aria-invalid', 'true');
            expect(message).toHaveAccessibleDescription(/.+/);
        });

        it('enables submit button when all required fields filled and under limit', () => {
            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );
            fireEvent.change(screen.getByLabelText(/name/i, { exact: false }), {
                target: { value: 'Ana' }
            });
            fireEvent.change(screen.getByLabelText(/email/i, { exact: false }), {
                target: { value: 'ana@test.com' }
            });
            fireEvent.change(screen.getByRole('textbox', { name: /message/i }), {
                target: { value: 'Hola, quiero reservar' }
            });

            const submitBtn = screen.getByRole('button');
            expect(submitBtn).not.toBeDisabled();
        });
    });

    // -------------------------------------------------------------------------
    // Error paths
    // -------------------------------------------------------------------------

    describe('422 content blocked path', () => {
        beforeEach(() => {
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValue({
                    ok: false,
                    status: 422,
                    headers: { get: () => null },
                    json: async () => ({ error: { reason: 'MESSAGE_CONTENT_BLOCKED' } })
                })
            );
        });

        it('shows inline error under message field and does NOT clear form', async () => {
            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );
            const nameInput = screen.getByLabelText(/name/i, { exact: false });
            const emailInput = screen.getByLabelText(/email/i, { exact: false });
            const messageInput = screen.getByRole('textbox', { name: /message/i });

            fireEvent.change(nameInput, { target: { value: 'Ana' } });
            fireEvent.change(emailInput, { target: { value: 'ana@test.com' } });
            fireEvent.change(messageInput, { target: { value: 'bad content' } });

            const form = document.querySelector('form')!;
            await act(async () => {
                fireEvent.submit(form);
            });

            await waitFor(() => {
                expect(screen.getByRole('alert')).toBeInTheDocument();
            });

            // Form should NOT be cleared
            expect(messageInput).toHaveValue('bad content');
            expect(nameInput).toHaveValue('Ana');
        });
    });

    describe('429 rate limit path', () => {
        beforeEach(() => {
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValue({
                    ok: false,
                    status: 429,
                    headers: { get: (key: string) => (key === 'Retry-After' ? '30' : null) },
                    json: async () => ({ error: { reason: 'RATE_LIMIT_EXCEEDED' } })
                })
            );
        });

        it('shows retry-after countdown on 429 response', async () => {
            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );
            fireEvent.change(screen.getByLabelText(/name/i, { exact: false }), {
                target: { value: 'Ana' }
            });
            fireEvent.change(screen.getByLabelText(/email/i, { exact: false }), {
                target: { value: 'ana@test.com' }
            });
            fireEvent.change(screen.getByRole('textbox', { name: /message/i }), {
                target: { value: 'test message' }
            });

            const form = document.querySelector('form')!;
            await act(async () => {
                fireEvent.submit(form);
            });

            await waitFor(() => {
                // Should show rate limit message with countdown
                const alert = screen.getByRole('alert');
                expect(alert).toBeInTheDocument();
                expect(alert.textContent).toMatch(/30s/);
            });
        });
    });

    describe('409 duplicate conversation path', () => {
        beforeEach(() => {
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValue({
                    ok: false,
                    status: 409,
                    headers: { get: () => null },
                    json: async () => ({ error: { reason: 'CONVERSATION_DUPLICATE' } })
                })
            );
        });

        it('shows duplicate notice with request-access button', async () => {
            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );
            fireEvent.change(screen.getByLabelText(/name/i, { exact: false }), {
                target: { value: 'Ana' }
            });
            fireEvent.change(screen.getByLabelText(/email/i, { exact: false }), {
                target: { value: 'ana@test.com' }
            });
            fireEvent.change(screen.getByRole('textbox', { name: /message/i }), {
                target: { value: 'test message' }
            });

            const form = document.querySelector('form')!;
            await act(async () => {
                fireEvent.submit(form);
            });

            await waitFor(() => {
                const alert = screen.getByRole('alert');
                expect(alert).toBeInTheDocument();
                // Should show a secondary "request access" button (second button after submit)
                const buttons = screen.getAllByRole('button');
                expect(buttons.length).toBeGreaterThan(0);
            });
        });
    });

    // -------------------------------------------------------------------------
    // HOS-190 slice 3: mislabeled-error bug fix. Three catch-alls used to
    // show "conversation not found" for ANY failure (uncategorized 4xx/5xx,
    // and even a network failure with no response at all). Now they resolve
    // a status/reason-appropriate message via resolveInitiateFailureMessage,
    // falling back to a generic "message send failed" — never the specific
    // "not found" text unless the response was actually a 404.
    // -------------------------------------------------------------------------

    describe('generic failure message (HOS-190 bug fix — was mislabeled "conversation not found")', () => {
        it('Mode A: surfaces the real API error (NOT conversationNotFound) for an uncategorized 400', async () => {
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValue({
                    ok: false,
                    status: 400,
                    headers: { get: () => null },
                    json: async () => ({ error: { code: 'VALIDATION_ERROR', message: 'bad' } })
                })
            );

            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );
            fireEvent.change(screen.getByLabelText(/name/i, { exact: false }), {
                target: { value: 'Ana' }
            });
            fireEvent.change(screen.getByLabelText(/email/i, { exact: false }), {
                target: { value: 'ana@test.com' }
            });
            fireEvent.change(screen.getByRole('textbox', { name: /message/i }), {
                target: { value: 'Hola, quiero reservar' }
            });

            await act(async () => {
                fireEvent.submit(document.querySelector('form')!);
            });

            await waitFor(() => {
                const alert = screen.getByRole('alert');
                // HOS-190: the real API error is now surfaced (via translateApiError's
                // code → message priority), not the blanket "conversation not found".
                expect(alert.textContent).toBe('bad');
                expect(alert.textContent).not.toBe('conversations.errors.conversationNotFound');
            });
        });

        it('Mode B: surfaces the real API error (NOT conversationNotFound) for a 500 response', async () => {
            arrangeSession(true);
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValue({
                    ok: false,
                    status: 500,
                    headers: { get: () => null },
                    json: async () => ({ error: { code: 'INTERNAL_ERROR', message: 'boom' } })
                })
            );

            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );
            fireEvent.change(screen.getByRole('textbox'), {
                target: { value: 'Hola, me interesa' }
            });

            await act(async () => {
                fireEvent.submit(document.querySelector('form')!);
            });

            await waitFor(() => {
                const alert = screen.getByRole('alert');
                // HOS-190: the real API error message is surfaced now.
                expect(alert.textContent).toBe('boom');
                expect(alert.textContent).not.toBe('conversations.errors.conversationNotFound');
            });
        });

        it('still shows conversationNotFound for an actual 404 (accommodation truly gone)', async () => {
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValue({
                    ok: false,
                    status: 404,
                    headers: { get: () => null },
                    json: async () => ({ error: { code: 'NOT_FOUND' } })
                })
            );

            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );
            fireEvent.change(screen.getByLabelText(/name/i, { exact: false }), {
                target: { value: 'Ana' }
            });
            fireEvent.change(screen.getByLabelText(/email/i, { exact: false }), {
                target: { value: 'ana@test.com' }
            });
            fireEvent.change(screen.getByRole('textbox', { name: /message/i }), {
                target: { value: 'Hola, quiero reservar' }
            });

            await act(async () => {
                fireEvent.submit(document.querySelector('form')!);
            });

            await waitFor(() => {
                expect(screen.getByRole('alert').textContent).toBe(
                    'conversations.errors.conversationNotFound'
                );
            });
        });

        it('Mode A: shows the generic messageSendFailed text (NOT conversationNotFound) on a network failure', async () => {
            vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network down')));

            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );
            fireEvent.change(screen.getByLabelText(/name/i, { exact: false }), {
                target: { value: 'Ana' }
            });
            fireEvent.change(screen.getByLabelText(/email/i, { exact: false }), {
                target: { value: 'ana@test.com' }
            });
            fireEvent.change(screen.getByRole('textbox', { name: /message/i }), {
                target: { value: 'Hola, quiero reservar' }
            });

            await act(async () => {
                fireEvent.submit(document.querySelector('form')!);
            });

            await waitFor(() => {
                const alert = screen.getByRole('alert');
                expect(alert.textContent).toBe('conversations.errors.messageSendFailed');
                expect(alert.textContent).not.toBe('conversations.errors.conversationNotFound');
            });
        });
    });

    // -------------------------------------------------------------------------
    // HOS-190 slice 3: client-side validation for the anonymous (Mode A) form,
    // against CreateConversationAnonSchema. Previously guestEmail only checked
    // non-empty, so a syntactically invalid email reached the network.
    // -------------------------------------------------------------------------

    describe('client-side validation (HOS-190)', () => {
        it('blocks submit and shows a field error for an invalid guestEmail format, without calling fetch', async () => {
            const fetchSpy = vi.fn();
            vi.stubGlobal('fetch', fetchSpy);

            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );
            fireEvent.change(screen.getByLabelText(/name/i, { exact: false }), {
                target: { value: 'Ana' }
            });
            fireEvent.change(screen.getByLabelText(/email/i, { exact: false }), {
                target: { value: 'not-an-email' }
            });
            fireEvent.change(screen.getByRole('textbox', { name: /message/i }), {
                target: { value: 'Hola, quiero reservar' }
            });

            await act(async () => {
                fireEvent.submit(document.querySelector('form')!);
            });

            await waitFor(() => {
                expect(screen.getByLabelText(/email/i)).toHaveAccessibleDescription(
                    'zodError.conversation.guestEmail.invalid'
                );
            });
            expect(fetchSpy).not.toHaveBeenCalled();
        });

        it('clears the guestEmail field error once the user fixes the format', async () => {
            vi.stubGlobal('fetch', vi.fn());

            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );
            const emailInput = screen.getByLabelText(/email/i, { exact: false });
            fireEvent.change(screen.getByLabelText(/name/i, { exact: false }), {
                target: { value: 'Ana' }
            });
            fireEvent.change(emailInput, { target: { value: 'not-an-email' } });
            fireEvent.change(screen.getByRole('textbox', { name: /message/i }), {
                target: { value: 'Hola, quiero reservar' }
            });

            await act(async () => {
                fireEvent.submit(document.querySelector('form')!);
            });
            await waitFor(() => {
                expect(emailInput).toHaveAccessibleDescription(
                    'zodError.conversation.guestEmail.invalid'
                );
            });

            fireEvent.change(emailInput, { target: { value: 'ana@test.com' } });
            expect(emailInput).not.toHaveAccessibleDescription();
        });

        // HOS-816 regression (HOS-837). This form carries its banner in a state
        // machine, so the reset used to happen implicitly at
        // `setSubmitState({ phase: 'submitting' })` — AFTER the validation gate.
        // A second submit that failed client-side validation therefore returned
        // with the SERVER's previous rejection still on screen, next to the
        // freshly marked field, describing something that had not just happened.
        it('retires the previous attempt’s server banner when the next submit fails validation', async () => {
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValue({
                    ok: false,
                    status: 400,
                    headers: { get: () => null },
                    json: async () => ({ error: { code: 'VALIDATION_ERROR', message: 'bad' } })
                })
            );

            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );
            const emailInput = screen.getByLabelText(/email/i, { exact: false });
            fireEvent.change(screen.getByLabelText(/name/i, { exact: false }), {
                target: { value: 'Ana' }
            });
            fireEvent.change(emailInput, { target: { value: 'ana@test.com' } });
            fireEvent.change(screen.getByRole('textbox', { name: /message/i }), {
                target: { value: 'Hola, quiero reservar' }
            });

            await act(async () => {
                fireEvent.submit(document.querySelector('form')!);
            });
            await waitFor(() => {
                expect(screen.getByRole('alert').textContent).toBe('bad');
            });

            // Second attempt: rejected client-side, so it never reaches the API
            // and nothing can overwrite the banner — only the reset can clear it.
            fireEvent.change(emailInput, { target: { value: 'not-an-email' } });
            await act(async () => {
                fireEvent.submit(document.querySelector('form')!);
            });

            await waitFor(() => {
                expect(emailInput).toHaveAccessibleDescription(
                    'zodError.conversation.guestEmail.invalid'
                );
            });
            expect(screen.queryAllByRole('alert').map((el) => el.textContent)).not.toContain('bad');
        });
    });

    // -------------------------------------------------------------------------
    // initialMessage prop (search context handoff from listing)
    // -------------------------------------------------------------------------

    // -------------------------------------------------------------------------
    // T-011 (SPEC-228): aria-busy, Spinner on submit, requestAccess guard
    // -------------------------------------------------------------------------

    describe('T-011 — submit loading state (SPEC-228)', () => {
        it('T-011: submit button has aria-busy=true while submitting', async () => {
            // Arrange: never-resolving fetch so we stay in the submitting phase
            vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})));

            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );

            fireEvent.change(screen.getByLabelText(/name/i, { exact: false }), {
                target: { value: 'Ana' }
            });
            fireEvent.change(screen.getByLabelText(/email/i, { exact: false }), {
                target: { value: 'ana@test.com' }
            });
            fireEvent.change(screen.getByRole('textbox', { name: /message/i }), {
                target: { value: 'Hola, me interesa' }
            });

            await act(async () => {
                fireEvent.submit(document.querySelector('form')!);
            });

            const submitBtn = screen.getByRole('button');
            expect(submitBtn).toHaveAttribute('aria-busy', 'true');
        });

        it('T-011: submit button shows Spinner (not "...") while submitting', async () => {
            vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})));

            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );

            fireEvent.change(screen.getByLabelText(/name/i, { exact: false }), {
                target: { value: 'Ana' }
            });
            fireEvent.change(screen.getByLabelText(/email/i, { exact: false }), {
                target: { value: 'ana@test.com' }
            });
            fireEvent.change(screen.getByRole('textbox', { name: /message/i }), {
                target: { value: 'Hola, me interesa' }
            });

            await act(async () => {
                fireEvent.submit(document.querySelector('form')!);
            });

            // Must not show literal '...' text
            expect(document.body.textContent).not.toContain('...');
            // Spinner (decorative, no label) renders with aria-hidden="true" and class "spinner"
            const spinnerEl = document.querySelector('[aria-hidden="true"].spinner');
            expect(spinnerEl).toBeInTheDocument();
        });

        it('T-011: submit button shows label text "Enviando…" while submitting', async () => {
            vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})));

            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );

            fireEvent.change(screen.getByLabelText(/name/i, { exact: false }), {
                target: { value: 'Ana' }
            });
            fireEvent.change(screen.getByLabelText(/email/i, { exact: false }), {
                target: { value: 'ana@test.com' }
            });
            fireEvent.change(screen.getByRole('textbox', { name: /message/i }), {
                target: { value: 'Hola, me interesa' }
            });

            await act(async () => {
                fireEvent.submit(document.querySelector('form')!);
            });

            expect(screen.getByText('Enviando…')).toBeInTheDocument();
        });
    });

    describe('T-011 — requestAccess double-submit guard (SPEC-228)', () => {
        it('T-011: requestAccess button shows loading state while in-flight', async () => {
            // First set up duplicate state
            vi.stubGlobal(
                'fetch',
                vi
                    .fn()
                    // First call: submit form → 409 duplicate
                    .mockResolvedValueOnce({
                        ok: false,
                        status: 409,
                        headers: { get: () => null },
                        json: async () => ({ error: { reason: 'CONVERSATION_DUPLICATE' } })
                    })
                    // Second call: requestAccess → deferred (never resolves, so we stay in loading)
                    .mockReturnValueOnce(new Promise(() => {}))
            );

            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );

            // Fill and submit form to get to duplicate state
            fireEvent.change(screen.getByLabelText(/name/i, { exact: false }), {
                target: { value: 'Ana' }
            });
            fireEvent.change(screen.getByLabelText(/email/i, { exact: false }), {
                target: { value: 'ana@test.com' }
            });
            fireEvent.change(screen.getByRole('textbox', { name: /message/i }), {
                target: { value: 'Hola' }
            });

            await act(async () => {
                fireEvent.submit(document.querySelector('form')!);
            });

            // Wait for duplicate notice to appear
            await waitFor(() => {
                expect(screen.getByRole('alert')).toBeInTheDocument();
            });

            // Click requestAccess button (second button in DOM)
            const buttons = screen.getAllByRole('button');
            const requestAccessBtn = buttons.find((b) =>
                b.textContent?.includes('conversations.actions.requestAccess')
            );
            expect(requestAccessBtn).toBeTruthy();

            await act(async () => {
                fireEvent.click(requestAccessBtn!);
            });

            // Assert: button now shows loading state
            await waitFor(() => {
                expect(screen.getByText('Solicitando…')).toBeInTheDocument();
            });
            const loadingBtn = screen.getByRole('button', { name: /Solicitando/i });
            expect(loadingBtn).toBeDisabled();
            expect(loadingBtn).toHaveAttribute('aria-busy', 'true');
        });
    });

    describe('initialMessage prop', () => {
        it('Mode A: pre-fills the message textarea when initialMessage is provided', () => {
            const prefilled =
                'Hola, me interesa este alojamiento. Estoy mirando del 1 al 7 de junio.';
            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                    initialMessage={prefilled}
                />
            );
            const textarea = screen.getByRole('textbox', {
                name: /message/i
            }) as HTMLTextAreaElement;
            expect(textarea.value).toBe(prefilled);
        });

        it('Mode B: pre-fills the message textarea when initialMessage is provided and user is authenticated', () => {
            arrangeSession(true);
            const prefilled = 'Hola, me interesa. Somos 2 adultos.';
            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                    initialMessage={prefilled}
                />
            );
            const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
            expect(textarea.value).toBe(prefilled);
        });

        it('leaves the textarea empty when initialMessage is undefined', () => {
            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );
            const textarea = screen.getByRole('textbox', {
                name: /message/i
            }) as HTMLTextAreaElement;
            expect(textarea.value).toBe('');
        });
    });

    // -------------------------------------------------------------------------
    // Umami analytics — booking_request_sent (fires only on success)
    // -------------------------------------------------------------------------

    describe('booking_request_sent analytics event', () => {
        beforeEach(() => {
            trackEventSpy.mockClear();
            // JSDOM blocks direct assignment to window.location.href — stub it
            // so Mode B's redirect on success doesn't throw.
            Object.defineProperty(window, 'location', {
                value: { href: '', hostname: 'localhost' },
                writable: true,
                configurable: true
            });
        });

        describe.each([
            'accommodation',
            'venue',
            'experience'
        ] as const)('%s inquiry funnel', (vertical) => {
            it.each([
                { isAuthenticated: false, succeeds: true },
                { isAuthenticated: false, succeeds: false },
                { isAuthenticated: true, succeeds: true },
                { isAuthenticated: true, succeeds: false }
            ])('captures one start and one terminal event ($isAuthenticated, $succeeds)', async ({
                isAuthenticated,
                succeeds
            }) => {
                const id = '550e8400-e29b-41d4-a716-446655440000';
                const status = succeeds ? (isAuthenticated ? 201 : 200) : 404;
                const data = isAuthenticated
                    ? { conversationId: id }
                    : { status: 'pending_verification' };
                const fetchMock = vi
                    .fn()
                    .mockResolvedValue(new Response(JSON.stringify({ data }), { status }));
                vi.stubGlobal('fetch', fetchMock);
                arrangeSession(isAuthenticated);
                render(
                    <ContactHost
                        vertical={vertical}
                        accommodation={{
                            ...ACTIVE_ACCOMMODATION,
                            id,
                            destinationId: '',
                            ownerId: ''
                        }}
                        locale={LOCALE}
                        initialMessage="Is it available?"
                    />
                );
                if (!isAuthenticated) {
                    fireEvent.change(screen.getByLabelText(/name/i), { target: { value: 'Ana' } });
                    fireEvent.change(screen.getByLabelText(/email/i), {
                        target: { value: 'ana@test.com' }
                    });
                }

                await act(async () => fireEvent.submit(document.querySelector('form')!));

                const terminal = succeeds ? 'contact_owner_completed' : 'contact_owner_failed';
                expect(trackEventSpy.mock.calls.map(([name]) => name)).toEqual([
                    'contact_owner_started',
                    terminal
                ]);
                const expected = {
                    listing_id: id,
                    vertical,
                    is_authenticated: isAuthenticated,
                    entity_type: vertical.toUpperCase()
                };
                for (const [index, name] of (
                    ['contact_owner_started', terminal] as const
                ).entries()) {
                    const props = trackEventSpy.mock.calls[index]?.[1];
                    expect(props).toMatchObject(expected);
                    expect(props).not.toHaveProperty('accommodation_id');
                    expect(AnalyticsEventSchemas[name].safeParse(props).success).toBe(true);
                }
                expect(fetchMock).toHaveBeenCalledWith(
                    expect.stringContaining(
                        `/api/v1/${isAuthenticated ? 'protected' : 'public'}/conversations/initiate`
                    ),
                    expect.anything()
                );
            });
        });

        it('reports a network failure with the shared listing properties and no accommodation_id', async () => {
            const id = '550e8400-e29b-41d4-a716-446655440000';
            vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
            arrangeSession(true);
            render(
                <ContactHost
                    vertical="venue"
                    accommodation={{ ...ACTIVE_ACCOMMODATION, id }}
                    locale={LOCALE}
                    initialMessage="Is it available?"
                />
            );

            await act(async () => fireEvent.submit(document.querySelector('form')!));

            const failed = trackEventSpy.mock.calls.find(
                ([name]) => name === 'contact_owner_failed'
            )?.[1];
            expect(failed).toMatchObject({
                listing_id: id,
                vertical: 'venue',
                failure_reason: 'request_error'
            });
            expect(failed).not.toHaveProperty('accommodation_id');
            expect(AnalyticsEventSchemas.contact_owner_failed.safeParse(failed).success).toBe(true);
        });

        it('Mode A: shows the verification notice after an anonymous send (HOS-2615)', async () => {
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValue({
                    ok: true,
                    status: 200,
                    headers: { get: () => null },
                    json: async () => ({ data: { status: 'PENDING_VERIFICATION' } })
                })
            );

            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );

            fireEvent.change(screen.getByLabelText(/name/i, { exact: false }), {
                target: { value: 'Ana' }
            });
            fireEvent.change(screen.getByLabelText(/email/i, { exact: false }), {
                target: { value: 'ana@test.com' }
            });
            fireEvent.change(screen.getByRole('textbox', { name: /message/i }), {
                target: { value: 'Hola, quiero reservar' }
            });

            await act(async () => {
                fireEvent.submit(document.querySelector('form')!);
            });

            await waitFor(() => {
                expect(
                    screen.getByText('conversations.notifications.verificationSent')
                ).toBeTruthy();
            });
        });

        it('Mode A: fires booking_request_sent on successful anonymous send', async () => {
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValue({
                    ok: true,
                    status: 200,
                    headers: { get: () => null },
                    json: async () => ({ data: { status: 'PENDING_VERIFICATION' } })
                })
            );

            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );

            fireEvent.change(screen.getByLabelText(/name/i, { exact: false }), {
                target: { value: 'Ana' }
            });
            fireEvent.change(screen.getByLabelText(/email/i, { exact: false }), {
                target: { value: 'ana@test.com' }
            });
            fireEvent.change(screen.getByRole('textbox', { name: /message/i }), {
                target: { value: 'Hola, quiero reservar' }
            });

            await act(async () => {
                fireEvent.submit(document.querySelector('form')!);
            });

            await waitFor(() => {
                expect(
                    trackEventSpy.mock.calls.some((call) => call[0] === 'contact_owner_completed')
                ).toBe(true);
            });
            const bookingRequestCall = trackEventSpy.mock.calls.find(
                (call) => call[0] === 'contact_owner_completed'
            );
            expect(bookingRequestCall?.[1]).toEqual({
                listing_id: ACTIVE_ACCOMMODATION.id,
                vertical: 'accommodation',
                entity_id: ACTIVE_ACCOMMODATION.id,
                entity_type: 'ACCOMMODATION',
                destination_id: 'dest-colon',
                owner_id: 'owner-9',
                contact_method: 'platform_message',
                conversation_flow: 'anonymous',
                is_authenticated: false,
                locale: LOCALE,
                source_page: 'accommodation_detail'
            });
        });

        it('attributes a panel inquiry to its source and opening surface', async () => {
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValue({
                    ok: true,
                    status: 200,
                    json: async () => ({ data: { status: 'PENDING_VERIFICATION' } })
                })
            );
            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                    sourcePage="accommodation_contact_panel"
                    origin="bar"
                    initialMessage="Is it available?"
                />
            );
            fireEvent.change(screen.getByLabelText(/name/i), { target: { value: 'Ana' } });
            fireEvent.change(screen.getByLabelText(/email/i), {
                target: { value: 'ana@test.com' }
            });

            await act(async () => fireEvent.submit(document.querySelector('form')!));

            for (const event of ['contact_owner_started', 'contact_owner_completed']) {
                expect(trackEventSpy).toHaveBeenCalledWith(
                    event,
                    expect.objectContaining({
                        source_page: 'accommodation_contact_panel',
                        origin: 'bar'
                    })
                );
            }
        });

        it('Mode B: fires booking_request_sent when an authenticated conversation is created', async () => {
            arrangeSession(true);
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValue({
                    ok: true,
                    status: 200,
                    headers: { get: () => null },
                    json: async () => ({ data: { conversationId: 'conv-123' } })
                })
            );

            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );

            fireEvent.change(screen.getByRole('textbox'), {
                target: { value: 'Hola, me interesa' }
            });

            await act(async () => {
                fireEvent.submit(document.querySelector('form')!);
            });

            await waitFor(() => {
                expect(
                    trackEventSpy.mock.calls.some((call) => call[0] === 'contact_owner_completed')
                ).toBe(true);
            });
            const bookingRequestCall = trackEventSpy.mock.calls.find(
                (call) => call[0] === 'contact_owner_completed'
            );
            expect(bookingRequestCall?.[1]).toEqual({
                listing_id: ACTIVE_ACCOMMODATION.id,
                vertical: 'accommodation',
                entity_id: ACTIVE_ACCOMMODATION.id,
                entity_type: 'ACCOMMODATION',
                destination_id: 'dest-colon',
                owner_id: 'owner-9',
                contact_method: 'platform_message',
                conversation_flow: 'authenticated',
                is_authenticated: true,
                locale: LOCALE,
                source_page: 'accommodation_detail'
            });
        });

        it('does NOT fire booking_request_sent on a 409 duplicate response', async () => {
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValue({
                    ok: false,
                    status: 409,
                    headers: { get: () => null },
                    json: async () => ({ error: { reason: 'CONVERSATION_DUPLICATE' } })
                })
            );

            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );

            fireEvent.change(screen.getByLabelText(/name/i, { exact: false }), {
                target: { value: 'Ana' }
            });
            fireEvent.change(screen.getByLabelText(/email/i, { exact: false }), {
                target: { value: 'ana@test.com' }
            });
            fireEvent.change(screen.getByRole('textbox', { name: /message/i }), {
                target: { value: 'Hola, quiero reservar' }
            });

            await act(async () => {
                fireEvent.submit(document.querySelector('form')!);
            });

            await waitFor(() => {
                expect(screen.getByRole('alert')).toBeInTheDocument();
            });

            expect(
                trackEventSpy.mock.calls.some((call) => call[0] === 'contact_owner_completed')
            ).toBe(false);

            // Instead it fires contact_owner_failed with the enriched props.
            const duplicateCall = trackEventSpy.mock.calls.find(
                (call) => call[0] === 'contact_owner_failed'
            );
            expect(duplicateCall?.[1]).toEqual({
                listing_id: ACTIVE_ACCOMMODATION.id,
                vertical: 'accommodation',
                entity_id: ACTIVE_ACCOMMODATION.id,
                entity_type: 'ACCOMMODATION',
                destination_id: 'dest-colon',
                owner_id: 'owner-9',
                contact_method: 'platform_message',
                failure_reason: 'conversation_duplicate',
                is_authenticated: false,
                locale: LOCALE,
                source_page: 'accommodation_detail'
            });
        });

        it('fires conversation_rate_limited on a 429 response with retry_after', async () => {
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValue({
                    ok: false,
                    status: 429,
                    headers: { get: (name: string) => (name === 'Retry-After' ? '90' : null) },
                    json: async () => ({})
                })
            );

            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                />
            );

            fireEvent.change(screen.getByLabelText(/name/i, { exact: false }), {
                target: { value: 'Ana' }
            });
            fireEvent.change(screen.getByLabelText(/email/i, { exact: false }), {
                target: { value: 'ana@test.com' }
            });
            fireEvent.change(screen.getByRole('textbox', { name: /message/i }), {
                target: { value: 'Hola, quiero reservar' }
            });

            await act(async () => {
                fireEvent.submit(document.querySelector('form')!);
            });

            await waitFor(() => {
                expect(
                    trackEventSpy.mock.calls.some((call) => call[0] === 'contact_owner_failed')
                ).toBe(true);
            });
            const rateLimitedCall = trackEventSpy.mock.calls.find(
                (call) => call[0] === 'contact_owner_failed'
            );
            expect(rateLimitedCall?.[1]).toEqual({
                listing_id: ACTIVE_ACCOMMODATION.id,
                vertical: 'accommodation',
                entity_id: ACTIVE_ACCOMMODATION.id,
                entity_type: 'ACCOMMODATION',
                destination_id: 'dest-colon',
                owner_id: 'owner-9',
                is_authenticated: false,
                contact_method: 'platform_message',
                failure_reason: 'rate_limited:90',
                locale: LOCALE,
                source_page: 'accommodation_detail'
            });
            expect(
                trackEventSpy.mock.calls.some((call) => call[0] === 'contact_owner_completed')
            ).toBe(false);
        });
    });

    describe('inquiry booking fields (HOS-2534)', () => {
        function submitAuthenticated(inquiry?: {
            checkIn?: string;
            checkOut?: string;
            guests?: number;
        }) {
            arrangeSession(true);
            arrangeConversation(null);
            const fetchMock = vi
                .fn()
                .mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: {} }) });
            vi.stubGlobal('fetch', fetchMock);
            render(
                <ContactHost
                    accommodation={ACTIVE_ACCOMMODATION}
                    locale={LOCALE}
                    initialMessage="Hola, ¿está disponible?"
                    inquiry={inquiry}
                />
            );
            return fetchMock;
        }

        it('sends the fields to the protected initiate route', async () => {
            const fetchMock = submitAuthenticated({
                checkIn: '2027-01-09',
                checkOut: '2027-01-11',
                guests: 3
            });

            await act(async () => {
                fireEvent.submit(document.querySelector('form')!);
            });

            const [endpoint, options] = fetchMock.mock.calls[0];
            expect(endpoint).toMatch(/\/api\/v1\/protected\/conversations\/initiate$/);
            expect(JSON.parse(options.body)).toEqual({
                accommodationId: ACTIVE_ACCOMMODATION.id,
                message: 'Hola, ¿está disponible?',
                checkIn: '2027-01-09',
                checkOut: '2027-01-11',
                guests: 3
            });
        });

        it('sends only the message when no fields were filled', async () => {
            const fetchMock = submitAuthenticated(undefined);

            await act(async () => {
                fireEvent.submit(document.querySelector('form')!);
            });

            expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
                accommodationId: ACTIVE_ACCOMMODATION.id,
                message: 'Hola, ¿está disponible?'
            });
        });
    });
});
