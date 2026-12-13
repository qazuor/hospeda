import { readFileSync } from 'node:fs';
import { drizzle } from 'drizzle-orm/node-postgres';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '../../src/client';
import { NewsletterSubscriberModel } from '../../src/models/newsletter/newsletter-subscriber.model';

vi.mock('../../src/client', () => ({ getDb: vi.fn() }));
const query = vi.fn();
const row = {
    userId: '22222222-2222-4222-b222-222222222222',
    email: 'user@example.test',
    status: 'active'
};
const model = new NewsletterSubscriberModel();

describe('newsletter consent persistence', () => {
    beforeEach(() => {
        query.mockReset();
        const client = drizzle({ client: { query } });
        vi.mocked(getDb).mockReturnValue(client as unknown as ReturnType<typeof getDb>);
        // Use real serialization without scripting BEGIN/COMMIT in every case.
        vi.spyOn(client, 'transaction').mockImplementation(async (callback) =>
            callback(client as never)
        );
    });

    it.each([
        'active',
        'unsubscribed',
        'bounced',
        'complained',
        'pending_verification',
        'soft-deleted'
    ])('treats %s history as a no-op regardless of requested status', async (existingStatus) => {
        // The existence query projects one boolean, not the matched row's state.
        const existing = {
            status: existingStatus,
            deletedAt: existingStatus === 'soft-deleted' ? new Date() : null
        };
        query.mockResolvedValue({ rows: [[Boolean(existing)]] });

        await expect(model.insertAccountConsent({ row })).resolves.toEqual({
            status: 'skipped_existing'
        });
        await expect(
            model.insertAccountConsent({ row: { ...row, status: 'unsubscribed' } })
        ).resolves.toEqual({ status: 'skipped_existing' });

        const statements: string[] = query.mock.calls.map(([statement]) => statement.text);
        expect(statements.filter((text) => /^(update|insert|delete)\b/i.test(text))).toEqual([]);
        expect(query.mock.calls[0]?.[0].text).toContain('pg_advisory_xact_lock');
        const statement: string = query.mock.calls[1]?.[0].text;
        const history = statement.slice(
            statement.indexOf('exists'),
            statement.indexOf(' from "users"')
        );
        expect(history).toMatch(/user_id.* or lower\(trim\("newsletter_subscribers"\."email"\)\)/);
        expect(history).not.toMatch(/status|deleted_at/);
        expect(statement).toContain('"users"."email_verified"');
        expect(statement).toMatch(/for (no key )?update/);
        expect(statements[3]).not.toContain('"users"."email_verified"');
    });

    it('keeps the existing partial user/channel conflict target', async () => {
        query
            .mockResolvedValueOnce({ rows: [] })
            .mockResolvedValueOnce({ rows: [[false]] })
            .mockResolvedValueOnce({ rows: [] });

        await expect(model.insertAccountConsent({ row })).resolves.toEqual({
            status: 'skipped_existing'
        });
        expect(query.mock.calls[2]?.[0].text).toMatch(
            /on conflict \("user_id","channel"\) where .*"deleted_at" is null do nothing returning/
        );
    });

    it('distinguishes ineligibility from an existing subscriber', async () => {
        query.mockResolvedValue({ rows: [] });

        await expect(model.insertAccountConsent({ row })).resolves.toEqual({
            status: 'skipped_ineligible'
        });
        expect(query).toHaveBeenCalledTimes(2);
    });

    it('restricts bulk reads to live verified accounts and advances by UUID', async () => {
        query.mockResolvedValue({ rows: [] });

        await model.listBulkAccounts({ after: row.userId, limit: 250 });

        expect(query.mock.calls[0]?.[0].text).toMatch(
            /from "users" where \("users"\."email_verified" = .* and "users"\."deleted_at" is null and "users"\."newsletter_signup_consent" is null and "users"\."id" > .*\) order by.* limit/
        );
        expect(query.mock.calls[0]?.[1]).toEqual([true, row.userId, 250]);
        expect(query.mock.calls[0]?.[0].text).toContain('"newsletter_profile_refused"');
    });
});
it('documents that an ineligible account is distinct from existing history', () => {
    const contract = readFileSync(
        new URL('../../src/models/newsletter/newsletter-subscriber.model.ts', import.meta.url),
        'utf8'
    );
    expect(contract).toMatch(/\* `skipped_ineligible`: the account/);
});
