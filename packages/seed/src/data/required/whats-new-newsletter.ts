import { WHATS_NEW_SCHEDULE_ID } from '@repo/db';
import { CreateNewsletterScheduleSchema } from '@repo/schemas';

const blockKey = 'whats-new';
const block = {
    blockKey,
    entityType: 'WHATS_NEW',
    source: 'published_since_last_edition',
    // Required by the shared block schema; What’s New uses the engine’s newest-50 cap.
    count: 1,
    minItems: 1,
    ifBelowMin: 'skip_run',
    excludeRecentEditions: 0,
    fillWithRepeats: false,
    params: {}
};
const copy = [
    {
        locale: 'es',
        subject: 'Qué hay de nuevo en Hospeda',
        publicName: 'Novedades de Hospeda',
        intro: 'Estas son las novedades de esta semana en Hospeda. Enterate de qué cambió y qué podés hacer ahora.'
    },
    {
        locale: 'en',
        subject: 'What’s new at Hospeda',
        publicName: 'Hospeda updates',
        intro: 'Here’s what’s new at Hospeda this week. See what’s changed and what you can do with the latest updates.'
    },
    {
        locale: 'pt',
        subject: 'O que há de novo na Hospeda',
        publicName: 'Novidades da Hospeda',
        intro: 'Confira as novidades desta semana na Hospeda. Veja o que mudou e aproveite os novos recursos.'
    }
] as const;

/** Canonical initial template, shared by the baseline and seed data migration. */
export const whatsNewNewsletter = {
    id: WHATS_NEW_SCHEDULE_ID,
    input: CreateNewsletterScheduleSchema.parse({
        name: 'What’s New',
        recurrence: { frequency: 'weekly', weekday: 4, timeOfDayMinutes: 600 },
        version: {
            sendMode: 'auto',
            contentType: 'productNews',
            segmentBy: 'roles',
            softCapPolicy: 'ignore',
            enabledLocales: ['es', 'en', 'pt'],
            blocks: [block],
            bodies: copy.map(({ intro, ...body }) => ({
                ...body,
                bodyJson: {
                    type: 'doc',
                    content: [
                        { type: 'paragraph', content: [{ type: 'text', text: intro }] },
                        { type: 'dynamicBlock', attrs: { blockKey, config: JSON.stringify(block) } }
                    ]
                }
            }))
        }
    })
} as const;
