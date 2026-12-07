/**
 * OptionCard — one choice in a picking step, as a big button (HOS-2485, spec
 * HOS-2414 §6.2). First consumer: the add-on purchase (which add-on, which
 * listing, which subscription).
 *
 * The whole card is ONE native `<button>`: a title, an optional description
 * and meta line, and a `badge` (e.g. «Activo»). `disabled` uses the native
 * attribute. Pass `data-*` attributes through (the e2e suite reads them).
 * Every text arrives translated; catalog names come from the catalog.
 *
 * HOS-2892: an optional `icon` (from `@repo/icons`) is drawn in a tile above
 * the title, and an optional `footer` (the price row) sits at the bottom of the
 * card under a hairline, aligned across a grid row. Inside a kit `Section` the
 * card takes the shared nested-card tint; hover raises the tint and swaps the
 * border to the focus ring, `disabled` keeps its warm surface.
 *
 * @module components/account/ui/OptionCard
 */

import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cx } from './cx';
import { type HelpAnchor, helpAttr } from './help-anchor';
import { IconTile } from './IconTile';
import styles from './OptionCard.module.css';

type NativeButtonProps = Omit<
    ButtonHTMLAttributes<HTMLButtonElement>,
    'children' | 'className' | 'type' | 'title'
>;

/** Props of {@link OptionCard}. */
export type OptionCardProps = NativeButtonProps & {
    /** The option name. */
    readonly title: ReactNode;
    /** One or two lines about the option. */
    readonly description?: ReactNode;
    /** A short secondary fact (a status, a vertical). */
    readonly meta?: ReactNode;
    /** A small element in the corner (e.g. a StatusPill «Activo»). */
    readonly badge?: ReactNode;
    /** An icon from `@repo/icons`, drawn in a tile above the title. Decorative. */
    readonly icon?: ReactNode;
    /** The bottom row under a hairline (e.g. the price and its cycle). */
    readonly footer?: ReactNode;
    /** Extra class from the caller (layout only). */
    readonly className?: string;
    /** Optional help anchor rendered as `data-help`. */
    readonly helpId?: HelpAnchor;
};

/**
 * The kit option card.
 *
 * @param props - See {@link OptionCardProps}.
 * @returns A `<button type="button">`.
 */
export function OptionCard({
    title,
    description,
    meta,
    badge,
    icon,
    footer,
    className,
    helpId,
    ...rest
}: OptionCardProps) {
    return (
        <button
            {...rest}
            {...helpAttr({ helpId })}
            type="button"
            className={cx(styles.root, className)}
        >
            {icon === undefined || icon === null ? null : (
                <span className={styles.top}>
                    <IconTile size="md">{icon}</IconTile>
                </span>
            )}
            <span className={styles.heading}>
                <strong className={styles.title}>{title}</strong>
                {badge}
            </span>
            {description === undefined || description === null ? null : (
                <span className={styles.description}>{description}</span>
            )}
            {meta === undefined || meta === null ? null : (
                <span className={styles.meta}>{meta}</span>
            )}
            {footer === undefined || footer === null ? null : (
                <span className={styles.footer}>{footer}</span>
            )}
        </button>
    );
}

/** Props of {@link OptionCardGrid}. */
export interface OptionCardGridProps {
    /** The `OptionCard`s. */
    readonly children: ReactNode;
    /** Extra class from the caller (layout only). */
    readonly className?: string;
}

/**
 * Lays OptionCards out by its own width: one column, two from 30rem, three
 * from 48rem.
 *
 * @param props - See {@link OptionCardGridProps}.
 * @returns A `<div>` grid.
 */
export function OptionCardGrid({ children, className }: OptionCardGridProps) {
    return (
        <div className={styles.gridWrap}>
            <div className={cx(styles.grid, className)}>{children}</div>
        </div>
    );
}
