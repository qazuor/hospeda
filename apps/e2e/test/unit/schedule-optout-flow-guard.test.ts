import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('drives the scoped newsletter link without hitting a real mail transport', () => {
    const spec = readFileSync(
        new URL('../../tests/newsletter/schedule-optout-flow.spec.ts', import.meta.url),
        'utf8'
    );

    expect(spec).not.toMatch(/simulate\/test-send|mailpit-client|protected\/newsletter\/subscribe/);
    expect(spec).toContain('generateScheduleOptOutToken(');
    expect(spec).toContain('buildNewsletterScheduleOptOutPageUrl(');
});
