# Optical desk

Open Optical desk from Billing. Search customers by mobile or name, create a
customer, and save a prescription. Prescription records remain available in
that customer's history. SPH, CYL and ADD use quarter-diopter steps. AXIS must
be an integer from 0 to 180 and is required for nonzero CYL.

Create an order with a saved prescription, products and services, discount,
expected delivery and optional split advance. Payments can be added from the
order board. Delivery requires a zero balance. Status changes are recorded in
the order history. Select quantities to return against the original invoice.
For an exchange, return the original items and create a replacement sale.

Invoice PDF previews support A4 and A5. Configure the logo path, terms and
warranty in Optical desk settings. PDFs are saved on the server in
`optical-invoices` next to the database, or in `SFOUR_INVOICE_DIR` if set.
Use Save PDF to copy a file to a counter PC for WhatsApp attachment. WhatsApp
links open a prefilled message for staff to send manually.

The Frames screen provides a CSV/XLSX template, preview, validation and import.
Use `eye_size,bridge,temple` or a combined size such as `52-18-140`.
Blank barcodes receive sequential FR codes. Imported quantities create OPENING
ledger entries. Photo filenames can match a unique barcode or model number.
Select filtered frames to print labels.

Optical reports export to Excel. Profit uses the cost recorded at sale time
and reports missing cost coverage separately. Reports exclude returned units.

## Automated checks

Build the server, then run `node apps/server/tests/optical.integration.cjs`.
The test creates a temporary database, imports 650 synthetic frames, simulates
100 sales, checks delivery and returns, generates PDF and Excel files, and
checks a restored snapshot. It does not use a customer database.

Validate the migration on a copy of the actual dairy database and test the
packaged installer on a clean Windows PC before rollout. The real frame
spreadsheet and customer database are required for final acceptance.
