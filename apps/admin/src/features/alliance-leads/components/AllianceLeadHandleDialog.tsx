import type { AllianceLead } from '@repo/schemas';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import { useMarkAllianceLeadHandledMutation } from '../hooks/useAllianceLeads';
import { resolveApprovalToast } from '../provisioning-toast';
import { LeadCategoriesBlock } from './LeadCategoriesBlock';

/**
 * "Handle" button of a lead row and its dialog to approve or reject the lead.
 * Uses HTML radio buttons (no RadioGroup dependency) + a Textarea for the note.
 */
export function AllianceLeadHandleDialog({ lead }: { readonly lead: AllianceLead }) {
    const { t } = useTranslations();
    const { addToast } = useToast();
    const mutation = useMarkAllianceLeadHandledMutation();

    const isHandled = lead.status === 'approved' || lead.status === 'rejected';

    const [open, setOpen] = useState(false);
    const [decision, setDecision] = useState<'approved' | 'rejected'>('approved');
    const [adminNote, setAdminNote] = useState('');

    const changeOpen = (next: boolean) => {
        if (!next) {
            setDecision('approved');
            setAdminNote('');
        }
        setOpen(next);
    };

    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open,
        isDirty: () => decision !== 'approved' || adminNote !== '',
        onOpenChange: changeOpen
    });

    const handleSubmit = async () => {
        const result = await mutation.mutateAsync({
            id: lead.id,
            status: decision,
            adminNote: adminNote.trim() || undefined
        });

        const isApproved = result.status === 'approved';
        if (isApproved) {
            // A skipped provisioning warns; success and every other kind keep
            // the green approval toast (HOS-2339).
            const toast = resolveApprovalToast({ provisioning: result.provisioning });
            addToast({
                variant: toast.variant,
                message: t(toast.messageKey as Parameters<typeof t>[0])
            });
        } else {
            addToast({
                variant: 'default',
                message: t('admin-entities.allianceLeads.handle.successRejected')
            });
        }

        changeOpen(false);
    };

    return (
        <Dialog
            open={open}
            onOpenChange={handleOpenChange}
        >
            <DialogTrigger asChild>
                <Button
                    size="sm"
                    variant={isHandled ? 'outline' : 'default'}
                >
                    {t('admin-entities.allianceLeads.actions.handle')}
                </Button>
            </DialogTrigger>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{t('admin-entities.allianceLeads.handle.title')}</DialogTitle>
                    <DialogDescription>
                        {lead.contactName} — {lead.email}
                    </DialogDescription>
                </DialogHeader>

                <div className="space-y-4 py-2">
                    {/* Applicant details — phone + full free-text message (AC-4) */}
                    <div className="space-y-2 rounded-md border bg-muted/30 p-3">
                        {lead.phone && (
                            <p className="text-sm">
                                <span className="font-medium">
                                    {t('admin-entities.allianceLeads.handle.phoneLabel')}:
                                </span>{' '}
                                {lead.phone}
                            </p>
                        )}
                        <div className="space-y-1">
                            <p className="font-medium text-sm">
                                {t('admin-entities.allianceLeads.handle.detailsLabel')}
                            </p>
                            <p className="whitespace-pre-line text-muted-foreground text-sm">
                                {lead.message}
                            </p>
                        </div>
                    </div>

                    {/* Categories the applicant chose (service_provider only) */}
                    <LeadCategoriesBlock lead={lead} />

                    {/* Decision radio */}
                    <fieldset className="space-y-2">
                        <legend className="font-medium text-sm">
                            {t('admin-entities.allianceLeads.handle.decisionLabel')}
                        </legend>
                        <div className="flex gap-6">
                            <label className="flex cursor-pointer items-center gap-2">
                                <input
                                    type="radio"
                                    name="decision"
                                    value="approved"
                                    checked={decision === 'approved'}
                                    onChange={() => setDecision('approved')}
                                    className="accent-primary"
                                />
                                <span className="text-sm">
                                    {t('admin-entities.allianceLeads.handle.approve')}
                                </span>
                            </label>
                            <label className="flex cursor-pointer items-center gap-2">
                                <input
                                    type="radio"
                                    name="decision"
                                    value="rejected"
                                    checked={decision === 'rejected'}
                                    onChange={() => setDecision('rejected')}
                                    className="accent-primary"
                                />
                                <span className="text-sm">
                                    {t('admin-entities.allianceLeads.handle.reject')}
                                </span>
                            </label>
                        </div>
                    </fieldset>

                    {/* Admin note */}
                    <div className="space-y-1">
                        <Label htmlFor="admin-note">
                            {t('admin-entities.allianceLeads.handle.noteLabel')}
                        </Label>
                        <Textarea
                            id="admin-note"
                            value={adminNote}
                            onChange={(e) => setAdminNote(e.target.value)}
                            placeholder={t('admin-entities.allianceLeads.handle.notePlaceholder')}
                            rows={3}
                            maxLength={1000}
                        />
                    </div>
                </div>

                <DialogFooter>
                    <Button
                        variant="outline"
                        onClick={() => handleOpenChange(false)}
                        disabled={mutation.isPending}
                    >
                        {t('admin-entities.actions.cancel')}
                    </Button>
                    <Button
                        onClick={handleSubmit}
                        disabled={mutation.isPending}
                    >
                        {mutation.isPending
                            ? t('admin-entities.allianceLeads.handle.submitting')
                            : t('admin-entities.allianceLeads.handle.submit')}
                    </Button>
                </DialogFooter>
            </DialogContent>
            {confirmDialog}
        </Dialog>
    );
}
