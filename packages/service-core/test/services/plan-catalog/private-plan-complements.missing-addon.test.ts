/** HOS-2211: a stored complement whose add-on is missing fails loudly. */
import { addons, addonVersions, type DrizzleClient } from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    readComplementCandidates,
    requireComplementCandidate
} from '../../../src/services/plan-catalog/private-plan-complements.js';

const version = { id: 'version-1', addonId: 'addon-1', scopeType: 'LISTING' };

/** A client answering one version and, per table, the given add-on rows. */
const clientWith = (identities: unknown[]) =>
    ({
        select: () => ({
            from: (table: unknown) => ({
                where: async () => {
                    if (table === addonVersions) return [version];
                    return table === addons ? identities : [];
                }
            })
        })
    }) as unknown as DrizzleClient;

const read = (identities: unknown[]) =>
    readComplementCandidates({ tx: clientWith(identities), addonVersionIds: [version.id] });

describe('private plan complement with a missing add-on', () => {
    it('throws INTERNAL_ERROR when the version has no add-on row', async () => {
        await expect(read([])).rejects.toMatchObject({
            code: ServiceErrorCode.INTERNAL_ERROR,
            message: 'Add-on addon-1 of version version-1 is missing'
        });
    });

    it('throws INTERNAL_ERROR when the stored add-on version is not found', () => {
        expect(() =>
            requireComplementCandidate({ candidates: new Map(), addonVersionId: version.id })
        ).toThrowError('add-on version version-1 is missing');
    });

    it('answers the slug and name when the add-on row exists', async () => {
        const candidates = await read([{ id: 'addon-1', slug: 'extra', name: 'Extra' }]);

        expect(
            requireComplementCandidate({ candidates, addonVersionId: version.id })
        ).toMatchObject({ slug: 'extra', name: 'Extra' });
    });
});
