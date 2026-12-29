import { readdirSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { expect, it } from 'vitest';

const pending = new Set([
    'features/location-duplicates/LocationDuplicatesPage.tsx',
    'components/entity-form/fields/ImageField.tsx',
    'components/entity-form/fields/ImageSearchModal.tsx',
    'components/entity-form/fields/SortableGalleryItem.tsx',
    'features/accommodations/components/GalleryPhotoTextDialog.tsx',
    'features/alliance-leads/components/AllianceLeadInbox.tsx',
    'features/billing-referrals/components/ReferralStuckRewardDialog.tsx',
    'features/billing-referrals/components/ReferralVoidDialog.tsx',
    'features/content/components/TranslationOverrideModal.tsx',
    'features/host-trade-categories/components/HostTradeCategoryGroupDialog.tsx',
    'features/integrations/components/RotateCredentialDialog.tsx',
    'features/location-exception-requests/components/LocationExceptionReasonDialog.tsx',
    'features/moderation-queue/components/RejectReasonDialog.tsx',
    'features/public-stats/components/AccessLinksPage.tsx',
    'features/qr-codes/components/QrCodeTagManagerDialog.tsx',
    'features/users/components/CreateHostAccountAction.tsx',
    'features/users/components/GrantTrialDaysDialog.tsx',
    'features/whatsapp-link-reviews/components/LinkReviewReasonDialog.tsx',
    'routes/_authed/ia/credenciales.tsx',
    'routes/_authed/comunicacion/correos/-components/DirectEmailTestSendDialog.tsx',
    'routes/_authed/comunicacion/newsletter/campanas/-components/SendConfirmDialog.tsx',
    'routes/_authed/comunicacion/newsletter/campanas/-components/TestSendDialog.tsx',
    'routes/_authed/comunicacion/newsletter/recurrentes/-components/ScheduleControls.tsx',
    'routes/_authed/platform/host-trades/usages/-components/SuspendDeclarationDialog.tsx'
]);

const writableDialog =
    /<(?:Dialog|Sheet)\b[\s\S]*?<(?:Input|Textarea|Select|Checkbox|Switch|RadioGroup|input|textarea|select|form|form\.Field)\b/;

it('guards the close paths of dialogs with editable fields', () => {
    const violations: string[] = [];
    for (const entry of readdirSync('src', { recursive: true, withFileTypes: true })) {
        if (
            !entry.isFile() ||
            !entry.name.endsWith('.tsx') ||
            entry.parentPath.includes('__tests__')
        )
            continue;
        const path = relative('src', `${entry.parentPath}/${entry.name}`);
        const source = readFileSync(`src/${path}`, 'utf8');
        if (!writableDialog.test(source) || pending.has(path)) continue;
        if (
            !/useDirtyDialog\s*\(/.test(source) ||
            !source.includes('onOpenChange={handleOpenChange}') ||
            /onClick\s*=\s*\{[^\n]*(?:onOpenChange|setOpen)\(false\)|onClick\s*=\s*\{[^\n]*onClose\(/.test(
                source
            )
        ) {
            violations.push(path);
        }
    }
    expect(violations).toEqual([]);
});
