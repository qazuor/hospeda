/**
 * @fileoverview The non-vacuity floor of `extract-zod-keys.ts --verify` (HOS-2808 T-7.4).
 * It restores what the deleted `packages/i18n/test/validation-key-sync.test.ts` enforced:
 * the static scan reached `packages/schemas/src`, and the inventory holds at least 100 keys.
 */
import { describe, expect, it } from 'vitest';
import { inventoryFloorViolations, MIN_ZOD_KEYS } from '../extract-zod-keys.js';

const SCHEMA_FILE = '/repo/packages/schemas/src/common/id.schema.ts';
const API_FILE = '/repo/apps/api/src/types/validation-messages.ts';

describe('extract-zod-keys --verify floor', () => {
    it('passes a scan that reached the schemas and found enough keys', () => {
        expect(
            inventoryFloorViolations({
                staticFiles: [SCHEMA_FILE, API_FILE],
                totalKeys: MIN_ZOD_KEYS
            })
        ).toEqual([]);
    });

    it('fails when the schemas glob matched nothing, even with the api files and enough keys', () => {
        expect(inventoryFloorViolations({ staticFiles: [API_FILE], totalKeys: 2049 })).toEqual([
            'the static scan found no file under packages/schemas/src: the glob matched nothing'
        ]);
    });

    it('fails when only the dynamic keys are left (fewer than 100)', () => {
        expect(inventoryFloorViolations({ staticFiles: [SCHEMA_FILE], totalKeys: 42 })).toEqual([
            `only 42 zodError key(s) found, expected >= ${MIN_ZOD_KEYS}`
        ]);
    });

    it('reports both when the scan is empty', () => {
        expect(inventoryFloorViolations({ staticFiles: [], totalKeys: 42 })).toHaveLength(2);
    });
});
