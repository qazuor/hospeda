/**
 * @file markdown-export/markdown-not-found.ts
 * @description The Markdown 404 decision the middleware takes after the render
 * (HOS-3146): an agent (`text/markdown` preferred over `text/html`) receives
 * {@link answerMarkdownNotFound}'s document instead of the HTML error page.
 * Kept out of `middleware.ts` so the pipeline only calls it.
 */

import { getSiteUrl } from '@/lib/env';
import type { SupportedLocale } from '@/lib/i18n';
import { prefersMarkdown } from './markdown-routes';
import { buildNotFoundMarkdownResponse } from './site-markdown';

/**
 * The Markdown 404 for an agent (`text/markdown` preferred over `text/html`),
 * or `null` when the HTML error handling applies.
 *
 * Unlike the HTML rewrite it does not require a body-less 404: a path that
 * matches no route reaches the middleware through Astro's error render, whose
 * `next()` already returns the rendered HTML `/404`. That body is discarded
 * here. A nested pass is left alone so only the outermost pass answers, and a
 * browser `Accept` never selects Markdown, so its 404 is untouched.
 *
 * @param params.response - The downstream response.
 * @param params.isNestedPass - Whether this is a nested middleware pass.
 * @param params.acceptHeader - `Accept` request header.
 * @param params.locale - Locale of the request (default when none).
 * @returns The Markdown 404, or `null`.
 */
export async function answerMarkdownNotFound({
    response,
    isNestedPass,
    acceptHeader,
    locale
}: {
    readonly response: Response;
    readonly isNestedPass: boolean;
    readonly acceptHeader: string | null;
    readonly locale: SupportedLocale;
}): Promise<Response | null> {
    if (response.status !== 404 || isNestedPass || !prefersMarkdown({ accept: acceptHeader }))
        return null;
    await response.body?.cancel();
    return buildNotFoundMarkdownResponse({ locale, siteUrl: getSiteUrl() });
}
