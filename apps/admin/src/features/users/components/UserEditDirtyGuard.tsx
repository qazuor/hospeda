import { useEntityFormContext } from '@/components/entity-form/context/EntityFormContext';
import { UnsavedChangesGuard } from '@/components/shared/UnsavedChangesGuard';

/**
 * Unsaved-changes guard of the user edit page. Mounted as a sibling of
 * `EntityEditContent` inside `EntityPageBase`, so it reads the form context.
 */
export function UserEditDirtyGuard() {
    const { hasUnsavedChanges, isSaving } = useEntityFormContext();

    return (
        <UnsavedChangesGuard
            isDirty={hasUnsavedChanges}
            // While a save is in flight the form is still dirty (the provider
            // clears it only after `onSave` resolves), but `onSave` itself
            // navigates away on success (HOS-3028).
            isSaving={() => isSaving}
            entityLabel="este usuario"
        />
    );
}
