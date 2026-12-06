import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SOURCE = readFileSync(
    resolve(__dirname, '../../../src/whatsapp/linking/link-service.ts'),
    'utf8'
).replace(/\/\*[\s\S]*?\*\//g, '');

/** Regression guard (spec 6.4.6): linking never touches the user contact info. */
describe('link-service source', () => {
    it('should not reference contact info or the users table', () => {
        expect(SOURCE).not.toMatch(/contactInfo|contact_info|mobilePhone|userModel|UserModel/);
    });
});
