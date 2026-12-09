import { seedWhatsNewNewsletter } from '../required/whatsNewNewsletter.seed.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Install the canonical paused newsletter on already-seeded environments. */
export const meta = {
    name: '0211-hos-2940-whats-new-template',
    group: 'required',
    destructive: false,
    requiresColumns: [{ table: 'newsletter_schedule_versions', column: 'segment_by' }]
} as const satisfies SeedMigrationModule['meta'];

/** Use the baseline fixture, including its schema-required count placeholder, without changing existing templates. */
export async function up({ db }: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const inserted = await seedWhatsNewNewsletter({ tx: db });
    return {
        summary: inserted
            ? 'Seeded the paused What’s New template'
            : 'What’s New template already exists'
    };
}
