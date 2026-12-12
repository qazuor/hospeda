/**
 * @file AiChatWidget.test.tsx
 * @description Component tests for the AI chat widget (SPEC-200 REQ-200-5, REQ-200-9).
 *
 * Since HOS-369 WB0-7 the widget resolves its own session instead of the page
 * wrapping its mount in `{isAuthenticated && …}`, so the session is a MOCK
 * (`@/lib/auth-cache`) that every suite here arranges as signed-in. The gate
 * itself — nothing rendered until a session resolves — has its own suite.
 *
 * Tests FAB rendering, panel open/close, a11y attributes, ESC close,
 * focus-return-to-FAB (FIX-2), expand/collapse aria-labels (FIX-4),
 * conditional send-button aria-label during streaming (FIX-4),
 * and composer textarea autofocus on open (W14).
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAuthSnapshot } from '../../helpers/auth-session';

// --- Mocks ---

vi.mock('@/lib/i18n', () => ({
    createTranslations: () => ({
        t: (key: string, fallback?: string, params?: Record<string, unknown>) => {
            const map: Record<string, string> = {
                'accommodations.aiChat.fabLabel': 'Ask AI about this accommodation',
                'accommodations.aiChat.panelLabel': 'AI Chat — Accommodation Questions',
                'accommodations.aiChat.headerDisclaimer':
                    'Responses are AI-generated and may contain errors.',
                'accommodations.aiChat.noticeLabel': 'About AI and privacy',
                'accommodations.aiChat.greeting': 'Welcome! What would you like to know?',
                'accommodations.aiChat.guestMonthlyQuota':
                    'Consultá hasta {{quota}} veces por mes.',
                'accommodations.aiChat.monthlyAllowance': '{{quota}} monthly questions',
                'accommodations.detail.listingContact.bar.inquire': 'Consult',
                'accommodations.detail.listingContact.bar.priceOnRequest': 'Ask for pricing',
                'accommodations.aiChat.priceDisclaimer':
                    'Prices and availability may have changed.',
                'accommodations.aiChat.placeholder': 'Type your question here…',
                'accommodations.aiChat.send': 'Send',
                'accommodations.aiChat.sending': 'Sending…',
                'accommodations.aiChat.thinking': 'Thinking…',
                'accommodations.aiChat.errorDefault':
                    'Could not display the response. Please try again.',
                'accommodations.aiChat.atCapMessage': "You've reached the conversation limit.",
                'accommodations.aiChat.newConversation': 'New conversation',
                'accommodations.aiChat.close': 'Close chat',
                'accommodations.aiChat.expand': 'Expand panel',
                'accommodations.aiChat.collapse': 'Collapse panel',
                // The API sends these two as i18n KEYS in `error.message`, and
                // they are the pair that must stay distinguishable: both arrive
                // under the same `LIMIT_REACHED` code.
                'accommodations.aiChat.unavailable':
                    'AI chat is not available for this accommodation',
                'accommodations.aiChat.consumerLimitReached':
                    'You reached your monthly AI chat limit. Upgrade for more access.',
                'accommodations.aiChat.consumerLimitUpgradeCta': 'View plans',
                'billing.checkout.signup.vertical.tourist': 'Tourist VIP'
            };
            return (map[key] ?? fallback ?? key).replace(/\{\{(\w+)\}\}/g, (_, name) =>
                String(params?.[name] ?? '')
            );
        },
        tPlural: (key: string, count: number) =>
            key === 'accommodations.aiChat.guestMonthlyQuota'
                ? `Consultá hasta ${count} veces por mes.`
                : `${count} monthly questions`
    })
}));

vi.mock('@/components/shared/feedback/Spinner.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));

vi.mock('@/components/shared/feedback/LoadingButton.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));

vi.mock('../../../src/components/accommodation/AiChatWidget.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));

const mockUseAccommodationChat = vi.fn();
const mockPlans = vi.fn();
const mockSubscriptions = vi.fn();
const mockPricingSituation = vi.fn();
const mockEffectiveSet = vi.fn();
vi.mock('@/lib/billing/fetch-plans', () => ({ fetchPublicPlans: () => mockPlans() }));
vi.mock('@/lib/api/endpoints-protected', () => ({
    billingSubscriptionApi: {
        listMine: () => mockSubscriptions(),
        pricingSituation: () => mockPricingSituation()
    },
    effectiveSetApi: { get: () => mockEffectiveSet() }
}));

vi.mock('@/hooks/useAccommodationChat', () => ({
    useAccommodationChat: (...args: unknown[]) => mockUseAccommodationChat(...args)
}));

const mockReadCachedAuthMe = vi.fn();
const mockFetchAuthMe = vi.fn();

vi.mock('@/lib/auth-cache', () => ({
    readCachedAuthMe: () => mockReadCachedAuthMe(),
    // A cached AUTHENTICATED snapshot resolves synchronously inside the hook's
    // mount effect. Anything else falls through to this deliberately pending
    // fetch, which is the unresolved state a guest must also see.
    fetchAuthMe: () => mockFetchAuthMe(),
    writeCachedAuthMe: () => undefined,
    resetInFlightAuthMe: () => undefined
}));

// Imported after the mocks so the module graph picks them up.
import { AiChatWidget } from '../../../src/components/accommodation/AiChatWidget';

/** Default idle state returned by most tests. */
const idleChatState = {
    state: {
        messages: [],
        currentAssistantContent: '',
        hasPartialContent: false,
        conversationId: null,
        status: 'idle' as const,
        errorMessage: null,
        errorCode: null,
        showPriceDisclaimer: false
    },
    send: vi.fn(),
    abort: vi.fn(),
    reset: vi.fn()
};

// --- Tests ---

describe('AiChatWidget', () => {
    const defaultProps = {
        entityType: 'accommodation' as const,
        entityId: '550e8400-e29b-41d4-a716-446655440000',
        locale: 'es' as const,
        apiUrl: 'http://localhost:3001'
    };

    beforeEach(() => {
        mockPlans.mockResolvedValue({
            ok: true,
            plans: [
                { vertical: 'tourist', limits: { max_ai_chat_consumer_per_month: 17 } },
                {
                    id: 'plan-gold',
                    vertical: 'tourist',
                    slug: 'paid',
                    isActive: true,
                    billingOptions: {},
                    name: 'Catalog Gold',
                    entitlements: [],
                    sortOrder: 1,
                    limits: { max_ai_chat_consumer_per_month: 271 }
                }
            ]
        });
        mockSubscriptions.mockResolvedValue({ ok: true, data: { subscriptions: [] } });
        mockPricingSituation.mockResolvedValue({ ok: true, data: { situation: 'CHECKOUT' } });
        mockEffectiveSet.mockResolvedValue({
            ok: true,
            data: { limits: { max_ai_chat_consumer_per_month: 17 } }
        });
        mockUseAccommodationChat.mockReturnValue(idleChatState);
        // Signed in by default: every suite here is about the chat UI, which
        // only exists for a signed-in visitor. The gate has its own suite below.
        mockReadCachedAuthMe.mockReset();
        mockReadCachedAuthMe.mockReturnValue(buildAuthSnapshot({ isAuthenticated: true }));
        mockFetchAuthMe.mockReset();
        mockFetchAuthMe.mockImplementation(() => new Promise(() => undefined));
    });

    describe('session gate (HOS-369 WB0-7)', () => {
        it('renders nothing while the session is unresolved', () => {
            // The SSR / edge-cached output. Nothing at all is correct here: the
            // FAB and panel are position:fixed, so appearing after hydration
            // costs no layout shift and needs no reserved space.
            mockReadCachedAuthMe.mockReturnValue(null);
            const { container } = render(<AiChatWidget {...defaultProps} />);
            expect(container).toBeEmptyDOMElement();
        });

        it('renders the FAB for a guest once /auth/me resolves as guest', async () => {
            mockReadCachedAuthMe.mockReturnValue(null);
            mockFetchAuthMe.mockResolvedValue(buildAuthSnapshot({ isAuthenticated: false }));
            render(<AiChatWidget {...defaultProps} />);
            expect(
                await screen.findByRole('button', { name: 'Ask AI about this accommodation' })
            ).toBeInTheDocument();
        });

        it('renders nothing when /auth/me fails (fail closed)', async () => {
            mockReadCachedAuthMe.mockReturnValue(null);
            mockFetchAuthMe.mockRejectedValue(new Error('network'));
            const { container } = render(<AiChatWidget {...defaultProps} />);
            await act(async () => {
                await Promise.resolve();
            });
            expect(container).toBeEmptyDOMElement();
        });

        it('renders the FAB once a session resolves', () => {
            render(<AiChatWidget {...defaultProps} />);
            expect(
                screen.getByRole('button', { name: 'Ask AI about this accommodation' })
            ).toBeInTheDocument();
        });
    });

    describe('guest upsell (HOS-2561)', () => {
        const fabName = 'Ask AI about this accommodation';
        let fetchSpy: ReturnType<typeof vi.spyOn>;

        beforeEach(() => {
            mockReadCachedAuthMe.mockReturnValue(null);
            mockFetchAuthMe.mockResolvedValue(buildAuthSnapshot({ isAuthenticated: false }));
            fetchSpy = vi.spyOn(globalThis, 'fetch');
            window.history.replaceState(null, '', '/es/alojamientos/casa-x/?a=1');
        });

        afterEach(() => {
            fetchSpy.mockRestore();
        });

        async function openAsGuest() {
            const user = userEvent.setup({ delay: null });
            render(<AiChatWidget {...defaultProps} />);
            await user.click(await screen.findByRole('button', { name: fabName }));
            return user;
        }

        it('opens the upsell panel with both CTAs returning to the current page', async () => {
            await openAsGuest();

            expect(screen.getByTestId('ai-chat-guest-upsell')).toBeInTheDocument();
            expect(await screen.findByText(/17.*por mes/)).toBeInTheDocument();
            const returnUrl = encodeURIComponent('/es/alojamientos/casa-x/?a=1');
            expect(screen.getByRole('link', { name: 'Crear cuenta gratis' })).toHaveAttribute(
                'href',
                `/es/auth/signup/?returnUrl=${returnUrl}`
            );
            expect(screen.getByRole('link', { name: 'Ingresar' })).toHaveAttribute(
                'href',
                `/es/auth/signin/?returnUrl=${returnUrl}`
            );
        });

        it('offers three sign-up chips without sending a question', async () => {
            await openAsGuest();

            const chips = screen.getAllByRole('link', { name: /^¿/ });
            expect(chips).toHaveLength(3);
            expect(chips[0]).toHaveAttribute('href', expect.stringContaining('/es/auth/signup/'));
            expect(idleChatState.send).not.toHaveBeenCalled();
        });

        it('gives the sign-in link a visible secondary border', async () => {
            await openAsGuest();

            const css = readFileSync(
                resolve(
                    __dirname,
                    '../../../src/components/accommodation/AiChatGuestUpsell.module.css'
                ),
                'utf8'
            );
            expect(css).toMatch(/\.secondary\s*\{[^}]*border:\s*1px solid/);
        });

        it('shows no composer and moves focus to the primary CTA', async () => {
            await openAsGuest();

            expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
            expect(screen.getByRole('link', { name: 'Crear cuenta gratis' })).toHaveFocus();
        });

        it('makes no request to the chat API', async () => {
            await openAsGuest();

            expect(fetchSpy).not.toHaveBeenCalled();
            expect(idleChatState.send).not.toHaveBeenCalled();
        });

        it('closes on Escape and returns focus to the FAB', async () => {
            const user = await openAsGuest();

            await user.keyboard('{Escape}');

            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
            expect(screen.getByRole('button', { name: fabName })).toHaveFocus();
        });

        it('keeps the composer for a signed-in visitor', async () => {
            mockReadCachedAuthMe.mockReturnValue(buildAuthSnapshot({ isAuthenticated: true }));
            const user = userEvent.setup({ delay: null });
            render(<AiChatWidget {...defaultProps} />);
            await user.click(screen.getByRole('button', { name: fabName }));

            expect(screen.getByRole('textbox')).toBeInTheDocument();
            expect(screen.queryByTestId('ai-chat-guest-upsell')).not.toBeInTheDocument();
        });
    });

    it('renders the FAB button with correct aria-label', () => {
        render(<AiChatWidget {...defaultProps} />);

        const fab = screen.getByRole('button', {
            name: 'Ask AI about this accommodation'
        });
        expect(fab).toBeInTheDocument();
    });

    it('opens the panel when FAB is clicked', async () => {
        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);

        const fab = screen.getByRole('button', {
            name: 'Ask AI about this accommodation'
        });
        await user.click(fab);

        // Panel should be visible with role="dialog"
        const dialog = screen.getByRole('dialog');
        expect(dialog).toBeInTheDocument();
        expect(dialog).toHaveAttribute('aria-modal', 'true');
    });

    it('panel has aria-label from i18n', async () => {
        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);

        await user.click(
            screen.getByRole('button', {
                name: 'Ask AI about this accommodation'
            })
        );

        const dialog = screen.getByRole('dialog');
        expect(dialog).toHaveAttribute('aria-label', 'AI Chat — Accommodation Questions');
    });

    it('keeps both legal disclosures in one initially collapsed notice', async () => {
        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);

        await user.click(screen.getByRole('button', { name: 'Ask AI about this accommodation' }));

        const summary = screen.getByText('About AI and privacy');
        const notice = summary.closest('details');
        expect(notice).not.toHaveAttribute('open');
        await user.click(summary);
        expect(notice).toHaveAttribute('open');
        expect(notice).toHaveTextContent('Responses are AI-generated and may contain errors.');
        expect(notice).toHaveTextContent(
            'El anfitrión puede leer las preguntas que hagas en este chat. No compartas datos personales.'
        );
    });

    it('greets signed-in users and fills the editable composer from one of three chips', async () => {
        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);
        await user.click(screen.getByRole('button', { name: 'Ask AI about this accommodation' }));

        expect(screen.getByText('Welcome! What would you like to know?')).toBeInTheDocument();
        const chips = screen.getAllByRole('button', { name: /^¿/ });
        expect(chips).toHaveLength(3);
        await user.click(chips[0]);
        expect(screen.getByRole('textbox')).toHaveValue('¿Aceptan mascotas?');
        expect(screen.getByRole('textbox')).toHaveFocus();
        expect(idleChatState.send).not.toHaveBeenCalled();
    });

    it('exposes price and opens the existing desktop contact flow', async () => {
        const user = userEvent.setup({ delay: null });
        const opened = vi.fn();
        window.addEventListener('hospeda:listing-contact:open', opened, { once: true });
        render(
            <AiChatWidget
                {...defaultProps}
                listingPrice={null}
                canConsult
            />
        );
        await user.click(screen.getByRole('button', { name: 'Ask AI about this accommodation' }));

        expect(screen.getByText('Ask for pricing')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Consult' }));
        expect(opened).toHaveBeenCalledOnce();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('shows the active paid catalog plan and its allowance without claiming unused quota', async () => {
        mockPricingSituation.mockResolvedValue({
            ok: true,
            data: { situation: 'SUBSCRIBED', status: 'ACTIVE' }
        });
        mockSubscriptions.mockResolvedValue({
            ok: true,
            data: {
                subscriptions: [
                    {
                        vertical: 'tourist',
                        status: 'ACTIVE',
                        plan: { slug: 'paid', name: 'Old name' }
                    }
                ]
            }
        });
        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);
        await user.click(screen.getByRole('button', { name: 'Ask AI about this accommodation' }));

        expect(await screen.findByText('Catalog Gold')).toBeInTheDocument();
        // The allowance line renders only once the usage read has failed, a fetch
        // independent of the plan chip: wait for it on its own (HOS-2803 T-2.4).
        expect(await screen.findByText('271 monthly questions')).toBeInTheDocument();
        expect(screen.queryByText('Old name')).not.toBeInTheDocument();
    });

    it('shows the inherited catalog plan and allowance without a direct tourist subscription', async () => {
        mockPricingSituation.mockResolvedValue({
            ok: true,
            data: { situation: 'TOURIST_VIP_INHERITED' }
        });
        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);
        await user.click(screen.getByRole('button', { name: 'Ask AI about this accommodation' }));

        expect(await screen.findByText('Catalog Gold')).toBeInTheDocument();
        // The allowance line renders only once the usage read has failed, a fetch
        // independent of the plan chip: wait for it on its own (HOS-2803 T-2.4).
        expect(await screen.findByText('271 monthly questions')).toBeInTheDocument();
        expect(screen.queryByText('17 monthly questions')).not.toBeInTheDocument();
    });

    it('falls back to the VIP label in the header when a VIP plan name cannot be resolved (CARD-037 H-1)', async () => {
        mockPricingSituation.mockResolvedValue({
            ok: true,
            data: { situation: 'SUBSCRIBED', status: 'ACTIVE' }
        });
        mockSubscriptions.mockResolvedValue({
            ok: true,
            data: {
                subscriptions: [
                    { vertical: 'tourist', status: 'ACTIVE', plan: { slug: 'gone', name: 'Gone' } }
                ]
            }
        });
        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);
        await user.click(screen.getByRole('button', { name: 'Ask AI about this accommodation' }));

        expect(await screen.findByText('Tourist VIP')).toBeInTheDocument();
    });

    it('HOS-2665 shows the VIP plan chip and the granted allowance for a permanent grant (CARD-037 H-1)', async () => {
        mockPricingSituation.mockResolvedValue({
            ok: true,
            data: {
                situation: 'GRANTED',
                planId: 'plan-gold',
                planVersionId: 'floor-gold',
                planName: 'Stored Gold',
                since: '2026-11-01T10:00:00.000Z'
            }
        });
        mockEffectiveSet.mockResolvedValue({
            ok: true,
            data: { limits: { max_ai_chat_consumer_per_month: 83 } }
        });
        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);
        await user.click(screen.getByRole('button', { name: 'Ask AI about this accommodation' }));

        expect(await screen.findByText('Catalog Gold')).toBeInTheDocument();
        // The allowance line renders only once the usage read has failed, a fetch
        // independent of the plan chip: wait for it on its own (HOS-2803 T-2.4).
        expect(await screen.findByText('83 monthly questions')).toBeInTheDocument();
        expect(screen.queryByText('Stored Gold')).not.toBeInTheDocument();
        expect(mockSubscriptions).not.toHaveBeenCalled();
    });

    it('shows the effective allowance for a grant without inventing a paid plan name', async () => {
        mockEffectiveSet.mockResolvedValue({
            ok: true,
            data: { limits: { max_ai_chat_consumer_per_month: 83 } }
        });
        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);
        await user.click(screen.getByRole('button', { name: 'Ask AI about this accommodation' }));

        expect(await screen.findByText('83 monthly questions')).toBeInTheDocument();
        expect(screen.queryByText('Catalog Gold')).not.toBeInTheDocument();
        expect(screen.queryByText('17 monthly questions')).not.toBeInTheDocument();
    });

    it('uses an opaque high-contrast pair for the disabled Send icon', async () => {
        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);
        await user.click(screen.getByRole('button', { name: 'Ask AI about this accommodation' }));

        expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
        const css = readFileSync(
            resolve(__dirname, '../../../src/components/accommodation/AiChatWidget.module.css'),
            'utf8'
        );
        expect(css).toMatch(
            /\.sendButton:disabled\s*\{[^}]*background(?:-color)?: var\(--core-card\)/
        );
        expect(css).toMatch(/\.sendButton:disabled\s*\{[^}]*color: var\(--core-foreground\)/);
        expect(css).not.toMatch(/\.sendButton:disabled\s*\{[^}]*opacity:/);
        expect(css).toMatch(/\.disclaimer\s*\{[^}]*font-size: (?:0\.75rem|12px)/);
    });

    it('displays the header disclaimer when panel is open', async () => {
        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);

        await user.click(
            screen.getByRole('button', {
                name: 'Ask AI about this accommodation'
            })
        );
        await user.click(screen.getByText('About AI and privacy'));

        expect(
            screen.getByText(/Responses are AI-generated and may contain errors\./)
        ).toBeInTheDocument();
    });

    it('closes the panel when ESC is pressed', async () => {
        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);

        await user.click(
            screen.getByRole('button', {
                name: 'Ask AI about this accommodation'
            })
        );

        expect(screen.getByRole('dialog')).toBeInTheDocument();

        await user.keyboard('{Escape}');

        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('renders the textarea with placeholder', async () => {
        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);

        await user.click(
            screen.getByRole('button', {
                name: 'Ask AI about this accommodation'
            })
        );

        const textarea = screen.getByPlaceholderText('Type your question here…');
        expect(textarea).toBeInTheDocument();
    });

    it('FAB is hidden when panel is open', async () => {
        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);

        await user.click(
            screen.getByRole('button', {
                name: 'Ask AI about this accommodation'
            })
        );

        // FAB should not be in the document when panel is open
        expect(
            screen.queryByRole('button', {
                name: 'Ask AI about this accommodation'
            })
        ).not.toBeInTheDocument();
    });

    it('does NOT steal focus to the FAB on initial mount (no-steal guard)', () => {
        // Arrange + Act: just render — do NOT interact with the widget
        render(<AiChatWidget {...defaultProps} />);

        const fab = screen.getByRole('button', {
            name: 'Ask AI about this accommodation'
        });

        // Assert: focus must NOT be on the FAB immediately after mount.
        // If the focus-return effect fired on initial render it would have called
        // fabRef.current?.focus(), making the FAB the active element.
        expect(document.activeElement).not.toBe(fab);
    });

    it('returns focus to FAB button after a real open→close transition (FIX-2 a11y)', async () => {
        // Arrange: open the panel, then close it via ESC
        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);

        const fab = screen.getByRole('button', {
            name: 'Ask AI about this accommodation'
        });

        // Precondition: focus is not on the FAB before we do anything
        expect(document.activeElement).not.toBe(fab);

        // Act: open the dialog
        await user.click(fab);
        expect(screen.getByRole('dialog')).toBeInTheDocument();

        // Act: close via ESC (triggers the open→close transition)
        await user.keyboard('{Escape}');

        // Assert: dialog is gone …
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        // … and the FAB has received focus (WCAG dialog focus-return pattern).
        const fabAfterClose = screen.getByRole('button', {
            name: 'Ask AI about this accommodation'
        });
        expect(document.activeElement).toBe(fabAfterClose);
    });

    it('expand button uses i18n aria-label (FIX-4)', async () => {
        // Arrange: open the panel
        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);

        await user.click(
            screen.getByRole('button', {
                name: 'Ask AI about this accommodation'
            })
        );

        // Assert: expand button has the i18n-driven label (not hardcoded Spanish)
        const expandBtn = screen.getByRole('button', { name: 'Expand panel' });
        expect(expandBtn).toBeInTheDocument();

        // Act: click to expand
        await user.click(expandBtn);

        // Assert: label switches to collapse
        expect(screen.getByRole('button', { name: 'Collapse panel' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Expand panel' })).not.toBeInTheDocument();
    });

    it('HOS-552 / H-139: only the expand toggle carries the mobile-hide class, not the close button', async () => {
        // The `.expandButton` class is what AiChatWidget.module.css hides below
        // the mobile breakpoint (see the sibling guard test that asserts the
        // actual CSS rule). This test guards the OTHER half: that exactly the
        // expand toggle carries it, and the close button — which shares the
        // same base `.iconButton` class — is untouched, so it stays reachable
        // on mobile.
        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);

        await user.click(screen.getByRole('button', { name: 'Ask AI about this accommodation' }));

        const expandBtn = screen.getByRole('button', { name: 'Expand panel' });
        const closeBtn = screen.getByRole('button', { name: 'Close chat' });

        expect(expandBtn.className.split(' ')).toContain('expandButton');
        expect(closeBtn.className.split(' ')).not.toContain('expandButton');
    });

    it('send button aria-label is "Sending…" while streaming and "Send" otherwise (FIX-4)', async () => {
        // Arrange: render with streaming state
        mockUseAccommodationChat.mockReturnValue({
            ...idleChatState,
            state: {
                ...idleChatState.state,
                status: 'streaming' as const
            }
        });

        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);

        await user.click(
            screen.getByRole('button', {
                name: 'Ask AI about this accommodation'
            })
        );

        // Assert: send button aria-label reflects streaming state
        const sendBtn = screen.getByRole('button', { name: 'Sending…' });
        expect(sendBtn).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
    });

    // ─── W14: Autofocus composer textarea on open ────────────────────────────

    it('W14: composer textarea receives focus (not the expand button) when panel opens', async () => {
        // This is the core W14 fix: previously focusables[0] (the expand button)
        // received focus. Now the composerTextareaRef targets the textarea directly
        // with a synchronous focus call inside the useEffect.
        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);

        const fab = screen.getByRole('button', {
            name: 'Ask AI about this accommodation'
        });

        await user.click(fab);

        const textarea = screen.getByPlaceholderText('Type your question here…');
        expect(document.activeElement).toBe(textarea);
    });

    it('W14: focus-return-to-FAB still works after textarea-focused open→close', async () => {
        // Verify that fixing the initial focus (textarea, not expand button)
        // does not break the existing WCAG focus-return-to-FAB behavior.
        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);

        const fab = screen.getByRole('button', {
            name: 'Ask AI about this accommodation'
        });

        await user.click(fab);
        expect(screen.getByRole('dialog')).toBeInTheDocument();

        await user.keyboard('{Escape}');
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

        const fabAfterClose = screen.getByRole('button', {
            name: 'Ask AI about this accommodation'
        });
        expect(document.activeElement).toBe(fabAfterClose);
    });

    // ─── T-009: send button shows Spinner, no emoji while streaming ──────────

    it('T-009: send button shows Spinner (not emoji) while streaming', async () => {
        // Arrange: streaming state
        mockUseAccommodationChat.mockReturnValue({
            ...idleChatState,
            state: {
                ...idleChatState.state,
                status: 'streaming' as const,
                currentAssistantContent: 'Hello'
            }
        });

        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);
        await user.click(screen.getByRole('button', { name: 'Ask AI about this accommodation' }));

        // No literal emoji text in the send button area
        expect(document.body.textContent).not.toContain('⏳');

        // The send button should be present (disabled, aria-label 'Sending…')
        const sendBtn = screen.getByRole('button', { name: 'Sending…' });
        expect(sendBtn).toBeDisabled();
    });

    it('T-009: send button shows arrow icon when idle (not streaming)', async () => {
        // Arrange: idle state
        mockUseAccommodationChat.mockReturnValue(idleChatState);

        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);
        await user.click(screen.getByRole('button', { name: 'Ask AI about this accommodation' }));

        // The send arrow is an icon, not a text glyph (HOS-2579 §6.7)
        const sendBtn = screen.getByRole('button', { name: 'Send' });
        expect(sendBtn).toBeInTheDocument();
        expect(sendBtn.querySelector('svg')).not.toBeNull();
        expect(sendBtn.textContent).not.toContain('↑');
    });

    it('T-009: shows thinking indicator when streaming with no assistant content yet', async () => {
        // Arrange: streaming but no currentAssistantContent → showThinking = true
        mockUseAccommodationChat.mockReturnValue({
            ...idleChatState,
            state: {
                ...idleChatState.state,
                status: 'streaming' as const,
                currentAssistantContent: ''
            }
        });

        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);
        await user.click(screen.getByRole('button', { name: 'Ask AI about this accommodation' }));

        // The thinking indicator <output> has aria-label with the i18n text
        const thinkingEl = document.querySelector('output[aria-label="Thinking…"]');
        expect(thinkingEl).not.toBeNull();
        expect(thinkingEl?.textContent).toContain('Thinking…');
    });

    it('T-009: thinking indicator is hidden once assistant content arrives', async () => {
        // Arrange: streaming WITH content — showThinking should be false
        mockUseAccommodationChat.mockReturnValue({
            ...idleChatState,
            state: {
                ...idleChatState.state,
                status: 'streaming' as const,
                currentAssistantContent: 'Here is my answer…'
            }
        });

        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);
        await user.click(screen.getByRole('button', { name: 'Ask AI about this accommodation' }));

        const thinkingEl = document.querySelector('output[aria-label="Thinking…"]');
        expect(thinkingEl).toBeNull();
    });

    // ─── Assistant markdown rendering (bug fix) ──────────────────────────────
    //
    // Regression coverage: assistant replies used to render as a plain React
    // text child, so markdown markers (**bold**) showed up literally instead
    // of being interpreted. Mirrors the equivalent SearchChatPanel coverage.

    it('renders markdown emphasis in a completed assistant message as HTML, not literal asterisks', async () => {
        mockUseAccommodationChat.mockReturnValue({
            ...idleChatState,
            state: {
                ...idleChatState.state,
                messages: [{ role: 'assistant', content: 'Tiene **wifi gratis** y pileta.' }]
            }
        });

        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);
        await user.click(screen.getByRole('button', { name: 'Ask AI about this accommodation' }));

        const bubble = document.querySelector('.assistantBubble');
        expect(bubble?.innerHTML).toContain('<strong>wifi gratis</strong>');
        expect(bubble?.textContent).not.toContain('**');
    });

    it('does NOT render markdown for a user message (kept as plain text)', async () => {
        mockUseAccommodationChat.mockReturnValue({
            ...idleChatState,
            state: {
                ...idleChatState.state,
                messages: [{ role: 'user', content: 'tiene **wifi**?' }]
            }
        });

        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);
        await user.click(screen.getByRole('button', { name: 'Ask AI about this accommodation' }));

        expect(screen.getByText('tiene **wifi**?')).toBeInTheDocument();
    });

    it('renders markdown emphasis in the live-streamed assistant content as HTML', async () => {
        mockUseAccommodationChat.mockReturnValue({
            ...idleChatState,
            state: {
                ...idleChatState.state,
                status: 'streaming' as const,
                currentAssistantContent: 'Sí, tiene **pileta climatizada**'
            }
        });

        const user = userEvent.setup({ delay: null });
        render(<AiChatWidget {...defaultProps} />);
        await user.click(screen.getByRole('button', { name: 'Ask AI about this accommodation' }));

        const bubble = document.querySelector('.streaming');
        expect(bubble?.innerHTML).toContain('<strong>pileta climatizada</strong>');
    });

    describe('error copy (HOS-292)', () => {
        /** Opens the panel with the chat hook parked in a given error state. */
        async function renderWithError(error: {
            readonly errorCode: string | null;
            readonly errorMessage: string | null;
        }) {
            mockUseAccommodationChat.mockReturnValue({
                ...idleChatState,
                state: { ...idleChatState.state, status: 'error' as const, ...error }
            });
            const user = userEvent.setup({ delay: null });
            render(<AiChatWidget {...defaultProps} />);
            await user.click(
                screen.getByRole('button', { name: 'Ask AI about this accommodation' })
            );
        }

        it('never shows a raw i18n key — the bug as reported in prod', async () => {
            // SMOKE-23-07 produced a red bubble reading literally
            // "accommodations.aiChat.unavailable". The API sends the key as the
            // message, and `t()` returns the key verbatim for a miss in
            // production, so rendering either one unresolved shows this.
            await renderWithError({
                errorCode: 'ENTITLEMENT_REQUIRED',
                errorMessage: 'accommodations.aiChat.unavailable'
            });

            expect(screen.queryByText(/accommodations\.aiChat\./)).not.toBeInTheDocument();
            expect(
                screen.getByText('AI chat is not available for this accommodation')
            ).toBeInTheDocument();
        });

        it('keeps the consumer quota message distinct from the owner-side one', async () => {
            // Both arrive as LIMIT_REACHED; only the message tells them apart,
            // and only the consumer one is actionable by the person reading it.
            await renderWithError({
                errorCode: 'LIMIT_REACHED',
                errorMessage: 'accommodations.aiChat.consumerLimitReached'
            });

            expect(
                screen.getByText('You reached your monthly AI chat limit. Upgrade for more access.')
            ).toBeInTheDocument();
            expect(screen.getByRole('link', { name: 'View plans' })).toHaveAttribute(
                'href',
                '/es/planes/turistas/precios/'
            );
        });

        it('falls back to localized copy for the code when the message is API prose', async () => {
            // The owner-side quota path sends Spanish prose rather than a key,
            // which must not be shown verbatim to an English reader.
            await renderWithError({
                errorCode: 'LIMIT_REACHED',
                errorMessage: 'El propietario ha alcanzado el límite mensual de chats de IA.'
            });

            expect(screen.queryByText(/El propietario/)).not.toBeInTheDocument();
            expect(
                screen.getByText(
                    'El chat de IA no está disponible para este alojamiento en este momento.'
                )
            ).toBeInTheDocument();
        });

        it('shows the generic message when there is nothing to resolve', async () => {
            await renderWithError({ errorCode: null, errorMessage: null });

            expect(
                screen.getByText('Could not display the response. Please try again.')
            ).toBeInTheDocument();
        });

        it('shows network copy when the transport failed', async () => {
            await renderWithError({
                errorCode: 'NETWORK_INTERRUPTED',
                errorMessage: 'HTTP 502'
            });

            expect(screen.queryByText('HTTP 502')).not.toBeInTheDocument();
            expect(screen.getByText('Se cortó la conexión. Reintentá.')).toBeInTheDocument();
        });
    });

    describe('mobile keyboard (HOS-309)', () => {
        const LAYOUT_HEIGHT = 844;
        let viewport: {
            height: number;
            offsetTop: number;
            addEventListener: (t: string, f: () => void) => void;
            removeEventListener: (t: string, f: () => void) => void;
        };
        let resizeListeners: Array<() => void>;
        /** Restored in afterEach so a stubbed viewport cannot outlive its test. */
        let originalInnerHeight: PropertyDescriptor | undefined;

        beforeEach(() => {
            originalInnerHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight');
            resizeListeners = [];
            viewport = {
                height: LAYOUT_HEIGHT,
                offsetTop: 0,
                addEventListener: (type, fn) => {
                    if (type === 'resize') resizeListeners.push(fn);
                },
                removeEventListener: () => undefined
            };
            Object.defineProperty(window, 'visualViewport', {
                configurable: true,
                value: viewport
            });
            Object.defineProperty(window, 'innerHeight', {
                configurable: true,
                value: LAYOUT_HEIGHT
            });
        });

        afterEach(() => {
            Reflect.deleteProperty(window, 'visualViewport');
            if (originalInnerHeight) {
                Object.defineProperty(window, 'innerHeight', originalInnerHeight);
            } else {
                Reflect.deleteProperty(window, 'innerHeight');
            }
        });

        async function openPanel() {
            const user = userEvent.setup({ delay: null });
            render(<AiChatWidget {...defaultProps} />);
            await user.click(
                screen.getByRole('button', { name: 'Ask AI about this accommodation' })
            );
            return screen.getByRole('dialog');
        }

        it('sizes itself to the visible viewport, not the layout one', async () => {
            const panel = await openPanel();

            expect(panel.style.getPropertyValue('--chat-visible-height')).toBe('844px');
            expect(panel.style.getPropertyValue('--chat-keyboard-inset')).toBe('0px');
            expect(panel).not.toHaveAttribute('data-keyboard-open');
        });

        it('lifts clear of the keyboard when it opens', async () => {
            const panel = await openPanel();

            await act(async () => {
                viewport.height = LAYOUT_HEIGHT - 336;
                for (const fn of resizeListeners) fn();
            });

            // The layout viewport is still 844 here, which is why `100vh` left
            // the composer buried under the keyboard.
            expect(panel.style.getPropertyValue('--chat-keyboard-inset')).toBe('336px');
            expect(panel.style.getPropertyValue('--chat-visible-height')).toBe('508px');
            expect(panel).toHaveAttribute('data-keyboard-open', 'true');
        });

        it('treats a small inset as browser chrome rather than a keyboard', async () => {
            const panel = await openPanel();

            await act(async () => {
                viewport.height = LAYOUT_HEIGHT - 60;
                for (const fn of resizeListeners) fn();
            });

            // A collapsing toolbar must not make the panel jump up.
            expect(panel).not.toHaveAttribute('data-keyboard-open');
            expect(panel.style.getPropertyValue('--chat-keyboard-inset')).toBe('60px');
        });

        it('falls back cleanly when the browser has no visualViewport', async () => {
            Reflect.deleteProperty(window, 'visualViewport');

            const panel = await openPanel();

            // No inline height at all, so the stylesheet's `100dvh` applies.
            expect(panel.style.getPropertyValue('--chat-visible-height')).toBe('');
            expect(panel.style.getPropertyValue('--chat-keyboard-inset')).toBe('0px');
        });
    });
});
