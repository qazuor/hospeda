#!/usr/bin/env bash
# HOS-2802 AC-F1-9: name the test files that were still running when a test step ended.
#
# When a test job hits its `timeout-minutes`, turbo (which prints a task's output only
# when the task ends) leaves no vitest line in the log, so a cut shows no file.
# `scripts/ci/vitest-file-cost-reporter.ts` keeps `<package>/.vitest-report/in-flight.txt`
# (one path per line, relative to the package, empty or removed when nothing runs). A
# step with `if: always()` runs after the cut and this script turns each entry into an
# annotation.
#
# Usage: report-in-flight-tests.sh [<repo-root>]   (default: current directory; packages sit
#        two levels down, so the search stops at depth 4)
# Exit:  always 0 (a diagnostic, never a gate). Silent when nothing was in flight.
set -u

root="${1:-.}"
root="${root%/}"

while IFS= read -r -d '' file; do
  # <root>/<package>/.vitest-report/in-flight.txt -> <package>
  pkg="${file#"$root"/}"
  pkg="${pkg%/.vitest-report/in-flight.txt}"
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    [ -z "$line" ] && continue
    echo "::warning title=Test file still running when the step ended::${pkg}/${line}"
  done < "$file"
done < <(find "$root" -maxdepth 4 -path '*/.vitest-report/in-flight.txt' -print0 2>/dev/null)

exit 0
