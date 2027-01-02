import { readdirSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { expect, it } from 'vitest';

/** Dialogs that keep no draft of their own, each with its reason. */
const EXCEPTIONS: ReadonlyMap<string, string> = new Map([
    ['components/entity-form/fields/ImageSearchModal.tsx', 'only searches: nothing is written'],
    [
        'components/entity-form/fields/ImageField.tsx',
        'the dialog is a preview; its fields belong to the page and its own guard'
    ],
    [
        'components/entity-form/fields/SortableGalleryItem.tsx',
        'the dialog is a preview; its fields belong to the page and its own guard'
    ]
]);

const writableDialog =
    /<(?:Dialog|Sheet)\b[\s\S]*?<(?:Input|Textarea|Select|Checkbox|Switch|RadioGroup|input|textarea|select|form|form\.Field)\b/;

/** Each dialog of the file, on its own: a guarded one must not vouch for its neighbour. */
const dialogBlock = /<(Dialog|Sheet)\b[\s\S]*?<\/\1>/g;

/** Closes from a click without going through `handleOpenChange`. */
const directClose =
    /onClick\s*=\s*\{[^\n]*(?:(?:onOpenChange|setOpen|changeOpen)\(false\)|setDialog\(undefined\))|onClick\s*=\s*\{(?:[^\n]*(?:onClose|close)\(|(?:onClose|close)\})/;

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
        if (!writableDialog.test(source) || EXCEPTIONS.has(path)) continue;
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

it('keeps a dialog that saves through useAppForm open while the save is in flight', () => {
    // A refusal shows inside the dialog and its mutation is silent: closed, it is shown nowhere.
    const violations = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((path) => {
        if (!path.endsWith('.tsx') || path.includes('__tests__')) return false;
        const source = readFileSync(`src/${path}`, 'utf8');
        return (
            /\buseAppForm\s*[(<]/.test(source) &&
            /\buseDirtyDialog\s*\(/.test(source) &&
            !/\bisPending:/.test(source)
        );
    });
    expect(violations).toEqual([]);
});

it('keeps no exception for a dialog that no longer needs one', () => {
    const stale = [...EXCEPTIONS.keys()].filter(
        (path) => !writableDialog.test(readFileSync(`src/${path}`, 'utf8'))
    );
    expect(stale).toEqual([]);
});
