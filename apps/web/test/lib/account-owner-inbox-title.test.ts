/**
 * @file account-owner-inbox-title.test.ts
 * @description The inbox keeps one name per audience: guests, customers or travellers.
 */

import { describe, expect, it } from 'vitest';
import { ownerInboxTitleKey } from '@/lib/account/owner-inbox-title';
import { PUBLISHER_ACCESS } from '@/lib/account/publisher-access';

const of = (area: 'host' | 'venue' | 'experience') => PUBLISHER_ACCESS[area].requiredPermissions[0];

describe('ownerInboxTitleKey', () => {
    it.each([
        [['host'], 'conversations.inbox.ownerInboxTitle'],
        [['host', 'venue'], 'conversations.inbox.ownerInboxTitle'],
        [['venue'], 'listing.owner.messages.title.venue'],
        [['experience'], 'listing.owner.messages.title.experience'],
        [[], 'conversations.inbox.ownerInboxTitle']
    ] as const)('names the inbox of %j as %s', (areas, key) => {
        const permissions = areas.map((area) => of(area) as string);

        expect(ownerInboxTitleKey({ permissions })).toBe(key);
    });
});
