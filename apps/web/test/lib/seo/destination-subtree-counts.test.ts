/**
 * HOS-3154: the catalog surfaces judge a department or a province by its public
 * subtree's accommodations and events, the population its page lists.
 */
import { describe, expect, it } from 'vitest';
import {
    groupPublicSubtreeIds,
    resolveDestinationSubtreeCounts
} from '@/lib/seo/destination-subtree-counts';

const ER = '/argentina/litoral/entre-rios';
const rows = [
    { id: 'country', destinationType: 'COUNTRY', path: '/argentina', own: 0 },
    { id: 'region', destinationType: 'REGION', path: '/argentina/litoral', own: 0 },
    { id: 'province', destinationType: 'PROVINCE', path: ER, own: 0 },
    { id: 'dept', destinationType: 'DEPARTMENT', path: `${ER}/departamento-uruguay`, own: 0 },
    { id: 'city', destinationType: 'CITY', path: `${ER}/departamento-uruguay/colon`, own: 5 },
    // Its department (`departamento-oculto`) is not in the public catalog.
    { id: 'orphan', destinationType: 'CITY', path: `${ER}/departamento-oculto/ubajay`, own: 7 },
    // A slug prefix of `departamento-uruguay`; only the separator keeps it out.
    { id: 'lookalike', destinationType: 'CITY', path: `${ER}/departamento-uruguayx`, own: 11 }
] as const;
const countsOf = (row: (typeof rows)[number]) => ({
    accommodationsCount: row.own,
    eventsCount: row.own > 0 ? 1 : 0,
    attractionsCount: 0
});

describe('groupPublicSubtreeIds', () => {
    it('keys departments and provinces only, each with itself and its reachable descendants', () => {
        // Act
        const subtrees = groupPublicSubtreeIds({ rows });

        // Assert
        expect([...subtrees.keys()].sort()).toEqual(['dept', 'province']);
        expect(subtrees.get('dept')).toEqual(['dept', 'city']);
        expect(new Set(subtrees.get('province'))).toEqual(
            new Set(['province', 'dept', 'city', 'lookalike'])
        );
    });
});

describe('resolveDestinationSubtreeCounts', () => {
    it('sums the public subtree for a department and a province, own counts for the rest', () => {
        // Act
        const counts = resolveDestinationSubtreeCounts({ rows, countsOf });

        // Assert
        expect(counts.get('province')).toEqual({
            accommodationsCount: 16,
            eventsCount: 2,
            attractionsCount: 0
        });
        expect(counts.get('dept')).toEqual({
            accommodationsCount: 5,
            eventsCount: 1,
            attractionsCount: 0
        });
        expect(counts.get('region')?.accommodationsCount).toBe(0);
        expect(counts.get('country')?.accommodationsCount).toBe(0);
        expect(counts.get('city')?.accommodationsCount).toBe(5);
    });
});
