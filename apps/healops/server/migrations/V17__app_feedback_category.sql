ALTER TABLE aiops.app_feedback
    ADD COLUMN IF NOT EXISTS category VARCHAR(80) NOT NULL DEFAULT 'Otro';

CREATE INDEX IF NOT EXISTS idx_app_feedback_category
    ON aiops.app_feedback (category);
