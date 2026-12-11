-- Aggregate-only statistics. Legacy events remain read-only until normal expiry.
CREATE TABLE IF NOT EXISTS daily_statistics (
 day TEXT NOT NULL,event TEXT NOT NULL,page TEXT NOT NULL DEFAULT '',course TEXT NOT NULL DEFAULT '',
 difficulty TEXT NOT NULL DEFAULT '',fleet INTEGER NOT NULL DEFAULT 0,rules TEXT NOT NULL DEFAULT '',
 drill TEXT NOT NULL DEFAULT '',outcome TEXT NOT NULL DEFAULT '',n INTEGER NOT NULL DEFAULT 0,
 duration_total INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(day,event,page,course,difficulty,fleet,rules,drill,outcome)
);
