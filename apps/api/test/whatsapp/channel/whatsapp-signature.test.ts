import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyWhatsAppSignature } from '../../../src/whatsapp/channel/whatsapp-signature.js';

/**
 * Unit tests for Meta's X-Hub-Signature-256 verification (HOS-2185 T-017,
 * spec §6.3 step 1, AC-2). Meta signs the RAW request body.
 */

const APP_SECRET = 'test-app-secret';
const RAW_BODY = '{"object":"whatsapp_business_account","entry":[]}';

const sign = (body: string, secret = APP_SECRET): string =>
    `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

describe('verifyWhatsAppSignature', () => {
    it('accepts a valid signature of the raw body', () => {
        // Arrange
        const header = sign(RAW_BODY);

        // Act
        const result = verifyWhatsAppSignature({
            rawBody: RAW_BODY,
            header,
            appSecret: APP_SECRET
        });

        // Assert
        expect(result).toEqual({ valid: true });
    });

    it('rejects a missing header', () => {
        // Act
        const result = verifyWhatsAppSignature({
            rawBody: RAW_BODY,
            header: undefined,
            appSecret: APP_SECRET
        });

        // Assert
        expect(result).toEqual({ valid: false, reason: 'missing_header' });
    });

    it('rejects a header without the sha256= prefix', () => {
        // Arrange
        const header = sign(RAW_BODY).replace('sha256=', 'sha1=');

        // Act
        const result = verifyWhatsAppSignature({
            rawBody: RAW_BODY,
            header,
            appSecret: APP_SECRET
        });

        // Assert
        expect(result).toEqual({ valid: false, reason: 'malformed_header' });
    });

    it('rejects a signature made with another secret', () => {
        // Arrange
        const header = sign(RAW_BODY, 'other-secret');

        // Act
        const result = verifyWhatsAppSignature({
            rawBody: RAW_BODY,
            header,
            appSecret: APP_SECRET
        });

        // Assert
        expect(result).toEqual({ valid: false, reason: 'mismatch' });
    });

    it('rejects a signature of a different length without throwing', () => {
        // Arrange
        const header = `${sign(RAW_BODY)}ab`;

        // Act
        const run = () =>
            verifyWhatsAppSignature({ rawBody: RAW_BODY, header, appSecret: APP_SECRET });

        // Assert
        expect(run).not.toThrow();
        expect(run()).toEqual({ valid: false, reason: 'malformed_header' });
    });

    it('rejects non-hex signature characters', () => {
        // Arrange
        const header = `sha256=${'z'.repeat(64)}`;

        // Act
        const result = verifyWhatsAppSignature({
            rawBody: RAW_BODY,
            header,
            appSecret: APP_SECRET
        });

        // Assert
        expect(result).toEqual({ valid: false, reason: 'malformed_header' });
    });

    it('rejects the same JSON re-serialized with other whitespace', () => {
        // Arrange
        const header = sign(RAW_BODY);
        const reserialized = JSON.stringify(JSON.parse(RAW_BODY), null, 2);

        // Act
        const result = verifyWhatsAppSignature({
            rawBody: reserialized,
            header,
            appSecret: APP_SECRET
        });

        // Assert
        expect(result).toEqual({ valid: false, reason: 'mismatch' });
    });

    it('accepts an uppercase hex signature', () => {
        // Arrange
        const header = `sha256=${sign(RAW_BODY).slice('sha256='.length).toUpperCase()}`;

        // Act
        const result = verifyWhatsAppSignature({
            rawBody: RAW_BODY,
            header,
            appSecret: APP_SECRET
        });

        // Assert
        expect(result).toEqual({ valid: true });
    });
});
