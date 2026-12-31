import type { EntityRef as EntityRefValue } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { CopyValueButton } from '@/components/shared/CopyValueButton';
import { useTranslations } from '@/hooks/use-translations';
import { ENTITY_REF_ROUTES } from '@/lib/nav/entity-paths';
import { cn } from '@/lib/utils';
import { entityRefContext, entityRefTitle } from './entity-ref-text';

/** Props for {@link EntityRef}: a reference, or the fact that asking for it failed. */
type EntityRefProps =
    | {
          readonly entity: EntityRefValue;
          /** `cell` for a table row (default), `detail` for a page or card. */
          readonly variant?: 'cell' | 'detail';
          readonly loadError?: never;
      }
    | {
          /** The request for the name failed: nothing is known, so nothing is claimed. */
          readonly loadError: { readonly onRetry: () => void };
          readonly entity?: never;
          readonly variant?: never;
      };

/** The id its page is opened with, or `null` when there is no page to open. */
function linkIdOf(entity: EntityRefValue): string | null {
    if (entity.status !== 'ok') return null;
    switch (entity.type) {
        case 'payment':
        case 'manualPayment':
        case 'addonInstance':
            return entity.subscriptionId ?? null;
        default:
            return entity.id;
    }
}

/**
 * The one way the panel shows an entity it holds a reference to (HOS-4574): the name, linked to
 * its page when there is one to open, what tells it apart in grey, and a small button that
 * copies the id. The id itself is never shown.
 *
 * Do not wrap it in a link or a button: it renders its own. Inside a dialog use
 * {@link EntityRefText}.
 *
 * @example
 * ```tsx
 * <EntityRef entity={row.owner} />
 * <EntityRef entity={preview.subscription} variant="detail" />
 * <EntityRef loadError={{ onRetry: () => void refetch() }} />
 * ```
 */
export function EntityRef({ entity, variant = 'cell', loadError }: EntityRefProps) {
    const { t } = useTranslations();

    if (loadError)
        return (
            <span className="inline-flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">
                    {t('admin-common.entityRef.loadError')}
                </span>
                <button
                    type="button"
                    className="underline"
                    onClick={(event) => {
                        event.stopPropagation();
                        loadError.onRetry();
                    }}
                >
                    {t('admin-common.listStates.retry')}
                </button>
            </span>
        );

    const title = entityRefTitle({ entity, t });
    const context = entityRefContext({ entity, t });
    const to = ENTITY_REF_ROUTES[entity.type];
    const linkId = linkIdOf(entity);
    const detail = variant === 'detail';

    return (
        <div className="flex items-start gap-1">
            <div className="min-w-0">
                <div className={cn('break-words', detail && 'font-medium text-base')}>
                    {to && linkId ? (
                        <Link
                            to={to}
                            params={{ id: linkId, subscriptionId: linkId }}
                            className="underline"
                        >
                            {title}
                        </Link>
                    ) : (
                        title
                    )}
                </div>
                {context ? (
                    <div
                        className={cn(
                            'break-words text-muted-foreground',
                            detail ? 'text-sm' : 'text-xs'
                        )}
                    >
                        {context}
                    </div>
                ) : null}
            </div>
            <CopyValueButton
                value={entity.id}
                label={t('admin-common.entityRef.copyId', { name: title })}
                copiedMessage={t('admin-common.entityRef.copied')}
                failedMessage={t('admin-common.entityRef.copyFailed')}
            />
        </div>
    );
}

/**
 * A reference as plain words for the text of a dialog: name and context, with no link and no id.
 *
 * @param props - The reference to name.
 */
export function EntityRefText({ entity }: { readonly entity: EntityRefValue }) {
    const { t } = useTranslations();
    const context = entityRefContext({ entity, t });
    return (
        <>
            <strong>{entityRefTitle({ entity, t })}</strong>
            {context ? ` · ${context}` : null}
        </>
    );
}
