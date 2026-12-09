import { expect, it } from 'vitest';
import en from '../src/locales/en/auth.json';
import es from '../src/locales/es/auth.json';
import pt from '../src/locales/pt/auth.json';

it.each([es, en, pt])('defines signup consent and privacy copy in each locale', ({ signUp }) => {
    expect(signUp.newsletterOptIn).toMatch(/email|e-mail/i);
    expect(signUp.legalPrivacy).toBeTruthy();
});
