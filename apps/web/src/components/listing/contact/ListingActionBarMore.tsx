/**
 * @file ListingActionBarMore.tsx
 * @description «Más» of the listing mobile action bar: holds the actions that
 * do not fit in one row (share, compare and, on a narrow phone, favorite). The panel stays mounted while
 * closed, so the islands inside keep their state.
 */
import { MoreHorizontalIcon } from '@repo/icons';
import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import styles from './ListingActionBarButtons.module.css';

/** Props of {@link ListingActionBarMore}. */
export interface ListingActionBarMoreProps {
    /** Accessible name of the toggle. */
    readonly label: string;
    /** Short caption under the toggle. */
    readonly caption: string;
    readonly children: ReactNode;
}

/** Overflow toggle and its panel. Closes on Escape and on a tap outside. */
export function ListingActionBarMore({ label, caption, children }: ListingActionBarMoreProps) {
    const [open, setOpen] = useState(false);
    const rootRef = useRef<HTMLSpanElement>(null);

    useEffect(() => {
        if (!open) return;
        const onPointerDown = (event: PointerEvent) => {
            if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setOpen(false);
        };
        document.addEventListener('pointerdown', onPointerDown);
        document.addEventListener('keydown', onKeyDown);
        return () => {
            document.removeEventListener('pointerdown', onPointerDown);
            document.removeEventListener('keydown', onKeyDown);
        };
    }, [open]);

    return (
        <span
            ref={rootRef}
            className={`${styles.island} ${styles.more}`}
            data-action="more"
        >
            <button
                type="button"
                className={styles.action}
                aria-label={label}
                aria-expanded={open}
                onClick={() => setOpen((value) => !value)}
            >
                <MoreHorizontalIcon
                    size={22}
                    weight="bold"
                    aria-hidden="true"
                />
            </button>
            <span
                className={styles.label}
                aria-hidden="true"
            >
                {caption}
            </span>
            <div
                className={styles.moreMenu}
                hidden={!open}
            >
                {children}
            </div>
        </span>
    );
}
