/** Why a conversion cannot be sent or applied now (HOS-55, U13.15). */
import type { ConversionAdminDetail, ConversionPreviewResponse } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { readBlock } from '@/features/accommodation-conversions/utils/conversion-actions';

const PREPARED_AT = new Date('2026-12-21T09:00:00.000Z');
const detail = (status: string) =>
    ({
        status,
        plan: {},
        planHash: 'hash-1',
        preparedAt: PREPARED_AT
    }) as unknown as ConversionAdminDetail;
const ready = {
    detail: detail('ACCEPTED'),
    isUnread: false,
    isReading: false,
    preview: { impediments: [] } as unknown as ConversionPreviewResponse,
    previewError: null,
    previewHash: 'hash-1',
    editor: 'none'
} as const;
const editing = (preparedAt: number) =>
    ({ isUnsaved: false, preparedAt, status: 'ACCEPTED' }) as const;

describe('readBlock', () => {
    it('lets a conversion nothing stops go on', () => {
        expect(readBlock(ready)).toBeNull();
        expect(readBlock({ ...ready, editor: editing(PREPARED_AT.getTime()) })).toBeNull();
    });

    it('waits while the conversion is being read', () => {
        expect(readBlock({ ...ready, isReading: true })).toBe('checking');
    });

    it('stops over an editor opened with another version', () => {
        expect(readBlock({ ...ready, editor: editing(1) })).toBe('otherVersion');
    });

    it('stops applying what is no longer what the owner accepted, not sending it again', () => {
        expect(readBlock({ ...ready, previewHash: 'hash-2' })).toBe('outdatedAcceptance');
        expect(
            readBlock({ ...ready, detail: detail('PREPARED'), previewHash: 'hash-2' })
        ).toBeNull();
    });
});
