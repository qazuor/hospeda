/**
 * @file business-line-decisions-parallel.ts
 * @description Runs the G-FAC-03 scan over several child processes (HOS-2808).
 *
 * The sequential scan builds one TypeScript program per schema-importing
 * project and walks them one after another; on CI that was 60-95 s of one
 * core while the others idled. Here each program is built and walked in a
 * worker process, a few at a time.
 *
 * The result is the sequential one, not an approximation of it:
 * - every program is built from the same tsconfig with the same root names;
 * - a file is scanned by the first program (config order) that contains it,
 *   exactly as the sequential `visited` set decided, because a worker scans
 *   nothing until the parent has every earlier program's candidate list and
 *   hands it the files that are its own (`assignScanOwnership`);
 * - each program walks its own files in its own file order with its own
 *   checker, and the per-program results are joined in config order
 *   (`mergeProgramScans`).
 *
 * A worker holds one program at a time, so memory is bounded by `workers`
 * programs instead of one.
 */
import { fork } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    assignScanOwnership,
    discoverScanConfigs,
    mergeProgramScans,
    type ProgramScan,
    type ScanResult
} from './business-line-decisions-scan';
import type { FromWorker, ToWorker } from './business-line-decisions-worker';

/**
 * Upper bound on concurrent programs. Each of the largest ones (admin, api,
 * web) peaks around 3 GB of heap; three of them fit the 16 GB CI runner.
 */
export const MAX_SCAN_WORKERS = 3;

const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url));
const WORKER_PATH = join(SCRIPTS_DIR, 'business-line-decisions-worker.ts');

/**
 * Scans like `scanBusinessLineDecisions`, spreading programs over workers.
 *
 * @param input.root - Repository (or fixture) root to scan
 * @param input.workers - Concurrent worker processes; defaults to
 *   `min(MAX_SCAN_WORKERS, availableParallelism())`
 * @returns The same {@link ScanResult} the sequential scan returns
 */
export async function scanBusinessLineDecisionsInParallel(input: {
    readonly root: string;
    readonly workers?: number;
}): Promise<ScanResult> {
    const { root } = input;
    const { configs } = discoverScanConfigs({ root });
    const workerCount = Math.max(
        1,
        Math.min(input.workers ?? MAX_SCAN_WORKERS, availableParallelism(), configs.length)
    );
    if (configs.length === 0) return mergeProgramScans({ scans: [], scannedFiles: 0 });

    const candidates: (readonly string[] | undefined)[] = configs.map(() => undefined);
    const scans: (ProgramScan | undefined)[] = configs.map(() => undefined);
    const ownerOf = new Map<number, ReturnType<typeof fork>>();
    const sentScan = new Set<number>();
    let nextProgram = 0;
    let finished = 0;

    return await new Promise<ScanResult>((resolvePromise, rejectPromise) => {
        const children: ReturnType<typeof fork>[] = [];
        const retired = new Set<ReturnType<typeof fork>>();
        let settled = false;
        const fail = (error: Error) => {
            if (settled) return;
            settled = true;
            for (const child of children) child.kill();
            rejectPromise(error);
        };
        const send = (child: ReturnType<typeof fork>, message: ToWorker) => child.send(message);
        const assignNext = (child: ReturnType<typeof fork>) => {
            if (nextProgram >= configs.length) {
                retired.add(child);
                send(child, { type: 'exit' });
                return;
            }
            const index = nextProgram++;
            ownerOf.set(index, child);
            send(child, { type: 'program', index, root, config: configs[index] ?? '' });
        };
        // Ownership of program i needs the candidates of every program before
        // it; release each program's scan as soon as that prefix is complete.
        const releaseScans = () => {
            const known: (readonly string[])[] = [];
            for (const [index, files] of candidates.entries()) {
                if (!files) break;
                known.push(files);
                if (sentScan.has(index)) continue;
                const { owned } = assignScanOwnership({ candidates: known });
                const child = ownerOf.get(index);
                if (!child) continue;
                sentScan.add(index);
                send(child, { type: 'scan', index, owned: owned[index] ?? [] });
            }
        };
        const onMessage = (child: ReturnType<typeof fork>, message: FromWorker) => {
            if (message.type === 'candidates') {
                candidates[message.index] = message.files;
                releaseScans();
                return;
            }
            if (
                !message.scan ||
                !Array.isArray(message.scan.decisions) ||
                !Array.isArray(message.scan.readers) ||
                !Array.isArray(message.scan.imports) ||
                scans[message.index] !== undefined
            ) {
                fail(
                    new Error(
                        `G-FAC-03 scan worker sent a malformed result for program ${message.index}`
                    )
                );
                return;
            }
            scans[message.index] = message.scan;
            finished++;
            if (finished === configs.length) {
                const missing = scans.findIndex((scan) => scan === undefined);
                if (missing !== -1 || scans.length !== configs.length) {
                    fail(
                        new Error(`G-FAC-03 scan finished without a result for program ${missing}`)
                    );
                    return;
                }
                const complete = candidates.map((files) => files ?? []);
                const { owned } = assignScanOwnership({ candidates: complete });
                const scannedFiles = owned.reduce((sum, files) => sum + files.length, 0);
                settled = true;
                for (const other of children)
                    if (other.connected && !retired.has(other)) send(other, { type: 'exit' });
                resolvePromise(
                    mergeProgramScans({
                        scans: scans as ProgramScan[],
                        scannedFiles
                    })
                );
                return;
            }
            assignNext(child);
        };

        for (let slot = 0; slot < workerCount; slot++) {
            const child = fork(WORKER_PATH, [], {
                cwd: dirname(SCRIPTS_DIR),
                execArgv: ['--import', 'tsx'],
                stdio: ['ignore', 'inherit', 'inherit', 'ipc']
            });
            children.push(child);
            child.on('message', (message: FromWorker) => onMessage(child, message));
            child.on('error', (error) => fail(error));
            child.on('exit', (code, signal) => {
                if (!settled && !(retired.has(child) && code === 0))
                    fail(
                        new Error(
                            `G-FAC-03 scan worker exited early (code ${code ?? 'null'}, signal ${signal ?? 'none'})`
                        )
                    );
            });
            assignNext(child);
        }
    });
}
