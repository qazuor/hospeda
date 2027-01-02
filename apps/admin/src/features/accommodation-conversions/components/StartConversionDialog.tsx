import {
    ACCOMMODATION_CONVERSION_TARGET_FAMILIES,
    type AccommodationConversionTargetFamily
} from '@repo/schemas';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { FieldRow } from '@/features/accommodations/components/units/FieldRow';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import type { ListingOption } from '../hooks/useConversionListings';
import { useStartConversion } from '../hooks/useConversions';
import { describeConversionError } from '../utils/conversion-errors';
import { ListingPicker } from './ListingPicker';
import { SELECT_CLASS } from './plan-block';

const ROOT = 'admin-pages.accommodationConversions';
/** With the one that stays they are 50, the most the API takes. */
const MAX_ORIGINS = 49;

/**
 * Starts a conversion: the listing that stays, the ones of the same owner that join it and the
 * category. It only opens the procedure: nothing changes in the listings.
 */
export function StartConversionDialog({
    onClose,
    onStarted
}: {
    readonly onClose: () => void;
    readonly onStarted: (id: string) => void;
}) {
    const { t } = useTranslations();
    const { addToast } = useToast();
    const start = useStartConversion();
    const [target, setTarget] = useState<ListingOption | null>(null);
    const [origins, setOrigins] = useState<readonly ListingOption[]>([]);
    const [family, setFamily] = useState<AccommodationConversionTargetFamily>('COMPLEX');
    const [failure, setFailure] = useState<string | null>(null);
    const isSending = useRef(false);
    const changeTarget = useRef<HTMLButtonElement>(null);
    const targetId = target?.id;
    const ownFamily =
        target?.family === 'COMPLEX' || target?.family === 'HOTEL' ? target.family : null;

    useEffect(() => {
        // The button that was pressed went away with the search.
        if (targetId) changeTarget.current?.focus();
    }, [targetId]);

    async function confirm(): Promise<void> {
        if (!target || isSending.current) return;
        // To a complex or hotel something has to be added.
        if (ownFamily && origins.length === 0) return setFailure(t(`${ROOT}.start.needsOrigin`));
        isSending.current = true;
        setFailure(null);
        try {
            const conversion = await start.mutateAsync({
                targetId: target.id,
                sourceIds: origins.map(({ id }) => id),
                targetFamily: ownFamily ?? family
            });
            addToast({
                message: t(
                    `${ROOT}.start.${conversion.alreadyExisted ? 'alreadyOpen' : 'started'}`
                ),
                variant: conversion.alreadyExisted ? 'info' : 'success'
            });
            onClose();
            onStarted(conversion.id);
        } catch (error) {
            setFailure(describeConversionError({ error, t }));
        } finally {
            isSending.current = false;
        }
    }

    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open: true,
        isDirty: () => target !== null && !start.isPending,
        onOpenChange: (open) => {
            if (!open && !start.isPending) onClose();
        }
    });

    return (
        <Dialog
            open
            onOpenChange={handleOpenChange}
        >
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
                <DialogHeader>
                    <DialogTitle>{t(`${ROOT}.start.title`)}</DialogTitle>
                    <DialogDescription>{t(`${ROOT}.start.description`)}</DialogDescription>
                </DialogHeader>
                {target === null ? (
                    <ListingPicker
                        key="target"
                        label={t(`${ROOT}.start.target`)}
                        isDisabled={start.isPending}
                        renderAction={(listing) => (
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                aria-label={t(`${ROOT}.start.chooseListing`, {
                                    name: listing.name
                                })}
                                onClick={() => {
                                    setTarget(listing);
                                    setOrigins([]);
                                    setFailure(null);
                                }}
                            >
                                {t(`${ROOT}.start.choose`)}
                            </Button>
                        )}
                    />
                ) : (
                    <div className="space-y-4">
                        <div className="flex items-center justify-between gap-2 text-sm">
                            <p>{t(`${ROOT}.start.chosenTarget`, { name: target.name })}</p>
                            <Button
                                ref={changeTarget}
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={start.isPending}
                                onClick={() => setTarget(null)}
                            >
                                {t(`${ROOT}.start.changeTarget`)}
                            </Button>
                        </div>
                        {ownFamily ? (
                            <p className="text-sm">
                                {t(`${ROOT}.start.keepsFamily`, {
                                    family: t(`${ROOT}.families.${ownFamily}`)
                                })}
                            </p>
                        ) : (
                            <FieldRow
                                id="conversion-start-family"
                                label={t(`${ROOT}.category.family`)}
                            >
                                {(control) => (
                                    <select
                                        {...control}
                                        className={SELECT_CLASS}
                                        disabled={start.isPending}
                                        value={family}
                                        onChange={(event) =>
                                            setFamily(
                                                event.target.value === 'HOTEL' ? 'HOTEL' : 'COMPLEX'
                                            )
                                        }
                                    >
                                        {ACCOMMODATION_CONVERSION_TARGET_FAMILIES.map((value) => (
                                            <option
                                                key={value}
                                                value={value}
                                            >
                                                {t(`${ROOT}.families.${value}`)}
                                            </option>
                                        ))}
                                    </select>
                                )}
                            </FieldRow>
                        )}
                        {origins.length > 0 ? (
                            <ul
                                aria-label={t(`${ROOT}.start.chosenOrigins`)}
                                className="space-y-1"
                            >
                                {origins.map((origin) => (
                                    <li
                                        key={origin.id}
                                        className="flex items-center justify-between gap-2 text-sm"
                                    >
                                        {origin.name}
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="ghost"
                                            aria-label={t(`${ROOT}.start.removeListing`, {
                                                name: origin.name
                                            })}
                                            disabled={start.isPending}
                                            onClick={() =>
                                                setOrigins((now) =>
                                                    now.filter(({ id }) => id !== origin.id)
                                                )
                                            }
                                        >
                                            {t(`${ROOT}.start.remove`)}
                                        </Button>
                                    </li>
                                ))}
                            </ul>
                        ) : null}
                        <ListingPicker
                            key={target.id}
                            label={t(`${ROOT}.start.${ownFamily ? 'origins' : 'optionalOrigins'}`)}
                            ownerId={target.ownerId}
                            isSingle
                            hiddenIds={[target.id, ...origins.map(({ id }) => id)]}
                            isDisabled={start.isPending}
                            renderAction={(listing) => (
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    aria-label={t(`${ROOT}.start.addListing`, {
                                        name: listing.name
                                    })}
                                    disabled={start.isPending || origins.length >= MAX_ORIGINS}
                                    onClick={() => setOrigins((now) => [...now, listing])}
                                >
                                    {t(`${ROOT}.start.add`)}
                                </Button>
                            )}
                        />
                    </div>
                )}
                {failure ? (
                    <p
                        role="alert"
                        className="text-destructive text-sm"
                    >
                        {failure}
                    </p>
                ) : null}
                <DialogFooter>
                    <Button
                        type="button"
                        variant="outline"
                        disabled={start.isPending}
                        onClick={() => handleOpenChange(false)}
                    >
                        {t(`${ROOT}.start.cancel`)}
                    </Button>
                    <Button
                        type="button"
                        disabled={target === null || start.isPending}
                        onClick={() => void confirm()}
                    >
                        {t(`${ROOT}.start.${start.isPending ? 'starting' : 'confirm'}`)}
                    </Button>
                </DialogFooter>
                {confirmDialog}
            </DialogContent>
        </Dialog>
    );
}
