/**
 * Integration tests for `readAccountLocaleByUserId` (HOS-3345).
 *
 * Asserts the web locale of an account resolves against a real PostgreSQL row with the same
 * `COALESCE(settings->>'languageWeb', settings->>'language')` expression used by
 * `readAccountLocaleByEmail`: `languageWeb` wins, then `language`, else `es`.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { partnerApplicationModel } from '../../src/models/partner/partner-application.model.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());

describe('readAccountLocaleByUserId', () => {
    it('prefers languageWeb over language', async () => {
        await withTestTransaction(async (tx) => {
            const user = testData.user({
                settings: { languageWeb: 'pt', language: 'en' } as never
            });
            await tx.insert(users).values(user);

            expect(
                await partnerApplicationModel.readAccountLocaleByUserId({ tx, userId: user.id })
            ).toBe('pt');
        });
    });

    it('falls back to language when languageWeb is absent', async () => {
        await withTestTransaction(async (tx) => {
            const user = testData.user({ settings: { language: 'en' } as never });
            await tx.insert(users).values(user);

            expect(
                await partnerApplicationModel.readAccountLocaleByUserId({ tx, userId: user.id })
            ).toBe('en');
        });
    });

    it('falls back to es when neither is set', async () => {
        await withTestTransaction(async (tx) => {
            const user = testData.user();
            await tx.insert(users).values(user);

            expect(
                await partnerApplicationModel.readAccountLocaleByUserId({ tx, userId: user.id })
            ).toBe('es');
        });
    });
});
