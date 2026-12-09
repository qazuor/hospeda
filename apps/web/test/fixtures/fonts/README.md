# Font fixtures

`Quicksand-Regular.ttf` (94 KB, TrueType) stands in for the four CDN fonts
(Roboto 400/700, Geologica 700, Caveat 700) that `src/pages/api/og.ts` downloads
at runtime. `test/pages/api/og.test.ts` stubs `fetch` to serve it, so the OG
tests need no network.

- Source: Debian `fonts-quicksand` package (`/usr/share/fonts/truetype/quicksand/`).
- Upstream: <https://fonts.google.com/specimen/Quicksand>
- License: SIL Open Font License 1.1, Copyright 2011 The Quicksand Project Authors.

Satori accepts TTF/OTF/WOFF but not WOFF2.
