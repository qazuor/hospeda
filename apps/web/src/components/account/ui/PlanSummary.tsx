/**
 * PlanSummary — one subscription at a glance (HOS-2485, spec HOS-2414 §6.2).
 *
 * The plan name as a heading with its status beside it (a StatusPill: the
 * word, never color alone), then the lines a person checks first — which
 * area of the account it covers, what it costs, when it renews — and a free
 * body (`children`) for the details, notices and actions of that state.
 *
 * Two layouts (HOS-2892):
 * - `default`: the lines stacked under the heading, the body below a hairline.
 * - `feature`: an icon tile (`icon`) beside the name and the scope, the status
 *   on the right, the money as small data tiles (`PlanSummaryFact`) plus any
 *   extra `facts`, and the body free for the caller (notices and a footer).
 *
 * Inside a kit `Section` the card takes the shared nested-card tint
 * (`--subcard-bg` / `--subcard-border`); outside one it keeps the neutral card.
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
import { IconTile } from './IconTile';
import styles from './PlanSummary.module.css';

/** Which of the two money lines leads the card. */
export type PlanSummaryEmphasis = 'price' | 'renewal';

/** Layout of a {@link PlanSummary}. */
export type PlanSummaryVariant = 'default' | 'feature';

/** How the money lines are drawn: stacked lines, or labelled data tiles. */
export type PlanSummaryMoneyLayout = 'lines' | 'tiles';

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
    /** Tile label of `price` in the `feature` variant (e.g. «Precio»). */
    readonly priceLabel?: ReactNode;
    /** Tile label of `renewal` in the `feature` variant (e.g. «Próximo cobro»). */
    readonly renewalLabel?: ReactNode;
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
     * so the order and the emphasis always come from the same data as the lines. In the
     * `feature` variant pass a `PlanSummaryMoney` with `layout="tiles"`.
     */
    readonly money?: ReactNode;
    /** Layout. @default 'default' */
    readonly variant?: PlanSummaryVariant;
    /** `feature` only: the icon (from `@repo/icons`) drawn in a tile beside the name. */
    readonly icon?: ReactNode;
    /** `feature` only: extra data tiles ({@link PlanSummaryFact}) after the money tiles. */
    readonly facts?: ReactNode;
    /** Details, notices and the actions of this state. */
    readonly children?: ReactNode;
    /** Heading level of the plan name. @default 3 */
    readonly headingLevel?: 2 | 3;
    /** Extra class from the caller (layout only). */
    readonly className?: string;
    /** Optional help anchor rendered as `data-help`. */
    readonly helpId?: HelpAnchor;
}

/** Props of {@link PlanSummaryFact}. */
export interface PlanSummaryFactProps {
    /** The small label above the value (e.g. «Próximo cobro»). */
    readonly label: ReactNode;
    /** The value, already formatted. */
    readonly children: ReactNode;
    /** Marks the tile that leads the card (the discounted next charge). */
    readonly lead?: boolean;
}

/**
 * One data tile of the `feature` layout: a small label over a strong value, on a
 * `core-card` square that floats on the card's tint.
 *
 * @param props - See {@link PlanSummaryFactProps}.
 * @returns A `<div>` with the label and a `<p>` with the value.
 */
export function PlanSummaryFact({ label, children, lead }: PlanSummaryFactProps) {
    return (
        <div
            className={styles.fact}
            data-lead={lead ? '' : undefined}
        >
            <span className={styles.factLabel}>{label}</span>
            <p className={styles.factValue}>{children}</p>
        </div>
    );
}

/** True when a slot holds something to render. */
function present(node: ReactNode): boolean {
    return node !== undefined && node !== null;
}

/** Input of {@link moneyItem}. */
interface MoneyItemInput {
    readonly id: 'price' | 'renewal';
    readonly value?: ReactNode;
    readonly label?: ReactNode;
    readonly lead: boolean;
    readonly layout: PlanSummaryMoneyLayout;
}

/** One money line (or tile): prominent when it leads the card, a small reference otherwise. */
function moneyItem({ id, value, label, lead, layout }: MoneyItemInput) {
    if (!present(value)) return null;
    if (layout === 'tiles') {
        return (
            <PlanSummaryFact
                key={id}
                label={label}
                lead={lead}
            >
                {value}
            </PlanSummaryFact>
        );
    }
    return (
        <p
            key={id}
            className={lead ? styles.price : styles.line}
        >
            {value}
        </p>
    );
}

/** Input of {@link moneyContent}. */
interface MoneyContentInput {
    readonly price?: ReactNode;
    readonly renewal?: ReactNode;
    readonly emphasis: PlanSummaryEmphasis;
    readonly layout: PlanSummaryMoneyLayout;
    readonly priceLabel?: ReactNode;
    readonly renewalLabel?: ReactNode;
}

/** The two money lines (or tiles), ordered by `emphasis`. */
function moneyContent({
    price,
    renewal,
    emphasis,
    layout,
    priceLabel,
    renewalLabel
}: MoneyContentInput) {
    const renewalLeads = emphasis === 'renewal';
    const priceItem = moneyItem({
        id: 'price',
        value: price,
        label: priceLabel,
        lead: !renewalLeads,
        layout
    });
    const renewalItem = moneyItem({
        id: 'renewal',
        value: renewal,
        label: renewalLabel,
        lead: renewalLeads,
        layout
    });
    return renewalLeads ? [renewalItem, priceItem] : [priceItem, renewalItem];
}

/** Props of {@link PlanSummaryMoney}. */
export interface PlanSummaryMoneyProps {
    /** The price line. */
    readonly price?: ReactNode;
    /** The renewal / next charge line. */
    readonly renewal?: ReactNode;
    /** Which of the two lines leads. @default 'price' */
    readonly emphasis?: PlanSummaryEmphasis;
    /** `lines` for the default card, `tiles` for the `feature` card. @default 'lines' */
    readonly layout?: PlanSummaryMoneyLayout;
    /** Tile label of the price (`tiles` only). */
    readonly priceLabel?: ReactNode;
    /** Tile label of the renewal (`tiles` only). */
    readonly renewalLabel?: ReactNode;
}

/**
 * The price and renewal lines of a {@link PlanSummary}, ordered by `emphasis`. A client island
 * renders it from its own refreshed data and passes it as `money`, so the order and the
 * emphasis can never go stale against the quote.
 *
 * @param props - See {@link PlanSummaryMoneyProps}.
 * @returns The two lines (or tiles) inside a layout-neutral wrapper.
 */
export function PlanSummaryMoney({
    price,
    renewal,
    emphasis = 'price',
    layout = 'lines',
    priceLabel,
    renewalLabel
}: PlanSummaryMoneyProps) {
    return (
        <div
            className={styles.money}
            data-emphasis={emphasis}
            data-layout={layout}
        >
            {moneyContent({ price, renewal, emphasis, layout, priceLabel, renewalLabel })}
        </div>
    );
}

/** Props of the `feature` layout, resolved by {@link PlanSummary}. */
interface FeatureLayoutProps {
    readonly heading: ReactNode;
    readonly status?: ReactNode;
    readonly scope?: ReactNode;
    readonly icon?: ReactNode;
    readonly tiles: ReactNode;
    readonly hasFacts: boolean;
    readonly emphasis?: PlanSummaryEmphasis;
    readonly children?: ReactNode;
    readonly className?: string;
    readonly helpId?: HelpAnchor;
}

/** The `feature` card: icon tile, name and scope, status, data tiles, free body. */
function FeatureLayout({
    heading,
    status,
    scope,
    icon,
    tiles,
    hasFacts,
    emphasis,
    children,
    className,
    helpId
}: FeatureLayoutProps) {
    return (
        <article
            {...helpAttr({ helpId })}
            data-variant="feature"
            className={cx(styles.root, styles.feature, className)}
        >
            <div className={styles.featureHeading}>
                {present(icon) ? <IconTile>{icon}</IconTile> : null}
                <div className={styles.who}>
                    {heading}
                    {present(scope) ? <p className={styles.scope}>{scope}</p> : null}
                </div>
                {status}
            </div>
            {hasFacts ? (
                <div
                    className={styles.facts}
                    data-emphasis={emphasis}
                >
                    {tiles}
                </div>
            ) : null}
            {children === undefined ? null : <div className={styles.featureBody}>{children}</div>}
        </article>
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
    priceLabel,
    renewalLabel,
    emphasis = 'price',
    money,
    variant = 'default',
    icon,
    facts,
    children,
    headingLevel = 3,
    className,
    helpId
}: PlanSummaryProps) {
    const Heading = headingLevel === 2 ? 'h2' : 'h3';
    const heading = <Heading className={styles.name}>{name}</Heading>;
    const ownMoney = (layout: PlanSummaryMoneyLayout) =>
        moneyContent({ price, renewal, emphasis, layout, priceLabel, renewalLabel });

    if (variant === 'feature') {
        return (
            <FeatureLayout
                heading={heading}
                status={status}
                scope={scope}
                icon={icon}
                tiles={
                    <>
                        {money === undefined ? ownMoney('tiles') : money}
                        {facts}
                    </>
                }
                hasFacts={present(money) || present(price) || present(renewal) || present(facts)}
                emphasis={money === undefined ? emphasis : undefined}
                className={className}
                helpId={helpId}
            >
                {children}
            </FeatureLayout>
        );
    }

    const lines = [scope, money ?? price, money === undefined ? renewal : undefined].filter(
        present
    );
    return (
        <article
            {...helpAttr({ helpId })}
            className={cx(styles.root, className)}
        >
            <div className={styles.heading}>
                {heading}
                {status}
            </div>
            {lines.length > 0 ? (
                <div
                    className={styles.lines}
                    data-emphasis={money === undefined ? emphasis : undefined}
                >
                    {present(scope) ? <p className={styles.scope}>{scope}</p> : null}
                    {money === undefined ? ownMoney('lines') : money}
                </div>
            ) : null}
            {children === undefined ? null : <div className={styles.body}>{children}</div>}
        </article>
    );
}
