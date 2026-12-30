import { LoaderIcon, StarIcon } from '@repo/icons';
import { type ReactNode, useId } from 'react';
import type { useTranslations } from '@/hooks/use-translations';

interface Props {
    readonly children: ReactNode;
    readonly t: ReturnType<typeof useTranslations>['t'];
    readonly moderationState: string;
    readonly anyMutationPending: boolean;
    readonly isPromoting: boolean;
    readonly onMakeCover: () => void;
}

/** Renders a listing photo and its cover action, with a visible reason when ineligible. */
export function GalleryTileCoverAction({
    children,
    t,
    moderationState,
    anyMutationPending,
    isPromoting,
    onMakeCover
}: Props) {
    const reasonId = useId();
    const requiresApproval = moderationState !== 'APPROVED';

    return (
        <div>
            <div className="group relative aspect-square">
                {children}
                <button
                    type="button"
                    onClick={onMakeCover}
                    disabled={anyMutationPending || requiresApproval}
                    aria-label={t('admin-pages.gallery.grid.actions.makeCover')}
                    aria-describedby={requiresApproval ? reasonId : undefined}
                    className={`absolute right-1.5 bottom-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-background text-foreground shadow transition-opacity focus:opacity-100 disabled:opacity-50 group-hover:opacity-100 ${requiresApproval ? 'opacity-50' : 'opacity-0'}`}
                >
                    {isPromoting ? (
                        <LoaderIcon
                            className="h-3 w-3 animate-spin"
                            aria-hidden="true"
                        />
                    ) : (
                        <StarIcon
                            className="h-3 w-3"
                            aria-hidden="true"
                        />
                    )}
                </button>
            </div>
            {requiresApproval && (
                <p
                    id={reasonId}
                    className="mt-1 text-muted-foreground text-xs"
                >
                    {t('admin-pages.gallery.grid.coverRequiresApproval')}
                </p>
            )}
        </div>
    );
}
