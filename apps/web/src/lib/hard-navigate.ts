/**
 * @file hard-navigate.ts
 * @description Full page navigation behind a function, so callers can be
 * tested: jsdom implements neither `location.assign` nor `location.replace`.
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
    if (replace) window.location.replace(href);
    else window.location.assign(href);
}
