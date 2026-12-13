import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** What the fake worker answers to a `scan` request. */
let scanReply: (index: number) => unknown = () => undefined;

vi.mock('node:child_process', async (importOriginal) => {
    const actual = await importOriginal<typeof import('node:child_process')>();
    return {
        ...actual,
        fork: () => {
            const child = new EventEmitter() as EventEmitter & {
                connected: boolean;
                send: (message: { type: string; index: number }) => boolean;
                kill: () => boolean;
            };
            child.connected = true;
            child.kill = () => {
                child.connected = false;
                return true;
            };
            child.send = (message) => {
                queueMicrotask(() => {
                    if (message.type === 'program')
                        child.emit('message', {
                            type: 'candidates',
                            index: message.index,
                            files: []
                        });
                    else if (message.type === 'scan')
                        child.emit('message', {
                            type: 'result',
                            index: message.index,
                            ...(scanReply(message.index) as object)
                        });
                    else if (message.type === 'exit') child.emit('exit', 0, null);
                });
                return true;
            };
            return child;
        }
    };
});

const { scanBusinessLineDecisionsInParallel } = await import('../business-line-decisions-parallel');

const roots: string[] = [];
afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture(): string {
    const root = mkdtempSync(path.join(tmpdir(), 'g-fac-03-proto-'));
    roots.push(root);
    mkdirSync(path.join(root, 'apps/web/src'), { recursive: true });
    writeFileSync(
        path.join(root, 'apps/web/tsconfig.json'),
        JSON.stringify({ include: ['src/**/*.ts'] })
    );
    writeFileSync(
        path.join(root, 'apps/web/src/example.ts'),
        "import type { BusinessLine } from '@repo/schemas';\nexport type X = BusinessLine;\n"
    );
    return root;
}

describe('parallel G-FAC-03 scan rejects a broken worker protocol (HOS-2808)', () => {
    it('fails when a worker reports a result without a scan, instead of counting it as empty', async () => {
        // Arrange
        scanReply = () => ({});
        // Act + Assert
        await expect(
            scanBusinessLineDecisionsInParallel({ root: fixture(), workers: 1 })
        ).rejects.toThrow(/malformed result/);
    });

    it('fails when a scan lacks one of its arrays', async () => {
        // Arrange
        scanReply = () => ({ scan: { decisions: [], readers: [] } });
        // Act + Assert
        await expect(
            scanBusinessLineDecisionsInParallel({ root: fixture(), workers: 1 })
        ).rejects.toThrow(/malformed result/);
    });

    it('resolves when every result is well formed', async () => {
        // Arrange
        scanReply = () => ({ scan: { decisions: [], readers: [], imports: [] } });
        // Act
        const result = await scanBusinessLineDecisionsInParallel({ root: fixture(), workers: 1 });
        // Assert
        expect(result).toBeDefined();
    });
});
