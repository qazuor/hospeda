import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { SendTestEmailFromContentSchema } from '../../../../src/services/newsletter/dynamic/test-email-content.js';

it('keeps the campaign eligibility query in the DB model', () => {
    const source = readFileSync(
        new URL(
            '../../../../src/services/newsletter/newsletter-subscriber.service.ts',
            import.meta.url
        ),
        'utf8'
    );
    const method = source
        .split('public async getEligibleForCampaign(')[1]
        ?.split('public async ')[0];

    expect(method).toBeDefined();
    expect(method).not.toMatch(/newsletter_schedule_optouts|\.execute\(/);
});

it('uses the same non-blank public name contract for preview as for a schedule body', () => {
    const preview = {
        campaign: { id: crypto.randomUUID(), title: 'Fixture', subject: 'Fixture', bodyJson: {} },
        toEmail: 'preview@example.test',
        schedule: { id: crypto.randomUUID(), publicName: '   ' }
    };

    expect(SendTestEmailFromContentSchema.safeParse(preview).success).toBe(false);
    expect(
        SendTestEmailFromContentSchema.parse({
            ...preview,
            schedule: { ...preview.schedule, publicName: '  Weekly  ' }
        }).schedule?.publicName
    ).toBe('Weekly');
    expect(
        SendTestEmailFromContentSchema.safeParse({ ...preview, schedule: undefined }).success
    ).toBe(true);
});
