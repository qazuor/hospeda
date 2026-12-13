/**
 * @file business-line-decisions-worker.ts
 * @description Child process of the parallel G-FAC-03 scan (HOS-2808).
 *
 * Holds at most one TypeScript program at a time. For each program it is
 * handed, it reports the program's scan candidates, waits for the parent to
 * say which of them it owns (ownership depends on the programs before it, see
 * `assignScanOwnership`), scans exactly those with the program's own checker,
 * and drops the program before taking the next one.
 *
 * Protocol (over the IPC channel `fork` opens):
 * - parent -> child `{ type: 'program', index, root, config }`
 * - child -> parent `{ type: 'candidates', index, files }`
 * - parent -> child `{ type: 'scan', index, owned }`
 * - child -> parent `{ type: 'result', index, scan }`
 * - parent -> child `{ type: 'exit' }`
 */
import type ts from 'typescript';
import {
    createScanProgram,
    listScanCandidates,
    type ProgramScan,
    scanProgramFiles
} from './business-line-decisions-scan';

/** Message the parent sends to a worker. */
export type ToWorker =
    | {
          readonly type: 'program';
          readonly index: number;
          readonly root: string;
          readonly config: string;
      }
    | { readonly type: 'scan'; readonly index: number; readonly owned: readonly string[] }
    | { readonly type: 'exit' };

/** Message a worker sends to the parent. */
export type FromWorker =
    | { readonly type: 'candidates'; readonly index: number; readonly files: readonly string[] }
    | { readonly type: 'result'; readonly index: number; readonly scan: ProgramScan };

let current: { index: number; root: string; program: ts.Program | undefined } | undefined;

/**
 * Handles one parent message; exported for the worker's own wiring only.
 */
export function handleWorkerMessage(input: {
    readonly message: ToWorker;
    readonly send: (message: FromWorker) => void;
}): { readonly done: boolean } {
    const { message, send } = input;
    if (message.type === 'exit') return { done: true };
    if (message.type === 'program') {
        const { program } = createScanProgram({ root: message.root, config: message.config });
        current = { index: message.index, root: message.root, program };
        const { files } = listScanCandidates({ root: message.root, program });
        send({ type: 'candidates', index: message.index, files });
        return { done: false };
    }
    if (!current || current.index !== message.index)
        throw new Error(`G-FAC-03 worker got scan ${message.index} without its program`);
    const scan = scanProgramFiles({
        root: current.root,
        program: current.program,
        files: new Set(message.owned)
    });
    current = undefined;
    send({ type: 'result', index: message.index, scan });
    return { done: false };
}

if (process.send) {
    process.on('message', (message: ToWorker) => {
        const { done } = handleWorkerMessage({
            message,
            send: (reply) => process.send?.(reply)
        });
        if (done) process.disconnect?.();
    });
}
