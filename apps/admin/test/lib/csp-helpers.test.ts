import { describe, expect, it } from 'vitest';
import { buildCspDirectives, buildSentryReportUri } from '../../src/lib/csp-helpers';

describe('buildSentryReportUri', () => {
    it('should parse a valid DSN and return the security endpoint', () => {
        const result = buildSentryReportUri({
            dsn: 'https://abc123@o456789.ingest.sentry.io/789'
        });
        expect(result).toBe('https://o456789.ingest.sentry.io/api/789/security/?sentry_key=abc123');
    });

    it('should return null for an invalid DSN', () => {
        expect(buildSentryReportUri({ dsn: 'not-a-url' })).toBeNull();
    });

    it('should return null for a DSN missing the project ID', () => {
        expect(buildSentryReportUri({ dsn: 'https://key@host/' })).toBeNull();
    });

    it('should return null for a DSN missing the key (empty username)', () => {
        // Arrange
        const dsn = 'https://@o456.ingest.sentry.io/789';

        // Act
        const result = buildSentryReportUri({ dsn });

        // Assert
        expect(result).toBeNull();
    });
});

describe('buildCspDirectives', () => {
    it('should include the nonce in script-src', () => {
        const result = buildCspDirectives({ nonce: 'test-nonce-123', sentryDsn: '' });
        expect(result).toContain("'nonce-test-nonce-123'");
    });

    it('should include strict-dynamic in script-src', () => {
        const result = buildCspDirectives({ nonce: 'test', sentryDsn: '' });
        expect(result).toContain("'strict-dynamic'");
    });

    it('should NOT include the MercadoPago domains removed by HOS-1416', () => {
        const result = buildCspDirectives({ nonce: 'test', sentryDsn: '' });
        expect(result).not.toContain('mercadopago.com');
        expect(result).not.toContain('mercadolibre.com');
        expect(result).not.toContain('mlstatic.com');
        expect(result).not.toContain("'unsafe-eval'");
    });

    it('should include worker-src and child-src for Sentry Replay', () => {
        const result = buildCspDirectives({ nonce: 'test', sentryDsn: '' });
        expect(result).toContain("worker-src 'self' blob:");
        expect(result).toContain('child-src blob:');
    });

    it('should include report-uri when DSN is provided', () => {
        const result = buildCspDirectives({
            nonce: 'test',
            sentryDsn: 'https://abc123@o456789.ingest.sentry.io/789'
        });
        expect(result).toContain('report-uri');
        expect(result).toContain('o456789.ingest.sentry.io/api/789/security');
    });

    it('should not include report-uri when no DSN is provided', () => {
        const result = buildCspDirectives({ nonce: 'test', sentryDsn: '' });
        expect(result).not.toContain('report-uri');
    });

    describe('cspReportUri override (Sentry prod hardening — dedicated hospeda-csp project)', () => {
        it('uses the dedicated cspReportUri instead of the DSN-derived one when both are provided', () => {
            const result = buildCspDirectives({
                nonce: 'test',
                sentryDsn: 'https://abc123@o456789.ingest.sentry.io/789',
                cspReportUri: 'https://o999.ingest.us.sentry.io/api/111/security/?sentry_key=xyz'
            });
            expect(result).toContain(
                'report-uri https://o999.ingest.us.sentry.io/api/111/security/?sentry_key=xyz'
            );
            expect(result).not.toContain('o456789.ingest.sentry.io/api/789/security');
        });

        it('falls back to the DSN-derived report-uri when cspReportUri is not provided', () => {
            const result = buildCspDirectives({
                nonce: 'test',
                sentryDsn: 'https://abc123@o456789.ingest.sentry.io/789'
            });
            expect(result).toContain('o456789.ingest.sentry.io/api/789/security');
        });

        it('falls back to the DSN-derived report-uri when cspReportUri is an empty string', () => {
            const result = buildCspDirectives({
                nonce: 'test',
                sentryDsn: 'https://abc123@o456789.ingest.sentry.io/789',
                cspReportUri: ''
            });
            expect(result).toContain('o456789.ingest.sentry.io/api/789/security');
        });

        it('omits report-uri entirely when neither sentryDsn nor cspReportUri is set', () => {
            const result = buildCspDirectives({ nonce: 'test', sentryDsn: '' });
            expect(result).not.toContain('report-uri');
        });

        it('omits only report-uri when the response is not sampled (includeReportUri: false)', () => {
            // Arrange
            const params = {
                nonce: 'test',
                sentryDsn: 'https://abc123@o456789.ingest.sentry.io/789',
                cspReportUri: 'https://o999.ingest.us.sentry.io/api/111/security/?sentry_key=xyz'
            };

            // Act
            const sampled = buildCspDirectives(params);
            const unsampled = buildCspDirectives({ ...params, includeReportUri: false });

            // Assert
            expect(unsampled).not.toContain('report-uri');
            expect(unsampled).toBe(sampled.replace(/; report-uri \S+$/, ''));
        });
    });

    it('should include frame-ancestors none', () => {
        const result = buildCspDirectives({ nonce: 'test', sentryDsn: '' });
        expect(result).toContain("frame-ancestors 'none'");
    });

    it('should include upgrade-insecure-requests directive', () => {
        // Arrange & Act
        const result = buildCspDirectives({ nonce: 'test', sentryDsn: '' });

        // Assert
        expect(result).toContain('upgrade-insecure-requests');
    });

    it('should include media-src self directive', () => {
        // Arrange & Act
        const result = buildCspDirectives({ nonce: 'test', sentryDsn: '' });

        // Assert
        expect(result).toContain("media-src 'self'");
    });

    it('should allowlist res.cloudinary.com in img-src', () => {
        // Arrange & Act
        const result = buildCspDirectives({ nonce: 'test', sentryDsn: '' });

        // Assert
        const imgSrc = result.split('; ').find((d) => d.startsWith('img-src'));
        expect(imgSrc).toBeDefined();
        expect(imgSrc).toContain('https://res.cloudinary.com');
    });

    it('should use exact cloudinary hostname, not a wildcard', () => {
        // Arrange & Act
        const result = buildCspDirectives({ nonce: 'test', sentryDsn: '' });

        // Assert - no cloudinary wildcard (principle of least privilege)
        expect(result).not.toContain('https://*.cloudinary.com');
    });

    it('should allow blob: in img-src for AvatarUpload previews', () => {
        // Arrange & Act
        const result = buildCspDirectives({ nonce: 'test', sentryDsn: '' });

        // Assert
        const imgSrc = result.split('; ').find((d) => d.startsWith('img-src'));
        expect(imgSrc).toBeDefined();
        expect(imgSrc).toContain('blob:');
    });

    it("script-src includes 'self' for Vite self-hosted bundles", () => {
        // Arrange
        const nonce = 'abc-self-test';

        // Act
        const result = buildCspDirectives({ nonce, sentryDsn: '' });
        const scriptSrc = result.split('; ').find((d) => d.startsWith('script-src'));

        // Assert
        expect(scriptSrc).toBeDefined();
        expect(scriptSrc).toContain("'self'");
    });

    it("script-src does NOT include the 'https:' blanket CDN fallback", () => {
        // Arrange
        const nonce = 'abc-no-https-test';

        // Act
        const result = buildCspDirectives({ nonce, sentryDsn: '' });
        const scriptSrc = result.split('; ').find((d) => d.startsWith('script-src'));

        // Assert — leading space prevents false matches against https://... URLs in other directives
        expect(scriptSrc).toBeDefined();
        expect(scriptSrc).not.toContain(' https:');
    });
});

describe('buildCspDirectives - Umami (HOS-2119)', () => {
    const directive = (csp: string, name: string): string | undefined =>
        csp.split('; ').find((d) => d.startsWith(name));

    it('adds the Umami origin to script-src and connect-src', () => {
        // Arrange + Act
        const csp = buildCspDirectives({
            nonce: 'n',
            sentryDsn: '',
            umamiScriptUrl: 'https://pulso-staging.hospeda.com.ar/app.js'
        });

        // Assert
        expect(directive(csp, 'script-src')).toContain('https://pulso-staging.hospeda.com.ar');
        expect(directive(csp, 'connect-src')).toContain('https://pulso-staging.hospeda.com.ar');
        expect(csp).not.toContain('/app.js');
    });

    it('adds no Umami origin when the script URL is unset or empty', () => {
        // Arrange + Act
        const unset = buildCspDirectives({ nonce: 'n', sentryDsn: '' });
        const empty = buildCspDirectives({ nonce: 'n', sentryDsn: '', umamiScriptUrl: '' });

        // Assert
        expect(directive(unset, 'connect-src')).toBe(
            "connect-src 'self' https://*.sentry.io https://res.cloudinary.com https://nominatim.openstreetmap.org"
        );
        expect(empty).toBe(unset);
    });

    it('ignores a malformed or non-http(s) script URL', () => {
        // Arrange + Act
        const bad = buildCspDirectives({ nonce: 'n', sentryDsn: '', umamiScriptUrl: 'not a url' });
        const js = buildCspDirectives({
            nonce: 'n',
            sentryDsn: '',
            umamiScriptUrl: 'javascript:alert(1)'
        });
        const base = buildCspDirectives({ nonce: 'n', sentryDsn: '' });

        // Assert
        expect(bad).toBe(base);
        expect(js).toBe(base);
    });

    it('adds exactly the Umami origin to script-src and connect-src, and no other analytics host', () => {
        // Arrange
        const origin = 'https://pulso.hospeda.com.ar';
        const tokens = (csp: string, name: string) =>
            (csp.split('; ').find((d) => d.startsWith(name)) ?? '').split(' ');
        const base = buildCspDirectives({ nonce: 'n', sentryDsn: '' });

        // Act
        const csp = buildCspDirectives({
            nonce: 'n',
            sentryDsn: '',
            umamiScriptUrl: `${origin}/app.js`
        });

        // Assert
        for (const name of ['script-src', 'connect-src']) {
            const added = tokens(csp, name).filter((t) => !tokens(base, name).includes(t));
            expect(added).toEqual([origin]);
        }
    });
});

/**
 * Regression: the Report-Only policy lacked sources the admin uses on every
 * screen, so each page load emitted ~20 violation reports and exhausted the
 * Sentry error quota (hospeda-csp issues Q, R, T, W, M).
 */
describe('buildCspDirectives - sources the admin actually loads', () => {
    const tokens = (csp: string, name: string): readonly string[] =>
        (csp.split('; ').find((d) => d.split(' ')[0] === name) ?? '').split(' ');

    it('allows the Google Fonts stylesheet and font files linked from __root', () => {
        // Act
        const csp = buildCspDirectives({ nonce: 'n', sentryDsn: '' });

        // Assert
        expect(tokens(csp, 'style-src')).toContain('https://fonts.googleapis.com');
        expect(tokens(csp, 'font-src')).toContain('https://fonts.gstatic.com');
    });

    it('allows Cloudinary and the Nominatim geocoder in connect-src', () => {
        // Act
        const csp = buildCspDirectives({ nonce: 'n', sentryDsn: '' });

        // Assert
        expect(tokens(csp, 'connect-src')).toContain('https://res.cloudinary.com');
        expect(tokens(csp, 'connect-src')).toContain('https://nominatim.openstreetmap.org');
    });

    it('adds exactly the API origin (no path) to connect-src', () => {
        // Arrange
        const base = buildCspDirectives({ nonce: 'n', sentryDsn: '' });

        // Act
        const csp = buildCspDirectives({
            nonce: 'n',
            sentryDsn: '',
            apiUrl: 'https://staging-api.hospeda.com.ar/api/v1'
        });

        // Assert
        const added = tokens(csp, 'connect-src').filter(
            (t) => !tokens(base, 'connect-src').includes(t)
        );
        expect(added).toEqual(['https://staging-api.hospeda.com.ar']);
    });

    it('ignores an unset, malformed or non-http(s) API URL', () => {
        // Arrange
        const base = buildCspDirectives({ nonce: 'n', sentryDsn: '' });

        // Act
        const results = ['', 'not a url', 'javascript:alert(1)'].map((apiUrl) =>
            buildCspDirectives({ nonce: 'n', sentryDsn: '', apiUrl })
        );

        // Assert
        for (const csp of results) expect(csp).toBe(base);
    });
});
