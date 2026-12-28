import type { HTMLAttributes, ReactNode } from 'react';
import styles from './SubscriptionReturn.module.css';

type NativeSectionProps = Omit<HTMLAttributes<HTMLElement>, 'className' | 'title' | 'children'>;

/** Props of {@link PurchaseStatusPanel}. */
export type PurchaseStatusPanelProps = NativeSectionProps & {
    /** What happened, as the card heading. */
    readonly title: ReactNode;
    /** Highlights the card when the purchase is confirmed. @default false */
    readonly confirmed?: boolean;
    /** The message and the actions under the heading. */
    readonly children?: ReactNode;
};

/**
 * The status card of a purchase the payer came back to: subscription and add-on returns
 * share it, so every state reads as one card with a title and one message.
 */
export function PurchaseStatusPanel({
    title,
    confirmed = false,
    children,
    ...rest
}: PurchaseStatusPanelProps) {
    return (
        <section
            {...rest}
            className={`${styles.panel} ${confirmed ? styles.confirmed : ''}`}
            aria-live="polite"
        >
            <h2>{title}</h2>
            {children}
        </section>
    );
}
