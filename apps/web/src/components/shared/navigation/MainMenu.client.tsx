/**
 * @file MainMenu.client.tsx
 * @description The one mobile «Menú» (HOS-2756 section 6.3). It replaces the
 * header avatar sheet and the hamburger below the header breakpoints with a
 * single trigger (icon plus the word «Menú») that carries a red pending
 * counter, and opens a right-hand kit `Drawer`.
 *
 * Session: pages stay session-blind. The island takes the SSR hint
 * (`initialUser`, null on cacheable routes) and refines it from `/auth/me`
 * through `useAccountPermissions`, exactly like the menus it replaces.
 * `pendingItemsApi` is called only once the island knows the user is signed
 * in, behind a 60 s sessionStorage snapshot and with no polling. A 401 drops
 * the island to the anonymous content and clears both caches.
 *
 * Content: anonymous visitors get the auth buttons, the site sections, the
 * publish entries and language/theme. Signed-in users get their identity, the
 * «Ir a mi cuenta» button, the site sections and the publish entries; they do
 * NOT get language, theme or sign-out (those live in Mi perfil).
 *
 * Layout: the sheet runs the full height with square bottom corners, so it never
 * reads as ending early, and a bottom fade says there is more below until the
 * end sentinel scrolls into view (HOS-2756 visual review).
 */

import { ChevronRightIcon, HamburgerIcon, UserIcon } from '@repo/icons';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Drawer } from '@/components/account/ui/Drawer';
import { LanguageSwitcher } from '@/components/shared/preferences/LanguageSwitcher.client';
import { ThemeControl } from '@/components/shared/preferences/ThemeControl.client';
import { PUBLISH_CTA_OPTIONS } from '@/config/discovery-doors';
import { useAccountPermissions } from '@/hooks/use-account-permissions';
import { useNavigationDialog } from '@/hooks/use-navigation-dialog';
import { usePendingItems } from '@/hooks/use-pending-items';
import { useScrollEndSentinel } from '@/hooks/use-scroll-end-sentinel';
import type { AuthMeUser } from '@/lib/auth-cache';
import { getAvatarDisplayName, getInitials } from '@/lib/avatar-utils';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import styles from './MainMenu.module.css';

/** Largest count the badge prints; anything above reads «99+». */
const BADGE_CAP = 99;

/** One site section row. Children are rendered as flat, indented rows. */
export interface MainMenuNavItem {
    readonly label: string;
    readonly href: string;
    readonly children?: readonly { readonly label: string; readonly href: string }[];
}

/** Props of {@link MainMenu}. */
export interface MainMenuProps {
    readonly locale: SupportedLocale;
    /** Server-built site sections (today's `navItems`), hrefs already localized. */
    readonly navItems: readonly MainMenuNavItem[];
    /** Current pathname, for the language switcher URLs. */
    readonly currentPath: string;
    /** SSR session hint: `null` for guests and on routes that do not parse the session. */
    readonly initialUser: AuthMeUser | null;
    /** SSR role-set hint, forwarded to `useAccountPermissions`. */
    readonly initialRoles?: readonly string[];
    /**
     * Media query from which the trigger is hidden by its header. The open
     * drawer closes when the viewport enters it. Defaults to the public header's
     * `(min-width: 1025px)`; the account header passes `(min-width: 80rem)`.
     */
    readonly desktopQuery?: string;
}

/** The public header hides the trigger from 1025px. */
const DEFAULT_DESKTOP_QUERY = '(min-width: 1025px)';

/** What the island knows about the user's pending items. */
interface PendingState {
    readonly total: number;
    readonly partial: boolean;
}

/** Badge text for a count: the number, capped at «99+». */
function formatBadge({ total }: { readonly total: number }): string {
    return total > BADGE_CAP ? `${BADGE_CAP}+` : String(total);
}

/**
 * The «Menú» trigger and its sheet.
 *
 * @param props - See {@link MainMenuProps}.
 * @returns The trigger button and the drawer.
 */
export function MainMenu({
    locale,
    navItems,
    currentPath,
    initialUser,
    initialRoles,
    desktopQuery = DEFAULT_DESKTOP_QUERY
}: MainMenuProps) {
    const { t, tPlural } = createTranslations(locale);
    const { user: resolvedUser, isResolved } = useAccountPermissions({
        initialUser,
        initialRoles,
        syncAuthenticatedAttribute: false
    });
    const [open, setOpen] = useState(false);
    const [sessionEnded, setSessionEnded] = useState(false);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const panelId = useId();
    const close = useCallback(() => {
        setOpen(false);
        triggerRef.current?.focus();
    }, []);
    const { onLinkClick } = useNavigationDialog({ open, onClose: close });
    const { sentinelRef, atEnd } = useScrollEndSentinel();

    const user = sessionEnded ? null : resolvedUser;
    const userId = user?.id ?? null;
    const signedIn = user !== null;

    // Pending items: only for a user the island knows is signed in. The shared
    // hook owns the cache, the in-flight dedupe and the visited-page invalidation.
    const { state: pendingState } = usePendingItems({ enabled: userId !== null });
    const pending: PendingState | null =
        pendingState.status === 'ready' && !pendingState.failed
            ? { total: pendingState.total, partial: pendingState.partial }
            : null;
    useEffect(() => {
        if (pendingState.status === 'unauthorized') setSessionEnded(true);
    }, [pendingState.status]);

    // The trigger is hidden at desktop widths: an open drawer must not outlive it.
    useEffect(() => {
        if (!open) return;
        const media = window.matchMedia(desktopQuery);
        const onChange = (event: MediaQueryListEvent) => {
            if (event.matches) setOpen(false);
        };
        if (media.matches) setOpen(false);
        media.addEventListener('change', onChange);
        return () => media.removeEventListener('change', onChange);
    }, [open, desktopQuery]);

    // Sibling fixed UI (dock, compare bar, feedback FAB) already hides on this hook.
    useEffect(() => {
        if (!open) return;
        document.documentElement.setAttribute('data-mobile-menu-open', '');
        return () => document.documentElement.removeAttribute('data-mobile-menu-open');
    }, [open]);

    const total = signedIn ? (pending?.total ?? 0) : 0;
    const triggerLabel =
        total > 0
            ? tPlural('nav.mainMenu.openWithCount', total)
            : t('nav.mainMenu.open', 'Open menu');
    const homePath = (path: string) => buildUrl({ locale, path });

    return (
        <>
            <button
                ref={triggerRef}
                type="button"
                className={styles.trigger}
                aria-label={triggerLabel}
                aria-haspopup="dialog"
                aria-expanded={open}
                aria-controls={panelId}
                data-main-menu-trigger=""
                onClick={() => setOpen(true)}
            >
                <span className={styles.triggerIcon}>
                    <HamburgerIcon
                        size={24}
                        aria-hidden="true"
                    />
                    {total > 0 ? (
                        <span
                            className={styles.badge}
                            data-main-menu-badge=""
                            aria-hidden="true"
                        >
                            {formatBadge({ total })}
                        </span>
                    ) : null}
                </span>
                <span className={styles.triggerLabel}>{t('nav.mainMenu.label', 'Menu')}</span>
            </button>
            <Drawer
                id={panelId}
                open={open}
                onOpenChange={(value) => {
                    if (!value) close();
                }}
                title={t('nav.mainMenu.label', 'Menu')}
                locale={locale}
                side="right"
                claimHistoryEntry={false}
                overlayClassName={styles.overlay}
                className={styles.panel}
            >
                <div
                    className={styles.content}
                    onClickCapture={onLinkClick}
                >
                    {signedIn ? (
                        <SignedInHeader
                            locale={locale}
                            user={user}
                            pending={pending}
                            accountHref={homePath('/mi-cuenta/')}
                            badge={total > 0 ? formatBadge({ total }) : null}
                        />
                    ) : isResolved ? (
                        <AnonymousHeader
                            locale={locale}
                            signInHref={homePath('/auth/signin/')}
                            signUpHref={homePath('/auth/signup/')}
                        />
                    ) : null}
                    <nav aria-label={t('nav.mainNavigation', 'Main navigation')}>
                        <h3 className={styles.sectionTitle}>
                            {t('nav.mainMenu.siteSection', 'The site')}
                        </h3>
                        <ul className={styles.list}>
                            {navItems.map((item) => (
                                <li key={item.href}>
                                    <MenuRow
                                        href={item.href}
                                        label={item.label}
                                    />
                                    {item.children?.length ? (
                                        <ul className={styles.subList}>
                                            {item.children.map((child) => (
                                                <li key={child.href}>
                                                    <MenuRow
                                                        href={child.href}
                                                        label={child.label}
                                                        nested
                                                    />
                                                </li>
                                            ))}
                                        </ul>
                                    ) : null}
                                </li>
                            ))}
                        </ul>
                    </nav>
                    <section>
                        <h3 className={styles.sectionTitle}>
                            {t('nav.mainMenu.publishSection', 'Publish')}
                        </h3>
                        <ul className={styles.list}>
                            {PUBLISH_CTA_OPTIONS.map(({ id, href, icon: Icon, i18nKey }) => (
                                <li key={id}>
                                    <MenuRow
                                        href={homePath(href)}
                                        label={t(i18nKey)}
                                        icon={
                                            <Icon
                                                size={22}
                                                aria-hidden="true"
                                            />
                                        }
                                    />
                                </li>
                            ))}
                        </ul>
                    </section>
                    {!signedIn && isResolved ? (
                        <section className={styles.preferences}>
                            <div className={styles.preferenceGroup}>
                                <span className={styles.preferenceLabel}>{t('nav.language')}</span>
                                <LanguageSwitcher
                                    locale={locale}
                                    currentPath={currentPath}
                                    variant="mobile"
                                />
                            </div>
                            <div className={styles.preferenceGroup}>
                                <span className={styles.preferenceLabel}>{t('nav.theme')}</span>
                                <ThemeControl
                                    locale={locale}
                                    variant="mobile"
                                    showLabels
                                />
                            </div>
                        </section>
                    ) : null}
                </div>
                {/* End sentinel and the «more below» fade (sticky to the scroll area's bottom). */}
                <div
                    ref={sentinelRef}
                    className={styles.scrollSentinel}
                    aria-hidden="true"
                    data-main-menu-end=""
                />
                <div
                    className={styles.scrollFade}
                    aria-hidden="true"
                    data-main-menu-fade=""
                    data-visible={atEnd ? undefined : ''}
                />
            </Drawer>
        </>
    );
}

/** A flat navigation row: icon (defaults to a chevron) and a word. */
function MenuRow({
    href,
    label,
    icon,
    nested = false
}: {
    readonly href: string;
    readonly label: string;
    readonly icon?: React.ReactNode;
    readonly nested?: boolean;
}) {
    return (
        <a
            href={href}
            className={nested ? `${styles.row} ${styles.rowNested}` : styles.row}
        >
            {icon ? <span className={styles.rowIcon}>{icon}</span> : null}
            <span className={styles.rowLabel}>{label}</span>
            <ChevronRightIcon
                size={20}
                aria-hidden="true"
                className={styles.rowChevron}
            />
        </a>
    );
}

/** Welcome plus the two big auth buttons, for visitors. */
function AnonymousHeader({
    locale,
    signInHref,
    signUpHref
}: {
    readonly locale: SupportedLocale;
    readonly signInHref: string;
    readonly signUpHref: string;
}) {
    const { t } = createTranslations(locale);
    return (
        <section className={styles.welcome}>
            <p className={styles.welcomeTitle}>{t('nav.mainMenu.welcome', 'Welcome')}</p>
            <a
                href={signInHref}
                className={styles.primaryButton}
            >
                {t('nav.mainMenu.signIn', 'Sign in')}
            </a>
            <a
                href={signUpHref}
                className={styles.secondaryButton}
            >
                {t('nav.mainMenu.signUp', 'Create account')}
            </a>
        </section>
    );
}

/** Identity, the pending summary and the «Ir a mi cuenta» button. */
function SignedInHeader({
    locale,
    user,
    pending,
    accountHref,
    badge
}: {
    readonly locale: SupportedLocale;
    readonly user: AuthMeUser;
    readonly pending: PendingState | null;
    readonly accountHref: string;
    readonly badge: string | null;
}) {
    const { t, tPlural } = createTranslations(locale);
    const name = getAvatarDisplayName({ name: user.name }) || user.email;
    // No data (loading or failed) shows no summary. «Todo al día» needs a loaded
    // answer with total 0; a partial answer with nothing found is not an alarm.
    const summary = pending
        ? pending.total > 0
            ? tPlural('nav.mainMenu.pendingSummary', pending.total)
            : t('nav.mainMenu.allClear', 'All caught up')
        : null;
    return (
        <section className={styles.identityBlock}>
            <div className={styles.identity}>
                {user.avatarUrl ? (
                    <img
                        src={user.avatarUrl}
                        alt=""
                        className={styles.avatar}
                    />
                ) : (
                    <span
                        aria-hidden="true"
                        className={styles.avatar}
                    >
                        {getInitials({ name: user.name, email: user.email, placeholder: '?' })}
                    </span>
                )}
                <div className={styles.identityText}>
                    <strong className={styles.identityName}>{name}</strong>
                    {summary ? (
                        <p
                            className={styles.identitySummary}
                            data-main-menu-summary=""
                        >
                            {summary}
                        </p>
                    ) : null}
                </div>
            </div>
            <a
                href={accountHref}
                className={styles.primaryButton}
                data-main-menu-account=""
            >
                <UserIcon
                    size={22}
                    duotoneColor="currentColor"
                    aria-hidden="true"
                />
                {t('nav.mainMenu.goToAccount', 'Go to my account')}
                {badge ? (
                    <span
                        className={styles.badgeInline}
                        aria-hidden="true"
                    >
                        {badge}
                    </span>
                ) : null}
            </a>
        </section>
    );
}
