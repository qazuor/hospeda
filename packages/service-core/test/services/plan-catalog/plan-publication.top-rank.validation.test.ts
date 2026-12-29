/**
 * HOS-55 (AC-19.5): the free trial takes its entitlements from the highest-rank plan on sale, so
 * a publication may never leave that plan without a key another plan on sale grants.
 */
import { describe, expect, it } from 'vitest';
import type {
    CatalogPlan,
    PlanVersionRow,
    PublicationContext
} from '../../../src/services/plan-catalog/plan-publication.types';
import { validatePublication } from '../../../src/services/plan-catalog/plan-publication.validation';

interface PlanInput {
    readonly id: string;
    readonly rank: number;
    readonly keys: readonly string[];
    readonly sellable?: boolean;
}

const BASIC: PlanInput = { id: 'basic', rank: 10, keys: ['view_basic_stats'] };
const TOP: PlanInput = { id: 'top', rank: 90, keys: ['view_basic_stats', 'view_unit_stats'] };

const planOf = ({ id, rank, keys, sellable = true }: PlanInput): CatalogPlan => ({
    id,
    name: `Plan ${id}`,
    role: null,
    entitlementKeys: keys,
    currentVersion: { rank, sellable, current: true } as PlanVersionRow
});

/** Publishes `next` as the new version of its plan over `catalog`. */
function publish(input: {
    readonly catalog: readonly PlanInput[];
    readonly next: PlanInput;
    readonly vertical?: string;
}): void {
    const { catalog, next, vertical = 'accommodation' } = input;
    const context: PublicationContext = {
        planId: next.id,
        vertical,
        activationEvent: null,
        role: null,
        previous: null,
        catalog: catalog.map(planOf),
        content: {
            rank: next.rank,
            sellable: next.sellable ?? true,
            trialDays: 0,
            graceDays: 0,
            allowsPause: true,
            inheritsTouristVip: false,
            entitlements: next.keys.map((key) => ({ key })),
            limits: []
        },
        keyClasses: new Map()
    };
    validatePublication({ context });
}

describe('the highest-rank accommodation plan holds every entitlement (AC-19.5)', () => {
    it('rejects the top plan without a key another plan has, naming the plan and every key', () => {
        const next = { ...TOP, keys: ['view_unit_stats'] };
        const other = { ...BASIC, keys: ['view_basic_stats', 'can_embed_video'] };

        expect(() => publish({ catalog: [other, TOP], next })).toThrow(
            '«Plan top» le falta can_embed_video, view_basic_stats'
        );
    });

    it('rejects a lower plan that gains a key the top one lacks, naming the top one', () => {
        const next = { ...BASIC, keys: ['view_basic_stats', 'can_embed_video'] };

        expect(() => publish({ catalog: [BASIC, TOP], next })).toThrow(
            '«Plan top» le falta can_embed_video'
        );
    });

    it('rejects a new version that takes the top rank with fewer keys', () => {
        const next = { ...BASIC, rank: 95 };

        expect(() => publish({ catalog: [BASIC, TOP], next })).toThrow(
            '«Plan basic» le falta view_unit_stats'
        );
    });

    it('rejects retiring the top plan when the next one lacks a key', () => {
        const middle = { id: 'middle', rank: 50, keys: ['can_embed_video'] };

        expect(() =>
            publish({ catalog: [BASIC, middle, TOP], next: { ...TOP, sellable: false } })
        ).toThrow('«Plan middle» le falta view_basic_stats');
    });

    it.each([
        ['the top plan with every key', [BASIC, TOP], TOP],
        ['a lower plan the top one covers', [BASIC, TOP], { ...BASIC, keys: ['view_unit_stats'] }],
        ['the only plan', [BASIC], BASIC],
        [
            'a version that is not on sale, whatever it grants',
            [BASIC, TOP],
            { ...BASIC, keys: ['can_embed_video'], sellable: false }
        ],
        [
            'a plan next to a hidden one of higher rank',
            [BASIC, { ...TOP, keys: [], sellable: false }],
            BASIC
        ]
    ] as const)('accepts %s', (_name, catalog, next) => {
        expect(() => publish({ catalog, next })).not.toThrow();
    });

    it.each([
        'venue',
        'experience',
        'tourist',
        'partner'
    ])('leaves the publications of %s as they were', (vertical) => {
        expect(() =>
            publish({ catalog: [BASIC, TOP], next: { ...TOP, keys: [] }, vertical })
        ).not.toThrow();
    });
});
