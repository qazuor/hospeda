/**
 * @file AuthRequiredPopover.client.tsx
 * @description Contextual popover prompting unauthenticated users to sign in or register.
 *
 * Shown when an unauthenticated user attempts a protected action (e.g. adding a favorite).
 * Closes on Escape key, click-outside, or the close button.
 * Styled with CSS Modules using design tokens from global.css (no Tailwind).
 *
 * Rendered via React Portal to `document.body` with `position: fixed` so the popover
 * is never clipped by ancestor `overflow: hidden` and never affects parent layout.
 * Position is computed from the anchor element's bounding rect with auto-flip
 * (above/below) and auto-shift (clamped to viewport).
 */

import { FavoriteIcon, UserIcon } from '@repo/icons';
import type { JSX, RefObject } from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../../lib/cn';
import styles from './AuthRequiredPopover.module.css';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * Props for the AuthRequiredPopover component.
 */
export interface AuthRequiredPopoverProps {
    /**
     * Ref to the trigger element (usually the button that opens the popover).
     * The popover is positioned relative to this element's bounding rect.
     */
    readonly anchorRef: RefObject<HTMLElement | null>;
    /** Message displayed in the popover header */
    readonly message: string;
    /** Called when the user closes the popover */
    readonly onClose: () => void;
    /** Current locale for building auth page URLs. Defaults to 'es'. */
    readonly locale?: 'es' | 'en' | 'pt';
    /**
     * Same-origin relative path to return to after auth. Defaults to empty
     * string. Feeds BOTH the sign-in and register links (HOS-1185) — signup
     * honors it the same way sign-in does, via `resolveAuthTabsRedirectConfig`
     * reading `returnUrl`/`redirect` for either tab.
     */
    readonly returnUrl?: string;
    /** Additional CSS class to apply to the popover container */
    readonly className?: string;
    /** Accessible label for the dialog. Defaults to 'Autenticacion requerida'. */
    readonly dialogLabel?: string;
    /** Accessible label for the close button. Defaults to 'Cerrar'. */
    readonly closeLabel?: string;
    /** Optional feature-specific benefit shown beneath the main message. */
    readonly benefit?: string;
    /** Sign-in button text. Defaults to 'Iniciar sesión'. */
    readonly signInLabel?: string;
    /** Register button text. Defaults to 'Crear cuenta'. */
    readonly registerLabel?: string;
    /** Dialog ID for the trigger's aria-controls; when set, focus enters the dialog on open and returns to the anchor on dismissal. */
    readonly keyboardEntryId?: string;
    /** Opt into resize dismissal and provide a focus target if the anchor becomes hidden. */
    readonly hiddenAnchorFallbackRef?: RefObject<HTMLElement | null>;
    /**
     * Decorative glyph of the header strip. Defaults to the heart, the feature
     * this popover was built for; another feature (compare, HOS-2761) passes its own.
     */
    readonly icon?: JSX.Element;
}

// ---------------------------------------------------------------------------
// Position computation
// ---------------------------------------------------------------------------

interface PopoverPosition {
    readonly top: number;
    readonly left: number;
    readonly arrowLeft: number;
    readonly placement: 'bottom' | 'top';
}

/** Vertical gap between the trigger and the popover (in px). */
const ANCHOR_GAP = 10;
/** Minimum distance the popover must keep from the viewport edges (in px). */
const VIEWPORT_PADDING = 8;

/**
 * Compute the popover position from the anchor and popover bounding rects,
 * with auto-flip (top/bottom) and auto-shift (clamped to viewport horizontally).
 */
function computePosition(
    anchorRect: DOMRect,
    popoverRect: { width: number; height: number },
    viewport: { width: number; height: number }
): PopoverPosition {
    const spaceBelow = viewport.height - anchorRect.bottom;
    const spaceAbove = anchorRect.top;
    const needed = popoverRect.height + ANCHOR_GAP + VIEWPORT_PADDING;

    // Prefer below; flip above only if there is no room below AND there is room above.
    const placement: 'bottom' | 'top' =
        spaceBelow < needed && spaceAbove > spaceBelow ? 'top' : 'bottom';

    const top =
        placement === 'bottom'
            ? anchorRect.bottom + ANCHOR_GAP
            : anchorRect.top - popoverRect.height - ANCHOR_GAP;

    // Default: align popover's right edge with anchor's right edge (close to trigger).
    let left = anchorRect.right - popoverRect.width;

    // Clamp horizontally to viewport.
    const minLeft = VIEWPORT_PADDING;
    const maxLeft = viewport.width - popoverRect.width - VIEWPORT_PADDING;
    if (left < minLeft) left = minLeft;
    if (left > maxLeft) left = maxLeft;

    // Compute the arrow position so it points to the anchor's center.
    const anchorCenterX = anchorRect.left + anchorRect.width / 2;
    const rawArrowLeft = anchorCenterX - left;
    // Clamp the arrow inside the popover (keep at least 12px from each edge).
    const arrowMin = 12;
    const arrowMax = popoverRect.width - 12;
    const arrowLeft = Math.max(arrowMin, Math.min(arrowMax, rawArrowLeft));

    return { top, left, arrowLeft, placement };
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/**
 * AuthRequiredPopover displays a contextual prompt for unauthenticated users.
 *
 * Renders via Portal to `document.body` with `position: fixed`, so it is never
 * clipped by an ancestor `overflow: hidden` and never affects the parent layout.
 *
 * @example
 * ```tsx
 * const buttonRef = useRef<HTMLButtonElement>(null);
 * <button ref={buttonRef} onClick={() => setOpen(true)}>...</button>
 * {open && (
 *   <AuthRequiredPopover
 *     anchorRef={buttonRef}
 *     message="Debes iniciar sesion para guardar favoritos"
 *     onClose={() => setOpen(false)}
 *     locale="es"
 *     returnUrl={`${window.location.pathname}${window.location.search}${window.location.hash}`}
 *   />
 * )}
 * ```
 */
export function AuthRequiredPopover({
    benefit,
    icon,
    anchorRef,
    message,
    onClose,
    locale = 'es',
    returnUrl = '',
    className = '',
    dialogLabel = 'Autenticacion requerida',
    closeLabel = 'Cerrar',
    signInLabel = 'Iniciar sesión',
    registerLabel = 'Crear cuenta',
    keyboardEntryId,
    hiddenAnchorFallbackRef
}: AuthRequiredPopoverProps): JSX.Element | null {
    const popoverRef = useRef<HTMLDivElement>(null);
    const closeRef = useRef<HTMLButtonElement>(null);
    const [isVisible, setIsVisible] = useState(false);
    const [position, setPosition] = useState<PopoverPosition | null>(null);
    // Render only after mount to support SSR (document is undefined on the server).
    const [mounted, setMounted] = useState(false);

    const loginHref = `/${locale}/auth/signin/?returnUrl=${encodeURIComponent(returnUrl)}`;
    // HOS-1185: the register button must carry the same returnUrl the sign-in
    // button does. `signup.astro` already honors it (via
    // `resolveAuthTabsRedirectConfig`, which reads `returnUrl`/`redirect` for
    // BOTH auth tabs) — this popover was simply not passing it through for
    // the register path, so half of the "return to the listing" fix was
    // silently missing for anyone who registers instead of signing in.
    const registerHref = `/${locale}/auth/signup/?returnUrl=${encodeURIComponent(returnUrl)}`;

    useEffect(() => {
        setMounted(true);
    }, []);

    // Position the popover relative to the anchor, then animate it in.
    // Repositions on resize. Scroll dismisses the popover (capture: true catches
    // ancestor scrolls too) so it does not visually detach from the trigger as
    // the page scrolls underneath.
    // biome-ignore lint/correctness/useExhaustiveDependencies: the benefit can change the measured popover height after the catalog loads
    useLayoutEffect(() => {
        if (!mounted) return;
        const anchor = anchorRef.current;
        const popover = popoverRef.current;
        if (!anchor || !popover) return;

        const update = (): void => {
            const anchorRect = anchor.getBoundingClientRect();
            const popoverRect = {
                width: popover.offsetWidth,
                height: popover.offsetHeight
            };
            const viewport = {
                width: window.innerWidth,
                height: window.innerHeight
            };
            setPosition(computePosition(anchorRect, popoverRect, viewport));
        };

        update();
        // Animate in after the first position is computed.
        const frame = requestAnimationFrame(() => setIsVisible(true));

        const handleScroll = (): void => onClose();
        const handleResize = (): void => {
            if (hiddenAnchorFallbackRef && anchor.getClientRects().length === 0) {
                if (popover.contains(document.activeElement)) {
                    hiddenAnchorFallbackRef.current?.focus({ preventScroll: true });
                }
                onClose();
                return;
            }
            update();
        };

        window.addEventListener('scroll', handleScroll, { passive: true, capture: true });
        window.addEventListener('resize', handleResize, { passive: true });

        return () => {
            cancelAnimationFrame(frame);
            window.removeEventListener('scroll', handleScroll, { capture: true });
            window.removeEventListener('resize', handleResize);
        };
    }, [mounted, anchorRef, onClose, hiddenAnchorFallbackRef, benefit]);

    useLayoutEffect(() => {
        if (mounted && keyboardEntryId) closeRef.current?.focus({ preventScroll: true });
    }, [mounted, keyboardEntryId]);

    // Close on Escape key.
    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent): void => {
            if (event.key !== 'Escape') return;
            if (keyboardEntryId) anchorRef.current?.focus({ preventScroll: true });
            onClose();
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [onClose, anchorRef, keyboardEntryId]);

    // Close on click outside the popover (also ignore clicks on the anchor itself
    // so toggling via the trigger does not immediately re-close).
    useEffect(() => {
        const handleClickOutside = (event: MouseEvent): void => {
            const target = event.target as Node;
            if (popoverRef.current?.contains(target)) return;
            if (anchorRef.current?.contains(target)) return;
            onClose();
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [onClose, anchorRef]);

    if (!mounted) return null;

    const popoverNode = (
        <div
            ref={popoverRef}
            role="dialog"
            id={keyboardEntryId}
            aria-label={dialogLabel}
            className={cn(
                styles.popover,
                'overlay-surface',
                isVisible && position ? styles.popoverVisible : styles.popoverHidden,
                className
            )}
            style={{
                top: position ? `${position.top}px` : 0,
                left: position ? `${position.left}px` : 0
            }}
            data-placement={position?.placement ?? 'bottom'}
        >
            {/* Arrow pointing toward the trigger */}
            <div
                aria-hidden="true"
                className={styles.arrow}
                style={{ left: position ? `${position.arrowLeft}px` : undefined }}
            />

            {/* Close button */}
            <button
                ref={closeRef}
                type="button"
                onClick={() => {
                    if (keyboardEntryId) anchorRef.current?.focus({ preventScroll: true });
                    onClose();
                }}
                aria-label={closeLabel}
                className={styles.closeButton}
            >
                <svg
                    width="16"
                    height="16"
                    viewBox="0 0 12 12"
                    fill="none"
                    aria-hidden="true"
                >
                    <path
                        d="M9 3L3 9M3 3l6 6"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                    />
                </svg>
            </button>

            {/* Header strip with icon and message */}
            <div className={styles.header}>
                <div className={styles.iconWrapper}>
                    {icon ?? (
                        <FavoriteIcon
                            size={16}
                            weight="duotone"
                            aria-hidden="true"
                        />
                    )}
                </div>
                <p className={styles.message}>{message}</p>
                {benefit && <p className={styles.benefit}>{benefit}</p>}
            </div>

            {/* Action buttons */}
            <div className={styles.actions}>
                <a
                    href={loginHref}
                    className={styles.signInButton}
                >
                    <UserIcon
                        size={14}
                        weight="bold"
                        aria-hidden="true"
                    />
                    {signInLabel}
                </a>
                <a
                    href={registerHref}
                    className={styles.registerButton}
                >
                    {registerLabel}
                </a>
            </div>
        </div>
    );

    return createPortal(
        <>
            {/* Full-viewport dismiss scrim behind the popover. This is a
                behavior change, not just decoration: because it covers the
                whole viewport above the page (only the popover sits higher),
                a click anywhere outside the popover lands on the scrim and
                dismisses — dismiss-only, with NO click-through, so clicking a
                link/button while the popover is open closes it without also
                activating that target (a second click is then needed). The
                pre-existing document-level click-outside listener still runs;
                this scrim intercepts the click first by design. */}
            <div
                className="overlay-base overlay-scrim"
                aria-hidden="true"
                onClick={onClose}
            />
            {popoverNode}
        </>,
        document.body
    );
}
