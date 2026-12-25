/**
 * HOS-3236: the assistant's number as text for the panel.
 *
 * @module test/whatsapp/linking/assistant-phone
 */
import { describe, expect, it } from 'vitest';
import { resolveAssistantPhone } from '../../../src/whatsapp/linking/assistant-phone';

describe('resolveAssistantPhone', () => {
    it('formats a valid Argentine mobile number for people', () => {
        // Act
        const result = resolveAssistantPhone({ displayPhone: '+5493435431234' });

        // Assert
        expect(result).toEqual({ phone: '+54 9 343 543-1234' });
    });

    it('keeps a number the phone metadata does not recognise as configured', () => {
        // Act
        const result = resolveAssistantPhone({ displayPhone: ' +5493442000000 ' });

        // Assert
        expect(result).toEqual({ phone: '+5493442000000' });
    });

    it.each([
        ['unset', undefined],
        ['empty', ''],
        ['blank', '   '],
        ['without digits', '+']
    ])('answers null when the number is %s', (_label, displayPhone) => {
        // Act
        const result = resolveAssistantPhone({ displayPhone });

        // Assert
        expect(result).toEqual({ phone: null });
    });
});
