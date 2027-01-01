/**
 * @file SearchChatPanel.client.tsx
 * @description Conversational AI search panel for the accommodations listing page.
 * SPEC-212 T-010.
 *
 * Renders inside one panel:
 *  - Message thread (user + assistant turns)
 *  - Live-streamed reply bubble (while isStreaming)
 *  - Thinking / loading indicator
 *  - T-011 chips mount point (filter chips — renders above results)
 *  - Results grid (accommodations matching current filters)
 *  - Error banner
 *  - Text input + send control
 *
 * Card decision: AccommodationCard.astro cannot be used inside a React island.
 * MapCardsSidebar (maps feature) carries too much map-specific state logic.
 * This component renders a compact ResultCard sub-component — same visual
 * signals (image, type, city, rating, price) but sized for the narrower panel
 * grid. This is intentional: the panel is not the listing page; it provides
 * quick-glance results, not a full browsing surface.
 *
 * apiUrl sourcing: mirrored from AiChatWidget — passed as a prop from the
 * Astro host page, which reads `PUBLIC_API_URL` at build/render time.
 * The island does not read env vars directly.
 *
 * @module SearchChatPanel
 */

import { useCallback, useMemo, useState } from 'react';
import { AiQuotaCounter } from '@/components/accommodation/AiQuotaCounter';
import { useAccountPermissions } from '@/hooks/use-account-permissions';
import { useAiChatQuota } from '@/hooks/use-ai-chat-quota';
import { buildAccommodationResultsHref } from '@/lib/ai-search/accommodation-results-href';
import { renderChatMarkdown } from '@/lib/ai-search/render-chat-markdown';
import { isSearchLimitRefusal, resolveSearchChatError } from '@/lib/ai-search/search-chat-error';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { ActiveFilterChips, resolveActiveChips } from './ActiveFilterChips';
import { LoginCta } from './LoginCta';
import { NearbyDestinationsIndicator } from './NearbyDestinationsIndicator';
import { OnboardingExamples } from './OnboardingExamples';
import styles from './SearchChatPanel.module.css';
import { SearchResultsPreview } from './SearchResultsPreview';
import { LOW_CONFIDENCE_THRESHOLD, MAX_CONTENT_LENGTH } from './search-chat-panel.constants';
import { resolveComposerPlaceholder } from './search-composer-placeholder';
import { useListingPreview } from './useListingPreview';
import { useSearchChat } from './useSearchChat';
import { useSearchPanelScroll } from './useSearchPanelScroll';

// ─── Public types ──────────────────────────────────────────────────────────────

/**
 * Props for the SearchChatPanel React island.
 *
 * @property locale - Active locale for translations and detail links.
 * @property apiUrl - Base URL of the API server (e.g. `http://localhost:3001`).
 *   Passed by the Astro host from `import.meta.env.PUBLIC_API_URL`.
 * @property currentUrl - Same-origin relative path + query of the current page,
 *   used to build the post-login redirect href. Pass
 *   `` `${Astro.url.pathname}${Astro.url.search}` `` from the host page — NOT
 *   `Astro.url.href`, which the signin page's open-redirect guard
 *   (`resolveSafeReturnPath`, HOS-1170) rejects outright, absolute URL or not
 *   (HOS-1185).
 * @property destinations - Catalog of city destinations for chip label
 *   resolution (SPEC-265 A3). A record of `{ [uuid]: name }` built from the
 *   `destinationsApi.list` result in the host page. When provided, the
 *   destination filter chip shows the real city name instead of a generic
 *   "Destino filtrado" label.
 * @property pageType - Active accommodation type from the page URL (SPEC-265 B1b).
 *   When set (e.g., 'CABIN'), a type-specific example query is prepended to the
 *   empty-state example chips, tailoring the onboarding to the user's current
 *   browsing context. Optional — falls back to the generic pool when absent.
 */
export interface SearchChatPanelProps {
    readonly locale: SupportedLocale;
    readonly apiUrl: string;
    readonly currentUrl: string;
    readonly destinations?: Readonly<Record<string, string>>;
    readonly pageType?: string;
}

// Shared constants (LOW_CONFIDENCE_THRESHOLD, MAX_CONTENT_LENGTH,
// EXAMPLE_QUERY_KEYS, TYPE_EXAMPLE_KEY) live in ./search-chat-panel.constants —
// extracted (HOS-111 follow-up) to keep this file under the repo's 500-line limit.

// ─── Main component ─────────────────────────────────────────────────────────

/**
 * SearchChatPanel — conversational AI search panel for SPEC-212.
 *
 * Consumes `useSearchChat` and renders the full conversation UI:
 * message thread, streamed reply, thinking indicator, active-filter
 * chips mount point (T-011), results grid with loading skeleton, error
 * banner, and message composer.
 *
 * This component is a React island (`.client.tsx`). Mount it with
 * `client:load` or `client:visible` from the Astro host page (T-012).
 *
 * @example
 * ```astro
 * <SearchChatPanel
 *   locale={locale}
 *   apiUrl={import.meta.env.PUBLIC_API_URL}
 *   client:load
 * />
 * ```
 */
export function SearchChatPanel({
    locale,
    apiUrl,
    currentUrl,
    destinations,
    pageType
}: SearchChatPanelProps) {
    const { t } = createTranslations(locale);
    const [draft, setDraft] = useState(
        () => new URL(currentUrl, 'https://hospeda.invalid').searchParams.get('q') ?? ''
    );

    // Session resolved client-side (HOS-369 WB0-4). Until it resolves the login
    // CTA renders — the same thing the server emits — and the panel swaps in
    // once a session is confirmed.
    const { user } = useAccountPermissions();
    const isAuthenticated = user !== null;

    const chat = useSearchChat({ apiUrl, locale });

    // The "see all" href is derived from the turn's resolved params. It is `null`
    // on an attraction/location conflict (Decision A: no preview request, no link).
    const resultsHref = useMemo(
        () =>
            chat.attractionLocationConflict === null && chat.lastSearchParams !== null
                ? buildAccommodationResultsHref({ locale, params: chat.lastSearchParams })
                : null,
        [chat.attractionLocationConflict, chat.lastSearchParams, locale]
    );

    // The preview fetches the destination listing after hydration (session-blind),
    // so the panel no longer calls the accommodations endpoint itself (HOS-3158).
    const preview = useListingPreview({
        href: isAuthenticated ? resultsHref : null,
        vertical: 'accommodation',
        locale
    });

    // Signed-in viewers read their monthly AI search balance on mount (HOS-2674).
    const aiQuota = useAiChatQuota({
        kind: 'search',
        enabled: isAuthenticated,
        streaming: chat.isStreaming,
        locale,
        apiUrl
    });

    // Composer autofocus (W14) and auto-scroll to the newest message or token.
    const { messagesEndRef, textareaRef } = useSearchPanelScroll({
        isAuthenticated,
        messages: chat.messages,
        currentReply: chat.currentReply
    });

    const handleSend = useCallback(() => {
        const text = draft.trim();
        if (!text || chat.isStreaming) return;
        chat.send(text);
        setDraft('');
    }, [draft, chat]);

    const handleKeyDown = useCallback(
        (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend();
            }
        },
        [handleSend]
    );

    // Example query click handler (SPEC-265 B1a) — sends the query immediately.
    const handleExampleClick = useCallback(
        (query: string) => {
            if (chat.isStreaming) return;
            chat.send(query);
            setDraft('');
        },
        [chat]
    );

    const hasMessages = chat.messages.length > 0;
    const showThinking = chat.isStreaming && !chat.currentReply;
    // Low-confidence notice (SPEC-265 A2): show once a turn has completed
    // (not during streaming) when EITHER the confidence is below threshold OR
    // the model extracted no usable slots — instead of showing 0 results in
    // silence. `confidence !== null` marks that a `filters` event arrived.
    // `lastTurnHadEntities` is a snapshot of THAT turn (not recomputed from the
    // mutable chip set), so removing chips by hand doesn't trip the notice.
    // No numeric badge — just the reformulation suggestion from i18n.
    const lowConfidenceSignal =
        chat.confidence !== null &&
        (chat.confidence < LOW_CONFIDENCE_THRESHOLD || !chat.lastTurnHadEntities);
    const isLowConfidence = !chat.isStreaming && lowConfidenceSignal;

    // Uninterpreted turn (HOS-983): the turn looked uninterpreted (the notice's
    // signal, deliberately WITHOUT its `!isStreaming` gate: the filters event
    // lands before `done`, and the catalog must not flash meanwhile) AND no filter
    // actually reached the search, so the accommodations GET returned the plain
    // catalog. Rendering that under "Resultados encontrados" next to a "could
    // not interpret" notice contradicts it, so the results panel is withheld.
    // "No filter reached the search" is read off the SAME chip resolution the
    // chips use (`resolveActiveChips`, which checks `lastSearchParams`), not off
    // the raw intent: an entity the mapper dropped (e.g. HOS-298 orphan
    // `locationType`) must not count as filtering. A low-confidence turn whose
    // filters DID reach the search keeps its genuinely filtered results.
    const isUninterpretedTurn =
        lowConfidenceSignal &&
        resolveActiveChips({
            filters: chat.currentFilters,
            locale,
            destinations,
            appliedParams: chat.lastSearchParams
        }).length === 0;

    // The preview block is visible once a turn produced a results href (a normal
    // `filters` event) or an attraction/location conflict (which renders the empty
    // state with no preview request). `isUninterpretedTurn` still withholds it.
    const showPreview =
        !isUninterpretedTurn && (resultsHref !== null || chat.attractionLocationConflict !== null);

    const previewItems = preview.state.kind === 'ready' ? preview.state.items : [];

    // State-aware composer placeholder (HOS-111 T-007 / OQ-5). Result count and
    // loading now come from the preview (the hook no longer fetches the list).
    const { placeholder: composerPlaceholder } = resolveComposerPlaceholder({
        t,
        isUninterpretedTurn,
        resultsCount: previewItems.length,
        hasSearched: chat.hasSearched,
        resultsLoading: preview.state.kind === 'loading'
    });

    // Classified error copy (SPEC-265 C3, HOS-2674): a monthly-quota refusal, 429 and
    // 5xx map to translated text; see `resolveSearchChatError`.
    const { message: displayError } = resolveSearchChatError({
        error: chat.error,
        errorCode: chat.errorCode,
        errorStatus: chat.errorStatus,
        locale,
        quota: aiQuota.quota
    });

    // Anonymous visitors: replace the full chat UI with a login CTA (W14).
    // See LoginCta.tsx (HOS-111 follow-up extraction).
    if (!isAuthenticated) {
        return (
            <LoginCta
                locale={locale}
                currentUrl={currentUrl}
                t={t}
            />
        );
    }

    return (
        <section
            aria-label={t('aiSearch.chat.panelLabel', 'Panel de búsqueda conversacional con IA')}
            className={styles.panel}
        >
            {/* ── Header ──────────────────────────────────────────────────
                 HOS-111 T-001: the panel no longer renders its own title —
                 the drawer wrapper (AiSearchEntry) owns the single visible
                 heading ("Búsqueda inteligente") plus the maximize/close
                 controls. This strip only carries the reset action, and is
                 omitted entirely when there is nothing to show. ─────────── */}
            {hasMessages && (
                <div className={styles.header}>
                    <div className={styles.headerActions}>
                        <button
                            type="button"
                            className={styles.iconButton}
                            onClick={chat.reset}
                            aria-label={t('aiSearch.chat.newConversation', 'Nueva conversación')}
                            title={t('aiSearch.chat.newConversation', 'Nueva conversación')}
                        >
                            ↺
                        </button>
                    </div>
                </div>
            )}

            {/* ── Body: thread + chips + results ──────────────────────── */}
            <div className={styles.body}>
                {/* Message thread */}
                <div
                    className={styles.messages}
                    role="log"
                    aria-live="polite"
                    aria-atomic="false"
                    aria-label={t(
                        'aiSearch.chat.panelLabel',
                        'Panel de búsqueda conversacional con IA'
                    )}
                >
                    {/* Empty state — before first turn, with example query chips (SPEC-265 B1a) */}
                    {!hasMessages && !chat.isStreaming && (
                        <OnboardingExamples
                            pageType={pageType}
                            t={t}
                            onExampleClick={handleExampleClick}
                        />
                    )}

                    {/* Completed message history. Assistant replies are rendered as
                        sanitized markdown (bold/lists/links); user messages stay
                        plain text — no reason to interpret markdown the user typed. */}
                    {chat.messages.map((msg, idx) =>
                        msg.role === 'assistant' ? (
                            <div
                                // biome-ignore lint/suspicious/noArrayIndexKey: message list grows monotonically; index is stable for already-committed messages
                                key={idx}
                                className={`${styles.bubble} ${styles.assistantBubble}`}
                                data-testid="ai-search-reply"
                                // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized via renderChatMarkdown (DOMPurify) before rendering
                                dangerouslySetInnerHTML={{
                                    // nosemgrep:typescript.react.security.audit.react-dangerouslysetinnerhtml.react-dangerouslysetinnerhtml
                                    __html: renderChatMarkdown({ raw: msg.content })
                                }}
                            />
                        ) : (
                            <div
                                // biome-ignore lint/suspicious/noArrayIndexKey: message list grows monotonically; index is stable for already-committed messages
                                key={idx}
                                className={`${styles.bubble} ${styles.userBubble}`}
                            >
                                {msg.content}
                            </div>
                        )
                    )}

                    {/* Live-streamed reply — shown while isStreaming and tokens are arriving */}
                    {chat.isStreaming && chat.currentReply && (
                        <div
                            className={`${styles.bubble} ${styles.assistantBubble} ${styles.streaming}`}
                            aria-live="polite"
                            // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized via renderChatMarkdown (DOMPurify) before rendering
                            dangerouslySetInnerHTML={{
                                // nosemgrep:typescript.react.security.audit.react-dangerouslysetinnerhtml.react-dangerouslysetinnerhtml
                                __html: renderChatMarkdown({ raw: chat.currentReply })
                            }}
                        />
                    )}

                    {/* Thinking indicator — shown while streaming but before first token */}
                    {showThinking && (
                        <output
                            className={styles.thinking}
                            aria-label={t('aiSearch.chat.thinking', 'Pensando…')}
                        >
                            <span>{t('aiSearch.chat.thinking', 'Pensando…')}</span>
                            <span
                                className={styles.thinkingDots}
                                aria-hidden="true"
                            >
                                <span className={styles.thinkingDot} />
                                <span className={styles.thinkingDot} />
                                <span className={styles.thinkingDot} />
                            </span>
                        </output>
                    )}

                    {/* Scroll anchor */}
                    <div
                        ref={messagesEndRef}
                        aria-hidden="true"
                    />
                </div>

                {/* Error banner — classified copy (SPEC-265 C3) */}
                {displayError && (
                    <div
                        className={styles.errorBanner}
                        role="alert"
                        aria-live="assertive"
                        data-testid="ai-search-error"
                    >
                        {displayError}
                    </div>
                )}

                {/* T-011: active-filter chips.
                     HOS-111 T-006: `appliedParams` is the last server-resolved
                     search params (what was ACTUALLY sent), so a chip never
                     renders for a slot the LLM extracted but the mapper
                     dropped (e.g. `maxGuests` — see ActiveFilterChips JSDoc). */}
                <div
                    className={styles.chipsMount}
                    data-slot="filter-chips"
                >
                    <ActiveFilterChips
                        filters={chat.currentFilters}
                        onRemove={chat.removeFilter}
                        locale={locale}
                        destinations={destinations}
                        appliedParams={chat.lastSearchParams}
                    />
                </div>

                {/* HOS-111 T-014: which nearby destinations were included (G-9) */}
                <NearbyDestinationsIndicator
                    nearbyDestinations={chat.nearbyDestinations}
                    t={t}
                />

                {/* Low-confidence notice (SPEC-265 A2) */}
                {isLowConfidence && (
                    <output
                        className={styles.lowConfidenceNotice}
                        aria-live="polite"
                        data-testid="ai-search-low-confidence"
                    >
                        {t(
                            'aiSearch.lowConfidenceMessage',
                            'No pudimos interpretar tu búsqueda. Probá reformularla con otras palabras.'
                        )}
                    </output>
                )}

                {/* Results preview (HOS-3158): the shared compact preview replaces the
                     full cards; it equals the first rows of the listing the "Ver todos"
                     link opens. */}
                {showPreview && (
                    <div
                        className={styles.results}
                        data-testid="ai-search-results"
                    >
                        {preview.typeFallback !== null && preview.typeFallback.length > 0 && (
                            <p
                                className={styles.resultsNotice}
                                data-testid="ai-search-type-fallback-notice"
                            >
                                {t(
                                    'aiSearch.chat.typeFallbackNotice',
                                    'No encontramos alojamientos de tipo {{type}} con esos filtros; te mostramos opciones parecidas.',
                                    {
                                        type: preview.typeFallback
                                            .map((type) =>
                                                t(
                                                    `accommodations.types.${type.toLowerCase()}`,
                                                    type.toLowerCase()
                                                )
                                            )
                                            .join(', ')
                                    }
                                )}
                            </p>
                        )}
                        {chat.attractionLocationConflict === null ? (
                            <SearchResultsPreview
                                locale={locale}
                                href={preview.href}
                                state={preview.state}
                                vertical="accommodation"
                            />
                        ) : (
                            <p
                                className={styles.resultsEmpty}
                                data-testid="ai-search-results-empty"
                            >
                                {t(
                                    'aiSearch.chat.resultsEmpty',
                                    'No encontramos alojamientos con esos filtros.'
                                )}
                            </p>
                        )}
                    </div>
                )}
            </div>

            {aiQuota.quota && (
                <AiQuotaCounter
                    balance={aiQuota.quota.balance}
                    resetsAt={aiQuota.quota.resetsAt}
                    locale={locale}
                    kind="search"
                    upsell={aiQuota.quota.upsell}
                    hideAtLimit={
                        Boolean(displayError) && isSearchLimitRefusal({ errorCode: chat.errorCode })
                    }
                />
            )}

            {/* ── Composer ────────────────────────────────────────────── */}
            <form
                className={styles.composer}
                onSubmit={(e) => {
                    e.preventDefault();
                    handleSend();
                }}
            >
                {/* Visually hidden label keeps the textarea accessible */}
                <label
                    htmlFor="search-chat-input"
                    className={styles.composerLabel}
                >
                    {t('aiSearch.chat.inputLabel', 'Mensaje')}
                </label>
                <textarea
                    ref={textareaRef}
                    id="search-chat-input"
                    className={styles.textarea}
                    placeholder={composerPlaceholder}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={handleKeyDown}
                    disabled={chat.isStreaming || aiQuota.exhausted}
                    rows={2}
                    maxLength={MAX_CONTENT_LENGTH}
                    aria-disabled={chat.isStreaming}
                />
                {/* Char counter (SPEC-265 C2) */}
                <span
                    className={styles.charCounter}
                    aria-live="off"
                    data-testid="ai-search-char-count"
                >
                    {t('aiSearch.charCount', '{{count}}/500', { count: draft.length })}
                </span>
                {chat.isStreaming ? (
                    /* Stop button — aborts the current stream (SPEC-265 C1) */
                    <button
                        type="button"
                        className={styles.stopButton}
                        onClick={chat.abort}
                        aria-label={t('aiSearch.chat.stop', 'Detener')}
                        data-testid="ai-search-stop"
                    >
                        {t('aiSearch.chat.stop', 'Detener')}
                    </button>
                ) : (
                    <button
                        type="submit"
                        className={styles.sendButton}
                        disabled={!draft.trim() || aiQuota.exhausted}
                        aria-label={t('aiSearch.chat.send', 'Enviar mensaje')}
                    >
                        {'↑'}
                    </button>
                )}
            </form>
        </section>
    );
}
