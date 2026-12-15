/**
 * @file referral-link.test.ts
 * @description HOS-3056 (AC-4): `/r/{code}/` forwards to the API endpoint that
 * sets the referral cookie. The web side decides nothing about the code.
 */
import { describe, expect, it } from 'vitest';
import {
    buildReferralLinkResponse,
    buildReferralLinkTarget
} from '../../../src/lib/attribution/referral-link';

const API = 'https://api.hospeda.com.ar';

describe('buildReferralLinkTarget', () => {
    it('points at the public referral endpoint with the code as-is', () => {
        expect(buildReferralLinkTarget({ code: 'ab3k9x2q', apiUrl: API })).toEqual({
            url: 'https://api.hospeda.com.ar/api/v1/public/referrals/r/ab3k9x2q'
        });
    });

    it('tolerates a trailing slash on the API URL', () => {
        expect(buildReferralLinkTarget({ code: 'AB3K9X2Q', apiUrl: `${API}/` }).url).toBe(
            'https://api.hospeda.com.ar/api/v1/public/referrals/r/AB3K9X2Q'
        );
    });

    it('URL-encodes the segment so it cannot escape the path', () => {
        expect(buildReferralLinkTarget({ code: '../admin?x=1', apiUrl: API }).url).toBe(
            'https://api.hospeda.com.ar/api/v1/public/referrals/r/..%2Fadmin%3Fx%3D1'
        );
    });

    it('truncates an absurdly long segment', () => {
        const { url } = buildReferralLinkTarget({ code: 'A'.repeat(500), apiUrl: API });
        expect(url.endsWith(`/r/${'A'.repeat(64)}`)).toBe(true);
    });
});

describe('buildReferralLinkResponse', () => {
    it('answers a no-store 302 and keeps the pipeline headers', () => {
        const base = new Headers({ 'x-pipeline': 'kept', 'cache-control': 'public' });

        const res = buildReferralLinkResponse({ code: 'AB3K9X2Q', apiUrl: API, baseHeaders: base });

        expect(res.status).toBe(302);
        expect(res.headers.get('location')).toBe(
            'https://api.hospeda.com.ar/api/v1/public/referrals/r/AB3K9X2Q'
        );
        expect(res.headers.get('cache-control')).toBe('no-store');
        expect(res.headers.get('x-pipeline')).toBe('kept');
        expect(res.headers.get('set-cookie')).toBeNull();
    });
});
