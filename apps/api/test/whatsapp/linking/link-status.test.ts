import { describe, expect, it } from 'vitest';
import {
    getLinkStatus,
    type LinkStatusDeps,
    maskPhone,
    unlinkPhone
} from '../../../src/whatsapp/linking/link-status';

const NOW = new Date('2026-12-05T12:00:00Z');
const LINKED_AT = new Date('2026-12-01T09:30:00Z');
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

interface LinkRow {
    userId: string;
    phoneE164: string;
    linkedAt: Date;
    revokedAt: Date | null;
}

/** In-memory ports with the real model's semantics (a revoked row is no longer active). */
function createFakes(rows: LinkRow[]) {
    const deps: LinkStatusDeps = {
        links: {
            async findActiveByUser({ userId }) {
                return (rows.find((r) => r.userId === userId && r.revokedAt === null) ??
                    null) as never;
            },
            async revoke({ userId, now }) {
                const row = rows.find((r) => r.userId === userId && r.revokedAt === null);
                if (!row) return null;
                row.revokedAt = now ?? new Date();
                return row as never;
            }
        }
    };
    return { deps, rows };
}

const linkedRow = (): LinkRow => ({
    userId: USER,
    phoneE164: '+5493442123456',
    linkedAt: LINKED_AT,
    revokedAt: null
});

describe('maskPhone', () => {
    it('keeps the country code and the last four digits only', () => {
        expect(maskPhone({ phoneE164: '+5493442123456' })).toEqual({
            phoneMasked: '+54 ••• 3456'
        });
    });

    it('never contains the middle digits', () => {
        expect(maskPhone({ phoneE164: '+5493442123456' }).phoneMasked).not.toContain('44212');
    });
});

describe('getLinkStatus', () => {
    it('reports an active link with the masked phone and the link date', async () => {
        // Arrange
        const { deps } = createFakes([linkedRow()]);

        // Act
        const status = await getLinkStatus({ userId: USER }, deps);

        // Assert
        expect(status).toEqual({
            linked: true,
            phoneMasked: '+54 ••• 3456',
            linkedAt: LINKED_AT
        });
    });

    it('reports unlinked with null fields when there is no link', async () => {
        // Arrange
        const { deps } = createFakes([]);

        // Act
        const status = await getLinkStatus({ userId: USER }, deps);

        // Assert
        expect(status).toEqual({ linked: false, phoneMasked: null, linkedAt: null });
    });

    it('reports unlinked when the only link is revoked', async () => {
        // Arrange
        const { deps } = createFakes([{ ...linkedRow(), revokedAt: NOW }]);

        // Act
        const status = await getLinkStatus({ userId: USER }, deps);

        // Assert
        expect(status.linked).toBe(false);
    });
});

describe('unlinkPhone', () => {
    it('revokes the active link and a later status says unlinked', async () => {
        // Arrange
        const { deps, rows } = createFakes([linkedRow()]);

        // Act
        const result = await unlinkPhone({ userId: USER, now: NOW }, deps);
        const status = await getLinkStatus({ userId: USER }, deps);

        // Assert
        expect(result).toEqual({ unlinked: true });
        expect(rows[0]?.revokedAt).toEqual(NOW);
        expect(status.linked).toBe(false);
    });

    it('answers unlinked false when there is no active link', async () => {
        // Arrange
        const { deps } = createFakes([]);

        // Act
        const result = await unlinkPhone({ userId: USER, now: NOW }, deps);

        // Assert
        expect(result).toEqual({ unlinked: false });
    });
});
