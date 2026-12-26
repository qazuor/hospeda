/**
 * @repo/config - Centralized configuration utilities for the monorepo
 *
 * This package provides utilities for managing environment variables
 * and configuration across different apps in the monorepo.
 */

export {
    ADMIN_PANEL_PATHS,
    type AdminPanelScreenName,
    type AdminPanelTarget,
    type BuildAdminPanelUrlArgs,
    buildAdminPanelUrl
} from './admin-panel-paths.js';
export {
    ADMIN_AUTH_COOKIE_PREFIX,
    DEFAULT_AUTH_COOKIE_PREFIX,
    type GetAuthSessionCookieNamesInput,
    getAuthSessionCookieNames,
    type ResolveAuthCookiePrefixInput,
    resolveAuthCookiePrefix,
    STAGING_ADMIN_AUTH_COOKIE_PREFIX,
    STAGING_AUTH_COOKIE_PREFIX
} from './auth-session-cookie.js';
export {
    ADMIN_AUTH_BASE_PATH,
    AUTH_SURFACE_HEADER,
    AUTH_SURFACES,
    type AuthSurface,
    WEB_AUTH_BASE_PATH
} from './auth-surface.js';
export {
    BRAND_CONTACT_EMAIL,
    BRAND_PHONE_DISPLAY,
    BRAND_SOCIAL_PROFILES,
    BRAND_WHATSAPP_URL,
    type BrandSocialPlatform,
    buildBrandWhatsAppUrl,
    toBrandWhatsAppDigits
} from './brand-contact.js';
export {
    commonEnvMappings,
    commonEnvSchemas,
    createStartupValidator,
    type EnvMapping,
    EnvValidationError,
    exposeSharedEnv,
    getEnv,
    getEnvBoolean,
    getEnvNumber,
    validateEnv
} from './env.js';
export {
    API_CONFIG_ENV_VARS,
    type AppId,
    CLIENT_ADMIN_ENV_VARS,
    CLIENT_WEB_ENV_VARS,
    DOCKER_ENV_VARS,
    ENV_REGISTRY,
    type EnvVarDefinition,
    type EnvVarType,
    HOSPEDA_ENV_VARS,
    SYSTEM_ENV_VARS
} from './env-registry.js';
export {
    checkInternalBypassConfig,
    type InternalBypassCheckResult
} from './internal-bypass-selfcheck.js';
export {
    type ExchangeRateConfig,
    ExchangeRateSchema,
    parseExchangeRateSchema
} from './sections/exchange-rate.schema.js';
export {
    type FeedbackConfig,
    FeedbackSchema,
    parseFeedbackSchema
} from './sections/feedback.schema.js';
