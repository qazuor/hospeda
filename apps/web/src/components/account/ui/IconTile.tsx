/**
 * IconTile — the rounded tile that carries the icon of a redesigned nested card
 * (HOS-2892): the subscription card, the add-on option and the receipt row.
 *
 * A `core-card` square that floats on the card's brand tint, the icon drawn in
 * `brand-primary`. Purely decorative: the tile is `aria-hidden`, so the card's
 * own text must name the thing. The caller passes an icon from `@repo/icons`
 * (never an inline SVG).
 *
 * @module components/account/ui/IconTile
 */

import type { ReactNode } from 'react';
import { cx } from './cx';
import styles from './IconTile.module.css';

/** Sizes of an {@link IconTile}: `md` for a card in a grid, `lg` for a full-width card. */
export type IconTileSize = 'md' | 'lg';

/** Props of {@link IconTile}. */
export interface IconTileProps {
    /** The icon, from `@repo/icons`. */
    readonly children: ReactNode;
    /** Tile size. @default 'lg' */
    readonly size?: IconTileSize;
    /** Extra class from the caller (layout only). */
    readonly className?: string;
}

/**
 * The decorative icon tile.
 *
 * @param props - See {@link IconTileProps}.
 * @returns An `aria-hidden` `<span>`.
 */
export function IconTile({ children, size = 'lg', className }: IconTileProps) {
    return (
        <span
            aria-hidden="true"
            data-kit-icon-tile=""
            className={cx(styles.root, styles[size], className)}
        >
            {children}
        </span>
    );
}
