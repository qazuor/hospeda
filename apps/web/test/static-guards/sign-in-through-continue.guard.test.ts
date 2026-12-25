/**
 * @file sign-in-through-continue.guard.test.ts
 * @description Every web path that can end in a session must go through the
 * shared sign-in step (HOS-3226, section 6.4): `buildAuthContinuePath` when it
 * hands somebody a URL, `applySessionPreferences` when it stays on the page. A
 * path that skips both signs people in with the wrong language and theme.
 *
 * Entering and leaving a customer's account (HOS-354, `accountAccessApi`) also
 * change the session, but they are not sign-ins and must NOT apply preferences:
 * `test/lib/act-as/act-as-actions.test.ts` covers them.
 *
 * What it does NOT see: a session created through a raw `fetch` to
 * `/api/auth/*`, or a client imported under another module path.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '../../src');

/** Calls that create a session, or send a link that creates one. */
const SIGN_IN_CALLS =
    /\b(?:signIn|authClientSignIn|signUp|authClient\.signIn|authClient\.signUp)\.[a-zA-Z]+\(|\bverifyEmail\(|\bresendVerificationEmail\(|\bpartnerClaimsPublicApi\.signUp\(|\baccountClaimApi\.claim\(/;

/** The shared step, called. An import alone does not count. */
const SHARED_STEP = /\b(?:buildAuthContinuePath|applySessionPreferences)\(/;

/** Defines the calls; it starts no flow of its own. */
const CLIENT_MODULE = 'lib/auth-client.ts';

/**
 * Islands whose destination arrives as a prop, mapped to the files that build
 * it. The builders are checked instead.
 */
const PROP_FED: Readonly<Record<string, readonly string[]>> = {
    'components/auth/SignIn.client.tsx': ['lib/auth-tabs-config.ts'],
    'components/auth/SignUp.client.tsx': ['lib/auth-tabs-config.ts'],
    'components/auth/AuthTabs.client.tsx': ['lib/auth-tabs-config.ts'],
    // Resends the callback `SignUp` stored for this tab.
    'components/auth/VerificationDelivery.client.tsx': ['lib/auth-tabs-config.ts'],
    'components/auth/VerifyEmail.client.tsx': ['pages/[lang]/auth/verify-email.astro']
};

/** Tag of each prop-fed island a page can render, and what the page must call. */
const ISLAND_PAGES = [
    { tag: /<AuthTabs\b/, builder: /\bresolveAuthTabsRedirectConfig\(/ },
    { tag: /<VerifyEmail\b/, builder: SHARED_STEP }
] as const;

function stripComments(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

const files = readdirSync(SRC, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(?:ts|tsx|astro)$/.test(entry.name))
    .map((entry) => {
        const path = join(entry.parentPath, entry.name);
        return { path: relative(SRC, path), code: stripComments(readFileSync(path, 'utf8')) };
    });
const codeOf = (path: string) => files.find((file) => file.path === path)?.code ?? '';
const signInFiles = files.filter(
    ({ path, code }) => path !== CLIENT_MODULE && SIGN_IN_CALLS.test(code)
);

describe('every web sign-in goes through the shared step', () => {
    it('sees the known sign-in files', () => {
        const paths = signInFiles.map(({ path }) => path);
        expect(paths).toEqual(expect.arrayContaining(Object.keys(PROP_FED)));
        expect(paths).toContain('components/partner/PartnerClaimSignInForm.client.tsx');
        expect(paths).toContain('components/partner/PartnerClaimSignUpForm.client.tsx');
        expect(paths).toContain('components/account-claim/AccountClaim.client.tsx');
    });

    it('no sign-in file skips it', () => {
        const offenders = signInFiles
            .filter(({ path, code }) =>
                PROP_FED[path]
                    ? !PROP_FED[path].every((builder) => SHARED_STEP.test(codeOf(builder)))
                    : !SHARED_STEP.test(code)
            )
            .map(({ path }) => path);
        expect(
            offenders,
            'send these through buildAuthContinuePath or applySessionPreferences'
        ).toEqual([]);
    });

    it('every page that renders a sign-in island builds its destination there', () => {
        const offenders = files
            .filter(({ path }) => path.endsWith('.astro'))
            .filter(({ code }) =>
                ISLAND_PAGES.some(({ tag, builder }) => tag.test(code) && !builder.test(code))
            )
            .map(({ path }) => path);
        expect(offenders).toEqual([]);
    });
});

describe('every sign-out removes the account language', () => {
    it('no file ends the session without clearAccountLocale()', () => {
        const offenders = files
            .filter(({ path }) => path !== CLIENT_MODULE)
            .filter(({ code }) => /\bawait (?:authClient\.)?signOut\(/.test(code))
            .filter(({ code }) => !/\bclearAccountLocale\(\)/.test(code))
            .map(({ path }) => path);
        expect(offenders).toEqual([]);
    });
});
