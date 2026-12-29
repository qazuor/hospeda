import type { ReactNode } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useTranslations } from '@/hooks/use-translations';
import { settingsErrorKey } from '../lib/settings-errors';

/** What a card tells the page, so one guard covers both. */
export type DirtyReport = (isDirty: () => boolean) => void;

/** Frame of one settings card: its title, and what to show until the value was read. */
export function SettingsCardShell({
    title,
    description,
    query,
    children
}: {
    readonly title: string;
    readonly description: string;
    readonly query: {
        readonly isPending: boolean;
        readonly hasData: boolean;
        readonly error: unknown;
        readonly retry: () => void;
    };
    readonly children: ReactNode;
}) {
    const { t } = useTranslations();
    let body = children;
    if (query.isPending)
        body = <p role="status">{t('admin-billing.agreements.settings.loading')}</p>;
    // Saving over a value that could not be read would erase what is stored.
    else if (!query.hasData)
        body = (
            <div className="space-y-2">
                <p
                    role="alert"
                    className="text-destructive text-sm"
                >
                    {t(settingsErrorKey({ error: query.error }))}
                </p>
                <button
                    type="button"
                    className="text-primary text-sm underline underline-offset-4"
                    onClick={query.retry}
                >
                    {t('admin-billing.agreements.settings.retry')}
                </button>
            </div>
        );
    return (
        <Card
            role="region"
            aria-label={title}
        >
            <CardHeader>
                <CardTitle>{title}</CardTitle>
                <CardDescription>{description}</CardDescription>
            </CardHeader>
            <CardContent>{body}</CardContent>
        </Card>
    );
}
