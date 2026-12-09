import { AsyncLocalStorage } from 'node:async_hooks';
import {
    NEWSLETTER_CONSENT_VERSION,
    NewsletterAccountLocaleSchema,
    type NewsletterSignupConsent
} from '@repo/schemas';
import { type NewsletterSignupAccount, reconcileSignupNewsletter } from '@repo/service-core';
import { getOAuthState } from 'better-auth/api';
import type { Context } from 'hono';
import { resolveClientIp } from '../middlewares/rate-limit';
import { apiLogger } from '../utils/logger';

type PartnerSignupConsent = NewsletterSignupConsent & { readonly partnerId: string };
const partnerSignupConsent = new AsyncLocalStorage<PartnerSignupConsent>();
const signupIp = new AsyncLocalStorage<string | undefined>();

/** Carry trusted partner form consent into the server-only account insert. */
export function withPartnerSignupConsent<T>({
    consent,
    create
}: {
    readonly consent: PartnerSignupConsent;
    readonly create: () => Promise<T>;
}): Promise<T> {
    return partnerSignupConsent.run(consent, create);
}

/** Whether the current account creation must wait for its partner claim to commit. */
export function isPartnerSignup(): boolean {
    return partnerSignupConsent.getStore() !== undefined;
}

/** Carry the ingress-verified IP into the auth library, which only receives a Web Request. */
export function withSignupNewsletterIp<T>({
    c,
    dispatch
}: {
    readonly c: Context;
    readonly dispatch: () => Promise<T>;
}): Promise<T> {
    return signupIp.run(resolveClientIp({ c }).trustedIp, dispatch);
}

/** Capture the user agent and, if available, the ingress-verified IP. */
export function captureNewsletterRequestAudit({
    headers,
    ip
}: {
    readonly headers?: Headers;
    readonly ip?: string;
}) {
    return { ip, ua: headers?.get('user-agent') ?? undefined };
}

/** Capture signup consent from the submission, not the eventual verification device. */
export function captureSignupNewsletter({
    choice,
    locale,
    headers,
    ip
}: {
    readonly choice: unknown;
    readonly locale: unknown;
    readonly headers?: Headers;
    readonly ip?: string;
}) {
    const parsedLocale = NewsletterAccountLocaleSchema.safeParse(locale);
    return {
        newsletterOptIn: choice === undefined || choice === true,
        locale: parsedLocale.success ? parsedLocale.data : 'es',
        consent: {
            ...captureNewsletterRequestAudit({ headers, ip }),
            version: NEWSLETTER_CONSENT_VERSION.signup
        }
    };
}

/** Capture self-signup and token-backed partner signup, never staff provisioning. */
export async function readSignupNewsletter({
    context,
    email
}: {
    readonly email: string;
    readonly context?: {
        readonly path: string;
        readonly body?: unknown;
        readonly headers?: Headers;
        readonly request?: Request;
    } | null;
}) {
    try {
        if (context?.path === '/admin/create-user') {
            const consent = partnerSignupConsent.getStore();
            return consent && { ...consent, email: email.trim().toLowerCase() };
        }
        const source =
            context?.path === '/callback/:id'
                ? await getOAuthState<{ newsletterOptIn?: unknown; newsletterLocale?: unknown }>()
                : (context?.path === '/sign-up/email' || context?.path === '/sign-in/social') &&
                    context.request
                  ? context.body
                  : null;
        if (source === null || !context) return undefined;
        const fields = source as
            | { readonly newsletterOptIn?: unknown; readonly newsletterLocale?: unknown }
            | undefined;
        return {
            ...captureSignupNewsletter({
                choice: fields?.newsletterOptIn,
                locale: fields?.newsletterLocale,
                headers: context.headers,
                ip: signupIp.getStore()
            }),
            email: email.trim().toLowerCase()
        };
    } catch {
        apiLogger.warn('Could not capture signup newsletter consent');
    }
}

/** Dispatch signup/verification consent without affecting auth availability. */
export async function syncSignupNewsletter({
    user,
    linkGuest
}: {
    readonly user: NewsletterSignupAccount;
    readonly linkGuest?: boolean;
}) {
    try {
        const { getDefaultNewsletterService, getNewsletterConsentWriter } = await import(
            '../routes/newsletter/protected/_singletons'
        );
        return await reconcileSignupNewsletter({
            user,
            service: getNewsletterConsentWriter(),
            legacyLinker: linkGuest ? getDefaultNewsletterService : undefined
        });
    } catch {
        apiLogger.warn({ userId: user.id }, 'Could not dispatch signup newsletter consent');
    }
}
