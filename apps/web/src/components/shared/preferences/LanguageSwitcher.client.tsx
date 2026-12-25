/**
 * @file LanguageSwitcher.client.tsx
 * @description Segmented control for switching between supported locales.
 *
 * Renders three anchor links (ES / EN / PT) styled as a segmented switch, so
 * they work without JavaScript.
 *
 * - A guest's click follows the link. The choice is remembered in the
 *   `preferred_locale` cookie (HOS-3226).
 * - A signed-in click is held until the account accepts the language, and only
 *   then navigates: leaving first would let the next page read the old saved
 *   language and send the visitor back. A failed save shows an error and stays.
 *
 * - An operator inside a customer's account (HOS-354) only
 *   navigates, and so does anybody on the preview of an unpublished listing.
 * - Unsaved edits are asked about BEFORE the account changes, and only once.
 * - A click that opens another tab or window is left to the browser and saves
 *   nothing: for an account the saved language still decides that tab.
 *
 * Every accepted choice dispatches `preferences:change`.
 *
 * The query string of the current page is carried over to the target locale
 * (HOS-2559: `/es/mi-cuenta/comercio/?vertical=experience` must switch to
 * `/en/mi-cuenta/comercio/?vertical=experience`, not to the venue list). The
 * server renders the bare path (pages stay session-blind and cacheable); the
 * query is read from `window.location` after hydration and again at click
 * time, because some islands rewrite it with `history.replaceState`.
 *
 * Used in three contexts via the `variant` prop:
 *   - "navbar": condensed pill in the desktop navbar's right zone.
 *   - "menu": full-width row inside dropdown menus (UserMenu, SettingsDropdown).
 *   - "mobile": vertical stack inside the MobileMenu overlay.
 */

import type { JSX, MouseEvent } from 'react';
import { useEffect, useRef, useState } from 'react';
import { saveAccountPreferences } from '@/lib/account-preferences-api';
import {
    isConfirmedGuest,
    preferenceOwnerId,
    resolveSession,
    updateCachedAccountLocale
} from '@/lib/auth-cache';
import { cn } from '@/lib/cn';
import { allowConfirmedUnload, confirmLeavingPage } from '@/lib/forms/leave-confirmation';
import { hardNavigate } from '@/lib/hard-navigate';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import {
    readAccountLocale,
    rememberAccountLocale,
    rememberGuestLocaleChoice
} from '@/lib/locale-preference';
import { addToast } from '@/store/toast-store';
import styles from './LanguageSwitcher.module.css';

const LOCALES = ['es', 'en', 'pt'] as const;
type LocaleOption = (typeof LOCALES)[number];

const LOCALE_LABELS: Record<LocaleOption, string> = {
    es: 'ES',
    en: 'EN',
    pt: 'PT'
};

const LOCALE_NAMES: Record<LocaleOption, string> = {
    es: 'Español',
    en: 'English',
    pt: 'Português'
};

export interface LanguageSwitcherProps {
    /** Currently active locale. */
    readonly locale: SupportedLocale;
    /** Current pathname used to build locale-swap URLs (preserves the page). */
    readonly currentPath: string;
    /** Visual layout. Defaults to "navbar". */
    readonly variant?: 'navbar' | 'menu' | 'mobile';
    /** Optional extra classes appended to the root element. */
    readonly className?: string;
}

function buildLocaleUrl({
    currentPath,
    targetLocale,
    search
}: {
    readonly currentPath: string;
    readonly targetLocale: LocaleOption;
    readonly search: string;
}): string {
    const pathWithoutLocale = currentPath.replace(/^\/(es|en|pt)(\/|$)/, '/');
    return `/${targetLocale}${pathWithoutLocale}${search}`;
}

/** Reads the current query string, or `''` outside a browser. */
function readCurrentSearch(): string {
    return typeof window === 'undefined' ? '' : window.location.search;
}

function announceLocaleChange({ locale }: { readonly locale: LocaleOption }): void {
    window.dispatchEvent(
        new CustomEvent('preferences:change', { detail: { kind: 'locale', value: locale } })
    );
}

/**
 * Saves the language on the account when there is one, then stores it locally.
 *
 * @returns `false` only when a signed-in account did not accept it.
 */
async function commitLocale({ locale }: { readonly locale: LocaleOption }): Promise<boolean> {
    const session = await resolveSession();
    // Inside a customer's account the choice lives only in the URL: it is not the
    // customer's, and the operator's own language is back when they return.
    if (session.actingAs) return true;
    const userId = preferenceOwnerId(session);
    if (userId) {
        const isSaved = await saveAccountPreferences({
            userId,
            preferences: { languageWeb: locale }
        });
        if (!isSaved) return false;
        rememberAccountLocale({ locale });
        updateCachedAccountLocale({ locale });
        return true;
    }
    // `/auth/me` did not answer, but this browser holds an account language:
    // somebody is signed in and the choice could not be saved.
    if (session.failed && readAccountLocale() !== null) return false;
    rememberGuestLocaleChoice({ locale });
    return true;
}

/**
 * LanguageSwitcher - segmented locale control.
 *
 * @example
 * ```tsx
 * <LanguageSwitcher locale={locale} currentPath="/es/alojamientos/" variant="navbar" />
 * ```
 */
export function LanguageSwitcher({
    locale,
    currentPath,
    variant = 'navbar',
    className
}: LanguageSwitcherProps): JSX.Element {
    // Empty on the server and on the first client render so hydration matches.
    const [search, setSearch] = useState('');
    useEffect(() => {
        setSearch(readCurrentSearch());
    }, []);

    const [isSaving, setIsSaving] = useState(false);
    const isSavingRef = useRef(false);

    // Coming back through the bfcache restores this island exactly as it left.
    useEffect(() => {
        const release = (): void => {
            isSavingRef.current = false;
            setIsSaving(false);
        };
        window.addEventListener('pageshow', release);
        return () => window.removeEventListener('pageshow', release);
    }, []);

    const switchAccountLocale = async ({
        targetLocale,
        href
    }: {
        readonly targetLocale: LocaleOption;
        readonly href: string;
    }): Promise<void> => {
        if (isSavingRef.current) return;
        isSavingRef.current = true;
        // Settled first: a host who stays must not find the account changed.
        if (!(await confirmLeavingPage())) {
            isSavingRef.current = false;
            return;
        }
        setIsSaving(true);
        const isSaved = await commitLocale({ locale: targetLocale });
        if (isSaved) {
            announceLocaleChange({ locale: targetLocale });
            allowConfirmedUnload();
            hardNavigate({ href });
        }
        isSavingRef.current = false;
        setIsSaving(false);
        if (isSaved) return;
        const { t } = createTranslations(locale);
        addToast({ type: 'error', message: t('ui.preferenceErrors.languageNotSaved') });
    };

    const handleClick = ({
        event,
        targetLocale
    }: {
        readonly event: MouseEvent<HTMLAnchorElement>;
        readonly targetLocale: LocaleOption;
    }): void => {
        // The leave-warning registry claims this click while it asks the host to
        // confirm leaving. Persist the locale only once the confirmed click is
        // replayed, so cancelling changes nothing.
        if (event.defaultPrevented) return;
        // New tab, new window or download: the browser's business, not a switch.
        if (event.button !== 0) return;
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        // The query may have been rewritten since mount.
        const href = buildLocaleUrl({
            currentPath,
            targetLocale,
            search: `${readCurrentSearch()}${window.location.hash}`
        });
        event.currentTarget.setAttribute('href', href);
        if (targetLocale === locale) return;

        if (isConfirmedGuest()) {
            rememberGuestLocaleChoice({ locale: targetLocale });
            announceLocaleChange({ locale: targetLocale });
            return;
        }
        // A listing preview refuses every write and ignores the account language
        // (HOS-354): there the choice is only the URL.
        if (document.querySelector('[data-listing-preview]')) return;
        // Signed in, or not known yet: the link waits for the account.
        event.preventDefault();
        void switchAccountLocale({ targetLocale, href });
    };

    return (
        // biome-ignore lint/a11y/useSemanticElements: <fieldset> is for form controls; this is a group of navigation links rendered as a segmented switch
        <div
            role="group"
            aria-label="Cambiar idioma"
            aria-busy={isSaving || undefined}
            className={cn(styles.root, styles[`root--${variant}`], className)}
        >
            {LOCALES.map((loc) => (
                /* data-astro-reload: a locale switch is the only navigation that
                   changes the client translation dictionary, which now arrives as
                   a per-locale <head> script (HOS-369 Wave D). A full page load
                   guarantees the destination locale's dictionary is in place
                   before anything hydrates. */
                <a
                    key={loc}
                    href={buildLocaleUrl({ currentPath, targetLocale: loc, search })}
                    onClick={(event) => handleClick({ event, targetLocale: loc })}
                    className={cn(styles.option, loc === locale && styles.optionActive)}
                    aria-current={loc === locale ? 'true' : undefined}
                    title={LOCALE_NAMES[loc]}
                    data-astro-prefetch
                    data-astro-reload
                >
                    {/* No aria-label: it would replace the visible "EN" with "English",
                        which breaks WCAG 2.5.3 (label in name) for voice-control users
                        who say what they see. The full name is appended as
                        screen-reader-only text instead, so the accessible name is
                        "EN English" and still starts with the visible label. */}
                    {LOCALE_LABELS[loc]}
                    <span
                        className="sr-only"
                        lang={loc}
                    >
                        {` ${LOCALE_NAMES[loc]}`}
                    </span>
                </a>
            ))}
        </div>
    );
}
