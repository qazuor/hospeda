import { describe, expect, it } from 'vitest';
import { QrScanDeviceTypeEnum } from '../../src/enums/qr-scan-device-type.enum.js';

// ============================================================================
// QrScanDeviceTypeEnum — HOS-1141
//
// Values, count and schema messages: test/enums/enums.snapshot.test.ts.
// ============================================================================

describe('QrScanDeviceTypeEnum', () => {
    /**
     * The absence that is the design. "We could not tell" is `NULL` on the
     * column, never a member here — see `QrScanDeviceTypeEnum`'s own doc.
     * Folding the two together would make "no data" and "data we read"
     * indistinguishable in the `GROUP BY` the column exists for.
     */
    it('should NOT define an UNKNOWN bucket', () => {
        expect(Object.values(QrScanDeviceTypeEnum)).not.toContain('UNKNOWN');
        expect(Object.keys(QrScanDeviceTypeEnum)).not.toContain('UNKNOWN');
    });
});
