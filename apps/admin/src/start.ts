import { createCsrfMiddleware, createStart } from '@tanstack/react-start';
import { env } from './env';
import { cspMiddleware } from './middleware';

function getPublicOrigin(): string | undefined {
    const adminUrl = env.VITE_ADMIN_URL;
    return adminUrl ? new URL(adminUrl).origin : undefined;
}

const csrfMiddleware = createCsrfMiddleware({
    filter: ({ handlerType }) => handlerType === 'serverFn',
    origin: (origin) => origin === getPublicOrigin(),
    // Start checks Fetch Metadata first. A same-origin GET may omit Origin,
    // but an explicit Origin must agree with the configured public URL.
    secFetchSite: (site, { request }) => {
        if (site !== 'same-origin') return false;
        const origin = request.headers.get('origin');
        const publicOrigin = getPublicOrigin();
        return origin === null || publicOrigin === undefined || origin === publicOrigin;
    }
});

/**
 * Start discovers this named export and calls the options factory. An app
 * with its own start entry registers CSRF explicitly. CSP wraps CSRF so its
 * headers cover rejections as well as successful responses and HTML pages.
 */
export const startInstance = createStart(() => ({
    requestMiddleware: [cspMiddleware, csrfMiddleware]
}));
