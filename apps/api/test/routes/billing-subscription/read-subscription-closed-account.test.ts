/**
 * HOS-4594 (F7): the subject of a subscription never carries the placeholders of a closed
 * account, so the panel never prints one as somebody's name.
 */
import { describe, expect, it, vi } from 'vitest';

const account = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));

vi.mock('@repo/db', () => ({
    eq: () => null,
    isPseudonymizedEmail: ({ email }: { readonly email: string }) => email.startsWith('deleted-'),
    users: {},
    plans: {},
    planVersions: {},
    billingOptions: {},
    subscriptions: {},
    getDb: () => ({
        select: () => ({
            from: () => {
                const chain = {
                    leftJoin: () => chain,
                    where: () => ({
                        limit: async () => [{ userId: 'user-1', ...account.current }]
                    })
                };
                return chain;
            }
        })
    })
}));

import { readSubscription } from '../../../src/routes/billing-subscription/read-subscription';

describe('readSubscription subject of a closed or deleted account', () => {
    it('answers only that it was deleted when the data was replaced', async () => {
        account.current = {
            subjectName: 'placeholder',
            subjectEmail: 'deleted-1@example.test',
            subjectDeletedAt: new Date()
        };
        expect((await readSubscription('sub-1'))?.subject).toEqual({
            id: 'user-1',
            deleted: true
        });
    });

    it('keeps the stored name of a deleted account and says it was deleted', async () => {
        account.current = {
            subjectName: 'Ana',
            subjectEmail: 'ana@example.test',
            subjectDeletedAt: new Date()
        };
        expect((await readSubscription('sub-1'))?.subject).toEqual({
            id: 'user-1',
            displayName: 'Ana',
            email: 'ana@example.test',
            deleted: true
        });
    });

    it('adds nothing for a live account', async () => {
        account.current = {
            subjectName: 'Ana',
            subjectEmail: 'ana@example.test',
            subjectDeletedAt: null
        };
        expect((await readSubscription('sub-1'))?.subject).toEqual({
            id: 'user-1',
            displayName: 'Ana',
            email: 'ana@example.test'
        });
    });
});
