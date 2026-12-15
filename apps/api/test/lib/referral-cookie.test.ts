/**
 * @file referral-cookie.test.ts
 * @description HOS-3056: the referral cookie is scoped per deployment. Staging
 * runs with `NODE_ENV=production`, so it shares production's domain; only the
 * NAME keeps a staging link from overwriting a production referral cookie
 * (the HOS-955 lesson).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockEnv } = vi.hoisted(() => ({
    mockEnv: {
        NODE_ENV: 'production' as string,
        HOSPEDA_DEPLOY_ENV: undefined as string | undefined,
        HOSPEDA_DEV_COOKIE_DOMAIN: undefined as string | undefined
    }
}));

vi.mock('../../src/utils/env', () => ({ env: mockEnv }));

import {
    buildReferralCookieAttributes,
    getReferralCookieName,
    REFERRAL_COOKIE_BASE_NAME,
    readReferralCookie,
    resolveReferralCookieName
} from '../../src/lib/referral-cookie';

/** The three deployments as they are configured (staging is NODE_ENV=production). */
const DEPLOYMENTS = [
    {
        label: 'production',
        env: {
            NODE_ENV: 'production',
            HOSPEDA_DEPLOY_ENV: 'prod',
            HOSPEDA_DEV_COOKIE_DOMAIN: undefined
        },
        name: 'hospeda_ref',
        domain: 'hospeda.com.ar',
        secure: true
    },
    {
        label: 'staging',
        env: {
            NODE_ENV: 'production',
            HOSPEDA_DEPLOY_ENV: 'preview',
            HOSPEDA_DEV_COOKIE_DOMAIN: undefined
        },
        name: 'hospeda-staging_ref',
        domain: 'hospeda.com.ar',
        secure: true
    },
    {
        label: 'dev (host-only)',
        env: {
            NODE_ENV: 'development',
            HOSPEDA_DEPLOY_ENV: 'dev',
            HOSPEDA_DEV_COOKIE_DOMAIN: undefined
        },
        name: 'hospeda_ref',
        domain: undefined,
        secure: false
    },
    {
        label: 'dev (*.hospeda.local recipe)',
        env: {
            NODE_ENV: 'development',
            HOSPEDA_DEPLOY_ENV: undefined,
            HOSPEDA_DEV_COOKIE_DOMAIN: '.hospeda.local'
        },
        name: 'hospeda_ref',
        domain: '.hospeda.local',
        secure: false
    }
] as const;

describe('referral cookie scoping per deployment', () => {
    beforeEach(() => {
        Object.assign(mockEnv, {
            NODE_ENV: 'production',
            HOSPEDA_DEPLOY_ENV: undefined,
            HOSPEDA_DEV_COOKIE_DOMAIN: undefined
        });
    });

    it.each(DEPLOYMENTS)('$label: name $name, domain $domain', (deployment) => {
        Object.assign(mockEnv, deployment.env);

        expect(getReferralCookieName()).toEqual({ name: deployment.name });
        const attributes = buildReferralCookieAttributes({ maxAgeDays: 30 });
        expect(attributes.domain).toBe(deployment.domain);
        expect(attributes.secure).toBe(deployment.secure);
        expect(attributes).toMatchObject({
            maxAge: 2_592_000,
            httpOnly: true,
            sameSite: 'Lax',
            path: '/'
        });
    });

    it('staging and production share the domain but never the name', () => {
        const prod = resolveReferralCookieName({ deployEnv: 'prod' }).name;
        const staging = resolveReferralCookieName({ deployEnv: 'preview' }).name;
        expect(prod).toBe(REFERRAL_COOKIE_BASE_NAME);
        expect(staging).not.toBe(prod);
    });

    it('an unset deploy env keeps the base name (never staging by accident)', () => {
        expect(resolveReferralCookieName({ deployEnv: undefined })).toEqual({
            name: 'hospeda_ref'
        });
    });

    it("staging reads only its own cookie, ignoring production's", () => {
        Object.assign(mockEnv, { HOSPEDA_DEPLOY_ENV: 'preview' });
        const headers = new Headers({ cookie: 'hospeda_ref=PRODCODE' });

        expect(readReferralCookie({ headers })).toEqual({ value: null });

        headers.set('cookie', 'hospeda_ref=PRODCODE; hospeda-staging_ref=STAGCODE');
        expect(readReferralCookie({ headers })).toEqual({ value: 'STAGCODE' });
    });

    it("production reads only its own cookie, ignoring staging's", () => {
        Object.assign(mockEnv, { HOSPEDA_DEPLOY_ENV: 'prod' });
        const headers = new Headers({ cookie: 'hospeda-staging_ref=STAGCODE' });

        expect(readReferralCookie({ headers })).toEqual({ value: null });
    });

    it('a deletion has Max-Age 0', () => {
        expect(buildReferralCookieAttributes({ maxAgeDays: 0 }).maxAge).toBe(0);
    });
});
