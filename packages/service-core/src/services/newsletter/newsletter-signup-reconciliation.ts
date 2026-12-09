import { NewsletterSubscriberModel } from '@repo/db';
import { createLogger } from '@repo/logger';
import { NewsletterSignupConsentSchema, NewsletterSourceEnum } from '@repo/schemas';
import type { NewsletterSubscriberService } from './newsletter-subscriber.service';

const logger = createLogger('newsletter-signup');

/** Account data consumed by the signup hooks and retry job. */
export type NewsletterSignupAccount = {
    readonly id: string;
    readonly email: string;
    readonly emailVerified: boolean;
    readonly newsletterSignupConsent?: unknown;
};

type ConsentWriter = Pick<
    NewsletterSubscriberService,
    'ensureDefaultSubscription' | 'recordRefusal'
>;
type Linker = Pick<NewsletterSubscriberService, 'linkAnonymousSubscribersToUser'>;

/** Apply saved signup intent and acknowledge it only after successful, idempotent work. */
export async function reconcileSignupNewsletter({
    user,
    service,
    legacyLinker
}: {
    readonly user: NewsletterSignupAccount;
    readonly service: ConsentWriter;
    readonly legacyLinker?: () => Linker;
}): Promise<{ readonly reconciled: true } | undefined> {
    try {
        const raw =
            typeof user.newsletterSignupConsent === 'string'
                ? (JSON.parse(user.newsletterSignupConsent) as unknown)
                : user.newsletterSignupConsent;
        const signup = NewsletterSignupConsentSchema.safeParse(raw);
        const metadata = raw as
            | { readonly email?: string; readonly reconciled?: boolean }
            | null
            | undefined;
        if (
            metadata?.reconciled ||
            (metadata?.email && metadata.email !== user.email.trim().toLowerCase())
        )
            return;
        if (!signup.success) {
            const linked = await legacyLinker?.().linkAnonymousSubscribersToUser({
                userId: user.id,
                email: user.email,
                accountEmailVerified: user.emailVerified
            });
            if (linked?.error) throw linked.error;
            return;
        }

        const { newsletterOptIn, consent, locale } = signup.data;
        const input = {
            userId: user.id,
            email: user.email,
            source: NewsletterSourceEnum.SIGNUP_DEFAULT,
            consent,
            locale
        };
        // Only a verified mailbox may write subscriber history, refusals included: an
        // unverified sign-up could otherwise suppress somebody else's address. The refusal
        // stays on the user row (honoured by default/bulk) and is synced after verification.
        if (!user.emailVerified) return;
        // Saved signup intent is account-local. Any existing history wins, including guests.
        const result = newsletterOptIn
            ? await service.ensureDefaultSubscription(input)
            : await service.recordRefusal(input);
        if (result.error) throw result.error;
        if (!result.data || result.data.status === 'skipped_ineligible') return;
        if (metadata?.email)
            await new NewsletterSubscriberModel().markSignupConsentReconciled(input);
        return { reconciled: true };
    } catch {
        logger.warn({ userId: user.id }, 'Signup newsletter synchronization failed');
    }
}

/** Retry outstanding signup work by keyset, leaving failed items for the next tick. */
export async function retrySignupNewsletter({
    service,
    list = (page) => new NewsletterSubscriberModel().listPendingSignupConsent(page),
    signal
}: {
    readonly service: ConsentWriter;
    readonly list?: (page: {
        readonly after?: string;
        readonly limit: number;
    }) => Promise<readonly NewsletterSignupAccount[]>;
    readonly signal?: AbortSignal;
}) {
    const limit = 100;
    let after: string | undefined;
    let processed = 0;
    let errors = 0;
    while (!signal?.aborted) {
        const accounts = await list({ after, limit });
        for (const user of accounts) {
            if (signal?.aborted) return { processed, errors };
            if (await reconcileSignupNewsletter({ user, service })) processed++;
            else errors++;
            after = user.id;
        }
        if (accounts.length < limit) break;
    }
    return { processed, errors };
}
