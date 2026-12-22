# Office PDF Toolkit

Browser-based PDF tools for office staff: Merge, Split and Organize pages (Phase 1), Add signature and Add stamp (Phase 2),
Add watermark, Page numbers, Images to PDF and PDF to images (Phase 3), Fill forms and Compare PDFs (Phase 4), Compress PDF, Make scans searchable and Office to PDF (Phase 5), and Protect PDF, Unlock PDF and Edit text (Phase 6).
Files stay on your computer, and there are no accounts. Every tool runs in the browser except the Phase 5 and 6 tools, which use a small
service on the same computer ([backend](backend/README.md)).

## Everyday use (Windows)

Double-click **Start PDF Toolkit.cmd**. It opens the toolkit in your browser at `http://127.0.0.1:8321`.

- **Keep its window open** while you use the toolkit. Close the window to stop everything.
- Only this computer can open the address. Double-clicking again just opens another browser tab.
- Compress PDF, Make scans searchable and Office to PDF also need MySQL to be running. The other tools, including Protect, Unlock and Edit text, work without it.
- After an update, close the toolkit's window and start it again, so that new tools work.
- After a change to the app's code, the next start takes a little longer because it rebuilds the app.

**One-time setup:** run `npm install` in `frontend`, then follow the setup in [backend/README.md](backend/README.md).

## Run it for development

Requires Node.js 24 (tested with 24.16) and npm.

```sh
cd frontend
npm install        # also copies pdf.js fonts and decoders into public/pdfjs
npm run dev        # http://localhost:5173
```

Production build:

```sh
npm run build      # static files in frontend/dist (about 9 MB)
npm run preview    # serves dist at http://localhost:4173 to try it
```

`dist/` can be hosted on any static web server. Configure the server to return `index.html` for unknown paths,
so that direct links like `/merge` work. The Phase 5 and 6 tools then say that their service isn't running.
The app makes no network requests apart from loading its own files and, for those six tools, using that service.

## Tools

| Tool | URL | What it does |
| --- | --- | --- |
| Merge PDFs | `/merge` | Combines 2 or more PDFs in the order shown. Reorder by dragging, with the keyboard, or with the arrow buttons. |
| Split PDF | `/split` | Splits by page ranges (one file per range), splits every N pages, or extracts chosen pages into one file. Several outputs are downloaded as a ZIP. |
| Organize pages | `/organize` | Reorders, rotates, deletes and duplicates pages, with multi-select and undo/redo. |
| Compare PDFs | `/compare` | Shows what changed between two versions of a PDF: words added and removed, or how the pages look. Results stay on screen. |
| Add signature | `/sign` | Draws, types or uploads a signature and places it on one or more pages. Saves as `<file>_signature-added.pdf`. |
| Add stamp | `/stamp` | Stamps RECEIVED, APPROVED, FOR REVIEW, DRAFT or custom text, optionally with the date and time. Saves as `<file>_stamped.pdf`. |
| Add watermark | `/watermark` | Marks pages CONFIDENTIAL, DRAFT or COPY, or with custom text or an uploaded logo. Saves as `<file>_watermarked.pdf`. |
| Page numbers | `/page-numbers` | Adds page numbers, headers and footers. Saves as `<file>_numbered.pdf`. |
| Fill forms | `/fill-forms` | Fills in PDF form fields. Saves as `<file>_filled.pdf` (still editable) or `<file>_filled-flattened.pdf` (answers become part of the page). |
| Images to PDF | `/images-to-pdf` | Turns PNG or JPG images into a PDF, one image per page. |
| PDF to images | `/pdf-to-images` | Saves pages as PNG or JPG. Several images are downloaded as a ZIP. |
| Make scans searchable | `/ocr` | Recognizes the text in scanned pages (OCR), so you can search and copy it. Saves as `<file>_searchable.pdf`. |
| Office to PDF | `/office-to-pdf` | Turns a Word, Excel or PowerPoint file into a PDF. Saves as `<file>.pdf`. |
| Compress PDF | `/compress` | Makes a PDF smaller. Saves as `<file>_compressed.pdf`. |
| Protect PDF | `/protect` | Adds a password that's needed to open the PDF. Saves as `<file>_protected.pdf`. |
| Edit text | `/edit-text` | Corrects or deletes lines of text already in a PDF, or adds new text. Saves as `<file>_edited.pdf`. |
| Unlock PDF | `/unlock` | Removes the password from a PDF you can open. Saves as `<file>_unlocked.pdf`. |

Page ranges use page numbers starting at 1, such as `1-3, 5, 8-10`.

- **Reversed ranges** like `5-3` are rejected with a suggested correction.
- **Out-of-range pages** are rejected, and the message says how many pages the PDF has.
- **Split by ranges:** ranges may overlap. An overlapping page appears in each file that includes it.
- **Extract pages:** a page listed twice is included once, and pages keep the order you typed.

### Add signature and Add stamp

- **A visual mark, not a digital signature.** The tool draws an image or text on the page. It doesn't add a
  certificate-based signature, and the page says so.
- **Placing marks:** use the mouse, touch or keyboard. Arrow keys nudge a mark, Shift+arrow nudges it further, and
  Delete removes it. Resizing keeps the aspect ratio. Marks can go on several pages, with undo/redo. Marks stay inside the
  visible page area, including on rotated pages and pages with a crop area.
- **Pages stay vector.** Marks are drawn onto the original pages, so text stays selectable and nothing is re-rendered.
  Typed text uses embedded, subset fonts.
- **Signature, Draw:** a pen colour, undo stroke and clear.
- **Signature, Type:** up to 60 characters in Dancing Script, Great Vibes or Caveat. If the chosen font can't show a
  character, the tool names it and won't place the signature.
- **Signature, Upload:** PNG or JPG only, checked by file content. The limits are 10 MB and 40 megapixels. JPG has no
  transparent background, so a white background shows on the page.
- **Signature, storage:** signature images stay in memory only. They're cleared when you leave the tool and never saved
  in the browser.
- **Stamp options:** up to 40 characters of custom text, 4 colours, 3 sizes and 20–100% opacity. Stamps go on the current page,
  all pages or page ranges (same range syntax as Split).
- **Stamp date and time:** formatted like `15 Dec 2026, 3:45 PM PHT (UTC+8)`, always in the office time zone
  (Asia/Manila), whatever the computer's time zone. The time is captured when the stamp is placed, so the saved file
  matches the preview. The date and time are on by default for RECEIVED and off for the others.

### Add watermark and Page numbers

- **Drawn on top of the original pages.** Text stays selectable, and form fields and bookmarks are kept. Existing headers and
  footers aren't moved or removed, so check the preview for overlaps.
- **A watermark is a label, not protection.** PDF editing software can remove it.
- **Watermark options:** up to 60 characters of text in 5 colours, or a PNG/JPG logo (same limits as signature uploads).
  Opacity, size, angle and 9 positions. The size is worked out per page, so files with mixed page sizes work.
- **Logos:** no DOLE logo is bundled. Users upload an approved logo each time.
- **Page number codes:** `{n}` is the page's number and `{total}` is the number of pages in the whole file, including pages that
  get no number. If a range skips pages, the count still includes them: for `2-3, 6` starting at 1, page 6 shows 5.
- **Header and footer options:** six positions, up to 100 characters each, 8–16 pt, in Inter or Tinos (Times style). Text that is wider than
  the page is made smaller. The tool warns when texts run into each other.

### Fill forms

- **Fields:** text, multi-line text, checkboxes, radio buttons, dropdowns and lists. Fill them on the page or in the list beside it.
  Read-only fields are shown but can't be changed. Signature, button, password and file fields can't be filled.
- **Checks:** text that is too long, values that aren't in the list and characters the font can't show block the download. Empty
  required fields only give a warning, so a half-finished form can be saved.
- **Form scripts don't run.** Automatic totals and other calculations aren't updated, and the tool says so.
- **Text appearance:** answers are drawn in Helvetica, or Inter when Helvetica lacks a character such as ₱, not in the form's own font. The
  form's own text size is used, made smaller only if the text wouldn't fit. Text never gets smaller than about 3 pt, so very long
  text in a very small box can still be cut off.
- **Field names:** the list shows the description stored in the form. Forms without one show internal names, and so do some radio button groups.
- **Adobe XFA forms:** XFA-only forms are refused. For files with both kinds, the saved copy keeps only the standard form.
- **Storage:** answers stay in memory only. They're cleared, without asking, when you leave the tool or choose another file.

### Compare PDFs

- **Pages are paired by number:** page 1 with page 1, and so on. An inserted or removed page makes every page after it compare with the
  wrong one. Pages that only one file has are listed as not compared.
- **Text view:** compares words, including punctuation and capitals. Text that only moved to another line counts as the same. Tables or
  columns stored in a different order can show unchanged words as changes. Scanned pages have no text to compare.
- **Visual view:** compares how the pages look at 144 DPI, one page at a time, and outlines changed areas. This works for scanned pages too.
  It ignores shifts of about half a point and slight colour differences, so very faint changes can be missed. Two separate scans of
  the same paper rarely line up, so most of the page is outlined.
- **Different paper sizes or rotation** are pointed out. The pages are lined up at the top-left corner and never stretched.

### Images to PDF

- **Inputs:** PNG or JPG, checked by file content, up to 10 MB and 40 megapixels each.
- **Pages:** A4, Letter, or fitted to the image. Images keep their proportions. "Fit to image" pages have the image's shape and
  A4's long side.
- **Quality:** PNGs stay lossless, and transparency becomes white. JPGs are saved again at high quality. Images longer than
  4,000 pixels are scaled down (about 340 DPI on A4).
- **Privacy:** photo orientation is applied, and metadata such as location is removed.

### PDF to images

- **Options:** PNG or JPG at 96, 150 or 300 DPI. Pages above 16 megapixels are saved at a lower resolution, and the tool says so first.
- **Estimates:** the download size is a rough range, because scans take far more space than text.
- **Limit:** the export stops with a message if the images pass 1 GB in total.
- **Keep the tab visible** during long exports. Browsers pause page drawing in background tabs.
- **No DPI label in the files:** the pixel size is right, but Word may first insert the image larger than the original page.

### Make scans searchable

- **What it does:** adds invisible text over scanned pages. The pages look exactly the same, and nothing is turned or cleaned up.
- **Languages:** printed English and Filipino, including ñ. In our tests on clean, computer-made scans, over 99% of characters were right. Real scans
  vary, so check names, amounts and dates. "₱" is often read as "P", and handwriting usually can't be read.
- **Pages:** all pages, or ranges such as `1-3, 5`. Pages that already have any text, even just a typed header over a scan, are skipped, and the result says how many.
- **Sideways or upside-down pages** aren't read well. Turn them upright with Organize pages first.
- **Speed:** 40 pages at 200 DPI took 20 s, and 12 pages at 300 DPI took 11 s, on a computer with 12 logical processors. Jobs over an hour are stopped. Jobs run one at a
  time, so Compress PDF waits for a long one to finish.
- **Privacy:** same as Compress PDF below.

### Office to PDF

- **Files:** `.docx`, `.xlsx` and `.pptx`, one at a time. Older formats (`.doc`, `.xls`, `.ppt`), files with a password and files with macros are refused, with what to do instead.
- **Layout:** LibreOffice does the converting, so spacing and page breaks can differ from Microsoft Office, especially when a font isn't installed on
  this computer. For a document where every line break matters, use Save as PDF in Office itself.
- **Excel:** uses each sheet's print settings. A wide sheet is split over several pages unless it's set to fit on one. Files saved by Excel show the values Excel saved.
- **Tracked changes** in Word are shown in the PDF, including deleted text. The tool says so when a document has them. Comments, hidden sheets
  and speaker notes are left out.
- **Nothing is fetched:** pictures linked from another file or website are left out, and macros never run.
- **Speed:** about 7 seconds for a short file, most of it LibreOffice starting.
- **Privacy:** same as Compress PDF below.

### Compress PDF

- **Keep quality:** repacks the file without changing how it looks. It often saves only a little: 4% on the 95 MB test scan.
- **Smaller file:** saves colour and grey pictures as 150 DPI JPEGs, so fine detail can be lost: 72% smaller on the same scan. Black-and-white
  scans and CMYK pictures are left as they are.
- **Never larger:** if nothing can be saved, the result is the original file.
- **Where the file goes:** to the service on the same computer, not to the internet. Its copy is deleted when the result arrives, or
  after 24 hours if something interrupts it (at the next start, if the toolkit was closed).
- **Limits:** files that need more than 5 minutes or 1.5 GB of memory are stopped with a message.

### Edit text

- **How it works:** click a line, type, and the page shows the result. The preview is the file you'll download. Undo, redo, or put single lines back.
- **New text:** choose Add new text, then click a spot. It starts with the font, size and colour of the nearest line; choose Arial, Times New Roman, Calibri or Courier New,
  4–200 pt, bold, and any colour. Drag it, or move it with the arrow keys. One line at a time, on any page, including scans.
- **One line at a time.** Text doesn't flow: a longer line doesn't push others down. If a line is too long for its space, the tool says so and can make its
  letters smaller, down to half size. Words in another font, such as one bold word, are a line of their own.
- **Fonts:** the original font is used if it's installed on this computer and has the letters. Otherwise a similar one is used, and the tool says so. In a
  justified paragraph, a changed line gets normal word spaces, so its right edge may not line up.
- **Can't be edited:** scans (their pages are pictures), the contents of form fields (use Fill forms), and text in some reusable blocks, such as certain letterheads or
  watermarks.
- **Checked before saving:** if any other text on a changed page would move or change, the tool refuses.
- **Not a redaction tool.** The old words are removed from the page, but bookmarks, comments, attachments or the document's title can still contain them.
- **Digital signatures** no longer verify after an edit.
- **Speed:** a 500-page file with 20,000 lines takes about 5 s to open and 1.5 s per change.
- **Privacy:** the file and your words go to the service on the same computer and aren't kept, logged or put in the database.

### Protect PDF and Unlock PDF

- **Protect:** uses AES-256, which current PDF readers open; very old ones may not. Passwords need at least 8 characters.
- **A forgotten password can't be recovered.** The original file isn't changed, so keep it. Send the password separately from the PDF.
- **Protect only controls who can open the file.** Anyone with the password can also print, copy, edit or unlock it.
- **Unlock needs the password.** It can't find or guess one. It also removes limits on printing, copying and editing. A PDF that opens
  without a password but has such limits needs the owner's password.
- **Not supported:** PDFs locked with a certificate instead of a password.
- **Digital signatures** no longer verify after either tool.
- **Privacy:** the file and password go to the service on the same computer. The password is never saved, logged or put in the database. The
  service's copy of the file is deleted as soon as the result is sent.

## Supported inputs

- **Unencrypted PDF files up to 200 MB each.** This includes scanned (image-only) PDFs, mixed page sizes and orientations,
  rotated pages, and pages with a crop area. All of these are preserved, because pages are copied as they are, not re-rendered.
- **Refused with a message beside the file:**
  - password-protected or otherwise encrypted PDFs, including ones that open without a password but restrict editing. Use Unlock PDF first
  - damaged or truncated PDFs
  - files that aren't PDFs
  - PDFs with no pages
- **Not carried into the new file.** The app warns before export when a file contains these:
  - **Digital signatures:** the new file isn't signed. Adding a signature, stamp, watermark or page numbers to a digitally signed PDF
    also breaks that signature. The signature field is kept, but it no longer verifies.
  - **Form fields:** Fill forms keeps them, or turns them into page content in the flattened copy. Merge, Split and Organize keep the current values visible, but the fields may no longer be fillable.
    Tools that draw on the original file (signature, stamp, watermark, page numbers) keep them fillable.
  - **Bookmarks:** not kept by Merge, Split and Organize.
- **Also not carried over, with no warning:** document-level items such as attachments, document metadata and
  internal links between pages may be dropped or stop working. Adobe XFA form data is dropped.

## Tested limits

The table below shows timings from `npm run perf` on Windows 11, using Playwright's builds of Chromium 160, Firefox 162 and WebKit 27.2.
The test files are a 500-page text PDF (0.5 MB) and a 40-page scan (95 MB).

| Job | Chromium | Firefox | WebKit |
| --- | --- | --- | --- |
| Open 500 pages in Organize | 1.2 s | 1.1 s | 1.4 s |
| Rotate all 500 pages and save | 0.6 s | 0.7 s | 1.1 s |
| Split into 500 single-page files (ZIP) | 5.0 s | 6.7 s | 9.8 s |
| Open the scan and the 500-page PDF in Merge | 1.2 s | 1.3 s | 1.4 s |
| Merge those 540 pages (95 MB output) | 2.3 s | 1.3 s | 1.7 s |
| Add page numbers to 500 pages | 1.5 s | 1.8 s | 2.5 s |
| Add a watermark to 500 pages | 1.0 s | 1.3 s | 1.7 s |
| Save the 40-page scan as PNG, 150 DPI (about 120 MB) | 6.5 s | 5.2 s | 23.0 s |
| Open 20 scanned images (2480 × 3508, 6.6 MB each) | 7.6 s | 9.2 s | 11.4 s |
| Save those 20 images as a PDF (147 MB) | 2.8 s | 1.2 s | 1.4 s |
| Open a form with 600 fields | 1.2 s | 1.7 s | 2.4 s |
| Save that form with 500 answers | 3.5 s | 5.1 s | 6.9 s |
| Compare the text of two 500-page PDFs | 2.3 s | 4.2 s | 14.2 s |
| Compare how one page pair looks (two different scans) | 0.8 s | 1.2 s | 1.0 s |

Chromium's JavaScript memory use was about 550 MB after the merge. Phone layouts were tested with emulated screen sizes, not real phones.
Low-memory devices weren't measured, so expect lower limits there.

## Tests

```sh
cd frontend
npx playwright install chromium firefox webkit   # once
npm test           # unit tests (Vitest)
npm run e2e        # browser tests on Chromium, Firefox and WebKit; starts or reuses the dev server
npm run perf       # large-file timings; results in test-results/perf-*.json
npm run fixtures   # writes the synthetic test PDFs to fixtures/ (the e2e tests do this automatically)
npm run lint
```

To test a production build, run `npm run build && npm run preview` in one terminal, then run `BASE_URL=http://localhost:4173 npm run e2e` in another.
To test the one-click setup, start it and use `BASE_URL=http://localhost:8321`. This also runs the Compress, OCR, Office, password and Edit text tests that need the real service.
Tests that import app source modules, or use the dev-only placement page, are skipped against a production build.

Tools that aren't released yet are routed at `/__dev/<slug>` on the dev server. To test them in a production build,
run `npm run build:preview-tools`, then add `PREVIEW_TOOLS=1` to the command above.

The browser tests:
- reopen every output with pdf.js (an independent parser) and check page order, size, rotation, crop area and text
- check that no request could carry document data off the device (the tools that use the local service have their own tests)
- run an axe accessibility scan (WCAG 2.1 A/AA) on every screen
- check keyboard reordering, phone-sized screens and reduced motion
- for signatures, stamps, watermarks and page numbers, check that each mark in the exported file sits where the preview showed it, the right way up,
  on pages rotated 0/90/180/270° with and without a crop offset
- for forms, check that each answer in the exported file sits inside the box the preview showed
- test drawing with a finger only in Chromium, because Playwright sends multi-point touch only through Chromium's CDP.
  Placing marks by tapping is tested in all three browsers.

All test PDFs are synthetic and generated by `scripts/make-fixtures.mjs`. They include a properly AES-256-encrypted file.

**Known test quirks (Windows):**
- **Rare unit-test failure:** occasionally every unit test file fails at once with "failed to find the current suite". Run the tests again.
- **Single-file runs:** running one test file by path (`npx vitest run src/lib/ranges.test.ts`) fails when the terminal opens the project
  as `d:\` instead of `D:\`. Run the full `npm test`, or open the terminal at `D:\`.
- **WebKit and links:** WebKit (Safari) doesn't move keyboard focus to links with Tab, so the skip-link check runs only in Chromium and Firefox.

## Project layout

```
Start PDF Toolkit.cmd   one-click start (runs backend/start.py)
backend/                local service for the Phase 5 and 6 tools
frontend/
  src/tools/        one folder per tool, and the tool registry
  src/components/   file picker, page thumbnails, viewer, export panel, error display, placement editor
  src/lib/          PDF loading, export, page ranges, page model, undo/redo, file naming, ZIP,
                    placement geometry, mark export, image conversion,
                    signature, stamp, watermark and header/footer helpers,
                    form reading and saving, text and visual comparison
  e2e/              Playwright tests        scripts/  fixtures, pdf.js asset copy, perf runner
```

## Dependencies

All versions are pinned exactly in `frontend/package-lock.json`.

| Package | Version | License | Used for |
| --- | --- | --- | --- |
| pdfjs-dist | 6.5.438 | Apache-2.0 | Rendering and thumbnails (worker and data bundled locally) |
| pdf-lib | 1.17.1 | MIT | Copying, rotating and saving pages; drawing signatures, stamps, watermarks and page numbers; filling forms |
| @pdf-lib/fontkit | 1.1.1 | MIT | Embedding and subsetting fonts for all added text |
| @expo-google-fonts/dancing-script, great-vibes, caveat | 0.4.2 / 0.4.1 / 0.4.2 | MIT (package), OFL-1.1 (fonts) | Typed-signature fonts |
| @expo-google-fonts/inter | 0.4.3 | MIT (package), OFL-1.1 (font) | Stamp, watermark and page number font |
| @expo-google-fonts/tinos | 0.4.2 | MIT (package), OFL-1.1 (font) | Times-style font for page numbers, headers and footers |
| @dnd-kit/core, sortable, utilities | 6.3.1 / 10.0.0 / 3.2.2 | MIT | Drag and keyboard reordering |
| fflate | 0.8.4 | MIT | ZIP output |
| diff | 9.0.0 | BSD-3-Clause | Word differences in Compare PDFs |
| react, react-dom | 19.3.1 | MIT | UI |
| react-router | 8.5.4 | MIT | Tool URLs |
| framer-motion | 15.0.2 | MIT | Page transitions (respects reduced motion) |
| @fontsource-variable/inter | 5.3.2 | OFL-1.1 | Bundled Inter font |
| tailwindcss, @tailwindcss/vite | 4.3.5 | MIT | Styling |
| vitest, @playwright/test | 5.1.2 / 1.66.0 | MIT / Apache-2.0 | Tests (dev only) |
| @axe-core/playwright | 4.14.1 | MPL-2.0 | Accessibility scan (dev only) |

pdf-lib has had no release since 2021. Phase 4 reviewed its form handling: it gets grouped checkboxes, option values, `₱`, text sizes and
flattening wrong in some files, so `src/lib/forms.ts` does those parts itself.
