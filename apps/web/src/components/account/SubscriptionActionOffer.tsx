/**
 * @file SubscriptionActionOffer.tsx
 * @description Shell of an inline subscription action: the trigger button plus the panel it opens.
 *
 * The trigger stays in the action row while its panel is open. When it left the row, the next
 * button («Dar de baja» after «Cambiar de plan») slid under the pointer that had just clicked,
 * so a second click could start a cancellation. The section is `display: contents` while open:
 * the trigger keeps its slot and only the panel (`data-expanded`) takes the full row below.
 */
import { type ReactNode, useId } from 'react';
import styles from './PlanChangeOffer.module.css';
import { Button } from './ui';

/** Props of {@link SubscriptionActionOffer}. */
export interface SubscriptionActionOfferProps {
    readonly testId: string;
    /** Text of the trigger. */
    readonly label: string;
    readonly variant?: 'secondary' | 'ghost' | 'danger-ghost';
    /** Whether the panel is showing. */
    readonly open: boolean;
    /** Whether the trigger can start the action now: closed, or open on a failure to retry. */
    readonly canStart: boolean;
    readonly onStart: () => void;
    /** Panel content, rendered only while open. */
    readonly children: ReactNode;
}

/** The trigger of a subscription action and, while open, its panel in a row of its own. */
export function SubscriptionActionOffer({
    testId,
    label,
    variant = 'secondary',
    open,
    canStart,
    onStart,
    children
}: SubscriptionActionOfferProps) {
    const panelId = useId();
    return (
        <section
            className={open ? styles.rootOpen : styles.root}
            data-testid={testId}
        >
            <Button
                variant={variant}
                size="md"
                aria-expanded={open}
                aria-controls={open ? panelId : undefined}
                disabled={!canStart}
                onClick={onStart}
            >
                {label}
            </Button>
            {open && (
                <div
                    id={panelId}
                    className={styles.root}
                    data-expanded="true"
                >
                    {children}
                </div>
            )}
        </section>
    );
}
