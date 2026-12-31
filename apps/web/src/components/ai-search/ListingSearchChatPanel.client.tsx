/**
 * @file ListingSearchChatPanel.client.tsx
 * @description Conversational AI search panel of the venue ("Comer y salir")
 * and experience ("Experiencias") listings (HOS-3049).
 *
 * Same conversation surface as the accommodation panel (`SearchChatPanel`):
 * login gate, thread, streamed reply, error copy, monthly quota counter and
 * composer, all on the same CSS module. The difference is the result: each
 * turn previews the first results of the filtered listing page built by the web registry.
 *
 * The session is resolved client-side (`useAccountPermissions`), so host pages
 * stay session-blind.
 */

import type { AiListingSearchIntent, AiListingSearchVertical } from '@repo/schemas';
import { useCallback, useState } from 'react';
import { AiQuotaCounter } from '@/components/accommodation/AiQuotaCounter';
import { useAccountPermissions } from '@/hooks/use-account-permissions';
import { useAiChatQuota } from '@/hooks/use-ai-chat-quota';
import { LISTING_SEARCH_WEB_VERTICALS } from '@/lib/ai-search/listing-search-verticals';
import { renderChatMarkdown } from '@/lib/ai-search/render-chat-markdown';
import { isSearchLimitRefusal, resolveSearchChatError } from '@/lib/ai-search/search-chat-error';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import styles from './ListingSearchChatPanel.module.css';
import { LoginCta } from './LoginCta';
import panelStyles from './SearchChatPanel.module.css';
import { SearchResultsPreview } from './SearchResultsPreview';
import { LOW_CONFIDENCE_THRESHOLD, MAX_CONTENT_LENGTH } from './search-chat-panel.constants';
import { useListingPreview } from './useListingPreview';
import { useListingSearchChat } from './useListingSearchChat';
import { useSearchPanelScroll } from './useSearchPanelScroll';

/**
 * Props of {@link ListingSearchChatPanel}.
 *
 * @property locale - Active locale.
 * @property apiUrl - API base URL (from the Astro host).
 * @property currentUrl - Relative path + query of the page (post-login redirect).
 * @property vertical - Which listing the panel searches.
 * @property initialListingFilters - Public page filters used to start a new conversation.
 */
export interface ListingSearchChatPanelProps {
    readonly locale: SupportedLocale;
    readonly apiUrl: string;
    readonly currentUrl: string;
    readonly vertical: AiListingSearchVertical;
    readonly initialListingFilters?: AiListingSearchIntent;
}

/**
 * Venue / experience AI search panel. Mount inside `AiSearchEntry`.
 *
 * @param props - See {@link ListingSearchChatPanelProps}.
 * @returns The panel, or the login call to action for anonymous visitors.
 */
export function ListingSearchChatPanel({
    locale,
    apiUrl,
    currentUrl,
    vertical,
    initialListingFilters
}: ListingSearchChatPanelProps) {
    const { t } = createTranslations(locale);
    const copy = LISTING_SEARCH_WEB_VERTICALS[vertical];
    const [draft, setDraft] = useState('');
    const { user } = useAccountPermissions();
    const isAuthenticated = user !== null;
    const chat = useListingSearchChat({ apiUrl, locale, vertical, initialListingFilters });
    const preview = useListingPreview({
        href: isAuthenticated ? chat.resultsHref : null,
        broadenedHref: chat.broadenedHref,
        vertical,
        locale
    });
    const aiQuota = useAiChatQuota({
        kind: 'search',
        enabled: isAuthenticated,
        streaming: chat.isStreaming,
        locale,
        apiUrl
    });
    const { messagesEndRef, textareaRef } = useSearchPanelScroll({
        isAuthenticated,
        messages: chat.messages,
        currentReply: chat.currentReply
    });

    const sendText = useCallback(
        (text: string) => {
            const trimmed = text.trim();
            if (!trimmed || chat.isStreaming) return;
            chat.send(trimmed);
            setDraft('');
        },
        [chat]
    );

    const { message: displayError } = resolveSearchChatError({
        error: chat.error,
        errorCode: chat.errorCode,
        errorStatus: chat.errorStatus,
        locale,
        quota: aiQuota.quota
    });

    if (!isAuthenticated) {
        return (
            <LoginCta
                locale={locale}
                currentUrl={currentUrl}
                t={t}
            />
        );
    }

    const hasMessages = chat.messages.length > 0;
    const isLowConfidence =
        !chat.isStreaming && chat.confidence !== null && chat.confidence < LOW_CONFIDENCE_THRESHOLD;

    return (
        <section
            aria-label={t('aiSearch.chat.panelLabel', 'Panel de búsqueda conversacional con IA')}
            className={panelStyles.panel}
            data-vertical={vertical}
        >
            {hasMessages && (
                <div className={panelStyles.header}>
                    <div className={panelStyles.headerActions}>
                        <button
                            type="button"
                            className={panelStyles.iconButton}
                            onClick={chat.reset}
                            aria-label={t('aiSearch.chat.newConversation', 'Nueva conversación')}
                            title={t('aiSearch.chat.newConversation', 'Nueva conversación')}
                        >
                            ↺
                        </button>
                    </div>
                </div>
            )}

            <div className={panelStyles.body}>
                <div
                    className={panelStyles.messages}
                    role="log"
                    aria-live="polite"
                    aria-atomic="false"
                >
                    {!hasMessages && !chat.isStreaming && (
                        <div className={panelStyles.emptyState}>
                            <p className={panelStyles.emptyStateText}>
                                {t(copy.emptyState.key, copy.emptyState.fallback)}
                            </p>
                            <div
                                className={panelStyles.exampleChips}
                                data-testid="ai-search-examples"
                            >
                                <span className={panelStyles.exampleLabel}>
                                    {t('aiSearch.examples.label', 'Probá con estos ejemplos:')}
                                </span>
                                {copy.examples.map((example) => (
                                    <button
                                        key={example.key}
                                        type="button"
                                        className={panelStyles.exampleChip}
                                        onClick={() => sendText(t(example.key, example.fallback))}
                                    >
                                        {t(example.key, example.fallback)}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    {chat.messages.map((msg, idx) =>
                        msg.role === 'assistant' ? (
                            <div
                                // biome-ignore lint/suspicious/noArrayIndexKey: the thread only grows; committed indexes are stable
                                key={idx}
                                className={`${panelStyles.bubble} ${panelStyles.assistantBubble}`}
                                data-testid="ai-search-reply"
                                // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized via renderChatMarkdown (DOMPurify)
                                dangerouslySetInnerHTML={{
                                    // nosemgrep:typescript.react.security.audit.react-dangerouslysetinnerhtml.react-dangerouslysetinnerhtml
                                    __html: renderChatMarkdown({ raw: msg.content })
                                }}
                            />
                        ) : (
                            <div
                                // biome-ignore lint/suspicious/noArrayIndexKey: the thread only grows; committed indexes are stable
                                key={idx}
                                className={`${panelStyles.bubble} ${panelStyles.userBubble}`}
                            >
                                {msg.content}
                            </div>
                        )
                    )}

                    {chat.isStreaming && chat.currentReply && (
                        <div
                            className={`${panelStyles.bubble} ${panelStyles.assistantBubble} ${panelStyles.streaming}`}
                            // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized via renderChatMarkdown (DOMPurify)
                            dangerouslySetInnerHTML={{
                                // nosemgrep:typescript.react.security.audit.react-dangerouslysetinnerhtml.react-dangerouslysetinnerhtml
                                __html: renderChatMarkdown({ raw: chat.currentReply })
                            }}
                        />
                    )}

                    {chat.isStreaming && !chat.currentReply && (
                        <output className={panelStyles.thinking}>
                            <span>{t('aiSearch.chat.thinking', 'Pensando…')}</span>
                        </output>
                    )}

                    <div
                        ref={messagesEndRef}
                        aria-hidden="true"
                    />
                </div>

                {displayError && (
                    <div
                        className={panelStyles.errorBanner}
                        role="alert"
                        data-testid="ai-search-error"
                    >
                        {displayError}
                    </div>
                )}

                {isLowConfidence && (
                    <output
                        className={panelStyles.lowConfidenceNotice}
                        data-testid="ai-search-low-confidence"
                    >
                        {t(
                            'aiSearch.lowConfidenceMessage',
                            'No pudimos interpretar tu búsqueda. Probá reformularla con otras palabras.'
                        )}
                    </output>
                )}

                <div className={styles.resultsBlock}>
                    {preview.broadened && (
                        <output
                            className={styles.resultsHint}
                            data-testid="ai-search-broadened"
                        >
                            {t(
                                'aiSearch.listing.broadened',
                                'No encontramos exactamente eso; te mostramos resultados parecidos.'
                            )}
                        </output>
                    )}
                    <SearchResultsPreview
                        locale={locale}
                        href={preview.href}
                        state={preview.state}
                        vertical={vertical}
                    />
                    {chat.resultsHref !== null && chat.unappliedTerms.length > 0 && (
                        <p
                            className={styles.resultsHint}
                            data-testid="ai-search-unapplied"
                        >
                            {t('aiSearch.listing.unapplied', 'No pude filtrar por: {{terms}}', {
                                terms: chat.unappliedTerms.join(', ')
                            })}
                            {chat.unappliedTermsOmitted > 0 &&
                                ` ${t('aiSearch.listing.unappliedMore', 'y {{count}} más', {
                                    count: chat.unappliedTermsOmitted
                                })}`}
                        </p>
                    )}
                </div>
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

            <form
                className={panelStyles.composer}
                onSubmit={(e) => {
                    e.preventDefault();
                    sendText(draft);
                }}
            >
                <label
                    htmlFor="listing-search-chat-input"
                    className={panelStyles.composerLabel}
                >
                    {t('aiSearch.chat.inputLabel', 'Mensaje')}
                </label>
                <textarea
                    ref={textareaRef}
                    id="listing-search-chat-input"
                    className={panelStyles.textarea}
                    placeholder={t(copy.placeholder.key, copy.placeholder.fallback)}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            sendText(draft);
                        }
                    }}
                    disabled={chat.isStreaming || aiQuota.exhausted}
                    rows={2}
                    maxLength={MAX_CONTENT_LENGTH}
                />
                {chat.isStreaming ? (
                    <button
                        type="button"
                        className={panelStyles.stopButton}
                        onClick={chat.abort}
                        data-testid="ai-search-stop"
                    >
                        {t('aiSearch.chat.stop', 'Detener')}
                    </button>
                ) : (
                    <button
                        type="submit"
                        className={panelStyles.sendButton}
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
