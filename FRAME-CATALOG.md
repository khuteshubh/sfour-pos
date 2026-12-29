# Frame catalog

The Frames screen is available from Masters to the owner. Frames are products, so they can be used in existing billing and purchase entry screens. The frame list shows low-stock alerts when quantity is at or below the configured threshold. Use Adjust to record a reason and History to see stock movements, the user and time.

## Import

Use **Import template** on the Frames screen to save a CSV example. Import accepts CSV or XLSX, using the first worksheet and its first row as headers. The original section 5 specification was not supplied, so the following columns are supported.

| Column | Requirement | Meaning |
| --- | --- | --- |
| brand | Required | Brand name |
| model | Required | Model identifier |
| size | Required | Frame size, such as 52-18-140 |
| mrp | Required | Non-negative maximum retail price |
| colour | Optional | Colour |
| shape | Optional | Frame shape |
| gender | Optional | Gender |
| price | Optional | Selling price, defaults to MRP |
| barcode | Optional | Unique printable ASCII code, generated when blank |
| stockQty | Optional | Opening quantity, defaults to 0 |
| lowStockAt | Optional | Alert threshold, defaults to 10 |

Headers are case-insensitive and ignore spaces, hyphens and underscores. Format barcode and size columns as text in Excel to preserve leading zeros. Import supports up to 5,000 rows and 11 MB. Each valid row creates a product and records opening stock in the ledger. Duplicate barcodes and invalid rows are reported and skipped. Import does not update existing products. Review the result before retrying failed rows.

## Photos

JPEG and PNG uploads are stored on the server PC under C:\DairyData\photos by default. Only the file path is stored in SQLite. The server process needs write access to this directory. Set FRAME_PHOTO_DIR on the server to use another location. Back up the photo directory alongside the database. Replacing a photo leaves the previous file in the directory for recovery.

## Labels

Select frames and choose Print labels. Set width, height, copies and the Windows printer name. Leave the name blank to request the print dialog. Choose Label printer for individual labels or A4 sticker sheet for a grid. For A4, set the left and top margins, gap and starting slot to match the physical sheet. Slots are filled left to right. Print a test sheet and check barcode scanning before printing a large batch. Label settings are saved on the counter PC.

## Deployment

Back up the existing database before upgrading. Apply the included Prisma migration on the server before starting the updated server. For development, run Prisma migrate deploy with the correct DATABASE_URL and schema path. The packaged main-PC startup already runs migrations. Update all counter PCs to the matching desktop build.

## Verification

After installing dependencies and generating the Prisma client, run `npm run test:frames` from the repository root. The suite creates a temporary SQLite database and photo folder, exercises the frame and purchase workflows, and imports 650 synthetic rows. It uses a temporary localhost port. It does not print labels or change the live database.

For a hardware check, print one label on each intended printer and scan it into the billing screen. Check A4 alignment on plain paper before using sticker stock.
