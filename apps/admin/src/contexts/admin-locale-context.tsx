import { LocaleProvider } from '@repo/i18n';
import type { ReactNode } from 'react';

/** Reports that the fixed admin locale is ready on the first render. */
export function useAdminLocaleSettled(): boolean {
    return true;
}

/** Provides Spanish translations immediately on the server and client. */
export function AdminLocaleProvider({ children }: Readonly<{ children: ReactNode }>) {
    return <LocaleProvider locale="es">{children}</LocaleProvider>;
}
