import { UnsavedChangesGuard } from '@/components/shared/UnsavedChangesGuard';

/** Keeps navigation safe while allowing a successful save to leave the editor. */
export function ProposalDirtyGuard(props: {
    readonly isDirty: () => boolean;
    readonly isSaving: () => boolean;
}) {
    return <UnsavedChangesGuard {...props} />;
}
