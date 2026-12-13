import { describe, expect, it } from 'vitest';
import { wrapUntrustedToolOutput } from '../../src/safety/untrusted-tool-output.js';

const wrap = (text: string): string => wrapUntrustedToolOutput({ text, source: 'tool:test' });

describe('wrapUntrustedToolOutput', () => {
    describe('envelope tag escaping', () => {
        it.each([
            ['<untrusted_data>', '&lt;untrusted_data>'],
            ['</untrusted_data>', '&lt;/untrusted_data>'],
            ['< / untrusted_data>', '&lt; / untrusted_data>'],
            ['<  untrusted_data', '&lt;  untrusted_data'],
            ['< /untrusted_data>', '&lt; /untrusted_data>'],
            ['</ untrusted_data>', '&lt;/ untrusted_data>'],
            ['</UNTRUSTED_DATA>', '&lt;/UNTRUSTED_DATA>'],
            ['<Untrusted_Data>', '&lt;Untrusted_Data>']
        ])('should escape %j', (text, escaped) => {
            // Arrange + Act
            const result = wrap(text);

            // Assert
            expect(result).toBe(
                `<untrusted_data source="tool:test">\n${escaped}\n</untrusted_data>`
            );
        });

        it('should leave unrelated angle brackets untouched', () => {
            expect(wrap('a < b and <b>bold</b>')).toContain('\na < b and <b>bold</b>\n');
        });
    });

    describe('pathological whitespace input', () => {
        it('should process "<" followed by 50000 spaces in linear time', () => {
            // Arrange
            const text = `<${' '.repeat(50000)}x`;
            const start = performance.now();

            // Act
            const result = wrap(text);
            const elapsedMs = performance.now() - start;

            // Assert
            expect(result).toContain(text);
            expect(elapsedMs).toBeLessThan(200);
        });
    });
});
