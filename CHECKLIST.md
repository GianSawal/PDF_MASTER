# Office PDF Toolkit — Build Checklist

Work top to bottom. Finish and verify one step before starting the next.
Source spec: `PDF_Toolkit_Master_Prompt.md`.

---

## Phase 1 — Merge, Split, Organize (browser-only)

### Step 1 · Project setup
- [x] Scaffold `frontend/` with Vite + React + TypeScript
- [x] Add Tailwind CSS, React Router, Framer Motion
- [x] Add `pdfjs-dist` (bundle its worker locally), `pdf-lib`, `dnd-kit`, a ZIP lib (e.g. `fflate`)
- [x] Check licenses + maintenance for each dependency; pin versions; lockfile created (commit once git is set up)
- [x] Add Vitest (unit) and Playwright (end-to-end)
- [x] Bundle Inter font locally (no CDN, no third-party scripts)

### Step 2 · App shell and tool directory
- [x] Theme: slate text, off-white surfaces, teal accent
- [x] Home page: tool directory with a search field
- [x] Tool groups (only show groups with released tools): Pages first
- [x] Routes: `/merge`, `/split`, `/organize`
- [x] Tool registry with a "released" flag; unreleased tools hidden
- [x] Responsive layout; honor `prefers-reduced-motion`

### Step 3 · Shared modules
- [x] File picker (drag-and-drop + click), with "Processed on this device" label
- [x] PDF loader: detects encrypted, corrupted, non-PDF, and too-large files, with clear messages
- [x] Thumbnail component: lazy render, limited concurrency, revoke object URLs
- [x] PDF viewer: zoom, fit-to-page, page navigation
- [x] Working-document model: immutable source bytes, stable page IDs, rotation, ordered state
- [x] Undo/redo history
- [x] Output naming: descriptive, collision-safe
- [x] Download helper (single PDF + ZIP)
- [x] Error/retry UI next to the affected file; keep state after errors
- [x] Accessible progress announcements (aria-live), visible focus
- [x] Export engine (shared by all three tools): copies original pages, keeps size/crop/rotation, independent duplicates
- [x] Warn per file about features not carried over: digital signatures, form fields, bookmarks

### Step 4 · Merge PDFs
- [x] Accept 2+ PDFs, preview each
- [x] Reorder (drag + keyboard + buttons), remove sources
- [x] Export in the displayed order (even if files loaded out of order)
- [x] Preserve page size and rotation
- [x] Block export with fewer than 2 files

### Step 5 · Split PDF
- [x] Range parser for `1-3, 5, 8-10` (1-based)
- [x] Validate: malformed, reversed, out-of-bounds; define duplicate/overlap handling
- [x] Modes: custom ranges, every N pages, extract selected pages
- [x] UI states clearly: separate files vs one combined file
- [x] ZIP download for multiple outputs
- [x] Cancel for long exports (shared export panel, also used by Merge)

### Step 6 · Organize pages
- [x] Thumbnail rail + preview + options panel (desktop); tray + drawer (mobile)
- [x] Reorder, rotate ±90°, delete, duplicate
- [x] Duplicates get their own IDs (rotate/delete independently)
- [x] Multi-select
- [x] Undo/redo
- [x] Block export of zero pages

### Step 7 · Test fixtures
- [x] Script that generates synthetic PDFs: mixed A4/Letter, portrait/landscape, rotated page, crop-box offset, scanned (image-only), encrypted, corrupted

### Step 8 · Tests
- [x] Unit: range parser, page IDs, undo/redo, output order, output naming
- [x] Verify outputs by reopening: page order, page size, rotation, page count (pdf.js as independent parser + reopened in the app)
- [x] ZIP contents check
- [x] E2E: merge, split, organize happy paths + error files
- [x] E2E: zero network requests carrying document data
- [x] Keyboard reordering, mobile viewport, reduced motion
- [x] Accessibility scan (axe, WCAG 2.1 A/AA) on every Phase 1 view; visible focus
- [x] Chromium, Firefox and WebKit
- [x] Measure a large multi-page case; record tested limits (`npm run perf`)

### Step 9 · Wrap up Phase 1
- [x] README: start commands, supported inputs, known limits
- [x] Production build verified (all workflows pass against `npm run preview` on 3 browsers)
- [x] Report: what runs, checks run + results, limitations, next phase

---

## Phase 2 — E-signature and stamps (browser-only)

### Decisions to confirm before Step 4 (defaults in brackets)
- [x] Typed-signature fonts: [2–3 bundled script fonts under the OFL license, checked before adding] — confirmed 2026-12-21
- [x] Stamp date/time format: [`15 Dec 2026, 3:45 PM PHT (UTC+8)`] — confirmed 2026-12-21
- [x] Output names: [`<file>_signature-added.pdf`, `<file>_stamped.pdf`] — avoids implying a certified signature — confirmed 2026-12-21
- [x] Date/time on stamps: [on by default for RECEIVED, off for the others] — confirmed 2026-12-21

### Step 1 · Placement geometry (shared foundation)
- [x] One canonical transform between PDF page coordinates and the on-screen view
- [x] Handles PDF bottom-left origin, crop box offset, page /Rotate 0/90/180/270, zoom and device pixel ratio
- [x] Placement model: stable mark IDs, target page ID, rectangle in PDF coordinates, mark kind and settings
- [x] Clamp marks to the visible page (crop box)
- [x] Unit tests: round trips for every rotation × crop offset × zoom, and clamping (checked against pdf.js's own viewport)

### Step 2 · Placement editor (shared UI)
- [x] Overlay on the page preview: add, select, move, resize (aspect ratio kept), delete
- [x] Mouse, touch and keyboard (arrow keys nudge, Shift for larger steps, Delete removes)
- [x] Marks stay aligned through zoom, fit-to-page, page change and rotated pages
- [x] Undo/redo for placement edits (reuse Phase 1 history)
- [x] List of placed marks in the options panel; focusable marks with announced position
- [x] Desktop: thumbnail rail + preview + options; mobile: tray + settings drawer

### Step 3 · Mark export (shared)
- [x] Draw images and text onto the original pages with pdf-lib, using the Step 1 geometry
- [x] Embed and subset fonts for typed text; refuse characters the font can't show, before export
- [x] Pages stay vector (no re-rendering); keep existing warnings for signed PDFs, forms, bookmarks
- [x] "Preview = export" test: render the exported page and compare mark position with the preview

### Step 4 · Add signature
- [x] Draw: pointer and touch pad with smoothing, clear, undo stroke, pen colour
- [x] Type: name in a chosen script font (Dancing Script, Great Vibes, Caveat — OFL 1.1, checked in the font files)
- [x] Upload: PNG/JPG only, checked by content and size; note that JPG has no transparent background
- [x] Place, move, resize; several placements and pages allowed
- [x] Labeled **Add signature**, with a short note that it is a visual mark, not a certificate-based signature
- [x] Signature images kept in memory only (no browser storage); cleared when leaving the tool
- ~~Tool is registered unreleased; reachable only at `/__dev/sign` in development until Step 7~~ — released at `/sign`

### Step 5 · Stamps
- [x] Presets: RECEIVED, APPROVED, FOR REVIEW, DRAFT, and custom text
- [x] Optional date and time, office time zone Asia/Manila shown on the stamp and in the settings
- [x] Time captured once when the stamp is placed, so preview and export always match
- [x] Colour, size, opacity
- [x] Page targeting: this page, all pages, or page ranges (reuse the Phase 1 range parser)
- ~~Tool is registered unreleased; reachable only at `/__dev/stamp` in development until Step 7~~ — released at `/stamp`

### Step 6 · Fixtures and tests
- [x] Fixtures: pages rotated 90/180/270, rotation combined with a crop offset, mixed sizes, a signed PDF, sample signature PNG/JPG (+ JPG with EXIF orientation)
- [x] Placement accuracy on every rotation and crop combination (checked with pdf.js after export)
- [x] E2E: draw / type / upload signature → place → export → verify; stamps with time zone, targeting, opacity
- [x] Zero network, accessibility scan, keyboard and touch placement, phone screen, reduced motion (finger drawing: Chromium only — Playwright sends multi-point touch only via CDP)
- [x] Chromium, Firefox, WebKit and the production build (`npm run build:preview-tools`, then `BASE_URL=http://localhost:4173 PREVIEW_TOOLS=1 npx playwright test`)

### Step 7 · Wrap up Phase 2
- [x] Add both tools to the directory under **Edit & Sign** (released only after Step 6 passes) — released 2026-12-22
- [x] README: tools, supported inputs, limits
- [x] Report: what runs, checks run + results, limitations, next phase

## Phase 3 — Images, watermarks, page numbers (browser-only)

### Decisions to confirm (defaults in brackets)
- [x] Images to PDF, "Fit" page size: [page takes the image's shape, long side = A4 long side (842 pt), so it prints sensibly] — confirmed 2026-12-22
- [x] Images to PDF output name: [`<first image name>.pdf`] — confirmed 2026-12-22
- [x] PDF to images default: [PNG at 150 DPI; JPEG quality 85 when JPG is chosen] — confirmed 2026-12-22
- [x] Watermark logo: [no DOLE logo bundled; user uploads a PNG/JPG each time, until an admin supplies the official asset] — confirmed 2026-12-22
- [x] `{total}` in page numbers: [pages in the whole output file, not only the numbered range] — confirmed 2026-12-22

### Step 1 · Images to PDF
- [x] JPG/PNG checked by content and size (reuse the signature upload checks); EXIF orientation applied, metadata dropped
- [x] Reorder (drag + keyboard + buttons), remove; error beside the affected image
- [x] Page size A4 / Letter / Fit; orientation auto / portrait / landscape; margins none / small / large; aspect ratio always kept
- [x] Preview uses the same layout function as export
- [x] Unit tests for layout; E2E: order, page sizes, EXIF photo, bad file, zero network
- ~~Tool is registered unreleased; reachable only at `/__dev/images-to-pdf` until Step 5~~ — released at `/images-to-pdf`

### Step 2 · PDF to images
- [x] PNG/JPG, 96 / 150 / 300 DPI, JPG quality; choose pages by typing or clicking; one image = single download, several = ZIP
- [x] Download and memory estimate before export; pages rendered one at a time, bitmap freed after each; cancel; stops with a message above 1 GB total
- [x] Pages over 16 megapixels are saved at a lower resolution, with a notice before export
- [x] Unit tests; E2E: exact pixel sizes with rotation and crop, page order, oversized page, cancel, zero network, a11y, phone; ZIP opened with Windows' own tools
- ~~Tool is registered unreleased; reachable only at `/__dev/pdf-to-images` until Step 5~~ — released at `/pdf-to-images`

### Step 3 · Watermark
- [x] CONFIDENTIAL / DRAFT / COPY presets, custom text, or uploaded PNG/JPG logo (no DOLE logo bundled)
- [x] Colour, opacity, size, angle, 9 positions, all pages or page ranges; sized per page, always inside the margins
- [x] Reuses Phase 2 mark export (vector text, subset fonts, forms and bookmarks kept), with a rotation angle added
- [x] Live preview from the same rectangle as the export
- [x] Unit tests; E2E: preview = export on every rotation and crop, page ranges, unsupported characters, bad logo file, zero network, a11y, phone
- ~~Tool is registered unreleased; reachable only at `/__dev/watermark` until Step 5~~ — released at `/watermark`

### Step 4 · Page numbers / headers / footers
- [x] Six positions (header and footer: left, centre, right), free text with `{n}` and `{total}`
- [x] Font (Inter, or Tinos as a Times-style serif, OFL 1.1), 8–16 pt, ¼ / ½ / 1 inch from the edge, start number, all pages or ranges
- [x] `{total}` counts the whole file and the tool says so; numbering follows the pages when a range skips some
- [x] Text wider than the page is made smaller; warning when texts run into each other; unsupported characters block export
- [x] Unit tests; E2E: preview = export on every rotation and crop, range + start number, zero network, a11y, phone
- ~~Tool is registered unreleased; reachable only at `/__dev/page-numbers` until Step 5~~ — released at `/page-numbers`

### Step 5 · Tests, release, report
- [x] Accuracy on rotated / cropped pages, a11y in each state, keyboard only, phone, problem files, signed and form PDFs
- [x] Chromium, Firefox, WebKit and the production build
- [x] Large files timed (`npm run perf`); fixed slow PNG export, typing lag with 500 pages, and memory use when adding many images
- [x] Released to the directory 2026-12-22; README and report done

## Phase 4 — Forms and compare (browser-only)

### Decisions to confirm (defaults in brackets)
- [x] Forms, output names: [`<file>_filled.pdf` (still editable) and `<file>_filled-flattened.pdf` (fields become plain page content)] — confirmed 2026-12-22
- [x] Forms, empty required fields: [warn and list them, but allow the download, so a half-finished form can be saved] — confirmed 2026-12-22
- [x] Forms, digitally signed PDFs: [warn that filling breaks the signature, then allow it, as in Add signature] — confirmed 2026-12-22
- [x] Compare, page pairing: [page 1 with page 1, and so on; extra pages flagged as unpaired. An inserted page shifts every later pair, and the tool says so] — confirmed 2026-12-22
- [x] Compare, results: [on screen only; no downloadable report in this phase] — confirmed 2026-12-22
- [x] New dependency for text differences: [`diff` (jsdiff) 9.0.0, BSD-3-Clause, no dependencies] — confirmed 2026-12-22

### Step 1 · Form reading and saving (shared logic)
- [x] List fields with type, page, position, value, options, required, read-only and maximum length
- [x] Detect XFA before pdf-lib's `getForm()` is called: it silently deletes XFA data. Refuse XFA-only forms with a clear message; warn on hybrid forms
- [x] Clear messages for PDFs with no fields and for unsupported fields (signature, button, file); say that form scripts and automatic calculations don't run
- [x] Write values with an embedded font: the default form font fails on `₱`. Refuse characters the font can't show
- [x] Fixtures: text, multi-line, checkbox, radio, dropdown, list, required, read-only, max length, rotated and cropped pages, XFA, no fields
- [x] Unit tests: every field type survives save and reopen in pdf.js, `ñ` and `₱`, flattened copy has no fields left

### Step 2 · Fill forms tool
- [x] Fields placed over the page preview (reuse the viewer overlay and page geometry), plus a list of fields for keyboard, screen reader and phone
- [x] Validation: required, maximum length, allowed options; jump to the field with the problem
- [x] Separate "Download editable form" and "Download flattened copy", each with a one-line explanation
- [x] Values stay in memory only and are cleared when leaving the tool
- [x] E2E: fill every type → both downloads → reopen and check; preview = export on rotated and cropped pages; zero network; keyboard; a11y; phone
- Tool is registered unreleased; reachable only at `/__dev/fill-forms` until Step 5

### Step 3 · Compare: text
- [x] Two labelled inputs, Original and Revised, with swap; page pairing with unpaired pages flagged
- [x] Word-level differences per page: added and removed, shown with labels or symbols as well as colour
- [x] List of changed pages, next / previous change, totals
- [x] State the scope: compares extractable text, not formatting; scanned pages have no text, so point to the visual view
- [x] Unit tests: identical, added, removed, changed, reflowed lines, empty pages
- Tool is registered unreleased; reachable only at `/__dev/compare` until Step 5

### Step 4 · Compare: visual
- [x] Synced side-by-side view: same page, zoom and scroll position
- [x] Separate visual difference view: changed areas highlighted on the page; small rendering differences ignored by a tolerance
- [x] Different page sizes or rotation: say so, and don't stretch one page to fit the other
- [x] One page pair rendered at a time; cancel; memory limits as in PDF to images
- [x] E2E: text, visual and scanned comparisons, unpaired pages, zero network, a11y, phone

### Step 5 · Tests, release, report
- [x] Large files timed (500-page compare, form with several hundred fields)
- [x] Chromium, Firefox, WebKit and the production build; keyboard and phone
- [x] Release Fill forms (Edit & Sign) and Compare; README; report

## Phase 5 — Backend + OCR, Compress, Office to PDF

### Decisions
- [x] Database: local MySQL 8.0, its own `pdf_toolkit` database — chosen by the user 2026-12-22
- [x] Django 5.2 LTS instead of 6.1, which needs MySQL 8.4
- [x] Job queue in MySQL instead of Celery + Redis: Redis isn't installed and Celery doesn't officially support Windows
- [x] Two compression options: "Keep quality" (default) and "Smaller file" (150 DPI JPEG pictures; 72% smaller on the 95 MB test scan, against 4%)
- [x] Where it runs: only on the user's own computer, for one person — chosen by the user 2026-12-22. Reachable from this computer only

### Step 1 · Job system
- [x] Job API: upload, list, status, cancel or delete, download; jobs belong to a private browser cookie, unguessable IDs, idempotency keys
- [x] Job states: queued, running, succeeded, failed, cancelled, expired; cancel/finish races; a lost worker's job is retried once
- [x] Each file is opened only in a separate process without passwords, with time and memory limits
- [x] Input limits: file size, page count, active jobs, upload rate, free disk space; type and parser checks
- [x] Private storage, 24 h expiry, deletion retried when a file is in use; no file names in logs, names erased with the files
- [x] Compress, lossless (pikepdf): output checked, never larger than the original
- [x] Tests: ownership, expiry, cancellation, duplicate requests, several workers

### Step 2 · Compress tool in the app
- [x] Say before processing that the file is copied to the local service on this computer, and how long it is kept
- [x] Progress, cancel, download; the service's copy is deleted as soon as the result arrives; size before and after; clear message when the service or its worker is off
- [x] E2E in 3 browsers (simulated service, plus the real one when it is running), a11y, keyboard, phone; the browser-only tools still send nothing
- Released with Step 5

### Step 3 · OCR (needs Tesseract)
- [x] OCRmyPDF + Tesseract: page ranges, English and Filipino, pages with text are skipped, progress in percent, cancel
- [x] Language data: Spanish + English. Tested on Filipino too: it reads ñ (143 of 144), and adding the Filipino data made results slightly worse
- [x] Pages look identical; text sits on the words on pages rotated 0/90/180/270° with a crop area; forms, bookmarks and page sizes kept
- [x] Tool `/ocr` "Make scans searchable", E2E in 3 browsers with the real service, a11y, keyboard, phone
- [ ] Optional: turn sideways pages upright automatically

### Step 4 · Office to PDF (needs LibreOffice)
- [x] Headless LibreOffice: DOCX/XLSX/PPTX; per-job profile; macros + external refs off; files with macros, passwords or old formats refused
- [x] Tested with links to a website and a local file: nothing fetched. LibreOffice 26.8 blocks these itself; link removal and strict settings are a second layer
- [x] Warns when a Word file has tracked changes, because the PDF shows deleted text
- [x] A failed delete of a finished job is retried within a minute instead of after 24 hours
- [x] Tool `/office-to-pdf`, E2E in 3 browsers with the real service, a11y, keyboard, phone

### Step 5 · Everyday use on this computer
- [x] One double-click starts the app, the API and the worker, and stops them together
- [x] Listens on this computer only (127.0.0.1); production web server instead of `runserver`
- [x] Tests on that setup + report

### Later, only if others will use it
- [ ] HTTPS, isolated workers (containers, no network), a MySQL user limited to `pdf_toolkit`

## Phase 6 — More conversion, protect, repair
- [x] **Edit text** (added on request, instead of PDF to Word): change or delete lines already in a PDF; old words removed; refuses if other text would change
- [ ] (Later, optional) Edit text: add new text in an empty spot
- [ ] **PDF to Word** (on hold: pdf2docx scrambles lists, LibreOffice makes a text box per line): evaluate pdf2docx vs alternatives on fixtures; best-effort label; flag OCR need
- [ ] **PDF to Excel**: inspect existing extractor project → pick adapter (import / API / subprocess); hidden until tested
- [x] **Protect / Unlock**: modern encryption; passwords never in logs, queue payloads, shell strings, audit
- [ ] **Repair**: keep original, validate output reopens, summarize recovered pages
- [ ] Tests + report

## Phase 7 — Permanent redaction (release gate)
- [ ] Mark regions → review → "Apply permanent redactions"
- [ ] Flattened mode: render in isolated worker, burn pixels, rebuild image-only PDF
- [ ] Disclose losses (text, forms, links, accessibility) before processing
- [ ] Bounded resolution + memory; check crop box, rotation, scaling
- [ ] Refuse output if processing or verification fails
- [ ] Adversarial tests with synthetic secrets: text extraction, search, metadata, attachments, hidden OCR, incremental saves
- [ ] Keep hidden from directory until all checks pass
- [ ] (Later, optional) searchable content-removal mode after license review

## Phase 8 — Shared office mode (only if admin approves)
- [ ] Accounts + roles: staff, auditor, admin; workspace scoping enforced on API
- [ ] Audit log: actor, action, result, UTC time, workspace, job ID; display in office time
- [ ] Browser-tool audit events only with opt-in, explained in UI
- [ ] Batch processing: presets, per-file results, retry failed, download all; limited concurrency
- [ ] Configurable retention; expiry blocks downloads immediately; separate audit retention
- [ ] Tests + report
