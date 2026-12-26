import { describe, expect, it } from 'vitest';
import { isWinAnsiPrintable } from '../../../src/entities/commercial-proposal/win-ansi-printable.js';

describe('isWinAnsiPrintable (HOS-3267)', () => {
    it.each([
        'Año nuevo, 50 € – ¡sí!',
        'Comillas “tipográficas” y ‘simples’ — con raya…',
        'São Paulo, ação, über, ÿ Ÿ ™ Š œ',
        'primera línea\nsegunda línea',
        ''
    ])('accepts %j', (text) => {
        expect(isWinAnsiPrintable({ text })).toBe(true);
    });

    it.each([
        ['emoji', 'Hola 😀'],
        ['cyrillic', 'Привет'],
        ['chinese', '你好'],
        ['tab', 'a\tb'],
        ['carriage return', 'a\r\nb'],
        ['delete', 'a\u007fb'],
        ['unassigned C1 slot', 'a\u0081b']
    ])('rejects %s', (_case, text) => {
        expect(isWinAnsiPrintable({ text })).toBe(false);
    });
});
