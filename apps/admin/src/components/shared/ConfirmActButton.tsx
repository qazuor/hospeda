import type { EntityRef } from '@repo/schemas';
import type { ReactNode } from 'react';
import { EntityRefText } from '@/components/entity-ref/EntityRef';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogTrigger
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';

/** Props for {@link ConfirmActButton}. */
export interface ConfirmActButtonProps {
    /** Text of the button that asks. */
    readonly label: ReactNode;
    readonly title: string;
    readonly description: string;
    /** Whom the act falls on, always shown in the question. */
    readonly subject: EntityRef;
    readonly confirmLabel: string;
    readonly cancelLabel: string;
    readonly isPending: boolean;
    readonly onConfirm: () => void;
    readonly className?: string;
    /** The button takes it as it is; the one that acts adds `-act`. */
    readonly testId: string;
}

/** A destructive button that names whom it acts on and asks before acting. */
export function ConfirmActButton({
    label,
    title,
    description,
    subject,
    confirmLabel,
    cancelLabel,
    isPending,
    onConfirm,
    className,
    testId
}: ConfirmActButtonProps) {
    return (
        <AlertDialog>
            <AlertDialogTrigger asChild>
                <Button
                    className={className}
                    type="button"
                    variant="destructive"
                    disabled={isPending}
                    data-testid={testId}
                >
                    {label}
                </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>{title}</AlertDialogTitle>
                    <AlertDialogDescription>
                        <span className="block pb-2 text-foreground">
                            <EntityRefText entity={subject} />
                        </span>
                        {description}
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel>{cancelLabel}</AlertDialogCancel>
                    <AlertDialogAction
                        className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                        disabled={isPending}
                        onClick={onConfirm}
                        data-testid={`${testId}-act`}
                    >
                        {confirmLabel}
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
