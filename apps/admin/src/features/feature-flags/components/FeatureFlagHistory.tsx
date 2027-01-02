import type { TranslationKey } from '@repo/i18n';
import { FeatureFlagAuditLogResponseSchema } from '@repo/schemas';
import { useQuery } from '@tanstack/react-query';
import { EntityRef } from '@/components/entity-ref/EntityRef';
import { useEntityRefs } from '@/hooks/use-entity-refs';
import { useTranslations } from '@/hooks/use-translations';
import { fetchApi } from '@/lib/api/client';

const dateFormat = new Intl.DateTimeFormat('es-AR', {
    dateStyle: 'short',
    timeStyle: 'short',
    hourCycle: 'h23',
    timeZone: 'America/Argentina/Buenos_Aires'
});

const fields = [
    'key',
    'description',
    'enabled',
    'forceOnUserIds',
    'forceOffUserIds',
    'enabledForRoles',
    'isActive'
] as const;
const actions = ['activated', 'deactivated', 'created', 'deleted'] as const;

/** Displays the audit log independently of the flag's configuration. */
export function FeatureFlagHistory({ id }: { readonly id: string }) {
    const { t } = useTranslations();
    const text = (key: string) => t(`admin-pages.featureFlags.${key}` as TranslationKey);
    const history = useQuery({
        queryKey: ['feature-flag', id, 'audit'],
        queryFn: async ({ signal }) =>
            (
                await fetchApi({
                    path: `/api/v1/admin/feature-flags/${id}/audit`,
                    schema: FeatureFlagAuditLogResponseSchema,
                    signal
                })
            ).data
    });
    const ids = [...new Set(history.data?.map((entry) => entry.performedById))].sort();
    const actors = useEntityRefs({
        refs: ids.flatMap((actorId) => (actorId ? [{ type: 'user', id: actorId }] : []))
    });

    return (
        <section
            className="space-y-3"
            aria-labelledby="flag-history"
        >
            <h2
                id="flag-history"
                className="font-semibold text-xl"
            >
                {text('history.title')}
            </h2>
            {history.isPending && <p>{text('loading')}</p>}
            {history.isError && <p role="alert">{text('history.error')}</p>}
            {history.isSuccess &&
                (history.data.length === 0 ? (
                    <p>{text('history.empty')}</p>
                ) : (
                    <ul className="divide-y">
                        {history.data.map((entry) => {
                            const action = actions.find((name) => name === entry.action);
                            const changes = fields
                                .filter((field) => entry.changedFields.includes(field))
                                .map((field) => text(`history.fields.${field}`));
                            const actor = actors.refFor({
                                type: 'user',
                                id: entry.performedById
                            });
                            return (
                                <li
                                    key={entry.id}
                                    className="space-y-1 py-3"
                                >
                                    <p>
                                        <strong>
                                            {action
                                                ? text(`history.${action}`)
                                                : entry.action === 'updated' && changes.length > 0
                                                  ? t('admin-pages.featureFlags.history.changed', {
                                                        fields: changes.join(', ')
                                                    })
                                                  : text('history.updated')}
                                        </strong>
                                    </p>
                                    <div className="text-muted-foreground text-sm">
                                        <time dateTime={entry.createdAt.toISOString()}>
                                            {dateFormat.format(entry.createdAt)}
                                        </time>
                                        {actors.loadError ? (
                                            <EntityRef loadError={actors.loadError} />
                                        ) : actor ? (
                                            <EntityRef entity={actor} />
                                        ) : (
                                            <p>{t('admin-common.listStates.loading')}</p>
                                        )}
                                    </div>
                                    {entry.reason && <p>{entry.reason}</p>}
                                </li>
                            );
                        })}
                    </ul>
                ))}
        </section>
    );
}
