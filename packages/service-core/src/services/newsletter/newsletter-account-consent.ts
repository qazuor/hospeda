import type { InsertNewsletterAccountConsentResult } from '@repo/db';
import { NewsletterSubscriberModel } from '@repo/db';
import {
    type NewsletterAccountConsentSchema,
    NewsletterChannelEnum,
    NewsletterSubscriberStatusEnum
} from '@repo/schemas';
import type { z } from 'zod';

/** Public outcome for insert-only account consent operations. */
export interface NewsletterAccountConsentResult {
    readonly status: InsertNewsletterAccountConsentResult['status'];
}

/** Persist an initial newsletter state without any email dispatcher. */
export async function writeInitialNewsletterConsent({
    input,
    optedIn,
    now,
    explicitProfile
}: {
    readonly input: z.output<typeof NewsletterAccountConsentSchema>;
    readonly optedIn: boolean;
    readonly now: Date;
    readonly explicitProfile?: boolean;
}): Promise<InsertNewsletterAccountConsentResult> {
    const { consent, ...account } = input;
    return new NewsletterSubscriberModel().insertAccountConsent({
        ...(explicitProfile && { explicitProfile }),
        row: {
            ...account,
            channel: NewsletterChannelEnum.EMAIL,
            status: optedIn
                ? NewsletterSubscriberStatusEnum.ACTIVE
                : NewsletterSubscriberStatusEnum.UNSUBSCRIBED,
            subscribedAt: now,
            verifiedAt: optedIn ? now : null,
            unsubscribedAt: optedIn ? null : now,
            consentIp: consent.ip,
            consentUa: consent.ua,
            consentVersion: consent.version
        }
    });
}
