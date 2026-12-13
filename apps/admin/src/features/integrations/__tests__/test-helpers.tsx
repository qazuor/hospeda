import { pluralize } from '@repo/i18n';
import es from '@repo/i18n/locales/es/admin-integrations.json';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';

/** Resolves an `admin-integrations.*` key against the Spanish catalog, with `{{param}}` interpolation. */
export function translate(key: string, params?: Record<string, unknown>): string {
    const value = key
        .split('.')
        .slice(1)
        .reduce<unknown>(
            (node, part) =>
                node && typeof node === 'object'
                    ? (node as Record<string, unknown>)[part]
                    : undefined,
            es
        );
    const template = typeof value === 'string' ? value : key;
    return Object.entries(params ?? {}).reduce(
        (result, [name, replacement]) => result.replaceAll(`{{${name}}}`, String(replacement)),
        template
    );
}

/** Resolves the `_one`/`_other` form of an `admin-integrations.*` key, like the real `tPlural`. */
export function translatePlural(
    key: string,
    count: number,
    params?: Record<string, unknown>
): string {
    return pluralize({ t: translate, key, count, params });
}

/** Renders inside a fresh QueryClient and returns it so a test can inspect the caches. */
export function renderWithClient(ui: ReactElement) {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
    });
    const utils = render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
    return { client, ...utils };
}

export const CLIENT_ID = '11111111-1111-4111-8111-111111111111';

export const clientListItem = {
    id: CLIENT_ID,
    slug: 'crm',
    name: 'CRM',
    active: true,
    webhookUrl: 'https://crm.example.com/hook',
    eventTypes: ['user.created', 'listing.created'],
    scopes: ['events:read', 'catalog:read'],
    previousApiKeyExpiresAt: null,
    previousSigningSecretExpiresAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    deliveryCounts: { pending: 3, failed: 7, dead: 2 }
} as const;
