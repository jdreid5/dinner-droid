-- AlterTable
ALTER TABLE "UserProductChoice" ADD COLUMN "label" TEXT;

-- Seed UK supermarket retailers (idempotent and additive only)
INSERT OR IGNORE INTO "Retailer" ("slug", "name", "searchUrlTemplate", "createdAt", "updatedAt")
VALUES
    ('tesco', 'Tesco', 'https://www.tesco.com/shop/en-GB/search?query={query}', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    ('sainsburys', 'Sainsbury''s', 'https://www.sainsburys.co.uk/gol-ui/SearchResults/{query}', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    ('ocado', 'Ocado', 'https://www.ocado.com/search?q={query}', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    ('asda', 'Asda', 'https://groceries.asda.com/search/{query}', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    ('morrisons', 'Morrisons', 'https://groceries.morrisons.com/search?q={query}', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    ('waitrose', 'Waitrose', 'https://www.waitrose.com/ecom/shop/search?searchTerm={query}', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
