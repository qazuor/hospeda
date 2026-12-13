import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('documents suppressed guest subscriptions as internal no-ops with a uniform public acknowledgment', () => {
    const source = readFileSync(
        new URL(
            '../../../src/services/newsletter/newsletter-subscriber.service.ts',
            import.meta.url
        ),
        'utf8'
    );
    const method = source.indexOf('public async subscribeGuest(');
    const docs = source.slice(source.lastIndexOf('/**', method), method);

    expect(docs).toMatch(/Terminal row.*no-op/);
    expect(docs).not.toContain('NEWSLETTER_SUBSCRIBER_BLOCKED');
    expect(docs).toMatch(/uniform public acknowledgment/);
});
