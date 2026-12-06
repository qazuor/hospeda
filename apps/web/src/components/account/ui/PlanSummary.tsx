/**
 * PlanSummary — one subscription at a glance (HOS-2485, spec HOS-2414 §6.2).
 *
 * The plan name as a heading with its status beside it (a StatusPill: the
 * word, never color alone), then the lines a person checks first — which
 * area of the account it covers, what it costs, when it renews — and a free
 * body (`children`) for the details, notices and actions of that state.
 *
 * Catalog-driven by contract: the caller passes the plan name and the price
 * line already resolved from the catalog and translated. The piece owns no
 * copy and never formats a price (G7 `check:commercial-values`).
 *
 * @module components/account/ui/PlanSummary
 */

import type { ReactNode } from 'react';
import { cx } from './cx';
import { type HelpAnchor, helpAttr } from './help-anchor';
import styles from './PlanSummary.module.css';

/** Which of the two money lines leads the card. */
export type PlanSummaryEmphasis = 'price' | 'renewal';

/** Props of {@link PlanSummary}. */
export interface PlanSummaryProps {
    /** The plan name, read from the catalog. */
    readonly name: ReactNode;
    /** A StatusPill with the subscription status. */
    readonly status?: ReactNode;
    /** The area of the account the plan covers (e.g. «Alojamientos»). */
    readonly scope?: ReactNode;
    /** The price line, already resolved from the catalog and formatted. */
    readonly price?: ReactNode;
    /** The renewal / next charge line. */
    readonly renewal?: ReactNode;
    /**
     * Which money line is the prominent one. `price` (default) leads with the
     * price line; `renewal` leads with the renewal / next charge line and
     * demotes the price line to a small reference, for a card whose next
     * charge differs from the list price (a discount). The lead line stays at body size;
     * a `<strong>` inside it is the amount and is the only part set large.
     * @default 'price'
     */
    readonly emphasis?: PlanSummaryEmphasis;
    /**
     * The money lines as one ready-made block (see {@link PlanSummaryMoney}), for a card whose
     * lines refresh on the client. When given it replaces `price`, `renewal` and `emphasis`,
     * so the order and the emphasis always come from the same data as the lines.
     */
    readonly money?: ReactNode;
    /** Details, notices and the actions of this state. */
    readonly children?: ReactNode;
    /** Heading level of the plan name. @default 3 */
    readonly headingLevel?: 2 | 3;
    /** Extra class from the caller (layout only). */
    readonly className?: string;
    /** Optional help anchor rendered as `data-help`. */
    readonly helpId?: HelpAnchor;
}

/** The price line, prominent when it leads the card and a small reference otherwise. */
function priceLine({ price, lead }: { readonly price?: ReactNode; readonly lead: boolean }) {
    if (price === undefined || price === null) return null;
    return <p className={lead ? styles.price : styles.line}>{price}</p>;
}

/** The renewal line, prominent when it leads the card and a small reference otherwise. */
function renewalLine({ renewal, lead }: { readonly renewal?: ReactNode; readonly lead: boolean }) {
    if (renewal === undefined || renewal === null) return null;
    return <p className={lead ? styles.price : styles.line}>{renewal}</p>;
}

/** Props of {@link PlanSummaryMoney}. */
export interface PlanSummaryMoneyProps {
    /** The price line. */
    readonly price?: ReactNode;
    /** The renewal / next charge line. */
    readonly renewal?: ReactNode;
    /** Which of the two lines leads. @default 'price' */
    readonly emphasis?: PlanSummaryEmphasis;
}

/**
 * The price and renewal lines of a {@link PlanSummary}, ordered by `emphasis`. A client island
 * renders it from its own refreshed data and passes it as `money`, so the order and the
 * emphasis can never go stale against the quote.
 *
 * @param props - See {@link PlanSummaryMoneyProps}.
 * @returns The two lines inside a layout-neutral wrapper.
 */
export function PlanSummaryMoney({ price, renewal, emphasis = 'price' }: PlanSummaryMoneyProps) {
    return (
        <div
            className={styles.money}
            data-emphasis={emphasis}
        >
            {emphasis === 'renewal' ? (
                <>
                    {renewalLine({ renewal, lead: true })}
                    {priceLine({ price, lead: false })}
                </>
            ) : (
                <>
                    {priceLine({ price, lead: true })}
                    {renewalLine({ renewal, lead: false })}
                </>
            )}
        </div>
    );
}

/**
 * The kit plan summary.
 *
 * @param props - See {@link PlanSummaryProps}.
 * @returns An `<article>`.
 */
export function PlanSummary({
    name,
    status,
    scope,
    price,
    renewal,
    emphasis = 'price',
    money,
    children,
    headingLevel = 3,
    className,
    helpId
}: PlanSummaryProps) {
    const Heading = headingLevel === 2 ? 'h2' : 'h3';
    const lines = [scope, money ?? price, money === undefined ? renewal : undefined].filter(
        (line) => line !== undefined && line !== null
    );
    return (
        <article
            {...helpAttr({ helpId })}
            className={cx(styles.root, className)}
        >
            <div className={styles.heading}>
                <Heading className={styles.name}>{name}</Heading>
                {status}
            </div>
            {lines.length > 0 ? (
                <div
                    className={styles.lines}
                    data-emphasis={money === undefined ? emphasis : undefined}
                >
                    {scope === undefined ? null : <p className={styles.scope}>{scope}</p>}
                    {money === undefined ? (
                        emphasis === 'renewal' ? (
                            <>
                                {renewalLine({ renewal, lead: true })}
                                {priceLine({ price, lead: false })}
                            </>
                        ) : (
                            <>
                                {priceLine({ price, lead: true })}
                                {renewalLine({ renewal, lead: false })}
                            </>
                        )
                    ) : (
                        money
                    )}
                </div>
            ) : null}
            {children === undefined ? null : <div className={styles.body}>{children}</div>}
        </article>
    );
}
