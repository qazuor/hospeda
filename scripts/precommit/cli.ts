/**
 * @file cli.ts
 * @description Entry point of the staged-file pre-commit guard runner (HOS-2808,
 * HOS-2799 T-7.1), called by `.husky/pre-commit`. It runs {@link main} unconditionally.
 *
 * There is deliberately no `import.meta.url === file://${process.argv[1]}` check: the URL
 * is percent-encoded and argv is raw, so for a repo path with a space or a non-ASCII
 * character the check is false, every guard is skipped, and the hook exits 0 (fail
 * open). Importing this module runs the guards; import `run-staged-guards.ts` instead.
 *
 * Exit codes: 0 = every matched guard passed (or none matched); 1 = a guard failed.
 */

import { main } from './run-staged-guards.js';

process.exit(await main());
