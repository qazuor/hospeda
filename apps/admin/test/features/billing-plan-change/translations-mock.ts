import es from '@repo/i18n/locales/es/admin-billing.json';
import billingEs from '@repo/i18n/locales/es/billing.json';

/** `useTranslations` reading the Spanish catalogs the plan change screen uses. */
export const translationsMock = {
    useTranslations: () => ({
        locale: 'es',
        t: (key: string, params?: Record<string, unknown>) => {
            let value: unknown = key.startsWith('billing.') ? billingEs : es;
            const translationKey = key.startsWith('billing.')
                ? key.replace('billing.', '')
                : key.replace('admin-billing.', '');
            for (const segment of translationKey.split('.'))
                value =
                    typeof value === 'object' && value !== null
                        ? (value as Record<string, unknown>)[segment]
                        : undefined;
            return typeof value === 'string'
                ? Object.entries(params ?? {}).reduce(
                      (text, [name, item]) => text.replaceAll(`{${name}}`, String(item)),
                      value
                  )
                : key;
        }
    })
};
