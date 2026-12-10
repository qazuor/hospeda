import type { DrizzleClient } from '@repo/db';
import { getDb, NewsletterScheduleAdminModel } from '@repo/db';
import { whatsNewNewsletter } from '../data/required/whats-new-newsletter.js';

/** Insert the paused What’s New template in a baseline or migration transaction. */
export async function seedWhatsNewNewsletter({ tx }: { readonly tx?: DrizzleClient } = {}) {
    const {
        id,
        input: { name, recurrence, version }
    } = whatsNewNewsletter;
    if (recurrence.frequency !== 'weekly' || !version.sendMode)
        throw new Error('Invalid What’s New fixture');
    const { bodies, sendMode, ...settings } = version;
    const seed = (db: DrizzleClient) =>
        new NewsletterScheduleAdminModel().seedSystemTemplate({
            tx: db,
            schedule: { id, name, ...recurrence },
            version: { ...settings, sendMode },
            bodies
        });
    return tx ? seed(tx) : getDb().transaction(seed);
}
