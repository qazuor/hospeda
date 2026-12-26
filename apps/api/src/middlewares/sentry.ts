/**
 * Sentry Middleware for Hono
 *
 * Integrates Sentry error tracking and performance monitoring into the Hono request pipeline.
 * Automatically captures errors and tracks request performance.
 *
 * @module middlewares/sentry
 */

import type { Context, Next } from 'hono';
import { Sentry, setUserFromContext } from '../lib/sentry';
import { apiLogger } from '../utils/logger';
import { redactSecretPaths } from '../utils/redact-secret-path';

/**
 * Sentry middleware for error tracking and performance monitoring
 *
 * Features:
 * - Automatic error capture
 * - Performance monitoring
 * - Request context enrichment
 * - User context tracking
 *
 * @returns Hono middleware
 */
export function sentryMiddleware() {
    return async (c: Context, next: Next) => {
        // Skip if Sentry is not enabled
        if (!Sentry.isEnabled()) {
            return next();
        }

        // HOS-2754: a webhook secret can travel in the path; never ship it raw.
        const requestPath = redactSecretPaths({ value: c.req.path });
        const requestMethod = c.req.method;

        // Add request context. Query values carry OAuth codes, tokens and emails,
        // and every 5xx is reported, so only the param names travel (HOS-3617).
        Sentry.setContext('request', {
            method: requestMethod,
            url: requestPath,
            queryParams: queryParamNames(c.req.url),
            headers: sanitizeHeaders(c.req.header())
        });

        // Add request ID if available
        const requestId = c.get('requestId');
        if (requestId) {
            Sentry.setTag('request_id', requestId);
        }

        // Set user context from auth
        setUserFromContext(c);

        try {
            // Process request
            await next();
        } catch (error) {
            // Capture error in Sentry
            Sentry.captureException(error, {
                contexts: {
                    response: {
                        status: c.res.status
                    }
                }
            });

            // Log error
            apiLogger.error(
                {
                    error: error instanceof Error ? error.message : String(error),
                    path: requestPath,
                    method: requestMethod
                },
                'Request error caught by Sentry middleware'
            );

            // Re-throw to let error handler deal with it
            throw error;
        }
    };
}

/** A param name: short and identifier-like. Anything else may be a value. */
const QUERY_PARAM_NAME_PATTERN = /^[\w.-]{1,40}$/;

/**
 * Lists the query param names of a URL that are safe to report.
 *
 * Only a name written with its `=` counts: in `?<token>` the segment IS the
 * value. Names that do not look like an identifier are dropped.
 *
 * @param url - The request URL.
 * @returns The distinct names, in order, without any value.
 */
export function queryParamNames(url: string): string[] {
    const query = url.split('#')[0]?.split('?').slice(1).join('?') ?? '';
    const names = query
        .split('&')
        .filter((segment) => segment.includes('='))
        .map((segment) => segment.slice(0, segment.indexOf('=')))
        .filter((name) => QUERY_PARAM_NAME_PATTERN.test(name));
    return [...new Set(names)];
}

/**
 * Sanitize request headers to remove sensitive data
 *
 * @param headers - Request headers
 * @returns Sanitized headers
 */
export function sanitizeHeaders(
    headers: Record<string, string | undefined>
): Record<string, string> {
    const sanitized: Record<string, string> = {};
    const sensitiveHeaders = [
        'authorization',
        'cookie',
        'x-api-key',
        'x-auth-token',
        // HOS-2765: the emailed receipt link's credential.
        'x-receipt-token',
        'x-hospeda-integration-key'
    ];

    for (const [key, value] of Object.entries(headers)) {
        if (value !== undefined) {
            const name = key.toLowerCase();
            // Redact sensitive headers. Any `*-key` header is a credential
            // (`x-hospeda-ai-key`, `x-hospeda-integration-key`, HOS-2780).
            if (sensitiveHeaders.includes(name) || name.endsWith('-key')) {
                sanitized[key] = '[REDACTED]';
            } else {
                sanitized[key] = value;
            }
        }
    }

    return sanitized;
}

/**
 * Middleware to track billing route performance
 *
 * Adds additional context for billing-specific routes.
 *
 * @returns Hono middleware
 */
export function sentryBillingMiddleware() {
    return async (c: Context, next: Next) => {
        // Skip if Sentry is not enabled
        if (!Sentry.isEnabled()) {
            return next();
        }

        // Add billing-specific tags
        Sentry.setTag('module', 'billing');

        // Add billing route context
        const path = c.req.path;
        if (path.includes('/subscriptions')) {
            Sentry.setTag('billing_operation', 'subscription');
        } else if (path.includes('/payments')) {
            Sentry.setTag('billing_operation', 'payment');
        } else if (path.includes('/addons')) {
            Sentry.setTag('billing_operation', 'addon');
        } else if (path.includes('/promo-codes')) {
            Sentry.setTag('billing_operation', 'promo_code');
        } else if (path.includes('/trial')) {
            Sentry.setTag('billing_operation', 'trial');
        }

        await next();
    };
}
