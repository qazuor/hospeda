import { type NewsletterSchedule, SkipUntilNewsletterScheduleRequestSchema } from '@repo/schemas';
import { useNavigate } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
    useDuplicateSchedule,
    useScheduleControl
} from '@/hooks/newsletter/use-newsletter-schedules';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import {
    boundaryInput,
    boundaryValue,
    scheduleErrorMessage,
    scheduleKey,
    slotLabel
} from './schedule-ui';

/** State-aware lifecycle operations for schedule managers. */
export function ScheduleControls({
    schedule,
    canDuplicate
}: Readonly<{ schedule: NewsletterSchedule; canDuplicate: boolean }>) {
    const { t, locale } = useTranslations();
    const boundaryId = useId();
    const navigate = useNavigate();
    const { addToast } = useToast();
    const control = useScheduleControl({ scheduleId: schedule.id });
    const duplicate = useDuplicateSchedule({ scheduleId: schedule.id });
    const [dialog, setDialog] = useState<'skipUntil' | 'end'>();
    const [until, setUntil] = useState('');
    const [initialUntil, setInitialUntil] = useState('');
    const [invalid, setInvalid] = useState(false);
    const pending = control.isPending || duplicate.isPending;
    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open: dialog !== undefined,
        isDirty: () => !pending && dialog === 'skipUntil' && until !== initialUntil,
        onOpenChange: (open) => {
            if (!open && !pending) setDialog(undefined);
        }
    });
    const apply = async (input: Parameters<typeof control.mutateAsync>[0]) => {
        try {
            await control.mutateAsync(input);
            setDialog(undefined);
            addToast({ variant: 'success', message: t(`${scheduleKey}.saved`) });
        } catch (error) {
            addToast({ variant: 'error', message: scheduleErrorMessage({ error, t }) });
        }
    };
    const copy = async () => {
        if (!canDuplicate) return;
        try {
            const result = await duplicate.mutateAsync(undefined);
            setDialog(undefined);
            addToast({ variant: 'success', message: t(`${scheduleKey}.duplicated`) });
            await navigate({
                to: '/comunicacion/newsletter/recurrentes/$scheduleId',
                params: { scheduleId: result.schedule.id }
            });
        } catch (error) {
            addToast({ variant: 'error', message: scheduleErrorMessage({ error, t }) });
        }
    };
    const saveUntil = ({ clear }: Readonly<{ clear: boolean }>) => {
        const parsed = SkipUntilNewsletterScheduleRequestSchema.safeParse({
            until: clear ? null : boundaryValue({ value: until })
        });
        setInvalid(!parsed.success);
        if (parsed.success) void apply({ action: 'skip-until', until: parsed.data.until });
    };
    return (
        <div className="space-y-2">
            <div className="flex flex-wrap gap-2">
                {schedule.state !== 'ended' && (
                    <>
                        {schedule.state === 'active' ? (
                            <Button
                                disabled={pending}
                                onClick={() => void apply({ action: 'pause' })}
                            >
                                {t(`${scheduleKey}.pause`)}
                            </Button>
                        ) : (
                            <Button
                                disabled={pending}
                                onClick={() =>
                                    void apply({
                                        action: schedule.activatedAt ? 'resume' : 'activate'
                                    })
                                }
                            >
                                {t(
                                    `${scheduleKey}.${schedule.activatedAt ? 'resume' : 'activate'}`
                                )}
                            </Button>
                        )}
                        <Button
                            variant="outline"
                            disabled={pending || schedule.skipNextRun}
                            onClick={() => void apply({ action: 'skip-next' })}
                        >
                            {t(`${scheduleKey}.skipNext`)}
                        </Button>
                        <Button
                            variant="outline"
                            disabled={pending}
                            onClick={() => {
                                const current = boundaryInput({ instant: schedule.skipUntil });
                                setUntil(current);
                                setInitialUntil(current);
                                setInvalid(false);
                                setDialog('skipUntil');
                            }}
                        >
                            {t(`${scheduleKey}.skipUntil`)}
                        </Button>
                        <Button
                            variant="destructive"
                            disabled={pending}
                            onClick={() => setDialog('end')}
                        >
                            {t(`${scheduleKey}.end`)}
                        </Button>
                    </>
                )}
                {canDuplicate && (
                    <Button
                        variant="outline"
                        disabled={pending}
                        onClick={() => void copy()}
                    >
                        {t(`${scheduleKey}.duplicate`)}
                    </Button>
                )}
            </div>
            {schedule.state !== 'ended' && schedule.skipNextRun && (
                <p className="text-sm">{t(`${scheduleKey}.skipNextNotice`)}</p>
            )}
            {schedule.state !== 'ended' && schedule.skipUntil && (
                <p className="text-sm">
                    {t(`${scheduleKey}.skipUntilNotice`, {
                        date: slotLabel({ instant: schedule.skipUntil, locale })
                    })}
                </p>
            )}
            <Dialog
                open={dialog !== undefined}
                onOpenChange={handleOpenChange}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>
                            {t(`${scheduleKey}.${dialog === 'end' ? 'end' : 'skipUntil'}`)}
                        </DialogTitle>
                        <DialogDescription>
                            {t(
                                `${scheduleKey}.${dialog === 'end' ? 'endDescription' : 'skipDescription'}`
                            )}
                            <span className="mt-2 block font-medium">{schedule.name}</span>
                        </DialogDescription>
                    </DialogHeader>
                    {dialog === 'skipUntil' && (
                        <label
                            htmlFor={boundaryId}
                            className="grid gap-2 text-sm"
                        >
                            {t(`${scheduleKey}.boundary`)}
                            <Input
                                id={boundaryId}
                                type="datetime-local"
                                value={until}
                                disabled={pending}
                                onChange={(e) => setUntil(e.target.value)}
                            />
                        </label>
                    )}
                    {invalid && dialog === 'skipUntil' && (
                        <p role="alert">{t(`${scheduleKey}.invalid`)}</p>
                    )}
                    <DialogFooter>
                        <Button
                            variant="outline"
                            disabled={pending}
                            onClick={() => handleOpenChange(false)}
                        >
                            {t(`${scheduleKey}.cancel`)}
                        </Button>
                        {dialog === 'end' && canDuplicate && (
                            <Button
                                variant="outline"
                                disabled={pending}
                                onClick={() => void copy()}
                            >
                                {t(`${scheduleKey}.duplicate`)}
                            </Button>
                        )}
                        {dialog === 'end' ? (
                            <Button
                                variant="destructive"
                                disabled={pending}
                                onClick={() => void apply({ action: 'end' })}
                            >
                                {t(`${scheduleKey}.confirmEnd`)}
                            </Button>
                        ) : (
                            <>
                                <Button
                                    variant="outline"
                                    disabled={pending || !schedule.skipUntil}
                                    onClick={() => saveUntil({ clear: true })}
                                >
                                    {t(`${scheduleKey}.clear`)}
                                </Button>
                                <Button
                                    disabled={pending || !until}
                                    onClick={() => saveUntil({ clear: false })}
                                >
                                    {t(`${scheduleKey}.save`)}
                                </Button>
                            </>
                        )}
                    </DialogFooter>
                </DialogContent>
                {confirmDialog}
            </Dialog>
        </div>
    );
}
