-- Finds a device's own comment reports quickly (the first-visit person check looks there).
CREATE INDEX IF NOT EXISTS comment_reports_owner ON comment_reports(owner);
