/**
 * @file Dialog.client.tsx
 * @description Reusable modal dialog. Renders via React Portal to
 * `document.body` so it escapes any ancestor `overflow: hidden` and is never
 * clipped. Handles all the cross-cutting concerns once so consumers do not
 * have to:
 *
 *   - Centered viewport-anchored panel.
 *   - Dimmed backdrop (overlay element + optional blur).
 *   - Locks scroll on `<html>` AND `<body>` while open (locking only `body`
 *     fails when `<html>` is the scroll root).
 *   - Closes on `Escape` (when `closeOnEscape !== false`).
 *   - Closes on click on the overlay (when `closeOnOverlayClick !== false`).
 *   - Closes on the browser/system back button instead of navigating away
 *     (HOS-310, see `@/lib/dialog-history`). Opt out with
 *     `claimHistoryEntry={false}` when the dialog itself resolves into a
 *     navigation.
 *   - Focus management: focuses the panel on open (the first eligible control
 *     for sheets) and restores the previous focus on close.
 *   - Focus-trap so Tab cannot escape the panel (shared implementation in
 *     `@/lib/focus-trap`, not a local copy).
 *   - SSR-safe (only renders after mount).
 *   - Sized via `size`: sm | md | lg | full.
 *   - Visual variant via `variant`: solid (default) | transparent (the panel
 *     surrenders its background, used by the image lightbox) | sheet.
 *
 * Use the Header/Body components for the standard structure, or pass any
 * children for a custom layout.
 */

import type { JSX, ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
// Aliased, unlike this file's other imports: the hook's manager keeps a
// module-level singleton stack shared across every island, and a second
// specifier for the same module risks bundling a second copy of it.
import { useDialogHistoryBack } from '@/hooks/useDialogHistoryBack';
// Shared with every other modal-like surface (the hero search bottom-sheets,
// the collection pickers). This file used to keep a byte-equivalent private
// copy, which meant a fix to one trap silently left the other one leaking.
import { getTabStops, trapFocus } from '@/lib/focus-trap';
import { cn } from '../../../lib/cn';
import styles from './Dialog.module.css';

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Width preset for a centered dialog. */
export type DialogSize = 'sm' | 'md' | 'lg' | 'full';
/** Panel presentation: solid, unstyled for lightboxes, or a responsive bottom sheet. */
export type DialogVariant = 'solid' | 'transparent' | 'sheet';

/** Controlled modal state, accessible labeling and presentation options. */
export interface DialogProps {
    /** Controlled open state. When `false` the dialog renders nothing. */
    readonly isOpen: boolean;
    /** Called when the user requests close (Esc, overlay click, close button). */
    readonly onClose: () => void;
    /** Modal contents. Use the exported `DialogHeader`/`DialogBody` for the standard layout. */
    readonly children: ReactNode;
    /** Accessible name for the dialog. Required when no visible title is rendered. */
    readonly ariaLabel?: string;
    /** Element id of a visible title; sets `aria-labelledby`. */
    readonly ariaLabelledBy?: string;
    /** Element id of the text that describes the dialog; sets `aria-describedby`. */
    readonly ariaDescribedBy?: string;
    /** Size preset for the panel. Defaults to `md`; the sheet has a fixed responsive size. */
    readonly size?: DialogSize;
    /** `transparent` removes panel chrome; `sheet` anchors the panel at the bottom on mobile. */
    readonly variant?: DialogVariant;
    /** Whether `Esc` closes the dialog. Default: `true`. */
    readonly closeOnEscape?: boolean;
    /** Whether clicking the overlay closes the dialog. Default: `true`. */
    readonly closeOnOverlayClick?: boolean;
    /** Optional extra class on the panel. */
    readonly className?: string;
    /** Optional extra class on the overlay. */
    readonly overlayClassName?: string;
    /** Optional DOM id of the dialog panel, so a trigger can point `aria-controls` at it. */
    readonly id?: string;
    /**
     * Whether the back gesture should close this dialog instead of navigating
     * (HOS-310). Default: `true`.
     *
     * Set `false` for a dialog whose whole job is to answer a navigation the
     * user has already started. Claiming an entry costs a `history.go(-1)` on
     * close, and `apps/web/docs/dialog-history.md` is explicit that racing that
     * traversal against an in-flight ClientRouter navigation corrupts the
     * history stack — which is exactly the shape of a "leave without saving?"
     * confirm that navigates the moment it resolves.
     */
    readonly claimHistoryEntry?: boolean;
    /**
     * ARIA role of the panel. `alertdialog` is for a confirmation that
     * interrupts the user and needs an answer (HOS-2413 `ConfirmDialog`).
     * Default: `dialog`.
     */
    readonly role?: 'dialog' | 'alertdialog';
}

/**
 * Reusable modal dialog. See file header for capabilities.
 */
export function Dialog({
    isOpen,
    onClose,
    children,
    ariaLabel,
    ariaLabelledBy,
    ariaDescribedBy,
    size = 'md',
    variant = 'solid',
    closeOnEscape = true,
    closeOnOverlayClick = true,
    className,
    overlayClassName,
    id,
    claimHistoryEntry = true,
    role = 'dialog'
}: DialogProps): JSX.Element | null {
    const panelRef = useRef<HTMLDivElement>(null);
    // Render only after mount so SSR + initial hydration don't try to use `document`.
    const [mounted, setMounted] = useState(false);

    useEffect(() => {
        setMounted(true);
    }, []);

    // Lock scroll on <html> AND <body> while open. Locking only body fails
    // when <html> is the scrolling element. Restores prior values on close.
    useEffect(() => {
        if (!isOpen || !mounted) return;
        const html = document.documentElement;
        const body = document.body;
        const originalHtmlOverflow = html.style.overflow;
        const originalBodyOverflow = body.style.overflow;
        html.style.overflow = 'hidden';
        body.style.overflow = 'hidden';
        return () => {
            html.style.overflow = originalHtmlOverflow;
            body.style.overflow = originalBodyOverflow;
        };
    }, [isOpen, mounted]);

    // Focus management: when the dialog opens, remember where focus was and
    // move it into the panel. When it closes, restore focus to the trigger.
    // The move is deferred one frame, so by the time it runs the user may have
    // already focused a field inside the panel. Focus is then left where it is:
    // pulling it back to the panel swallowed the keystrokes being typed into
    // that field (HOS-2591, seen as a reject note arriving empty).
    useEffect(() => {
        if (!isOpen || !mounted) return;
        const previouslyFocused = document.activeElement as HTMLElement | null;
        const id = requestAnimationFrame(() => {
            const panel = panelRef.current;
            if (!panel) return;
            if (panel.contains(document.activeElement)) return;
            if (variant === 'sheet') {
                const { tabStops } = getTabStops({ container: panel });
                for (const control of tabStops) {
                    control.focus();
                    if (document.activeElement === control) return;
                }
            }
            panel.focus();
        });
        return () => {
            cancelAnimationFrame(id);
            previouslyFocused?.focus?.();
        };
    }, [isOpen, mounted, variant]);

    // Back button closes the dialog instead of leaving the page (HOS-310).
    // Gated on `mounted` so the entry is only claimed once the portal is real.
    const { isTopmost } = useDialogHistoryBack({
        isOpen: isOpen && mounted && claimHistoryEntry,
        onClose
    });

    // Keyboard handling: Esc + focus trap.
    useEffect(() => {
        if (!isOpen || !mounted) return;
        const handleKeyDown = (event: KeyboardEvent): void => {
            // `isTopmost` (HOS-350): when a second overlay opens above this
            // one (e.g. the feedback modal via Ctrl+Shift+F), only the
            // outermost surface may close on a single Escape press.
            if (event.key === 'Escape' && closeOnEscape && isTopmost) {
                event.preventDefault();
                onClose();
                return;
            }
            if (panelRef.current) {
                trapFocus(panelRef.current, event);
            }
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [isOpen, mounted, onClose, closeOnEscape, isTopmost]);

    const handleOverlayClick = useCallback(
        (event: React.MouseEvent<HTMLDivElement>): void => {
            if (!closeOnOverlayClick) return;
            // Only close when the click target is the overlay itself, not a child.
            if (event.target === event.currentTarget) onClose();
        },
        [closeOnOverlayClick, onClose]
    );

    if (!mounted || !isOpen) return null;

    return createPortal(
        // biome-ignore lint/a11y/noStaticElementInteractions: overlay click-to-close is a mouse-only convenience; Escape + focus trap (handled above via the document listener) cover keyboard users, and role="presentation" intentionally keeps this decorative backdrop out of the AT tree.
        <div
            className={cn(styles.overlay, overlayClassName)}
            onClick={handleOverlayClick}
            role="presentation"
        >
            {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: `role` is `dialog` or `alertdialog`, and both support `aria-modal`; the rule cannot resolve the prop. */}
            <div
                ref={panelRef}
                id={id}
                className={cn(styles.panel, 'dialog-panel', className)}
                data-size={variant === 'sheet' ? 'md' : size}
                data-variant={variant}
                role={role}
                aria-modal="true"
                aria-label={ariaLabel}
                aria-labelledby={ariaLabelledBy}
                aria-describedby={ariaDescribedBy}
                tabIndex={-1}
            >
                {variant === 'sheet' && (
                    <div
                        className={styles.sheetHandle}
                        aria-hidden="true"
                    />
                )}
                {children}
            </div>
        </div>,
        document.body
    );
}

// ---------------------------------------------------------------------------
// Composable sub-components
// ---------------------------------------------------------------------------

interface DialogHeaderProps {
    readonly children: ReactNode;
    readonly onClose?: () => void;
    readonly closeLabel?: string;
    readonly titleId?: string;
}

/**
 * Standard dialog header with a title slot and an optional close button.
 * Pair the rendered `<h2 id={titleId}>` with the parent `Dialog`'s
 * `ariaLabelledBy={titleId}` for proper labelling.
 */
export function DialogHeader({
    children,
    onClose,
    closeLabel = 'Cerrar',
    titleId
}: DialogHeaderProps): JSX.Element {
    return (
        <header className={styles.header}>
            <h2
                id={titleId}
                className={styles.title}
            >
                {children}
            </h2>
            {onClose && (
                <button
                    type="button"
                    className={styles.closeButton}
                    onClick={onClose}
                    aria-label={closeLabel}
                >
                    <svg
                        width="16"
                        height="16"
                        viewBox="0 0 16 16"
                        fill="none"
                        aria-hidden="true"
                    >
                        <path
                            d="M12 4L4 12M4 4l8 8"
                            stroke="currentColor"
                            strokeWidth="1.75"
                            strokeLinecap="round"
                        />
                    </svg>
                </button>
            )}
        </header>
    );
}

interface DialogBodyProps {
    readonly children: ReactNode;
    /** When true, removes default padding (used by the image lightbox). */
    readonly bare?: boolean;
    readonly className?: string;
}

/**
 * Standard scrollable body. When the dialog content is taller than the
 * panel max-height, the body is the scroll container.
 */
export function DialogBody({ children, bare = false, className }: DialogBodyProps): JSX.Element {
    return (
        <div
            className={cn(
                bare ? styles.bodyBare : cn(styles.body, 'dialog-panel-scroll'),
                className
            )}
        >
            {children}
        </div>
    );
}

interface DialogFooterProps {
    readonly children: ReactNode;
    readonly className?: string;
}

/**
 * Sticky footer for action buttons (e.g. Cancel + Confirm). Sits at the
 * bottom of the panel separated from the body by a border.
 */
export function DialogFooter({ children, className }: DialogFooterProps): JSX.Element {
    return <footer className={cn(styles.footer, className)}>{children}</footer>;
}

/**
 * A floating close button suited for the transparent (lightbox) variant —
 * sits in the top-right corner of the panel with a dark contrast pill.
 */
export function DialogFloatingCloseButton({
    onClose,
    closeLabel = 'Cerrar'
}: {
    readonly onClose: () => void;
    readonly closeLabel?: string;
}): JSX.Element {
    return (
        <button
            type="button"
            className={cn(styles.closeButton, styles.closeButtonFloating)}
            onClick={onClose}
            aria-label={closeLabel}
        >
            <svg
                width="20"
                height="20"
                viewBox="0 0 20 20"
                fill="none"
                aria-hidden="true"
            >
                <path
                    d="M15 5L5 15M5 5l10 10"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                />
            </svg>
        </button>
    );
}
