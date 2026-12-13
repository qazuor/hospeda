#!/usr/bin/env bash
# check-getbyid-tests.sh
#
# SPEC-083 — guard that service-core getById tests assert on the correct
# model method with the correct shape. Since HOS-2861 the generic getById
# cases live in ONE shared contract (packages/service-core/test/contracts/
# crud-contract.ts) that runs against a registry of every BaseCrudService
# subclass, so the rules below apply to that contract, to its registry
# entries, and to any per-entity getById.test.ts that still exists:
#
#   1. No `expect.any(Object)` inside a `toHaveBeenCalledWith` chain — the
#      relation config MUST be exact so an accidental change to
#      `getDefaultListRelations()` / `getDefaultGetByIdRelations()` makes
#      the test fail loudly (closes GAP-022). In the contract the relation
#      config comes from each registry entry's `getByIdRelations`, so the
#      entry files may not carry ANY asymmetric matcher (`expect.any`,
#      `expect.anything`, `expect.objectContaining`) either.
#
#   2. The read path is asserted with `toHaveBeenCalledWith` on
#      `findOne` or `findOneWithRelations` (closes GAP-028). The contract
#      must assert BOTH, since it serves services with and without
#      relations.
#
#   3. A `not.toHaveBeenCalled` pins the OTHER read method as unused. The
#      contract must pin both directions.
#
#   4. (HOS-2861) Every concrete class under packages/service-core/src that
#      extends BaseCrudService, directly or through another subclass, is
#      registered as `name: '<Class>'` in test/contracts/entries/*.ts — so
#      rules 1-3 reach every service — and the registry names no class that
#      no longer exists.
#
#   5. (HOS-2861) Every registry entry declares `getByIdRelations`
#      explicitly (a relation object or `null`), so the exact config the
#      contract asserts is written down per service.
#
#   6. (HOS-2861) getById coverage cannot be opted out of. No registry entry
#      may carry a `getById` key (or a `getById.<case>` key) in its
#      `notApplicable`, and the contract may not gate its getById block on
#      `notApplicable.getById` — otherwise rules 1-5 would hold while a
#      service silently ran none of the SPEC-083 cases.
#
# To resolve a CI failure: read the spec at .qtm/specs/SPEC-083 (or the
# project history) and .specs/HOS-2799-ci-fast-healthy-test-suite/docs/
# phase-6-deduplication.md (T-6.3). A new BaseCrudService subclass needs an
# entry in packages/service-core/test/contracts/entries/.

set -eu
# One collation for `sort` and `comm`, and no perl locale warnings.
export LC_ALL=C

SERVICE_CORE="packages/service-core"
TESTS_DIR="$SERVICE_CORE/test/services"
SRC_DIR="$SERVICE_CORE/src"
CONTRACT="$SERVICE_CORE/test/contracts/crud-contract.ts"
ENTRIES_DIR="$SERVICE_CORE/test/contracts/entries"
FAIL=0

if [[ ! -d "$SERVICE_CORE" ]]; then
    echo "Skipped — $SERVICE_CORE not found."
    exit 0
fi

report() {
    local file="$1"
    shift
    echo "FAIL $file"
    for issue in "$@"; do
        echo "    - $issue"
    done
    FAIL=1
}

# Rule 1 helper: exits 0 when `expect.any(Object)` sits in a
# toHaveBeenCalledWith chain of the given file.
any_object_in_called_with() {
    grep -qE 'expect\.any\(Object\)' "$1" || return 1
    awk '
        /toHaveBeenCalledWith/ { in_block = 1 }
        in_block && /expect\.any\(Object\)/ { found = 1 }
        in_block && /\)\s*;/ { in_block = 0 }
        END { exit found ? 0 : 1 }
    ' "$1"
}

# Rule 3 helper: exits 0 when a line matching $3 appears within 6 lines
# after a line matching $2 in file $1. Patterns use bracket classes, not
# backslashes, because `awk -v` consumes backslash escapes.
pinned_after() {
    awk -v assert="$2" -v pin="$3" '
        $0 ~ assert { window = 6; next }
        window > 0 && $0 ~ pin { found = 1 }
        window > 0 { window-- }
        END { exit found ? 0 : 1 }
    ' "$1"
}

# ---------------------------------------------------------------------------
# Rules 1-3 on per-entity getById.test.ts files that still exist.
# ---------------------------------------------------------------------------
if [[ -d "$TESTS_DIR" ]]; then
    while IFS= read -r f; do
        file_failures=()
        if any_object_in_called_with "$f"; then
            file_failures+=("uses expect.any(Object) inside a toHaveBeenCalledWith chain")
        fi
        if ! grep -qE '\.findOne[^W]?\)\.toHaveBeenCalledWith|\.findOneWithRelations\)\.toHaveBeenCalledWith' "$f"; then
            file_failures+=("missing toHaveBeenCalledWith assertion on findOne or findOneWithRelations")
        fi
        if ! grep -q 'not\.toHaveBeenCalled' "$f"; then
            file_failures+=("missing not.toHaveBeenCalled assertion (the other read method must be pinned as unused)")
        fi
        if [[ ${#file_failures[@]} -gt 0 ]]; then
            report "$f" "${file_failures[@]}"
        fi
    done < <(find "$TESTS_DIR" -name "getById.test.ts" 2>/dev/null)
fi

# ---------------------------------------------------------------------------
# Rules 1-3 on the shared contract (both read paths, both directions).
# ---------------------------------------------------------------------------
if [[ ! -f "$CONTRACT" ]]; then
    report "$CONTRACT" "the shared CRUD contract is missing (HOS-2861); the generic getById cases have no home"
else
    contract_failures=()
    if any_object_in_called_with "$CONTRACT"; then
        contract_failures+=("uses expect.any(Object) inside a toHaveBeenCalledWith chain")
    fi
    if ! grep -qE '\.findOne\)\.toHaveBeenCalledWith' "$CONTRACT"; then
        contract_failures+=("missing toHaveBeenCalledWith assertion on findOne (services without relations)")
    fi
    if ! grep -qE '\.findOneWithRelations\)\.toHaveBeenCalledWith' "$CONTRACT"; then
        contract_failures+=("missing toHaveBeenCalledWith assertion on findOneWithRelations (services with relations)")
    fi
    # The pin must follow its own read-path assertion (within 6 lines):
    # other cases of the contract also say `findOne).not.toHaveBeenCalled`,
    # so a file-wide match would survive deleting the real pin.
    if ! pinned_after "$CONTRACT" '[.]findOneWithRelations[)][.]toHaveBeenCalledWith' '[.]findOne[)][.]not[.]toHaveBeenCalled'; then
        contract_failures+=("findOneWithRelations path is not followed by a findOne not.toHaveBeenCalled pin")
    fi
    if ! pinned_after "$CONTRACT" '[.]findOne[)][.]toHaveBeenCalledWith' '[.]findOneWithRelations[)][.]not[.]toHaveBeenCalled'; then
        contract_failures+=("findOne path is not followed by a findOneWithRelations not.toHaveBeenCalled pin")
    fi
    if grep -qE "notApplicable(\.getById|\[['\"]getById)" "$CONTRACT"; then
        contract_failures+=("gates the getById cases on notApplicable.getById; SPEC-083 getById coverage cannot be opted out of")
    fi
    if [[ ${#contract_failures[@]} -gt 0 ]]; then
        report "$CONTRACT" "${contract_failures[@]}"
    fi
fi

# ---------------------------------------------------------------------------
# Rules 1 and 5 on the registry entries; rule 4 across src and entries.
# ---------------------------------------------------------------------------
if [[ ! -d "$ENTRIES_DIR" ]]; then
    report "$ENTRIES_DIR" "the CRUD contract registry entries are missing (HOS-2861)"
else
    while IFS= read -r f; do
        entry_failures=()
        if grep -qE 'expect\.(any|anything|objectContaining)\(' "$f"; then
            entry_failures+=("uses an asymmetric matcher; relation configs and rows must be exact")
        fi
        # A key at line start or after `{` / `,`, so the one-line
        # `notApplicable: { getById: '...' }` form is caught too.
        if grep -qE "(^|[{,])[[:space:]]*['\"]?getById(\.[A-Za-z]+)?['\"]?[[:space:]]*:" "$f"; then
            entry_failures+=("declares a getById opt-out in notApplicable; SPEC-083 getById coverage is mandatory for every service")
        fi
        entries=$(grep -cE "name: '[A-Za-z0-9_]+Service'" "$f" || true)
        declared=$(grep -cE '^\s*getByIdRelations:' "$f" || true)
        if [[ "$entries" -ne "$declared" ]]; then
            entry_failures+=("$entries entries but $declared getByIdRelations declarations; every entry must declare it")
        fi
        if [[ ${#entry_failures[@]} -gt 0 ]]; then
            report "$f" "${entry_failures[@]}"
        fi
    done < <(find "$ENTRIES_DIR" -name "*.ts" 2>/dev/null)

    # Concrete transitive subclasses of BaseCrudService (generics and
    # multi-line declarations included; abstract classes excluded).
    discovered=$(find "$SRC_DIR" -name "*.ts" -print0 | xargs -0 perl -0777 -ne '
        while (/^[ \t]*(?:export\s+)?(abstract\s+)?class\s+(\w+)/mg) {
            my ($abstract, $name, $pos) = ($1 ? 1 : 0, $2, pos($_));
            my $rest = substr($_, $pos);
            $rest =~ s/^\s+//;
            if ($rest =~ /^</) {
                my ($depth, $i) = (0, 0);
                for ($i = 0; $i < length($rest); $i++) {
                    my $c = substr($rest, $i, 1);
                    if ($c eq "<") { $depth++ }
                    elsif ($c eq ">" && ($i == 0 || substr($rest, $i - 1, 1) ne "=")) {
                        $depth--;
                        if ($depth == 0) { $i++; last }
                    }
                }
                $rest = substr($rest, $i);
            }
            print "$name $1 $abstract\n" if $rest =~ /^\s*extends\s+(\w+)/;
        }
    ' | perl -ne '
        chomp; my ($name, $parent, $abstract) = split / /;
        push @edges, [$name, $parent, $abstract];
        END {
            my %family = (BaseCrudService => 1);
            my $grew = 1;
            while ($grew) {
                $grew = 0;
                for my $e (@edges) {
                    if ($family{$e->[1]} && !$family{$e->[0]}) { $family{$e->[0]} = 1; $grew = 1 }
                }
            }
            my %seen;
            for my $e (@edges) {
                next if $e->[0] eq "BaseCrudService" || !$family{$e->[0]} || $e->[2];
                print "$e->[0]\n" unless $seen{$e->[0]}++;
            }
        }
    ' | sort)

    registered=$(grep -hoE "name: '[A-Za-z0-9_]+Service'" "$ENTRIES_DIR"/*.ts | sed -E "s/name: '([A-Za-z0-9_]+)'/\1/" | sort)
    discovered_count=$(printf '%s\n' "$discovered" | grep -c . || true)

    if [[ "$discovered_count" -lt 40 ]]; then
        report "$SRC_DIR" "found only $discovered_count concrete BaseCrudService subclasses (expected >= 40); the scan is broken"
    fi

    missing=$(comm -23 <(printf '%s\n' "$discovered") <(printf '%s\n' "$registered") | grep . || true)
    stale=$(comm -13 <(printf '%s\n' "$discovered") <(printf '%s\n' "$registered") | grep . || true)
    duplicated=$(printf '%s\n' "$registered" | uniq -d | grep . || true)
    if [[ -n "$missing" ]]; then
        report "$ENTRIES_DIR" "BaseCrudService subclasses with no contract entry: $(echo "$missing" | paste -sd ' ' -)"
    fi
    if [[ -n "$stale" ]]; then
        report "$ENTRIES_DIR" "entries naming no concrete BaseCrudService subclass: $(echo "$stale" | paste -sd ' ' -)"
    fi
    if [[ -n "$duplicated" ]]; then
        report "$ENTRIES_DIR" "services registered more than once: $(echo "$duplicated" | paste -sd ' ' -)"
    fi
fi

if [[ $FAIL -eq 1 ]]; then
    echo ""
    echo "FAIL: service-core getById coverage does not follow the SPEC-083"
    echo "exact-match pattern. See header comment of this script for guidance."
    exit 1
fi

echo "OK — getById assertions are exact in the CRUD contract and in every remaining getById test; all $discovered_count BaseCrudService subclasses are registered."
exit 0
