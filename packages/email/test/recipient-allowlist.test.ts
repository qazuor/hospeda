import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@react-email/render', () => ({
    render: vi.fn(async (_node: unknown, options?: { plainText?: boolean }) =>
        options?.plainText ? 'plain' : '<html><body>rendered</body></html>'
    )
}));

import { createEmailClient } from '../src/client.js';
import {
    isRecipientAllowed,
    parseRecipientAllowlist,
    partitionRecipients,
    resolveRecipientAllowlist
} from '../src/recipient-allowlist.js';
import { sendEmail } from '../src/send.js';

const ATTRIBUTION = { medium: 'transactional', templateKey: 'auth.reset-password' } as const;
const REACT = { type: 'div', props: { children: 'x' } } as never;

const allowed = (email: string, raw: string | undefined) =>
    isRecipientAllowed({ email, allowlist: parseRecipientAllowlist({ raw }) });

describe('recipient allowlist matcher', () => {
    it('matches a full address', () => {
        // Arrange / Act / Assert
        expect(allowed('qa@gmail.com', 'qa@gmail.com')).toBe(true);
        expect(allowed('other@gmail.com', 'qa@gmail.com')).toBe(false);
    });

    it('lets an address entry also accept its plus aliases', () => {
        // Arrange / Act / Assert
        expect(allowed('qa+c1@gmail.com', 'qa@gmail.com')).toBe(true);
        expect(allowed('QA+Smoke-2026@Gmail.com', 'qa@gmail.com')).toBe(true);
        expect(allowed('qa+@gmail.com', 'qa@gmail.com')).toBe(true);
    });

    it('does not widen a plus alias beyond its own base address', () => {
        expect(allowed('qab+x@gmail.com', 'qa@gmail.com')).toBe(false);
        expect(allowed('q+a@gmail.com', 'qa@gmail.com')).toBe(false);
        expect(allowed('qa+x@other.com', 'qa@gmail.com')).toBe(false);
        expect(allowed('qa+x@gmail.com.evil.com', 'qa@gmail.com')).toBe(false);
        expect(allowed('+qa@gmail.com', 'qa@gmail.com')).toBe(false);
    });

    it('keeps an entry that itself carries a plus tag exact', () => {
        expect(allowed('qa+c1@gmail.com', 'qa+c1@gmail.com')).toBe(true);
        expect(allowed('qa+c2@gmail.com', 'qa+c1@gmail.com')).toBe(false);
        expect(allowed('qa@gmail.com', 'qa+c1@gmail.com')).toBe(false);
    });

    it('matches a domain with and without the leading @', () => {
        expect(allowed('a@hospeda.com.ar', '@hospeda.com.ar')).toBe(true);
        expect(allowed('a@hospeda.com.ar', 'hospeda.com.ar')).toBe(true);
        expect(allowed('a@local.test', '@hospeda.com.ar')).toBe(false);
    });

    it('does not match a subdomain or a look-alike suffix', () => {
        expect(allowed('a@staging.hospeda.com.ar', '@hospeda.com.ar')).toBe(false);
        expect(allowed('a@evilhospeda.com.ar', '@hospeda.com.ar')).toBe(false);
        expect(allowed('hospeda.com.ar@evil.com', '@hospeda.com.ar')).toBe(false);
    });

    it('is case-insensitive on both sides and tolerates whitespace', () => {
        expect(allowed('QA@Gmail.COM', ' qa@GMAIL.com ,  @Hospeda.com.ar')).toBe(true);
        expect(allowed('X@HOSPEDA.COM.AR', '@hospeda.com.ar')).toBe(true);
    });

    it('treats unset, empty and separator-only values as no filtering', () => {
        expect(parseRecipientAllowlist({ raw: undefined })).toBeNull();
        expect(parseRecipientAllowlist({ raw: '' })).toBeNull();
        expect(parseRecipientAllowlist({ raw: ' , ,' })).toBeNull();
        expect(allowed('anyone@local.test', undefined)).toBe(true);
        expect(allowed('anyone@local.test', '')).toBe(true);
    });

    it('rejects an address with no domain when a list is set', () => {
        expect(allowed('not-an-email', '@hospeda.com.ar')).toBe(false);
    });

    it('partitions mixed recipients, keeping input order', () => {
        // Arrange
        const allowlist = parseRecipientAllowlist({ raw: '@hospeda.com.ar' });

        // Act
        const result = partitionRecipients({
            emails: ['a@hospeda.com.ar', 'b@local.test', 'c@hospeda.com.ar'],
            allowlist
        });

        // Assert
        expect(result.allowed).toEqual(['a@hospeda.com.ar', 'c@hospeda.com.ar']);
        expect(result.dropped).toEqual(['b@local.test']);
    });

    it('reads the environment variable when there is no override', () => {
        // Arrange
        vi.stubEnv('HOSPEDA_EMAIL_RECIPIENT_ALLOWLIST', '@hospeda.com.ar');

        // Act
        const fromEnv = resolveRecipientAllowlist({});
        const overridden = resolveRecipientAllowlist({ override: '' });

        // Assert
        expect(fromEnv).toEqual([{ kind: 'domain', value: 'hospeda.com.ar' }]);
        expect(overridden).toBeNull();
        vi.unstubAllEnvs();
    });
});

describe('sendEmail with a recipient allowlist', () => {
    let fetchMock: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        fetchMock = vi.fn(
            async () =>
                new Response(JSON.stringify({ messageId: '<m@brevo>' }), {
                    status: 200,
                    headers: { 'content-type': 'application/json' }
                })
        );
        vi.stubGlobal('fetch', fetchMock);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
    });

    const run = (to: string | string[], recipientAllowlist?: string) =>
        sendEmail({
            client: createEmailClient({
                apiKey: 'k',
                baseUrl: 'https://api.test/v3',
                ...(recipientAllowlist === undefined ? {} : { recipientAllowlist })
            }),
            to,
            subject: 's',
            react: REACT,
            attribution: ATTRIBUTION
        });

    it('passes straight through when no allowlist is configured', async () => {
        // Act
        const result = await run('x@local.test');

        // Assert
        expect(result).toMatchObject({ success: true, messageId: '<m@brevo>' });
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('skips without calling the provider when every recipient is filtered', async () => {
        // Act
        const result = await run(['a@local.test', 'b@testuser.com'], '@hospeda.com.ar');

        // Assert
        expect(result).toEqual({ success: true, skipped: true });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('sends only the allowed recipients of a mixed list', async () => {
        // Act
        const result = await run(['a@hospeda.com.ar', 'b@local.test'], '@hospeda.com.ar');

        // Assert
        expect(result.success).toBe(true);
        expect(result.skipped).toBeUndefined();
        const body = JSON.parse(fetchMock.mock.calls[0]?.[1].body as string);
        expect(body.to).toEqual([{ email: 'a@hospeda.com.ar' }]);
    });

    it('honours the environment variable on a client built without an override', async () => {
        // Arrange
        vi.stubEnv('HOSPEDA_EMAIL_RECIPIENT_ALLOWLIST', '@hospeda.com.ar');

        // Act
        const result = await run('x@local.test');

        // Assert
        expect(result).toEqual({ success: true, skipped: true });
        expect(fetchMock).not.toHaveBeenCalled();
    });
});
