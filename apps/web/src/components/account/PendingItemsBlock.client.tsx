/**
 * @file PendingItemsBlock.client.tsx
 * @description Inicio «Para atender» (HOS-2756 section 6.4): the top block of the
 * account home. It renders the items of `GET /me/pending` as big rows, each with
 * an icon, a label, a red count and a link to the page that resolves it.
 *
 * States (section 8.3): a two-row skeleton while loading; the items that
 * arrived; «Todo al día» with nothing pending and `partial` false; and, with
 * nothing to show and `partial` true, a retry message with a «Reintentar»
 * button. A failed read is never shown as «all clear».
 *
 * Labels live under `account.pending.<kind>`. A kind with no icon (a source
 * added API-side before the web learned it) is skipped, so a new source never
 * renders a raw key.
 *
 * @module components/account/PendingItemsBlock
 */

import {
    AlertTriangleIcon,
    ChatIcon,
    CheckCircleIcon,
    ChevronRightIcon,
    CreditCardIcon,
    type IconProps,
    ReceiptIcon,
    StarIcon,
    UsersIcon
} from '@repo/icons';
import type { PendingItemKind } from '@repo/schemas';
import type { ComponentType } from 'react';
import { usePendingItems } from '@/hooks/use-pending-items';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import styles from './PendingItemsBlock.module.css';

/** Icon of each pending kind. Partial on purpose: an unknown kind is skipped. */
const KIND_ICONS: Readonly<Partial<Record<PendingItemKind, ComponentType<IconProps>>>> = {
    guest_unread_messages: ChatIcon,
    owner_unread_messages: ChatIcon,
    benefit_usages_to_confirm: ReceiptIcon,
    reviews_to_answer: StarIcon,
    plan_payment_overdue: CreditCardIcon,
    draft_missing_publish_data: AlertTriangleIcon,
    referral_updates: UsersIcon,
    agreement_installment_due: ReceiptIcon
};

/** Props of {@link PendingItemsBlock}. */
export interface PendingItemsBlockProps {
    readonly locale: SupportedLocale;
}

/**
 * The «Para atender» block.
 *
 * @param props - See {@link PendingItemsBlockProps}.
 * @returns The block.
 */
export function PendingItemsBlock({ locale }: PendingItemsBlockProps) {
    const { t, tPlural } = createTranslations(locale);
    const { state, retry } = usePendingItems();

    // A session that ended elsewhere: the middleware sends the visitor to log in on the next navigation.
    if (state.status === 'unauthorized') return null;

    const rows =
        state.status === 'ready'
            ? state.items.filter((item) => KIND_ICONS[item.kind] !== undefined)
            : [];

    return (
        <section
            className={styles.block}
            aria-labelledby="pending-items-title"
            aria-busy={state.status === 'loading'}
            data-pending-items=""
        >
            <h2
                id="pending-items-title"
                className={styles.title}
            >
                {t('account.pending.title')}
            </h2>

            {state.status === 'loading' ? (
                <div
                    className={styles.list}
                    data-pending-skeleton=""
                >
                    <div className={styles.skeleton} />
                    <div className={styles.skeleton} />
                </div>
            ) : rows.length > 0 ? (
                <ul className={styles.list}>
                    {rows.map((item) => {
                        const Icon = KIND_ICONS[item.kind] ?? AlertTriangleIcon;
                        return (
                            <li key={item.kind}>
                                <a
                                    className={styles.row}
                                    href={buildUrl({ locale, path: item.href })}
                                    data-pending-kind={item.kind}
                                >
                                    <span
                                        className={styles.icon}
                                        aria-hidden="true"
                                    >
                                        <Icon size={28} />
                                    </span>
                                    <span className={styles.text}>
                                        <span className={styles.label}>
                                            {t(`account.pending.${item.kind}.label`)}
                                        </span>
                                        <span className={styles.description}>
                                            {t(`account.pending.${item.kind}.description`)}
                                        </span>
                                    </span>
                                    <span
                                        className={styles.count}
                                        aria-hidden="true"
                                    >
                                        {item.count}
                                    </span>
                                    <span className={styles.srOnly}>
                                        {tPlural('account.pending.countLabel', item.count)}
                                    </span>
                                    <span
                                        className={styles.chevron}
                                        aria-hidden="true"
                                    >
                                        <ChevronRightIcon size={20} />
                                    </span>
                                </a>
                            </li>
                        );
                    })}
                </ul>
            ) : state.status === 'ready' && state.partial ? (
                <div
                    className={styles.message}
                    role="status"
                    data-pending-partial=""
                >
                    <span>{t('account.pending.partialMessage')}</span>
                    <button
                        type="button"
                        className={styles.retry}
                        onClick={retry}
                    >
                        {t('account.pending.retry')}
                    </button>
                </div>
            ) : (
                <p
                    className={`${styles.message} ${styles.allClear}`}
                    data-pending-all-clear=""
                >
                    <span
                        className={styles.icon}
                        aria-hidden="true"
                    >
                        <CheckCircleIcon size={28} />
                    </span>
                    <span>{t('account.pending.allClear')}</span>
                </p>
            )}
        </section>
    );
}
