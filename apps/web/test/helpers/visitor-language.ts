/** Test helpers for the visitor's own language (HOS-3226). */
import { vi } from 'vitest';

/** Expires the `preferred_locale` cookie. */
export function clearPreferredLocaleCookie(): void {
    // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store API
    document.cookie = 'preferred_locale=; Path=/; Max-Age=0';
}

/** Makes the browser report these languages. Undo with `vi.restoreAllMocks()`. */
export function setBrowserLanguages(languages: readonly string[]): void {
    vi.spyOn(window.navigator, 'languages', 'get').mockReturnValue(languages);
}
