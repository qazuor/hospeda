/**
 * Validation middleware for API requests
 * Validates headers, content-type, body size, sanitizes data, etc.
 */

import { WEB_AUTH_BASE_PATH } from '@repo/config';
import type { Context, Next } from 'hono';
import { createMiddleware } from 'hono/factory';
import { z } from 'zod';
import { getValidationConfig, type ValidationConfig } from '../types/validation-config';
import { ValidationErrorCode } from '../types/validation-errors.enum';
import { ValidationError, validationMessages } from '../types/validation-messages';
import { transformZodError } from '../utils/zod-error-transformer';
import { sanitizeObjectStrings } from './sanitization';

export interface ValidationMiddlewareOptions {
    config?: Partial<ValidationConfig>;
    manualZodSchema?: z.ZodTypeAny;
    skipSanitization?: boolean;
}

export const createValidationMiddleware = (options: ValidationMiddlewareOptions = {}) => {
    return createMiddleware(async (c: Context, next: Next) => {
        // Load config at request time so process.env overrides (tests) are respected
        const config = { ...getValidationConfig(), ...options.config } as ValidationConfig;
        try {
            // Auto-skip validation for basic public endpoints + webhook receivers.
            //
            // External webhook providers (Brevo, MercadoPago, etc.) authenticate
            // via signature / shared-secret headers and frequently omit `User-Agent`
            // or send `Content-Type: application/json` variants that the generic
            // validator rejects. Each webhook handler does its own auth check; the
            // framework-level validation here is overhead with no security benefit
            // for those routes. Adding `/api/v1/public/webhooks` covers the brevo
            // dispatch webhook (SPEC-101) plus any future receivers mounted under
            // the same prefix.
            const path = c.req.path;
            const publicPaths = [
                '/api/v1/health',
                '/api/v1/public/health',
                '/api/v1/public/webhooks'
            ];
            // robots.txt and the legacy RSS-path redirect (HOS-109 T-011) are plain
            // crawler-facing endpoints, not JSON-API routes — they must never be
            // rejected by the JSON Accept-header negotiation below. Matched EXACTLY
            // (not by prefix) so a lookalike post slug such as `rss.xmlFoo` cannot
            // accidentally skip validation on the real getBySlug handler.
            // `routeOptions.skipValidation` is set inside the route handler, which
            // runs after this global middleware, so it cannot help here.
            const exactPublicPaths = [
                '/robots.txt',
                '/api/v1/public/posts/slug/rss.xml',
                // OAuth discovery documents (HOS-2184 T-006): fetched by third-party
                // clients that send arbitrary Accept headers.
                '/.well-known/oauth-protected-resource',
                '/.well-known/oauth-protected-resource/mcp',
                '/.well-known/oauth-authorization-server',
                `/.well-known/oauth-authorization-server${WEB_AUTH_BASE_PATH}`,
                '/.well-known/openid-configuration',
                `/.well-known/openid-configuration${WEB_AUTH_BASE_PATH}`,
                `${WEB_AUTH_BASE_PATH}/.well-known/openid-configuration`,
                // OpenAI domain-verification challenge (ChatGPT directory): fetched
                // by OpenAI's verifier with its own Accept / User-Agent.
                '/.well-known/openai-apps-challenge',
                // OAuth machine endpoints (HOS-2184 T-029). Called server to server
                // by the AI client's backend, not by a browser: RFC 6749 section 3.2
                // makes the token endpoint (and RFC 7009 / 7662 the revoke and
                // introspect ones) `application/x-www-form-urlencoded`, which the
                // generic content-type check refuses, and such backends do not
                // always send a User-Agent. Without this every code exchange
                // answered 400 before Better Auth saw it. Matched exactly, so
                // the rest of `/api/auth` keeps the generic validation; with the
                // MCP flag off these paths do not exist and answer 404.
                `${WEB_AUTH_BASE_PATH}/oauth2/token`,
                `${WEB_AUTH_BASE_PATH}/oauth2/revoke`,
                `${WEB_AUTH_BASE_PATH}/oauth2/introspect`,
                `${WEB_AUTH_BASE_PATH}/oauth2/register`,
                // MCP Streamable HTTP endpoint (HOS-2184 T-010). Its clients are
                // third-party agents: the SDK validates Accept (406) and
                // Content-Type (415) per the transport spec, a missing
                // User-Agent must not refuse them, and a malformed Authorization
                // header must reach mcpAuthMiddleware so it answers 401 with the
                // WWW-Authenticate challenge instead of a 400.
                '/mcp'
            ];
            const isPublicPath =
                publicPaths.some((publicPath) => path.startsWith(publicPath)) ||
                exactPublicPaths.includes(path);

            // Allow routes to opt-out of validation via route options.
            // Route factories attach routeOptions directly on the context object
            // (not through c.set/c.get) as a non-standard property. This pattern
            // is intentional and there is no ContextVariableMap entry for it.
            // TYPE-WORKAROUND: routeOptions is attached as a non-standard ctx property by route-factory before typed variables are set; cast restores the domain shape since there is no ContextVariableMap entry.
            const routeOptions = (c as unknown as { routeOptions?: { skipValidation?: boolean } })
                .routeOptions;
            if (routeOptions?.skipValidation || isPublicPath) {
                await next();
                return;
            }

            // Note: even if no required headers are configured, we still validate Accept/content-type
            // to keep behavior consistent across environments/tests.

            // 1. Validate Content-Type
            const contentType = c.req.header('content-type');
            if (
                contentType &&
                !config.allowedContentTypes.some((type: string) => contentType.includes(type))
            ) {
                throw new ValidationError(
                    ValidationErrorCode.INVALID_CONTENT_TYPE,
                    validationMessages[ValidationErrorCode.INVALID_CONTENT_TYPE]
                );
            }

            // 2. Validate Accept header (only if present and not accepting any content type)
            //
            // `text/event-stream` is allowed alongside `application/json`/`*/*`:
            // the AI streaming routes (chat, text-improve, search-chat — see
            // streaming-route-factory.ts) always send `Accept: text/event-stream`
            // per the SSE spec, and this generic check has no per-route opt-out
            // wired for them (they build their own Hono sub-app and never set
            // `c.routeOptions`, unlike the CRUD/simple route factories).
            const accept = c.req.header('accept');
            if (
                accept &&
                !accept.includes('*/*') &&
                !accept.includes('application/json') &&
                !accept.includes('text/event-stream')
            ) {
                throw new ValidationError(
                    ValidationErrorCode.INVALID_ACCEPT_HEADER,
                    validationMessages[ValidationErrorCode.INVALID_ACCEPT_HEADER]
                );
            }

            // 3. Validate required headers
            for (const requiredHeader of config.requiredHeaders) {
                const headerValue = c.req.header(requiredHeader.toLowerCase());
                if (!headerValue) {
                    throw new ValidationError(
                        ValidationErrorCode.MISSING_REQUIRED_HEADER,
                        validationMessages[ValidationErrorCode.MISSING_REQUIRED_HEADER]
                    );
                }
            }

            // 4. Validate Authorization header format (if auth validation is enabled)
            if (config.auth.enabled) {
                const authHeader = c.req.header('authorization');
                if (authHeader) {
                    // Validate Bearer token format
                    if (!authHeader.startsWith('Bearer ')) {
                        throw new ValidationError(
                            ValidationErrorCode.INVALID_AUTHORIZATION_FORMAT,
                            validationMessages[ValidationErrorCode.INVALID_AUTHORIZATION_FORMAT]
                        );
                    }

                    // Validate token length
                    const token = authHeader.substring(7); // Remove 'Bearer ' prefix
                    if (token.length < 10) {
                        throw new ValidationError(
                            ValidationErrorCode.INVALID_AUTHORIZATION_FORMAT,
                            validationMessages[ValidationErrorCode.INVALID_AUTHORIZATION_FORMAT]
                        );
                    }
                }
            }

            // Note: Body size validation is handled by Hono's bodyLimit middleware
            // in create-app.ts at the stream level, which also covers chunked
            // transfer encoding (Content-Length header check is bypassable).

            // 8. Manual Zod validation (if provided)
            if (options.manualZodSchema) {
                try {
                    const body = await c.req.json();
                    const sanitizedBody = options.skipSanitization
                        ? body
                        : sanitizeObjectStrings(body);
                    const validatedData = options.manualZodSchema.parse(sanitizedBody);

                    // Store validated data in context
                    c.set('validatedBody', validatedData);
                } catch (error) {
                    if (error instanceof z.ZodError) {
                        // Transform Zod error to our standardized format
                        const transformedError = transformZodError(error);

                        return c.json(
                            {
                                success: false,
                                error: {
                                    code: transformedError.code,
                                    messageKey: transformedError.messageKey,
                                    details: transformedError.details,
                                    summary: transformedError.summary,
                                    userFriendlyMessage: transformedError.userFriendlyMessage
                                },
                                metadata: {
                                    timestamp: new Date().toISOString(),
                                    requestId: c.get('requestId') || 'unknown'
                                }
                            },
                            400
                        );
                    }

                    // Handle JSON syntax errors gracefully
                    if (error instanceof SyntaxError && error.message.includes('JSON')) {
                        return c.json(
                            {
                                success: false,
                                error: {
                                    code: 'INVALID_JSON',
                                    message: 'Invalid JSON format in request body',
                                    details: 'The request body contains malformed JSON'
                                },
                                metadata: {
                                    timestamp: new Date().toISOString(),
                                    requestId: c.get('requestId') || 'unknown'
                                }
                            },
                            400
                        );
                    }

                    throw error;
                }
            }

            // 9. Continue to next middleware/route
            await next();
        } catch (error) {
            if (error instanceof ValidationError) {
                return c.json(
                    {
                        success: false,
                        error: {
                            code: error.code,
                            // error.message stores the zodError.* translation key
                            messageKey: error.message,
                            details: error.details ? [error.details] : [],
                            summary: null
                        },
                        metadata: {
                            timestamp: new Date().toISOString(),
                            requestId:
                                c.get('requestId') || c.req.header('x-request-id') || 'unknown'
                        }
                    },
                    400
                );
            }

            // Re-throw other errors
            throw error;
        }
    });
};

export const validationMiddleware = () => createValidationMiddleware();
