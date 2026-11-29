/**
 * @file AiQuotaCounter.tsx
 * @description Presentational counter of a tourist's monthly AI quota (HOS-2674),
 * shared by the listing chat panel and the AI search panel. It renders the states
 * of the spec's table: normal, near the limit, at the limit, limit 0 and unlimited
 * (nothing). It never fetches: the island hands it the balance.
 *
 * Accessibility: a plain paragraph, not a live region, so the new value is not
 * announced after every turn. Near-limit color is never the only signal: the
 * text stays explicit.
 *
 * @module AiQuotaCounter
 */

import type { AiQuotaBalance } from '@repo/schemas';
import { resolveAiQuotaThreshold } from '@repo/utils';
import { formatAiQuotaResetDate } from '@/lib/ai-quota-reset-date';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import styles from './AiQuotaCounter.module.css';

/** Which quota the counter describes. */
export type AiQuotaCounterKind = 'chat' | 'search';

/** The catalog plan offered when the viewer nears or hits the limit. */
export interface AiQuotaCounterUpsell {
    /** Plan name, read from the catalog. */
    readonly name: string;
    /** Where the CTA goes. */
    readonly href: string;
    /** Called when the CTA is clicked (analytics). */
    readonly onClick?: () => void;
}

/** Key prefix of the counter copy for each kind. */
const KEY_PREFIX_BY_KIND: Readonly<Record<AiQuotaCounterKind, string>> = {
    chat: 'accommodations.aiChat',
    search: 'aiSearch.chat'
};

/** Inputs of {@link AiQuotaCounter}. */
export interface AiQuotaCounterProps {
    readonly balance: AiQuotaBalance;
    /** ISO instant at which the quota renews (`period.resetsAt`). */
    readonly resetsAt: string;
    readonly locale: SupportedLocale;
    readonly kind: AiQuotaCounterKind;
    /** Offered on near-limit, at-limit and limit-0 states only. */
    readonly upsell?: AiQuotaCounterUpsell;
    /**
     * Hides the at-limit and limit-0 message. The chat sets it while its own
     * (announced) refusal bubble already says the same thing.
     */
    readonly hideAtLimit?: boolean;
}

/**
 * Whether the balance leaves the viewer with nothing to spend (at the limit,
 * past it, or a limit of 0). Unlimited balances are never exhausted.
 *
 * @param input.balance - The monthly balance.
 * @returns `{ exhausted }`
 */
export function isAiQuotaExhausted({ balance }: { readonly balance: AiQuotaBalance }): {
    readonly exhausted: boolean;
} {
    return { exhausted: balance.kind === 'metered' && balance.used >= balance.limit };
}

/**
 * Renders the monthly AI quota line for a tourist.
 *
 * @param props - {@link AiQuotaCounterProps}
 */
export function AiQuotaCounter({
    balance,
    resetsAt,
    locale,
    kind,
    upsell,
    hideAtLimit = false
}: AiQuotaCounterProps) {
    if (balance.kind === 'unlimited') return null;
    const { t, tPlural } = createTranslations(locale);
    const prefix = KEY_PREFIX_BY_KIND[kind];
    const date = formatAiQuotaResetDate({ resetsAt, locale });
    const { limit, used, remaining } = balance;
    const { exhausted } = isAiQuotaExhausted({ balance });
    const { threshold } = resolveAiQuotaThreshold({ used, limit });

    const upsellBlock = upsell ? (
        <p className={styles.upsell}>
            <span>{t(`${prefix}.balanceUpsell`, undefined, { plan: upsell.name })}</span>{' '}
            <a
                href={upsell.href}
                className={styles.upsellLink}
                onClick={upsell.onClick}
            >
                {t(`${prefix}.balanceUpsellCta`, undefined, { plan: upsell.name })}
            </a>
        </p>
    ) : null;

    if (exhausted) {
        if (hideAtLimit) return null;
        return (
            <div
                className={styles.counter}
                data-state="at-limit"
                data-testid="ai-quota-counter"
            >
                <p className={styles.atLimit}>
                    {limit === 0
                        ? t(`${prefix}.balanceNone`)
                        : tPlural(`${prefix}.balanceAtLimit`, limit, { limit, date })}
                </p>
                {upsellBlock}
            </div>
        );
    }

    const near = threshold === 80;
    return (
        <div
            className={styles.counter}
            data-state={near ? 'near-limit' : 'normal'}
            data-testid="ai-quota-counter"
        >
            <p className={near ? styles.nearLimit : styles.balance}>
                {tPlural(`${prefix}.balance`, remaining, { remaining, limit })}
            </p>
            <p className={styles.resets}>{t(`${prefix}.balanceResets`, undefined, { date })}</p>
            {near ? upsellBlock : null}
        </div>
    );
}
