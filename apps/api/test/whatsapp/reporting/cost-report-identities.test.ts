/**
 * HOS-2185 T-050 follow-up: the staff cost report shows the name and email
 * next to each userId. The identity comes from ONE batched users read for the
 * rows of the page; a row with no `userId`, an unknown user or a soft-deleted
 * user carries no personal data.
 *
 * @module test/whatsapp/reporting/cost-report-identities
 */
import type { WhatsAppCostReportBaseRow } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import {
    attachWhatsAppCostReportIdentities,
    type CostReportIdentityUser
} from '../../../src/whatsapp/reporting/cost-report-identities';

const ANA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BETO = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CARLA = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const baseRow = (userId: string | null): WhatsAppCostReportBaseRow => ({
    userId,
    interactions: 1,
    llmCalls: 1,
    llmCostMicroUsd: 10,
    deliveredServiceMessages: 1,
    metaCostMicroUsd: null,
    llmCostPerInteractionMicroUsd: 10,
    totalCostPerInteractionMicroUsd: null
});

const user = (overrides: Partial<CostReportIdentityUser> & { id: string }) => ({
    email: `${overrides.id.slice(0, 4)}@example.test`,
    displayName: null,
    firstName: null,
    lastName: null,
    deletedAt: null,
    ...overrides
});

describe('attachWhatsAppCostReportIdentities', () => {
    it('reads the users of the page once, with the distinct userIds, and no N+1', async () => {
        // Arrange
        const findUsersByIds = vi.fn(async () => [
            user({ id: ANA, displayName: 'Ana' }),
            user({ id: BETO, displayName: 'Beto' })
        ]);

        // Act
        const rows = await attachWhatsAppCostReportIdentities({
            rows: [baseRow(ANA), baseRow(null), baseRow(BETO)],
            deps: { findUsersByIds }
        });

        // Assert
        expect(findUsersByIds).toHaveBeenCalledTimes(1);
        expect(findUsersByIds).toHaveBeenCalledWith([ANA, BETO]);
        expect(rows.map((r) => r.name)).toEqual(['Ana', null, 'Beto']);
    });

    it('keeps the row order and every aggregate untouched', async () => {
        // Arrange
        const findUsersByIds = vi.fn(async () => [user({ id: ANA, displayName: 'Ana' })]);
        const input = baseRow(ANA);

        // Act
        const [row] = await attachWhatsAppCostReportIdentities({
            rows: [input],
            deps: { findUsersByIds }
        });

        // Assert
        expect(row).toEqual({ ...input, name: 'Ana', email: 'aaaa@example.test' });
    });

    it('gives the anonymised bucket (null userId) no personal data and no read', async () => {
        // Arrange
        const findUsersByIds = vi.fn(async () => []);

        // Act
        const [row] = await attachWhatsAppCostReportIdentities({
            rows: [baseRow(null)],
            deps: { findUsersByIds }
        });

        // Assert
        expect(row).toMatchObject({ userId: null, name: null, email: null });
        expect(findUsersByIds).not.toHaveBeenCalled();
    });

    it('gives a user that no longer exists no personal data', async () => {
        // Arrange
        const findUsersByIds = vi.fn(async () => []);

        // Act
        const [row] = await attachWhatsAppCostReportIdentities({
            rows: [baseRow(CARLA)],
            deps: { findUsersByIds }
        });

        // Assert
        expect(row).toMatchObject({ userId: CARLA, name: null, email: null });
    });

    it('gives a soft-deleted user no personal data', async () => {
        // Arrange
        const findUsersByIds = vi.fn(async () => [
            user({ id: ANA, displayName: 'Ana', deletedAt: new Date('2026-11-02T00:00:00Z') })
        ]);

        // Act
        const [row] = await attachWhatsAppCostReportIdentities({
            rows: [baseRow(ANA)],
            deps: { findUsersByIds }
        });

        // Assert
        expect(row).toMatchObject({ userId: ANA, name: null, email: null });
    });

    it.each([
        ['the display name', { displayName: ' Ana P ', firstName: 'A', lastName: 'B' }, 'Ana P'],
        [
            'first and last name',
            { displayName: '  ', firstName: 'Ana', lastName: 'Perez' },
            'Ana Perez'
        ],
        ['the first name alone', { firstName: 'Ana' }, 'Ana'],
        ['null when no name is set', {}, null]
    ])('resolves the name from %s', async (_label, fields, expected) => {
        // Arrange
        const findUsersByIds = vi.fn(async () => [user({ id: ANA, ...fields })]);

        // Act
        const [row] = await attachWhatsAppCostReportIdentities({
            rows: [baseRow(ANA)],
            deps: { findUsersByIds }
        });

        // Assert
        expect(row?.name).toBe(expected);
        expect(row?.email).toBe('aaaa@example.test');
    });
});
