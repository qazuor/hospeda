/**
 * The «Mis negocios» block of the personal-zone sidebar: one row per business
 * vertical the person has, each a door to that vertical's panel. Rendered by
 * `AccountSidebar` after the personal groups (it is passed in as a slot).
 *
 * Rows look like sidebar items (icon, label) with a chevron fixed on the right
 * that never wraps. It is a named list, not a second landmark, so the sidebar
 * keeps a single `<nav>`.
 *
 * @module components/account/AccountBusinessesBlock
 */
import { ChevronRightIcon } from '@repo/icons';
import type { AccountZoneLink } from '@/lib/account-nav-shell';
import { ZONE_LINK_ICONS } from '@/lib/account-zone-link-icons';
import { createT, type SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import styles from './AccountBusinessesBlock.module.css';

/** Props of {@link AccountBusinessesBlock}. */
export interface AccountBusinessesBlockProps {
    /** The entries to render, one per business vertical the person has. */
    readonly links: readonly AccountZoneLink[];
    /** Locale for the copy and the hrefs. */
    readonly locale: SupportedLocale;
}

/**
 * Renders the titled «Mis negocios» block, or nothing when the person has none.
 *
 * @param props - See {@link AccountBusinessesBlockProps}.
 * @returns The block, or `null` without links.
 */
export function AccountBusinessesBlock({ links, locale }: AccountBusinessesBlockProps) {
    if (links.length === 0) return null;
    const t = createT(locale);
    const titleId = 'account-businesses-title';
    return (
        <div
            className={styles.block}
            data-account-businesses=""
        >
            <p
                id={titleId}
                className={styles.title}
            >
                {t('account.nav.businessesTitle')}
            </p>
            <ul
                className={styles.list}
                aria-labelledby={titleId}
            >
                {links.map((link) => {
                    const Icon = ZONE_LINK_ICONS[link.id];
                    return (
                        <li key={link.id}>
                            <a
                                href={buildUrl({ locale, path: link.href })}
                                className={styles.link}
                                data-business={link.id}
                            >
                                {Icon ? (
                                    <span
                                        className={styles.icon}
                                        aria-hidden="true"
                                    >
                                        <Icon
                                            size={18}
                                            weight="regular"
                                            aria-hidden="true"
                                        />
                                    </span>
                                ) : null}
                                <span className={styles.label}>{t(link.i18nKey)}</span>
                                <ChevronRightIcon
                                    size={16}
                                    className={styles.chevron}
                                    aria-hidden="true"
                                />
                            </a>
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}
