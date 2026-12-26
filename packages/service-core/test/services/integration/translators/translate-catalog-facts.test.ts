/**
 * HOS-2780 AC-6 (catalog rows of the 7.3 table): `billing_option`, `plan_version` and
 * `addon_product` facts become `catalog.changed` with the right reason.
 */
import { describe, expect, it } from 'vitest';
import {
    translateAddonProductFact,
    translateBillingOptionFact,
    translatePlanVersionFact
} from '../../../../src/services/integration';
import {
    CAPTURED_AT,
    expectContractValid,
    FACT_ID,
    fact,
    fakeReadPort,
    TXID
} from './translator-test-kit';

const OPTION_ID = 'd1e2f3a4-b5c6-4d7e-8f90-a1b2c3d4e5f6';
const VERSION_ID = 'bb22cc33-dd44-4e55-8f66-001122334455';
const PLAN_ID = 'aa11bb22-cc33-4d44-8e55-ff6600112233';
const ADDON_PRODUCT_ID = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

describe('translateBillingOptionFact', () => {
    const option = {
        id: OPTION_ID,
        plan_version_id: VERSION_ID,
        cycle: 'monthly',
        currency: 'ARS',
        amount: 1_500_000
    };

    it.each([
        ['INSERT', null, option],
        ['UPDATE', option, { ...option, amount: 1_800_000 }]
    ] as const)('%s → catalog.changed price_set for the plan version vertical', async (op, old, next) => {
        // Arrange
        const input = fact({ tableName: 'billing_option', rowId: OPTION_ID, op, old, next });
        const read = fakeReadPort({ planVersionVerticals: { [VERSION_ID]: 'venue' } });

        // Act
        const drafts = await translateBillingOptionFact({ fact: input, read });

        // Assert
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'catalog.changed',
            occurredAt: CAPTURED_AT,
            subject: { userId: null, vertical: 'venue' },
            naturalKey: `catalog.changed:price_set:${OPTION_ID}:${TXID}:${FACT_ID}`,
            data: { reason: 'price_set' }
        });
    });
});

describe('translatePlanVersionFact', () => {
    const version = {
        id: VERSION_ID,
        plan_id: PLAN_ID,
        vertical: 'accommodation',
        sellable: false,
        current: false
    };

    it.each([
        [
            'INSERT on sale',
            'INSERT',
            null,
            { ...version, sellable: true, current: true },
            'plan_published'
        ],
        [
            'becomes current while sellable',
            'UPDATE',
            { ...version, sellable: true },
            { ...version, sellable: true, current: true },
            'plan_published'
        ],
        [
            'stops being current',
            'UPDATE',
            { ...version, sellable: true, current: true },
            { ...version, sellable: true },
            'plan_retired'
        ],
        [
            'stops being sellable',
            'UPDATE',
            { ...version, sellable: true, current: true },
            { ...version, current: true },
            'plan_retired'
        ]
    ] as const)('%s → %s', async (_label, op, old, next, reason) => {
        // Arrange
        const input = fact({ tableName: 'plan_version', rowId: VERSION_ID, op, old, next });

        // Act
        const drafts = await translatePlanVersionFact({
            fact: input,
            read: fakeReadPort()
        });

        // Assert
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'catalog.changed',
            occurredAt: CAPTURED_AT,
            subject: { userId: null, vertical: 'accommodation' },
            naturalKey: `catalog.changed:${reason}:${VERSION_ID}:${TXID}:${FACT_ID}`,
            data: { reason }
        });
    });

    it.each([
        ['INSERT of a draft version', 'INSERT', null, version],
        ['current without sellable', 'UPDATE', version, { ...version, current: true }]
    ] as const)('%s → nothing', async (_label, op, old, next) => {
        const input = fact({ tableName: 'plan_version', rowId: VERSION_ID, op, old, next });
        expect(await translatePlanVersionFact({ fact: input, read: fakeReadPort() })).toEqual([]);
    });
});

describe('translatePlanVersionFact of a private plan (AC-15.7)', () => {
    const onSale = {
        id: VERSION_ID,
        plan_id: PLAN_ID,
        vertical: 'accommodation',
        visibility: 'PRIVATE',
        sellable: true,
        current: true
    };

    it.each([
        ['published', 'INSERT', null, onSale],
        ['becomes current', 'UPDATE', { ...onSale, current: false }, onSale],
        ['stops being current', 'UPDATE', onSale, { ...onSale, current: false }],
        ['stops being sellable', 'UPDATE', onSale, { ...onSale, sellable: false }]
    ] as const)('%s → nothing, while the same public fact emits', async (_label, op, old, next) => {
        const translate = (visibility: string) =>
            translatePlanVersionFact({
                fact: fact({
                    tableName: 'plan_version',
                    rowId: VERSION_ID,
                    op,
                    old: old === null ? null : { ...old, visibility },
                    next: { ...next, visibility }
                }),
                read: fakeReadPort()
            });
        expect(await translate('PRIVATE')).toEqual([]);
        expect(await translate('PUBLIC')).toHaveLength(1);
    });
});

describe('translateAddonProductFact', () => {
    const product = {
        id: ADDON_PRODUCT_ID,
        addon_id: PLAN_ID,
        version_id: VERSION_ID,
        price: 500_000,
        retired_at: null
    };
    const retired = { ...product, retired_at: '2026-12-04T12:00:00Z' };

    it.each([
        ['INSERT live', 'INSERT', null, product, 'addon_published'],
        [
            're-pointed to a new version (action 20)',
            'UPDATE',
            product,
            { ...product, version_id: OPTION_ID, price: 600_000 },
            'addon_published'
        ],
        ['retired', 'UPDATE', product, retired, 'addon_retired'],
        ['brought back', 'UPDATE', retired, product, 'addon_published']
    ] as const)('%s → %s with a null vertical', async (_label, op, old, next, reason) => {
        // Arrange
        const input = fact({ tableName: 'addon_product', rowId: ADDON_PRODUCT_ID, op, old, next });

        // Act
        const drafts = await translateAddonProductFact({
            fact: input,
            read: fakeReadPort()
        });

        // Assert
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'catalog.changed',
            occurredAt: CAPTURED_AT,
            subject: { userId: null, vertical: null },
            naturalKey: `catalog.changed:${reason}:${ADDON_PRODUCT_ID}:${TXID}:${FACT_ID}`,
            data: { reason }
        });
    });

    it.each([
        ['INSERT already retired', 'INSERT', null, retired],
        ['a change of a retired product', 'UPDATE', retired, { ...retired, price: 1 }]
    ] as const)('%s → nothing', async (_label, op, old, next) => {
        const input = fact({ tableName: 'addon_product', rowId: ADDON_PRODUCT_ID, op, old, next });
        expect(await translateAddonProductFact({ fact: input, read: fakeReadPort() })).toEqual([]);
    });
});
