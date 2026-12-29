import { readdirSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { expect, it } from 'vitest';

const pending = new Set([
    'features/location-duplicates/LocationDuplicatesPage.tsx',
    'components/entity-form/fields/ImageField.tsx',
    'components/entity-form/fields/ImageSearchModal.tsx',
    'components/entity-form/fields/SortableGalleryItem.tsx',
    'features/host-trade-categories/components/HostTradeCategoryGroupDialog.tsx',
    'features/location-exception-requests/components/LocationExceptionReasonDialog.tsx',
    'features/moderation-queue/components/RejectReasonDialog.tsx',
    'routes/_authed/comunicacion/correos/-components/DirectEmailTestSendDialog.tsx',
    'routes/_authed/comunicacion/newsletter/campanas/-components/SendConfirmDialog.tsx',
    'routes/_authed/comunicacion/newsletter/campanas/-components/TestSendDialog.tsx',
    'routes/_authed/comunicacion/newsletter/recurrentes/-components/ScheduleControls.tsx',
    'routes/_authed/platform/host-trades/usages/-components/SuspendDeclarationDialog.tsx'
]);

const writableDialog =
    /<(?:Dialog|Sheet)\b[\s\S]*?<(?:Input|Textarea|Select|Checkbox|Switch|RadioGroup|input|textarea|select|form|form\.Field)\b/;

/** Each dialog of the file, on its own: a guarded one must not vouch for its neighbour. */
const dialogBlock = /<(Dialog|Sheet)\b[\s\S]*?<\/\1>/g;

/** Closes from a click without going through `handleOpenChange`. */
const directClose =
    /onClick\s*=\s*\{[^\n]*(?:onOpenChange|setOpen|changeOpen)\(false\)|onClick\s*=\s*\{(?:[^\n]*onClose\(|onClose\})/;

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
            [...source.matchAll(dialogBlock)].some(
                ([block]) =>
                    writableDialog.test(block) && !block.includes('onOpenChange={handleOpenChange}')
            ) ||
            directClose.test(source)
        ) {
            violations.push(path);
        }
    }
    expect(violations).toEqual([]);
});
