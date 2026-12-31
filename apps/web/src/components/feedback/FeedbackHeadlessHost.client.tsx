/**
 * @file FeedbackHeadlessHost.client.tsx
 * @description Headless React island for the feedback system.
 *
 * Replaces the visible FeedbackFABClient in BaseLayout. Preserves every
 * integration surface of the old FAB without rendering any visible button:
 * - Ctrl+Shift+F keyboard shortcut opens the in-page FeedbackModal.
 * - `feedback:open` CustomEvent opens the modal and replies `feedback:ack`.
 * - Both ask the `feedback-widget` flag first, on every attempt: while it is cut
 *   the visitor gets a notice instead of the form (HOS-3700).
 * - Sentry correlation bridge (lastEventId / captureFeedback) is wired
 *   identically to FeedbackFABClient.
 * - Console capture and runtime trackers (navigation history, last
 *   interactions) are installed so diagnostic context is available when the
 *   modal opens via the shortcut or the footer link.
 *
 * Design choice: in-page modal (not navigate to /[lang]/feedback/).
 * Rationale: the standalone page is reserved for error pages and direct links.
 * Using the modal preserves the shortcut UX exactly (instant, no navigation,
 * no scroll-to-top) and avoids a UX regression for keyboard users. The slim
 * form (T-005) renders automatically inside FeedbackModal/FeedbackForm.
 *
 * Renders: FeedbackModal via portal to document.body. Zero visible UI at rest.
 * Gate: callers MUST check isFeedbackEnabled() before mounting.
 * Hydration strategy: client:idle (same as the old FeedbackFABClient).
 */

import type { SentryFeedbackBridgePayload } from '@repo/feedback';
import {
    FeedbackModal,
    installRuntimeTrackers,
    useConsoleCapture,
    useKeyboardShortcut
} from '@repo/feedback';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { loadFeedbackStyles } from '@/components/feedback/load-feedback-styles';
import { UMAMI_BLOCK_PROPS } from '@/lib/analytics/recording-block';
import { isFeatureEnabled } from '@/lib/feature-flags';
import { createTranslations, DEFAULT_LOCALE, isValidLocale } from '@/lib/i18n';
import { captureFeedback, getLastEventId } from '@/lib/observability/sentry-lazy';
import { addToast } from '@/store/toast-store';

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

/**
 * Props for the headless feedback host island.
 * Same server-resolved values that BaseLayout previously passed to FeedbackFABClient.
 */
export interface FeedbackHeadlessHostProps {
    /** Base URL of the feedback API (resolved server-side via getApiUrl()) */
    readonly apiUrl: string;
    /** Git commit SHA or release tag for the current deploy */
    readonly deployVersion?: string;
    /** Authenticated user ID — undefined when not logged in */
    readonly userId?: string;
    /** Authenticated user email — undefined when not logged in */
    readonly userEmail?: string;
    /** Authenticated user display name — undefined when not logged in */
    readonly userName?: string;
    /**
     * Cloudflare Turnstile site key for the invisible bot-detection widget.
     * Passed through to FeedbackForm via formProps. When undefined, the widget
     * is not rendered (server applies fail-closed).
     */
    readonly turnstileSiteKey?: string;
}

// ---------------------------------------------------------------------------
// Sentry bridge helpers (identical to FeedbackFABClient — package stays SDK-agnostic)
// ---------------------------------------------------------------------------

/**
 * Returns the most recent Sentry event ID, if available.
 *
 * Both helpers below delegate to `sentry-lazy`, which reads the SDK only if it
 * has actually been loaded and initialised, and already swallows any SDK error.
 */
function getSentryEventId(): string | undefined {
    return getLastEventId();
}

/**
 * Mirrors a successful feedback submission into Sentry's User Feedback channel.
 * Best-effort: any SDK error is swallowed so the Linear flow is unaffected.
 */
function handleSentryFeedback(payload: SentryFeedbackBridgePayload): void {
    captureFeedback({ ...payload });
}

/**
 * Tells the visitor that reports are paused. The locale is read from the document
 * because the island outlives the page that rendered it.
 */
function showPausedNotice(): void {
    const pageLocale = document.documentElement.getAttribute('data-locale') ?? '';
    const { t } = createTranslations(isValidLocale(pageLocale) ? pageLocale : DEFAULT_LOCALE);
    addToast({ type: 'info', message: t('ui.feedback.paused') });
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/**
 * FeedbackHeadlessHost island for the Hospeda web app.
 *
 * Invisible at rest. Activates when the user presses Ctrl+Shift+F or when
 * any part of the page dispatches a `feedback:open` CustomEvent (e.g., the
 * 404/500 error pages).
 *
 * @param props - Server-resolved props passed from BaseLayout.
 */
export function FeedbackHeadlessHost({
    apiUrl,
    deployVersion,
    userId,
    userEmail,
    userName,
    turnstileSiteKey
}: FeedbackHeadlessHostProps): React.JSX.Element | null {
    // Install console.error interceptor once at mount time so errors that
    // occur before the modal is opened are still captured (GAP-031-04).
    useConsoleCapture();

    // Install navigation history + last-interaction trackers. Idempotent —
    // safe to call multiple times if the component remounts.
    useEffect(() => {
        installRuntimeTrackers();
    }, []);

    // HOS-369 W3-5: load the widget's CSS off the critical path. Called on
    // mount (not on-open) so the styles are already in place before the user
    // can trigger the modal. This island is `transition:persist`ed, so this
    // effect fires exactly once per session — `loadFeedbackStyles` re-runs
    // itself on every `astro:after-swap` to survive that. See
    // `load-feedback-styles.ts` for the full rationale.
    useEffect(() => {
        void loadFeedbackStyles();
    }, []);

    const [isOpen, setIsOpen] = useState<boolean>(false);
    const [sentryEventId, setSentryEventId] = useState<string | undefined>(undefined);

    // SPEC-099 B-1: emit `null` on SSR + first client render so the hydrated
    // tree matches the server tree. Flip to `true` after mount to allow portal.
    const [mounted, setMounted] = useState<boolean>(false);
    useEffect(() => {
        setMounted(true);
    }, []);

    // ------------------------------------------------------------------
    // Sentry event ID capture
    // ------------------------------------------------------------------

    const captureSentryEventId = useCallback(() => {
        try {
            setSentryEventId(getSentryEventId());
        } catch {
            setSentryEventId(undefined);
        }
    }, []);

    // ------------------------------------------------------------------
    // Opening: one path for the shortcut and the event
    // ------------------------------------------------------------------

    /** An attempt waiting for the flag; another one meanwhile adds nothing to it. */
    const isOpeningRef = useRef<boolean>(false);

    const requestOpen = useCallback(async (): Promise<void> => {
        // Before asking: the error banner leaves for `/feedback` without an answer in 500 ms.
        window.dispatchEvent(new CustomEvent('feedback:ack'));
        if (isOpeningRef.current) return;
        isOpeningRef.current = true;
        captureSentryEventId();
        try {
            if (await isFeatureEnabled({ key: 'feedback-widget' })) {
                setIsOpen(true);
            } else {
                showPausedNotice();
            }
        } finally {
            isOpeningRef.current = false;
        }
    }, [captureSentryEventId]);

    // Keyboard shortcut: Ctrl+Shift+F (Cmd+Shift+F on macOS). It also closes.
    const handleToggle = useCallback(() => {
        if (isOpen) {
            setIsOpen(false);
        } else {
            void requestOpen();
        }
    }, [isOpen, requestOpen]);

    useKeyboardShortcut({ onToggle: handleToggle });

    // External open request via CustomEvent (error pages, footer link, etc.)
    useEffect(() => {
        const handleExternalOpen = () => void requestOpen();
        window.addEventListener('feedback:open', handleExternalOpen);
        return () => window.removeEventListener('feedback:open', handleExternalOpen);
    }, [requestOpen]);

    // ------------------------------------------------------------------
    // Close handler
    // ------------------------------------------------------------------

    const handleClose = useCallback(() => {
        setIsOpen(false);
    }, []);

    // ------------------------------------------------------------------
    // Render: modal via portal only, no visible button
    // ------------------------------------------------------------------

    if (!mounted) return null;

    return createPortal(
        <FeedbackModal
            isOpen={isOpen}
            onClose={handleClose}
            rootDataAttributes={UMAMI_BLOCK_PROPS}
            formProps={{
                apiUrl,
                appSource: 'web',
                deployVersion,
                userId,
                userEmail,
                userName,
                sentryEventId,
                onSentryFeedback: handleSentryFeedback,
                turnstileSiteKey
            }}
        />,
        document.body
    );
}
