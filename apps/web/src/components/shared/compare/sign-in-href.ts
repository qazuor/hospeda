/**
 * @file sign-in-href.ts
 * @description Sign-in link that brings the visitor back to the current page.
 */

import type { SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';

/** Browser only: reads the current path to build the `returnUrl`. */
export function buildSignInHref({ locale }: { readonly locale: SupportedLocale }): string {
    const returnUrl = encodeURIComponent(window.location.pathname);
    return `${buildUrl({ locale, path: 'auth/signin' })}?returnUrl=${returnUrl}`;
}
