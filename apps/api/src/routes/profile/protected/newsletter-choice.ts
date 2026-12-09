import { NewsletterSubscriberModel } from '@repo/db';
import { apiLogger } from '../../../utils/logger';

/** Read initial consent eligibility; a failed lookup must not replace an existing choice. */
export async function canChooseProfileNewsletter({ userId }: { readonly userId: string }) {
    try {
        return await new NewsletterSubscriberModel().canChooseProfileNewsletter({ userId });
    } catch {
        apiLogger.warn({ userId }, 'Could not read profile newsletter eligibility');
        return false;
    }
}
