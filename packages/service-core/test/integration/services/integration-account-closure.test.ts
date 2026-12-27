/**
 * HOS-2780 AC-22 against PostgreSQL: the closure UPDATE becomes `account.closed`,
 * later facts of the closed owner drop personal fields, and the closure transaction
 * pseudonymises the owner's past events and scrubs the owner's failed facts.
 * Each test runs in one rolled-back transaction.
 */
import { createHash } from 'node:crypto';
import {
    accountClosureModel,
    and,
    eq,
    inArray,
    integrationEvents,
    integrationFacts,
    isNotNull,
    partners,
    sql
} from '@repo/db';
import { INTEGRATION_EVENT_DATA_SCHEMAS, PublicationStatusEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import {
    insertIntegrationEvents,
    pseudonymiseIntegrationDataOfUser
} from '../../../src/services/integration';
import { closeServiceTestPool, seedAccommodation, withServiceTestTransaction } from './helpers';
import { expectValid, insertUser, translate } from './integration-translators.kit';

afterAll(closeServiceTestPool);

describe('AC-22 account closure', () => {
    it('closure → account.closed; later owner facts carry no contact; past events are pseudonymised', async () => {
        await withServiceTestTransaction(async (tx) => {
            // Arrange: an owner with a listing whose contact is personal, and events
            // already written for both.
            const { accommodationId, userId } = await seedAccommodation(tx, {
                publicationStatus: PublicationStatusEnum.PURGED
            });
            await tx.execute(
                sql`UPDATE users SET contact_info = '{"mobilePhone":"+5493442555123"}'::jsonb WHERE id = ${userId}`
            );
            await tx.execute(
                sql`UPDATE accommodations SET contact_info = '{"personalEmail":"owner@example.com","mobilePhone":"+5493442555123"}'::jsonb WHERE id = ${accommodationId}`
            );
            const past = [
                ...(await translate({ tx, table: 'users', rowId: userId })),
                ...(await translate({ tx, table: 'accommodations', rowId: accommodationId }))
            ];
            expect(past.map((draft) => draft.type)).toEqual([
                'user.created',
                'user.updated',
                'listing.created',
                'listing.updated'
            ]);
            await insertIntegrationEvents({ tx, drafts: past });
            await tx.delete(integrationFacts).where(eq(integrationFacts.rowId, userId));
            await tx.delete(integrationFacts).where(eq(integrationFacts.rowId, accommodationId));

            // Act: the closure write, the pseudonymisation, then a later listing edit.
            await accountClosureModel.closeAccount({
                tx,
                userId,
                actorId: userId,
                at: new Date(),
                fingerprintAddress: ({ address }) =>
                    createHash('sha256').update(address).digest('hex')
            });
            const rewritten = await pseudonymiseIntegrationDataOfUser({ tx, userId });
            await tx.execute(
                sql`UPDATE accommodations SET name = 'After closure' WHERE id = ${accommodationId}`
            );

            // Assert: the closure fact is account.closed only.
            const closure = await translate({ tx, table: 'users', rowId: userId });
            expectValid(closure);
            expect(closure.map((draft) => draft.type)).toEqual(['account.closed']);
            expect(closure[0]?.data).toEqual({ userId });

            // Assert: the later listing event carries no contact field.
            const later = await translate({ tx, table: 'accommodations', rowId: accommodationId });
            expectValid(later);
            expect(later).toHaveLength(1);
            expect(later[0]?.data).toMatchObject({
                name: 'After closure',
                email: null,
                phone: null,
                whatsapp: null
            });

            // Assert: past events no longer carry any personal value.
            expect(rewritten).toEqual({ userEvents: 2, listingEvents: 2, failedFacts: 0 });
            const stored = await tx
                .select({ type: integrationEvents.type, data: integrationEvents.data })
                .from(integrationEvents)
                .where(eq(integrationEvents.subjectUserId, userId));
            expect(stored).toHaveLength(4);
            const text = JSON.stringify(stored);
            expect(text).not.toContain('+5493442555123');
            expect(text).not.toContain('owner@example.com');
            expect(text).not.toContain('Seed Owner');
            for (const row of stored.filter((r) => r.type.startsWith('user.'))) {
                expect(row.data).toMatchObject({
                    email: `deleted-${userId}@pseudonym.invalid`,
                    displayName: 'deleted-user',
                    firstName: null,
                    lastName: null,
                    phones: { mobile: null, whatsapp: null, work: null, home: null },
                    city: null,
                    region: null
                });
            }
            for (const row of stored) {
                expect(
                    INTEGRATION_EVENT_DATA_SCHEMAS[row.type].safeParse(row.data).success,
                    row.type
                ).toBe(true);
            }

            // Assert: the flag is off again, so the append-only guard is back.
            const flag = await tx.execute<{ value: string | null }>(
                sql`SELECT current_setting('app.integration_pseudonymise', true) AS value`
            );
            expect(flag.rows[0]?.value).toBe('off');
        });
    });

    it("scrubs the personal fields of the account's FAILED facts, and only those", async () => {
        await withServiceTestTransaction(async (tx) => {
            // Arrange: personal facts of the owner, its listing and its partner, plus
            // another account, all marked failed (they would otherwise stay forever).
            const { accommodationId, userId } = await seedAccommodation(tx);
            await tx.execute(
                sql`UPDATE users SET contact_info = '{"mobilePhone":"+5493442555123"}'::jsonb,
                        first_name = 'Ana', location = '{"city":"Colón"}'::jsonb WHERE id = ${userId}`
            );
            await tx.execute(
                sql`UPDATE accommodations SET contact_info = '{"personalEmail":"owner@example.com"}'::jsonb WHERE id = ${accommodationId}`
            );
            const [partner] = await tx
                .insert(partners)
                .values({
                    slug: `scrub-${crypto.randomUUID()}`,
                    name: 'Bodega Scrub',
                    ownerUserId: userId,
                    contactInfo: { mobilePhone: '+5493442555123' }
                } as typeof partners.$inferInsert)
                .returning({ id: partners.id });
            const otherId = await insertUser(tx, 'other');
            const rowIds = [userId, accommodationId, String(partner?.id), otherId];
            await tx
                .update(integrationFacts)
                .set({ failedAt: new Date(), failureReason: 'TranslatorError: test' })
                .where(inArray(integrationFacts.rowId, rowIds));
            const [{ email: ownerEmail } = { email: '' }] = await tx
                .execute<{ email: string }>(sql`SELECT email FROM users WHERE id = ${userId}`)
                .then((result) => result.rows);

            // Act
            await accountClosureModel.closeAccount({
                tx,
                userId,
                actorId: userId,
                at: new Date(),
                fingerprintAddress: ({ address }) =>
                    createHash('sha256').update(address).digest('hex')
            });
            const result = await pseudonymiseIntegrationDataOfUser({ tx, userId });

            // Assert: the owner's failed facts carry no personal value any more.
            const failed = await tx
                .select({
                    rowId: integrationFacts.rowId,
                    old: integrationFacts.old,
                    new: integrationFacts.new
                })
                .from(integrationFacts)
                .where(
                    and(
                        inArray(integrationFacts.rowId, rowIds),
                        isNotNull(integrationFacts.failedAt)
                    )
                );
            const own = failed.filter((row) => row.rowId !== otherId);
            expect(result.failedFacts).toBe(own.length);
            expect(own.length).toBeGreaterThanOrEqual(4);
            const ownText = JSON.stringify(own);
            expect(ownText).not.toContain('+5493442555123');
            expect(ownText).not.toContain('owner@example.com');
            expect(ownText).not.toContain(ownerEmail);
            expect(ownText).not.toContain('Colón');
            expect(ownText).not.toContain('"Ana"');
            for (const row of own.filter((r) => r.rowId === userId)) {
                expect(row.new).toMatchObject({
                    email: `deleted-${userId}@pseudonym.invalid`,
                    display_name: 'deleted-user',
                    first_name: null,
                    last_name: null,
                    contact_info: null,
                    location: null
                });
            }

            // Assert: another account's failed fact is untouched.
            const other = failed.filter((row) => row.rowId === otherId);
            expect(other).toHaveLength(1);
            expect(JSON.stringify(other)).toContain('+5493442555123');
        });
    });
});
