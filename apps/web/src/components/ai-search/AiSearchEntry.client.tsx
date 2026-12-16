/**
 * @file AiSearchEntry.client.tsx
 * @description Entry point + drawer wrapper for the AI search panel (SPEC-265 D).
 *
 * Implements the **hybrid layout** decision with progressive disclosure:
 *
 * 1. **Search-bar entry point** — a fake search input that looks like a natural
 *    part of the listing page. Clicking it opens the drawer.
 * 2. **Floating FAB** — when the search bar scrolls out of viewport, a floating
 *    action button appears in the mobile dock so AI search remains accessible.
 * 3. **Drawer overlay** — right-side on desktop, full-screen on mobile.
 *
 * Revives the previously-dead i18n keys `triggerLabel` (entry point)
 * and `panelTitle` (drawer header).
 *
 * @module AiSearchEntry
 */

import { FullscreenIcon, MinimizeIcon, SearchIcon, SparkleIcon } from '@repo/icons';
import type { AiListingSearchIntent, AiListingSearchVertical } from '@repo/schemas';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DockPortal } from '@/components/shared/dock/DockPortal';
import { useDialogHistoryBack } from '@/hooks/useDialogHistoryBack';
// Shared with every other modal-like surface (Dialog, the AI chat widget).
// This file used to keep a byte-equivalent private copy of the selector +
// boundary-only Tab cycling, so a fix to the shared trap silently left this
// one leaking (HOS-350).
import { LISTING_SEARCH_WEB_VERTICALS } from '@/lib/ai-search/listing-search-verticals';
import { FOCUSABLE_SELECTORS, trapFocus } from '@/lib/focus-trap';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import styles from './AiSearchEntry.module.css';
import { ListingSearchChatPanel } from './ListingSearchChatPanel.client';
import { SearchChatPanel } from './SearchChatPanel.client';

/**
 * Composite "search + AI" icon: a magnifying glass with a small sparkle
 * badge overlaid at the top-right corner, conveying "AI-powered search"
 * without relying on an emoji glyph (BETA-144). Both icons render solid
 * white via the `color` prop so they stay visible on the brand-primary
 * blue background of the entry point and FAB.
 *
 * @param className - Optional extra class merged onto the outer wrapper
 * (e.g. to layer sizing/animation from the caller's own CSS module class).
 */
function AiSearchCompositeIcon({ className }: { readonly className?: string }) {
    return (
        <span
            className={[styles.compositeIcon, className].filter(Boolean).join(' ')}
            aria-hidden="true"
        >
            <SearchIcon
                size={22}
                weight="bold"
                color="#fff"
                className={styles.compositeIconBase}
            />
            <SparkleIcon
                size={12}
                weight="fill"
                color="#fff"
                className={styles.compositeIconSparkle}
            />
        </span>
    );
}

/**
 * `useLayoutEffect` runs before paint (so focus restore on drawer close does
 * not flash through `document.body`), but warns during SSR. This island is
 * server-rendered by Astro before hydration, so fall back to `useEffect` on
 * the server where layout effects are a no-op anyway.
 */
const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/**
 * Props for the AiSearchEntry React island.
 *
 * All props are forwarded to the inner SearchChatPanel when the drawer
 * is open. See {@link SearchChatPanelProps} for their semantics.
 */
export interface AiSearchEntryProps {
    readonly locale: SupportedLocale;
    readonly apiUrl: string;
    readonly currentUrl: string;
    readonly destinations?: Readonly<Record<string, string>>;
    readonly pageType?: string;
    /**
     * HOS-3049: search a venue or experience listing instead of accommodation.
     * Absent = the accommodation search, unchanged.
     */
    readonly listingVertical?: AiListingSearchVertical;
    /** Initial venue or experience filters from the public listing route. */
    readonly initialListingFilters?: AiListingSearchIntent;
}

/**
 * AiSearchEntry — hybrid layout with progressive disclosure (SPEC-265 D).
 *
 * Renders a fake search-bar entry point that opens a drawer overlay.
 * When the search bar scrolls out of viewport, a floating FAB appears.
 *
 * @example
 * ```astro
 * <AiSearchEntry
 *   locale={locale}
 *   apiUrl={import.meta.env.PUBLIC_API_URL}
 *   currentUrl={`${Astro.url.pathname}${Astro.url.search}`}
 *   client:load
 * />
 * ```
 */
export function AiSearchEntry({
    locale,
    apiUrl,
    currentUrl,
    destinations,
    pageType,
    listingVertical,
    initialListingFilters
}: AiSearchEntryProps) {
    const { t } = createTranslations(locale);
    const placeholder =
        listingVertical === undefined
            ? { key: 'aiSearch.chat.placeholder', fallback: 'Ej.: cabaña con pileta' }
            : LISTING_SEARCH_WEB_VERTICALS[listingVertical].placeholder;
    const query = new URL(currentUrl, 'https://hospeda.invalid').searchParams.get('q')?.trim();
    const [isOpen, setIsOpen] = useState(false);
    const [isFabVisible, setIsFabVisible] = useState(false);
    // HOS-111 T-005: maximize toggle — widens the drawer to ~60% viewport on
    // desktop (NOT a full-screen modal), reversible. Reset on close so the
    // next open always starts at the default width.
    const [isMaximized, setIsMaximized] = useState(false);

    // Ref to the search-bar entry point — used by IntersectionObserver to
    // detect when it scrolls out of viewport and show the FAB.
    const searchBarRef = useRef<HTMLButtonElement>(null);

    // Drawer element + the element focused before opening (to restore on close).
    const drawerRef = useRef<HTMLElement>(null);
    const previousFocusRef = useRef<HTMLElement | null>(null);

    const handleOpen = useCallback((): void => setIsOpen(true), []);
    const handleClose = useCallback((): void => {
        setIsOpen(false);
        // Reset maximize state so re-opening the drawer always starts compact.
        setIsMaximized(false);
    }, []);
    const handleToggleMaximize = useCallback((): void => {
        setIsMaximized((prev) => !prev);
    }, []);

    // IntersectionObserver: show FAB when search bar leaves viewport.
    useEffect(() => {
        const target = searchBarRef.current;
        if (!target) return;

        const observer = new IntersectionObserver(
            (entries) => {
                for (const entry of entries) {
                    setIsFabVisible(!entry.isIntersecting);
                }
            },
            { threshold: 0 }
        );
        observer.observe(target);
        return () => observer.disconnect();
    }, []);

    // Back button closes the drawer instead of leaving the page (HOS-310).
    const { isTopmost } = useDialogHistoryBack({ isOpen, onClose: handleClose });

    // Lock body scroll while the drawer is open (SPEC-265 D).
    useEffect(() => {
        if (!isOpen) return;
        const prevOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => {
            document.body.style.overflow = prevOverflow;
        };
    }, [isOpen]);

    // Focus trap: keep Tab focus cycling inside the modal drawer, and recover
    // focus that was LOST while the drawer was open (a11y). Bound to
    // `document` (not the drawer) so it still catches Tab once focus has
    // fallen out to `<body>` — see `@/lib/focus-trap` for why that matters.
    useEffect(() => {
        if (!isOpen) return;
        const handleKeyDown = (event: KeyboardEvent): void => {
            if (drawerRef.current) trapFocus(drawerRef.current, event);
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [isOpen]);

    // Close on Escape key (SPEC-265 D). Routed through handleClose (not a bare
    // setIsOpen(false)) so the maximize state reset (HOS-111 T-005) applies
    // on every close path, not just the close button. Gated on `isTopmost`
    // (HOS-350) so a second overlay opened on top of this drawer (e.g. the
    // feedback modal via Ctrl+Shift+F) is the only one that closes on Escape.
    useEffect(() => {
        if (!isOpen) return;
        const handler = (e: KeyboardEvent): void => {
            if (e.key === 'Escape' && isTopmost) handleClose();
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, [isOpen, handleClose, isTopmost]);

    // Focus management (a11y): on open, remember the trigger and move focus
    // into the drawer; on close, restore focus to the trigger. Runs as a layout
    // effect so the restore happens before paint (no focus flash to <body>).
    useIsomorphicLayoutEffect(() => {
        if (!isOpen) return;
        previousFocusRef.current = document.activeElement as HTMLElement | null;
        const firstFocusable = drawerRef.current?.querySelector<HTMLElement>(FOCUSABLE_SELECTORS);
        firstFocusable?.focus();
        return () => {
            previousFocusRef.current?.focus();
        };
    }, [isOpen]);

    return (
        <>
            {/* Search-bar entry point — looks like a natural search input.
                 Revives triggerLabel (SPEC-265 D). */}
            <button
                ref={searchBarRef}
                type="button"
                className={styles.searchBar}
                onClick={handleOpen}
                data-testid="ai-search-entry"
            >
                <AiSearchCompositeIcon className={styles.searchBarIcon} />
                {/* WCAG 2.5.3: no aria-label here, so the accessible name is built
                    from the visible placeholder. The trigger label is prepended as
                    sr-only text to keep the "search with AI" context. */}
                <span className="sr-only">{t('aiSearch.triggerLabel', 'Buscá con IA')}. </span>
                <span className={styles.searchBarPlaceholder}>
                    {query || t(placeholder.key, placeholder.fallback)}
                </span>
                <span
                    className={styles.searchBarBadge}
                    aria-hidden="true"
                >
                    IA
                </span>
            </button>

            {/* Keep the portal mounted as the FAB appears and disappears. */}
            <DockPortal slot="ai-search">
                {isFabVisible && !isOpen && (
                    <button
                        type="button"
                        className={styles.fab}
                        onClick={handleOpen}
                        aria-label={t('aiSearch.triggerLabel', 'Buscá con IA')}
                        data-testid="ai-search-fab"
                        data-dock-item
                    >
                        <AiSearchCompositeIcon />
                    </button>
                )}
            </DockPortal>

            {/* Drawer overlay — revives panelTitle (SPEC-265 D).
                 Click on backdrop (not drawer) closes; Escape is handled by
                 the global keydown listener above. */}
            {isOpen && (
                // biome-ignore lint/a11y/useKeyWithClickEvents: backdrop click-to-close is a mouse convenience; keyboard close is via Escape (global listener above)
                // biome-ignore lint/a11y/noStaticElementInteractions: backdrop click-to-close is a mouse-only convenience; the global Escape listener covers keyboard users, and role="presentation" intentionally keeps this decorative backdrop out of the AT tree
                <div
                    className={styles.overlay}
                    onClick={(e) => {
                        if (e.target === e.currentTarget) handleClose();
                    }}
                    role="presentation"
                    data-testid="ai-search-overlay"
                >
                    <section
                        ref={drawerRef}
                        className={[styles.drawer, isMaximized ? styles.drawerMaximized : null]
                            .filter(Boolean)
                            .join(' ')}
                        // biome-ignore lint/a11y/useSemanticElements: a native <dialog> would need imperative showModal()/close() that conflicts with this React-controlled open state, the custom CSS backdrop overlay, and the drawer transition; role=dialog + aria-modal + the manual focus trap/restore below cover the a11y requirement
                        role="dialog"
                        aria-modal="true"
                        aria-label={t('aiSearch.panelTitle', 'Búsqueda inteligente')}
                    >
                        {/* HOS-111 T-001: single visible header for the whole
                             panel — the drawer owns the title; the inner
                             SearchChatPanel no longer renders its own. */}
                        <div className={styles.drawerHeader}>
                            <h2 className={styles.drawerTitle}>
                                {t('aiSearch.panelTitle', 'Búsqueda inteligente')}
                            </h2>
                            <div className={styles.drawerHeaderActions}>
                                {/* HOS-111 T-005: maximize/restore toggle —
                                     widens the drawer to ~60% viewport on
                                     desktop, reversible. */}
                                <button
                                    type="button"
                                    className={styles.maximizeButton}
                                    onClick={handleToggleMaximize}
                                    aria-pressed={isMaximized}
                                    aria-label={
                                        isMaximized
                                            ? t('aiSearch.chat.restore')
                                            : t('aiSearch.chat.maximize')
                                    }
                                    data-testid="ai-search-maximize-toggle"
                                >
                                    {isMaximized ? (
                                        <MinimizeIcon
                                            size={16}
                                            weight="bold"
                                            aria-hidden="true"
                                        />
                                    ) : (
                                        <FullscreenIcon
                                            size={16}
                                            weight="bold"
                                            aria-hidden="true"
                                        />
                                    )}
                                </button>
                                <button
                                    type="button"
                                    className={styles.closeButton}
                                    onClick={handleClose}
                                    aria-label={t('aiSearch.chat.close', 'Cerrar panel')}
                                >
                                    ×
                                </button>
                            </div>
                        </div>
                        <div className={styles.drawerBody}>
                            {listingVertical === undefined ? (
                                <SearchChatPanel
                                    locale={locale}
                                    apiUrl={apiUrl}
                                    currentUrl={currentUrl}
                                    destinations={destinations}
                                    pageType={pageType}
                                />
                            ) : (
                                <ListingSearchChatPanel
                                    locale={locale}
                                    apiUrl={apiUrl}
                                    currentUrl={currentUrl}
                                    vertical={listingVertical}
                                    initialListingFilters={initialListingFilters}
                                />
                            )}
                        </div>
                    </section>
                </div>
            )}
        </>
    );
}
