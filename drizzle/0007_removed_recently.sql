-- Prices and comments removed within a day of being added, kept only until that day is over so the daily limits still count them.
CREATE TABLE IF NOT EXISTS removed_recently (owner TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(kind, ref));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS removed_recently_owner ON removed_recently(owner, kind, at);
