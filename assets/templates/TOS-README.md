# Excel TOS template

Source: user-supplied TOS_JGB_1STERM_PKALP.xlsx, opened read-only on the Desktop.
Both original sheets and their names are retained, populated with the current assessment. The original previous-exam records are removed from the distributed manifest. Styles, theme, merged headings, column widths, signature shapes, approver and landscape A4 settings are retained.

The existing browser ZIP writer and XML APIs populate this local template without a new dependency, API call or server. The artifact dependency runtime was unavailable in the Windows IDE environment; native Microsoft Excel was used to render and recalculate the output.

Each saved competency has its own row in exam order, including identically titled records. Columns E–J contain actual global question positions by Remembering, Understanding, Applying, Analyzing, Evaluating and Creating. Consecutive positions use ranges. Unknown levels and incomplete exams are rejected. No questions are invented or relabeled to match a target percentage.

Time is labeled hours, matching app inputs. Numeric percentages use teaching hours divided by total hours; formulas and numeric caches are stored. Totals use SUM formulas. Column group headings identify Bloom groupings instead of asserting that a Bloom level guarantees difficulty. The original second sheet's borderless descriptions receive the matching first-sheet body borders.

Capacity extends beyond the original eight body rows. Totals, lower merges, signatures and dimensions shift with additional rows. Descriptions and placements receive content-dependent row heights. Printing fits the page width, with height allowed to extend to additional pages instead of shrinking everything onto one page.

Use TOS Excel in the saved exam toolbar. CSV remains available separately. No regeneration is needed.

Validation: node tests/tos-browser.cjs (synthetic fixture by default).
Set TESTMAKER_TOS_FIXTURE to a full assessment JSON to test actual exam data.
Tests cover both sheets, six competencies, 42 hours, 60 items, formulas, twelve-competency extension and incomplete coverage. The actual export was opened, recalculated and rendered with Microsoft Excel. The Desktop original is never saved.
