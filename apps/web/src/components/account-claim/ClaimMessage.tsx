/**
 * @file ClaimMessage.tsx
 * @description A final state of the claim screens: what happened and where to go.
 */

import { AlertTriangleIcon, CheckCircleIcon } from '@repo/icons';
import { type ReactNode, useEffect, useRef } from 'react';
import styles from './AccountClaim.module.css';

/** Props of {@link ClaimMessage}. */
export interface ClaimMessageProps {
    readonly tone: 'success' | 'warning';
    readonly title: string;
    readonly text: string;
    readonly children?: ReactNode;
}

/** The card of a final state. It takes the focus, because it replaces what had it. */
export function ClaimMessage({ tone, title, text, children }: ClaimMessageProps) {
    const heading = useRef<HTMLHeadingElement>(null);
    useEffect(() => heading.current?.focus(), []);
    const Icon = tone === 'success' ? CheckCircleIcon : AlertTriangleIcon;
    return (
        <section className={styles.card}>
            <Icon
                size={48}
                weight="duotone"
                className={styles[tone]}
                aria-hidden="true"
            />
            <h1
                ref={heading}
                tabIndex={-1}
                className={styles.heading}
            >
                {title}
            </h1>
            <p className={styles.text}>{text}</p>
            {children}
        </section>
    );
}
