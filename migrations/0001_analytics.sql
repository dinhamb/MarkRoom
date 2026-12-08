CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, ts INTEGER NOT NULL, visitor TEXT NOT NULL, session TEXT NOT NULL, event TEXT NOT NULL, course TEXT, difficulty TEXT, fleet INTEGER, rules TEXT, drill TEXT, duration INTEGER, outcome TEXT, attempt TEXT);
CREATE INDEX IF NOT EXISTS events_ts ON events(ts);
CREATE INDEX IF NOT EXISTS events_visitor ON events(visitor,ts);
CREATE INDEX IF NOT EXISTS events_attempt ON events(attempt,event);
