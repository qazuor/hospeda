#!/usr/bin/env bash
# generate-badge-pngs.sh — rasterises the «Encontranos en Hospeda» badge (HOS-3190).
#
# The SVGs in apps/web/public/badge/ are the source of truth (HOS-3095). Website
# builders that take no HTML (Wix, for one) need a raster image to upload, so
# each SVG gets a PNG next to it, exported at 2x its intrinsic width/height so
# it stays crisp on high-density screens. The PNGs are committed static assets:
# re-run this script whenever an SVG changes.
#
# Requirements: inkscape (>= 1.0) and ImageMagick (`magick`), used to strip
# metadata and recompress at the highest zlib level. No npm dependency.
#
# Usage: bash scripts/generate-badge-pngs.sh
#
# apps/web/test/brand/listing-badge-pngs.test.ts checks that the six PNGs exist
# and carry exactly 2x the dimensions of LISTING_BADGE_SIZES.
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
badge_dir="${repo_root}/apps/web/public/badge"
scale=2

for tool in inkscape magick; do
    if ! command -v "${tool}" >/dev/null 2>&1; then
        echo "generate-badge-pngs: '${tool}' is required and was not found in PATH" >&2
        exit 1
    fi
done

shopt -s nullglob
svgs=("${badge_dir}"/hospeda-badge-*.svg)
if [ "${#svgs[@]}" -eq 0 ]; then
    echo "generate-badge-pngs: no badge SVGs in ${badge_dir}" >&2
    exit 1
fi

for svg in "${svgs[@]}"; do
    png="${svg%.svg}.png"
    # The root <svg> declares the intrinsic size: width="184" height="64".
    width="$(grep -o -m1 '<svg[^>]*' "${svg}" | grep -o -m1 'width="[0-9]*"' | grep -o '[0-9]*')"
    height="$(grep -o -m1 '<svg[^>]*' "${svg}" | grep -o -m1 'height="[0-9]*"' | grep -o '[0-9]*')"
    inkscape "${svg}" \
        --export-type=png \
        --export-filename="${png}" \
        --export-width="$((width * scale))" \
        --export-height="$((height * scale))" \
        --export-background-opacity=0 \
        2>/dev/null
    magick "${png}" -strip -define png:compression-level=9 -define png:compression-strategy=1 "${png}"
    echo "generate-badge-pngs: ${png#"${repo_root}/"} ($((width * scale))x$((height * scale)))"
done
