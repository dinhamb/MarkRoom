-- Programme 030: only aggregate source categories for Outback Enquiries.
-- No visitor, session, attempt ID, full referrer URL or hostname.
CREATE TABLE IF NOT EXISTS daily_referrers (
  day TEXT NOT NULL,
  game TEXT NOT NULL,
  source TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(day,game,source)
);
