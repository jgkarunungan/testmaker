# School Word exam template

The JSON manifest retains Word package components from the user-supplied SHS_PKALP_TE2_SY2026-2027.docx. It contains a single set of question/choice prototypes and editable metadata placeholders, never the original 60-question exam. No template processing service, AI call, CDN or ZIP dependency is required.

Page size is 12242 by 18722 twips (about 8.5 by 13 inches), not A4. Margins are 720 twips, with 709 top after the opening section. Header/footer offsets are 144 twips. The opening school header uses both original logos, school/division names and the school year. The original student-information drawing/table includes its legacy Word fallback. Body questions are Arial 11pt; choices are Arial 11pt bold italic. The centered exam heading, subject, grade and instructions are Arial 13pt bold. Header font/geometry, styles, numbering, fonts, theme, relationships and other untouched parts are retained.

The source header said SY 2025-2026 despite the file name. Exports use the saved assessment's year and snapshot subject/term, not whichever subject is currently selected. Grade, teacher, school/division, instructions and per-exam headings are editable through Word details. Existing complete exams can be exported without regenerating them.

Short choices use the original two-column continuous-section pattern, A/B on the left and C/D on the right. A conservative length threshold retains longer choices at full width. New questions clone source formatting, preserve saved item/option order and use continuous native Word numbering. Keep properties prevent orphaned choices where the complete question fits a page. The signature follows the last item rather than relying on the source's 29 manually entered blank paragraphs. Pagination varies with question length; the source's 11 pages are not a fixed output requirement.

Only document.xml, header2.xml, settings.xml and footer1.xml change at runtime. Word refreshes the native PAGE/NUMPAGES fields when opened. Source personal document properties are sanitized in the manifest. Student exports omit all keys, rationales, Bloom labels and competency headings; unfinished exams cannot be exported as finalized student papers.

Automatic download is enabled by default for newly saved complete exams and can be disabled in Word export defaults. Default preferences are local to a browser. Each exam's Word details are saved in its history/JSON data and therefore travel with the existing cloud/workspace sync. A failed or browser-blocked download never removes or changes the saved questions; DOCX retries the export.

Validation:
- `node --test tests/*.test.cjs`
- `node tests/browser-smoke.cjs`
- `node tests/docx-browser.cjs`
- Optionally set TESTMAKER_DOCX_FIXTURE to a full-assessment JSON path for the browser test.
- Browser test writes a QA sample to .artifacts/docx-template/TestMaker-School-Exam.docx.
- The implementation was rendered through Microsoft Word to PDF and every page inspected as a PNG. Both template and generated output retain source page geometry and Word assets. The original Desktop file was opened read-only and its SHA256 was unchanged.

Source SHA256: EA3D7010D02D33C56DAF0BC6D345C4A65C8410BA3223CF6729CE4827A99B22C5.
