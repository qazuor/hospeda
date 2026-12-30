import { EditIcon, LoaderIcon, UploadIcon, XCircleIcon } from '@repo/icons';
import type { ChangeEventHandler, RefObject } from 'react';
import { Button } from '@/components/ui/button';
import type { useTranslations } from '@/hooks/use-translations';

type Cover = {
    readonly id: string;
    readonly url: string;
    readonly alt?: string | null;
    readonly caption?: string | null;
};

type Props = {
    readonly labels: ReturnType<typeof useTranslations>['t'];
    readonly cover: Cover | undefined;
    readonly proposal?:
        | (Cover & {
              readonly moderationState: string;
              readonly rejectionReason?: string | null | undefined;
          })
        | undefined;
    readonly isPending: boolean;
    readonly isUploadPending: boolean;
    readonly isRemovingPortada: boolean;
    readonly onReplace: () => void;
    readonly onFileInputChange: ChangeEventHandler<HTMLInputElement>;
    readonly fileInputRef: RefObject<HTMLInputElement | null>;
    readonly onRemove: () => void;
    readonly onRemoveProposal?: (id: string) => void;
    readonly onEditText?: (() => void) | undefined;
};

/** Shared cover slot; the gallery supplies its own upload and removal mutations. */
export function GalleryCoverSection({
    labels: t,
    cover,
    proposal,
    isPending,
    isUploadPending,
    isRemovingPortada,
    onReplace,
    onFileInputChange,
    fileInputRef,
    onRemove,
    onRemoveProposal,
    onEditText
}: Props) {
    const proposalLabel = t(
        proposal?.moderationState === 'REJECTED'
            ? 'admin-pages.gallery.portada.rejectedProposal'
            : 'admin-pages.gallery.portada.proposal'
    );
    const uploadButton = (
        <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onReplace}
            disabled={isPending}
            className="gap-1.5"
        >
            {isPending && isUploadPending ? (
                <LoaderIcon className="h-4 w-4 animate-spin" />
            ) : (
                <UploadIcon className="h-4 w-4" />
            )}
            {cover
                ? t('admin-pages.gallery.portada.actions.replace')
                : t('admin-pages.gallery.portada.actions.upload')}
        </Button>
    );

    return (
        <section aria-label={t('admin-pages.gallery.portada.title')}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                    <h2 className="font-semibold text-base">
                        {t('admin-pages.gallery.portada.title')}
                    </h2>
                    <p className="text-muted-foreground text-sm">
                        {t('admin-pages.gallery.portada.description')}
                    </p>
                </div>
                {cover && onEditText && (
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={onEditText}
                        disabled={isPending}
                        className="gap-1.5"
                    >
                        <EditIcon className="h-4 w-4" />
                        {t('admin-pages.gallery.photoText.actions.edit')}
                    </Button>
                )}
                {cover && uploadButton}
            </div>
            {cover ? (
                <div>
                    {proposal && (
                        <h3 className="mb-2 font-medium text-sm">
                            {t('admin-pages.gallery.portada.published')}
                        </h3>
                    )}
                    <div className="relative inline-block">
                        <img
                            src={cover.url}
                            alt={
                                cover.alt ??
                                cover.caption ??
                                t('admin-pages.gallery.portada.altFallback')
                            }
                            className="h-48 w-full max-w-sm rounded-lg border object-cover"
                        />
                        <button
                            type="button"
                            onClick={onRemove}
                            disabled={isPending}
                            aria-label={t('admin-pages.gallery.portada.actions.remove')}
                            className="absolute top-2 right-2 flex h-7 w-7 items-center justify-center rounded-full bg-destructive text-destructive-foreground shadow transition-opacity hover:opacity-90 disabled:opacity-50"
                        >
                            {isRemovingPortada ? (
                                <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                                <XCircleIcon className="h-3.5 w-3.5" />
                            )}
                        </button>
                    </div>
                </div>
            ) : (
                <div className="flex h-48 max-w-sm items-center justify-center rounded-lg border border-dashed">
                    <div className="text-center">
                        <p className="mb-3 text-muted-foreground text-sm">
                            {t('admin-pages.gallery.portada.empty')}
                        </p>
                        {uploadButton}
                    </div>
                </div>
            )}
            {proposal && (
                <div className="mt-4 space-y-2">
                    <h3 className="font-medium text-sm">{proposalLabel}</h3>
                    <img
                        src={proposal.url}
                        alt={proposal.alt ?? proposal.caption ?? proposalLabel}
                        className="h-48 w-full max-w-sm rounded-lg border object-cover"
                    />
                    {proposal.moderationState === 'REJECTED' && proposal.rejectionReason && (
                        <p className="break-words text-muted-foreground text-sm">
                            {proposal.rejectionReason}
                        </p>
                    )}
                    {onRemoveProposal && (
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isPending}
                            onClick={() => onRemoveProposal(proposal.id)}
                        >
                            {t('admin-pages.gallery.portada.removeProposal')}
                        </Button>
                    )}
                </div>
            )}
            <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={onFileInputChange}
                aria-hidden="true"
                tabIndex={-1}
            />
        </section>
    );
}
