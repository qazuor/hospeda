/**
 * The user footer's account link (HOS-2565 D16).
 *
 * The label and target come from data only: the recipient's verticals go through
 * `resolveEmailAccountLink` (`@repo/schemas`), which reads the one declaration map
 * `VERTICAL_OWNS_PUBLICATIONS`. Nothing here, or anywhere in the layout path, may
 * compare a `VerticalEnum` member (a static guard enforces it).
 *
 * @module templates/user-layout/account-link
 */

import { type EmailAccountLink, resolveEmailAccountLink } from '@repo/schemas';
import { EMAIL_PUBLIC_SITE_URL, resolveEmailSiteOrigin } from '../../email-assets.js';
import {
    EMAIL_FOOTER_COPY,
    EMAIL_FOOTER_DEFAULT_LOCALE,
    type EmailFooterLocale
} from './user-footer-copy.js';

/** Label and absolute URL of one account link kind. */
interface AccountLinkTarget {
    readonly label: string;
    readonly href: string;
}

/** Path of each account link kind, relative to the site origin. */
const ACCOUNT_LINK_PATHS: Readonly<Record<EmailAccountLink, string>> = {
    publications: '/es/mi-cuenta/publicaciones/',
    account: '/es/mi-cuenta/'
};

/** Label and production target of each account link kind (the render uses the configured origin). */
export const EMAIL_ACCOUNT_LINK_TARGETS: Readonly<Record<EmailAccountLink, AccountLinkTarget>> = {
    publications: {
        label: 'Gestioná tus publicaciones',
        href: `${EMAIL_PUBLIC_SITE_URL}${ACCOUNT_LINK_PATHS.publications}`
    },
    account: {
        label: 'Gestioná tu cuenta',
        href: `${EMAIL_PUBLIC_SITE_URL}${ACCOUNT_LINK_PATHS.account}`
    }
};

/**
 * Picks the footer account link of a recipient.
 *
 * @param input - The recipient's verticals (absent when unknown) and locale (absent: Spanish).
 * @returns The link kind, its label and its absolute URL on the configured site origin.
 */
export function resolveEmailAccountLinkTarget(input: {
    readonly verticals?: readonly string[];
    readonly locale?: EmailFooterLocale;
}): AccountLinkTarget & { readonly kind: EmailAccountLink } {
    const { accountLink } = resolveEmailAccountLink({ verticals: input.verticals ?? [] });
    const locale = input.locale ?? EMAIL_FOOTER_DEFAULT_LOCALE;
    return {
        kind: accountLink,
        label: EMAIL_FOOTER_COPY[locale].accountLinks[accountLink],
        href: `${resolveEmailSiteOrigin()}${ACCOUNT_LINK_PATHS[accountLink].replace('/es/', `/${locale}/`)}`
    };
}
