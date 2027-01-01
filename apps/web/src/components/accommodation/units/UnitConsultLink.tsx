/**
 * @file UnitConsultLink.tsx
 * @description The «Consultar» of the unit finder (HOS-55). It carries the same attributes as the
 * one of each card, so `initUnitGroupConsult` opens the contact panel for both.
 */

import type { UnitConsultItem } from '@/lib/units/unit-group-consult';
import styles from './UnitFinder.module.css';

/** Props of {@link UnitConsultLink}. */
export interface UnitConsultLinkProps {
    readonly label: string;
    readonly ariaLabel?: string;
    /** Contact panel the link opens. */
    readonly panelId: string;
    /** 0 when the visitor did not say. */
    readonly guests: number;
    /** What is asked for: units of a group, or beds of a dorm. Empty when nothing was chosen. */
    readonly items: readonly UnitConsultItem[];
}

/**
 * A link to the contact block that opens the contact panel once it is ready.
 *
 * @param props - See {@link UnitConsultLinkProps}.
 */
export function UnitConsultLink({
    label,
    ariaLabel,
    panelId,
    guests,
    items
}: UnitConsultLinkProps) {
    return (
        <a
            className={`${styles.consult} btn-gradient--accent btn-gradient--flat`}
            href="#contact"
            aria-label={ariaLabel}
            data-unit-group-consult=""
            data-panel-id={panelId}
            data-unit-guests={guests || undefined}
            data-unit-items={items.length > 0 ? JSON.stringify(items) : undefined}
        >
            {label}
        </a>
    );
}
