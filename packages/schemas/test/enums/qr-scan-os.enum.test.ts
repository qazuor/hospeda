import { describe, expect, it } from 'vitest';
import { QrScanOsEnum } from '../../src/enums/qr-scan-os.enum.js';

// ============================================================================
// QrScanOsEnum — HOS-1141
//
// Values, count and schema messages: test/enums/enums.snapshot.test.ts.
// ============================================================================

describe('QrScanOsEnum', () => {
    /**
     * `OTHER` is a real observation — a user agent WAS presented and named
     * neither platform — and it must stay distinct from `NULL`, which means
     * there was nothing to read. An `UNKNOWN` member would collapse that
     * distinction, and with it the only signal that would show a broken
     * derivation as anything other than a plausible long tail.
     */
    it('should NOT define an UNKNOWN bucket distinct from OTHER', () => {
        expect(Object.values(QrScanOsEnum)).not.toContain('UNKNOWN');
        expect(Object.keys(QrScanOsEnum)).not.toContain('UNKNOWN');
    });
});
