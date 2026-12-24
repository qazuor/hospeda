/**
 * @file LanguageNotice.client.tsx
 * @description Tells a guest that the page also exists in their own language
 * (HOS-3226, section 6.9, owner decision D-1: the URL is respected, never
 * redirected).
 *
 * Renders nothing on the server and nothing until `/auth/me` confirms a guest,
 * so the shared HTML never contains it. It is a fixed element, so appearing
 * moves nothing. Dismissing it is permanent in that browser.
 *
 * A live region announces only what changes after it exists, so an empty one is
 * mounted first and filled once the notice is on screen.
 */

import { CloseIcon } from '@repo/icons';
import type { JSX } from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import { resolveSession } from '@/lib/auth-cache';
import type { SupportedLocale } from '@/lib/i18n';
import type { LanguageNoticeCopy } from '@/lib/language-notice-copy';
import { isLanguageForcedPath, localizePath } from '@/lib/locale-exemptions';
import { rememberGuestLocaleChoice } from '@/lib/locale-preference';
import { detectVisitorLocale } from '@/lib/visitor-locale';
import styles from './LanguageNotice.module.css';

/** `localStorage` key marking the notice as dismissed for good. */
export const LANGUAGE_NOTICE_DISMISSED_KEY = 'languageNoticeDismissed';

/** Lets the empty live region reach the accessibility tree before it speaks. */
const ANNOUNCE_DELAY_MS = 150;

/** Props of {@link LanguageNotice}. */
export interface LanguageNoticeProps {
    /** Language of the page. */
    readonly locale: SupportedLocale;
    /** The notice's texts in every language. */
    readonly copy: LanguageNoticeCopy;
}

function isDismissed(): boolean {
    try {
        return localStorage.getItem(LANGUAGE_NOTICE_DISMISSED_KEY) !== null;
    } catch {
        return false;
    }
}

/**
 * Whether the page's own head says it exists in `target`: it announces that
 * alternate, or it is an untranslated variant whose canonical is the `target`
 * URL. A page that says neither gets no notice.
 */
function isPageAvailableIn({ target }: { readonly target: SupportedLocale }): boolean {
    if (isLanguageForcedPath({ path: window.location.pathname })) return false;
    if (document.head.querySelector(`link[rel="alternate"][hreflang="${target}"]`)) return true;
    const canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonical) return false;
    return new URL(canonical.href, window.location.origin).pathname.startsWith(`/${target}/`);
}

/** The same page, with its query and fragment, in another language. */
function currentPageIn({ target }: { readonly target: SupportedLocale }): string {
    const { pathname, search, hash } = window.location;
    return localizePath({ path: `${pathname}${search}${hash}`, locale: target });
}

/**
 * Puts the focus back where the visitor was, or on the page's main landmark:
 * the button that held it is about to disappear.
 */
function restoreFocus({ previous }: { readonly previous: HTMLElement | null }): void {
    if (previous?.isConnected) {
        previous.focus({ preventScroll: true });
        return;
    }
    const main = document.getElementById('main-content');
    if (!main) return;
    if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
    main.focus({ preventScroll: true });
}

/**
 * Dismissible notice offering the visitor's own language.
 *
 * @param props - See {@link LanguageNoticeProps}.
 * @returns The notice, or `null` while it does not apply.
 */
export function LanguageNotice({ locale, copy }: LanguageNoticeProps): JSX.Element | null {
    const [target, setTarget] = useState<SupportedLocale | null>(null);
    const [announcement, setAnnouncement] = useState('');
    const messageId = useId();
    const previousFocusRef = useRef<HTMLElement | null>(null);

    useEffect(() => {
        let cancelled = false;
        const evaluate = async (): Promise<void> => {
            const visitorLocale = detectVisitorLocale();
            if (!visitorLocale || visitorLocale === locale || isDismissed()) return;
            if (!isPageAvailableIn({ target: visitorLocale })) return;
            const session = await resolveSession();
            if (cancelled || session.isAuthenticated || !session.isConfirmed) return;
            setTarget(visitorLocale);
        };
        void evaluate();
        return () => {
            cancelled = true;
        };
    }, [locale]);

    useEffect(() => {
        if (!target) return;
        const timer = window.setTimeout(
            () => setAnnouncement(copy[target].message),
            ANNOUNCE_DELAY_MS
        );
        return () => window.clearTimeout(timer);
    }, [target, copy]);

    if (!target) return null;
    const text = copy[target];

    const dismiss = (): void => {
        try {
            localStorage.setItem(LANGUAGE_NOTICE_DISMISSED_KEY, '1');
        } catch {
            // Storage may be blocked; it still closes on this page.
        }
        setTarget(null);
        setAnnouncement('');
        restoreFocus({ previous: previousFocusRef.current });
    };

    return (
        <section
            className={styles.notice}
            aria-labelledby={messageId}
            lang={target}
            onFocus={(event) => {
                const from = event.relatedTarget;
                if (from instanceof HTMLElement && !event.currentTarget.contains(from)) {
                    previousFocusRef.current = from;
                }
            }}
        >
            <span
                role="status"
                className="sr-only"
            >
                {announcement}
            </span>
            <p
                id={messageId}
                className={styles.message}
            >
                {text.message}
            </p>
            {/* data-astro-reload: another language needs its own dictionary. */}
            <a
                href={currentPageIn({ target })}
                className={styles.accept}
                hrefLang={target}
                data-astro-reload
                onClick={(event) => {
                    // The leave-warning registry replays the click if the
                    // visitor confirms leaving.
                    if (event.defaultPrevented) return;
                    event.currentTarget.setAttribute('href', currentPageIn({ target }));
                    rememberGuestLocaleChoice({ locale: target });
                }}
            >
                {text.accept}
            </a>
            <button
                type="button"
                className={styles.dismiss}
                aria-label={text.dismiss}
                onClick={dismiss}
            >
                <CloseIcon
                    size={18}
                    color="currentColor"
                    weight="regular"
                    aria-hidden="true"
                />
            </button>
        </section>
    );
}
