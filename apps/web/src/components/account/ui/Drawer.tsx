/**
 * Drawer — a bottom sheet for mobile and a side panel for desktop
 * (HOS-2413 T-012).
 *
 * Built on the shared Dialog, so it has the same focus trap, scroll lock,
 * Escape, focus return and HOS-310 back-button behaviour as the kit Dialog.
 * `side: 'bottom'` shows a grab handle and caps at 82% of the viewport;
 * `side: 'right'` is 360px wide. There is ALWAYS a close button with a
 * translated label: the handle is decoration, never the only way out.
 *
 * @module components/account/ui/Drawer
 */

import { type ReactNode, useId } from 'react';
import { createT, type SupportedLocale } from '@/lib/i18n';
import { Dialog as SharedDialog } from '../../shared/ui/Dialog.client';
import { CloseButton } from './CloseButton';
import { cx } from './cx';
import styles from './Drawer.module.css';
import { type HelpAnchor, helpAttr } from './help-anchor';

/** Edge the drawer is anchored to. */
export type DrawerSide = 'bottom' | 'right';

/** Props of {@link Drawer}. */
export interface DrawerProps {
    /** Controlled open state. */
    readonly open: boolean;
    /** Called with `false` on Escape, scrim click, close button or the back button. */
    readonly onOpenChange: (open: boolean) => void;
    /** Visible title: the drawer's accessible name. */
    readonly title: ReactNode;
    /** Locale for the close button label. */
    readonly locale: SupportedLocale;
    /** Anchored edge. @default 'bottom' */
    readonly side?: DrawerSide;
    /** Footer actions, aligned right. */
    readonly footer?: ReactNode;
    /** Optional help anchor rendered as `data-help` on the header. */
    readonly helpId?: HelpAnchor;
    /**
     * Whether the shared Dialog claims a history entry (HOS-310) so the back
     * button closes the drawer. Pass `false` when the caller owns the entry
     * itself, e.g. because the drawer holds navigation links and must unwind
     * the entry BEFORE navigating (HOS-2541). @default true
     */
    readonly claimHistoryEntry?: boolean;
    /** DOM id of the panel, so a trigger can point `aria-controls` at it. */
    readonly id?: string;
    /** Extra class for the overlay, e.g. to lift it onto another z-index token. */
    readonly overlayClassName?: string;
    /** Extra class for the panel from the caller (layout only, e.g. its corners). */
    readonly className?: string;
    /** Drawer body. */
    readonly children?: ReactNode;
}

/**
 * The kit drawer.
 *
 * @param props - See {@link DrawerProps}.
 * @returns The shared Dialog anchored to an edge.
 */
export function Drawer({
    open,
    onOpenChange,
    title,
    locale,
    side = 'bottom',
    footer,
    helpId,
    claimHistoryEntry = true,
    id,
    overlayClassName,
    className,
    children
}: DrawerProps) {
    const titleId = useId();
    const t = createT(locale);
    return (
        <SharedDialog
            isOpen={open}
            onClose={() => onOpenChange(false)}
            ariaLabelledBy={titleId}
            claimHistoryEntry={claimHistoryEntry}
            id={id}
            size="md"
            className={cx(
                styles.panel,
                side === 'bottom' ? styles.bottom : styles.right,
                className
            )}
            overlayClassName={cx(
                styles.overlay,
                side === 'bottom' ? styles.overlayBottom : styles.overlayRight,
                overlayClassName
            )}
        >
            {side === 'bottom' ? (
                <span
                    className={styles.handle}
                    aria-hidden="true"
                />
            ) : null}
            <header
                className={styles.header}
                {...helpAttr({ helpId })}
            >
                <h2
                    id={titleId}
                    className={styles.title}
                >
                    {title}
                </h2>
                <CloseButton
                    aria-label={t('account.ui.drawerClose')}
                    onClick={() => onOpenChange(false)}
                />
            </header>
            <div className={`${styles.body} dialog-panel-scroll`}>{children}</div>
            {footer ? <footer className={styles.footer}>{footer}</footer> : null}
        </SharedDialog>
    );
}
