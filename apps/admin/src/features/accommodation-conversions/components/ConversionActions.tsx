/**
 * Sending, cancelling and applying a conversion (HOS-55, U13.15). Which of them there is depends on
 * its status; applying is irreversible and asks first, with the names of the listings.
 */
import { type ConversionAdminDetail, PermissionEnum } from '@repo/schemas';
import { useEffect, useId, useRef, useState } from 'react';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { useHasPermission } from '@/hooks/use-user-permissions';
import { useConversionActions } from '../hooks/useConversionActions';
import type { useConversionPreviewQuery } from '../hooks/useConversions';
import {
    type ActionResult,
    CONVERSION_ACTIONS,
    type ConversionAction,
    describeActionResult,
    type EditorState,
    isUnresolved,
    readBlock,
    readShown,
    type ShownConversion
} from '../utils/conversion-actions';
import { describeFixes } from '../utils/conversion-impediments';
import { readFreshPreview } from './ConversionPreviewSection';

const ROOT = 'admin-pages.accommodationConversions';

/** What the person confirms, as it was when the dialog was opened. */
interface Asked {
    readonly action: 'apply' | 'cancel';
    readonly shown: ShownConversion;
    readonly text: readonly string[];
}

/** Props of {@link ConversionActions}. */
export interface ConversionActionsProps {
    readonly detail: ConversionAdminDetail;
    /** The conversion could not be read again: what is here may be old. */
    readonly isDetailUnread: boolean;
    readonly isDetailFetching: boolean;
    readonly preview: ReturnType<typeof useConversionPreviewQuery>;
    readonly editor: EditorState;
    /** Reads the conversion again after it could not be read. */
    readonly onRetry: () => void;
    /** Opens the editor over the last version of the plan. */
    readonly onReopen: () => void;
    /** A request is on its way: nothing else should be changed. */
    readonly onPendingChange: (isPending: boolean) => void;
    /** An action left the conversion as it is given here. */
    readonly onActed: (detail: ConversionAdminDetail) => void;
}

/** The buttons of the status of a conversion, why they are off, and what the last one gave. */
export function ConversionActions({
    detail,
    isDetailUnread,
    isDetailFetching,
    preview,
    editor,
    onRetry,
    onReopen,
    onPendingChange,
    onActed
}: ConversionActionsProps) {
    const { t, locale } = useTranslations();
    const canConvert = useHasPermission(PermissionEnum.ACCOMMODATION_CONVERT);
    const { mutateAction, recheck, isPending } = useConversionActions({ id: detail.id });
    const [result, setResultNotice] = useState<ActionResult | null>(null);
    const [running, setRunning] = useState<ConversionAction | null>(null);
    const [isChecking, setIsChecking] = useState(false);
    const [asked, setAsked] = useState<Asked | null>(null);
    const noticeRef = useRef<HTMLDivElement>(null);
    const blockId = useId();

    useEffect(() => {
        if (result) noticeRef.current?.focus();
    }, [result]);
    useEffect(() => {
        onPendingChange(isPending);
    }, [isPending, onPendingChange]);

    if (!canConvert) return null;

    const data = readFreshPreview(preview);
    const actions = CONVERSION_ACTIONS[detail.status];
    const isOpen = actions.length > 0;
    const unresolved = result !== null && isUnresolved(result);
    const block = readBlock({
        detail,
        isUnread: unresolved || isDetailUnread,
        isReading: isDetailFetching || preview.isFetching,
        preview: data?.preview,
        previewError: preview.error,
        previewHash: data?.planHash ?? null,
        editor
    });
    const shown = () => readShown({ detail, preview: data ?? null });

    async function act(action: ConversionAction, seen: ShownConversion): Promise<void> {
        setResultNotice(null);
        setRunning(action);
        try {
            const next = await mutateAction({ action, shown: seen });
            if (!next) return;
            setResultNotice(next);
            if (next.detail) onActed(next.detail);
        } catch (error) {
            setResultNotice({ kind: 'unread', action, error, detail: null });
        } finally {
            setRunning(null);
        }
    }

    async function check(): Promise<void> {
        setIsChecking(true);
        const read = await recheck();
        setIsChecking(false);
        if (!read) return onRetry();
        setResultNotice((now) => now && { ...now, detail: read });
        onActed(read);
    }

    const target = detail.listings.find(({ isTarget }) => isTarget)?.name ?? '';

    /** What applying does, with the names the preview gives. */
    function describeApply(): readonly string[] {
        const stays = data?.preview.stays;
        const lost = data?.preview.lost.listings.map(({ name }) => `«${name}»`) ?? [];
        const names = new Intl.ListFormat(locale, { type: 'conjunction' }).format(lost);
        const family = stays ? t(`${ROOT}.families.${stays.family}`) : '';
        const key = lost.length === 0 ? 'convert' : lost.length === 1 ? 'mergeOne' : 'mergeMany';
        return [
            t(`${ROOT}.actions.apply.noUndo`),
            t(`${ROOT}.actions.apply.${key}`, { names, target, family }),
            ...(stays && stays.name !== target
                ? [t(`${ROOT}.actions.apply.renamed`, { name: stays.name })]
                : [])
        ];
    }

    const ask = (action: Asked['action']) =>
        setAsked({
            action,
            shown: shown(),
            text:
                action === 'apply'
                    ? describeApply()
                    : [
                          t(`${ROOT}.actions.cancel.description`),
                          ...(editor !== 'none' && editor !== 'loading' && editor.isUnsaved
                              ? [t(`${ROOT}.actions.cancel.unsaved`)]
                              : [])
                      ]
        });

    const notice = result ? describeActionResult({ result, t }) : null;
    const isOff = isPending || isChecking;
    const needsBlock = actions.some((action) => action !== 'cancel');

    return (
        <div className="space-y-3">
            {notice ? (
                <div
                    ref={noticeRef}
                    tabIndex={-1}
                    role={notice.tone === 'error' ? 'alert' : 'status'}
                    className={
                        notice.tone === 'error'
                            ? 'space-y-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm'
                            : 'space-y-2 rounded-md border bg-muted p-3 text-sm'
                    }
                >
                    {notice.messages.map((message) => (
                        <p key={message}>{message}</p>
                    ))}
                    {unresolved ? (
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isOff}
                            onClick={() => void check()}
                        >
                            {t(`${ROOT}.actions.recheck`)}
                        </Button>
                    ) : null}
                </div>
            ) : null}
            {isOpen && needsBlock && block ? (
                <div
                    id={blockId}
                    className="space-y-1 rounded-md border p-3 text-sm"
                >
                    <p>{t(`${ROOT}.actions.blocked.${block}`)}</p>
                    {block === 'impediments' && data ? (
                        <ul className="list-disc pl-5">
                            {describeFixes({ impediments: data.preview.impediments, t }).map(
                                (fix) => (
                                    <li key={fix}>{fix}</li>
                                )
                            )}
                        </ul>
                    ) : null}
                    {block === 'otherVersion' ? (
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isOff}
                            onClick={onReopen}
                        >
                            {t(`${ROOT}.editor.reload`)}
                        </Button>
                    ) : null}
                    {block === 'unread' && !unresolved ? (
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isOff}
                            onClick={onRetry}
                        >
                            {t(`${ROOT}.actions.recheck`)}
                        </Button>
                    ) : null}
                </div>
            ) : null}
            {isOpen ? (
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                    {actions.map((action) => (
                        <Button
                            key={action}
                            type="button"
                            variant={
                                action === 'cancel'
                                    ? 'outline'
                                    : action === 'apply'
                                      ? 'destructive'
                                      : 'default'
                            }
                            disabled={isOff || (action !== 'cancel' && block !== null)}
                            aria-describedby={action !== 'cancel' && block ? blockId : undefined}
                            onClick={() =>
                                action === 'send' ? void act(action, shown()) : ask(action)
                            }
                        >
                            {t(
                                `${ROOT}.actions.${action}.${running === action ? 'running' : 'label'}`
                            )}
                        </Button>
                    ))}
                </div>
            ) : null}
            <AlertDialog
                open={asked !== null}
                onOpenChange={(open) => {
                    if (!open) setAsked(null);
                }}
            >
                {asked ? (
                    <AlertDialogContent className="max-h-[85vh] overflow-y-auto">
                        <AlertDialogHeader>
                            <AlertDialogTitle>
                                {t(`${ROOT}.actions.${asked.action}.title`)}
                            </AlertDialogTitle>
                            <AlertDialogDescription asChild>
                                <div className="space-y-2 break-words">
                                    {asked.text.map((line) => (
                                        <p key={line}>{line}</p>
                                    ))}
                                </div>
                            </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                            <AlertDialogCancel>{t(`${ROOT}.actions.back`)}</AlertDialogCancel>
                            <AlertDialogAction
                                className={
                                    asked.action === 'apply'
                                        ? 'bg-destructive text-destructive-foreground hover:bg-destructive/90'
                                        : undefined
                                }
                                onClick={() => void act(asked.action, asked.shown)}
                            >
                                {t(`${ROOT}.actions.${asked.action}.confirm`)}
                            </AlertDialogAction>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                ) : null}
            </AlertDialog>
        </div>
    );
}
