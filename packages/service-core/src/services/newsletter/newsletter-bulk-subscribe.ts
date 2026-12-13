import type { NewsletterSubscriberModel } from '@repo/db';
import {
    NEWSLETTER_CONSENT_VERSION,
    NewsletterAccountLocaleSchema,
    NewsletterSourceEnum
} from '@repo/schemas';
import type { NewsletterSubscriberService } from './newsletter-subscriber.service.js';

/** Process verified accounts in bounded keyset pages; dry runs never invoke the writer. */
export async function runNewsletterBulkSubscribe({
    mode,
    model,
    service
}: {
    readonly mode: 'dry-run' | 'apply';
    readonly model: Pick<NewsletterSubscriberModel, 'listBulkAccounts'>;
    readonly service: Pick<NewsletterSubscriberService, 'ensureDefaultSubscription'>;
}): Promise<{
    readonly created: number;
    readonly skipped: number;
    readonly wouldCreate: number;
    readonly failed: number;
}> {
    let after: string | undefined;
    let created = 0;
    let skipped = 0;
    let wouldCreate = 0;
    let failed = 0;
    for (;;) {
        const page = await model.listBulkAccounts({ after, limit: 250 });
        const last = page.at(-1);
        if (!last) break;
        after = last.userId;
        for (const account of page) {
            if (account.hasHistory || account.refusedAtSignup) {
                skipped++;
            } else if (mode === 'dry-run') {
                wouldCreate++;
            } else {
                const locale = NewsletterAccountLocaleSchema.safeParse(account.locale);
                const result = await service.ensureDefaultSubscription({
                    userId: account.userId,
                    email: account.email,
                    locale: locale.success ? locale.data : 'es',
                    source: NewsletterSourceEnum.MIGRATION,
                    consent: { version: NEWSLETTER_CONSENT_VERSION.bulk }
                });
                if (!result.data) failed++;
                else if (result.data.status === 'created') created++;
                else skipped++;
            }
        }
    }
    return { created, skipped, wouldCreate, failed };
}
