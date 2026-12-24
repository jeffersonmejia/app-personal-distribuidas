ALTER TABLE aiops.supervised_applications
    DROP CONSTRAINT IF EXISTS supervised_applications_scrape_interval_seconds_check,
    ADD CONSTRAINT supervised_applications_scrape_interval_seconds_check
        CHECK (scrape_interval_seconds BETWEEN 1 AND 3600);
