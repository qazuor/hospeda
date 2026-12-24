/**
 * @file hard-navigate.ts
 * @description Full page navigation behind a function, so callers can be
 * tested: jsdom implements none of the `location` navigation methods.
 */

/**
 * Loads a URL with a full page load.
 *
 * @param params.href - A URL the caller built or validated.
 * @param params.replace - Replace the current history entry. Defaults to false.
 */
export function hardNavigate({
    href,
    replace = false
}: {
    readonly href: string;
    readonly replace?: boolean;
}): void {
    if (!replace) {
        window.location.assign(href);
        return;
    }
    // Replacing a URL with itself only scrolls when it carries a fragment.
    const isCurrentUrl = new URL(href, window.location.href).href === window.location.href;
    if (isCurrentUrl) window.location.reload();
    else window.location.replace(href);
}
