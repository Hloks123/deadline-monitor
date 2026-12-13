# Secure payslip storage

## Current Phase 5 acceptance status

No payslip generation, payroll record, issued PDF, or payroll amount was
changed in this remediation batch. Automated payroll export tests passed in
the earlier validation run; the current full unit suite also passes. The
actual Modern, Classic and Executive PDFs, ZIP contents, and Excel workbook
were not generated and inspected in this batch. The previous visual review
was partial, so visual parity and export acceptance remain **BLOCKED** rather
than verified. See the Phase 5 acceptance report for the current release
decision.

The Company Workspace Documents page links to the dedicated **Payroll / Payslips** area. The five tabs are Overview, Generate, Saved Payslips, Templates, and Access. The generator and saved-payslip table are not embedded in the main Documents page. Overview totals and latest payroll period come from the server; employee counts are explicitly limited to the currently loaded history page.

Saved history supports employee-name and employee-number search, payroll-period ranges and selected months, generated-date ranges, server-side sorting and pagination, latest-version preview/download/edit, and retained issue history. Users with explicit payroll access can select payslips across pages or select all filtered records when there are no more than 50. The authenticated export API produces a ZIP of the latest private PDFs or an Excel workbook with payslip summaries and line items. Exports are limited to 50 records and checked against the selected Company Workspace and explicit payroll access. Payslip PDFs remain in the private `workspace-payslips` bucket and are streamed by authenticated API routes; they are not inserted into ordinary Workspace document tables or listings.

Every list, search, preview, download, generation, version, and removal operation checks the signed-in user’s active Workspace membership and explicit `payroll_access`. Saved Payslips keeps the selected Payroll Period as the required filter; Employee Number and Employee Name are optional. The period defaults to the latest available period, and clearing employee filters does not clear it. A matching-payslip count is shown. Choose **Create new version** for a saved payslip to append an issue without overwriting prior PDFs. Removing an item hides it from active search while retaining its issued versions.

The Excel template provides five worksheets: Employees, Payroll Periods, Earnings Detail, Deductions Detail, and Import Guide. Import validates structured rows and shows a review preview before adding them to the in-memory batch. Confirming the preview does not save payroll records; generation remains a separate explicit action. Legacy Earnings and Deductions sheet names and the prior single-sheet Payroll format remain supported.

Employer contributions are not yet represented in saved payroll JSON or the three PDF designs. Any populated Employer Contributions sheet is rejected with a row-level explanation and no workbook rows are added. Do not treat employer contributions as employee deductions or assume they have been imported. Department, payslip-design, and historical-version filters across the entire paginated dataset remain unavailable pending a safe latest-version query/index design.

Generation requires an employee name and number, payroll period, and at least one earning line with a description and valid amount. Deduction lines are optional, but each supplied line must have a description and valid amount, and total deductions cannot exceed gross earnings. Employee ID, income-tax number, department, payment date, and payroll frequency are optional; if an ID or tax number is entered, it must pass its format check (income-tax numbers must contain 10 digits). The Classic PDF shaded table header has no vertical dividers crossing its labels; column dividers remain in the data rows and totals.

The additive schema and private bucket are defined in `supabase/migrations/20261209125000_secure_workspace_payslips.sql`. Apply it to the intended Development database through the approved migration workflow before using saved history. This continuation changed application code only: no migration was applied, no payroll record was changed, and no browser or live export verification was performed.
