/** HOS-354 §6.2: the two mails about access to a customer's account. */
import { describe, expect, it } from 'vitest';
import { resolveAccountAccessMailCopy } from '../../src/utils/account-access-mail-copy';

const account = 'cliente@example.com';
const LOCALES = ['es', 'en', 'pt'] as const;

describe('resolveAccountAccessMailCopy', () => {
    it.each(LOCALES)('names the operator, the account and the reason in %s', (locale) => {
        const copy = resolveAccountAccessMailCopy({
            kind: 'REQUESTED',
            locale,
            operatorName: 'Lucía',
            operatorEmail: 'lucia@example.com',
            accountEmail: account,
            reason: 'Fotos {{account}}'
        });
        const text = copy.paragraphs.join(' ');

        expect(copy.subject).toContain('Lucía');
        expect(text).toContain('lucia@example.com');
        expect(text).toContain(account);
        // What a person typed is never read as a placeholder.
        expect(text).toContain('Fotos {{account}}');
    });

    it.each(LOCALES)('tells an approval, with its expiry only when it has one, in %s', (locale) => {
        const facts = {
            kind: 'DECIDED',
            locale,
            decision: 'APPROVED',
            accountEmail: account
        } as const;
        const dated = resolveAccountAccessMailCopy({
            ...facts,
            expiresAt: '2027-01-31T12:00:00.000Z'
        });
        const open = resolveAccountAccessMailCopy({ ...facts, expiresAt: null });

        expect(dated.paragraphs.join(' ')).toContain('2027');
        expect(dated.paragraphs).toHaveLength(3);
        expect(open.paragraphs).toHaveLength(2);
        expect([...dated.paragraphs, dated.subject].join(' ')).not.toContain('{{');
    });

    it.each(LOCALES)('tells a refusal without any other detail in %s', (locale) => {
        const copy = resolveAccountAccessMailCopy({
            kind: 'DECIDED',
            locale,
            decision: 'REJECTED',
            accountEmail: account,
            expiresAt: null
        });

        expect(copy.paragraphs).toHaveLength(1);
        expect(copy.paragraphs[0]).toContain(account);
    });
});
