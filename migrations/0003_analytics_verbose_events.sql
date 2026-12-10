PRAGMA defer_foreign_keys = ON;

CREATE TABLE analytics_events_v2 (
  id TEXT PRIMARY KEY NOT NULL,
  created_at TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (length(event_type) BETWEEN 1 AND 48),
  session_id TEXT NOT NULL,
  path TEXT NOT NULL,
  data_json TEXT NOT NULL
);

INSERT INTO analytics_events_v2 (id, created_at, event_type, session_id, path, data_json)
SELECT id, created_at, event_type, session_id, path, data_json FROM analytics_events;

CREATE TABLE analytics_query_periods_v2 (
  event_id TEXT NOT NULL REFERENCES analytics_events_v2(id) ON DELETE CASCADE,
  period INTEGER NOT NULL CHECK (period BETWEEN 1 AND 13),
  PRIMARY KEY (event_id, period)
);

INSERT INTO analytics_query_periods_v2 (event_id, period)
SELECT event_id, period FROM analytics_query_periods;

DROP TABLE analytics_query_periods;
DROP TABLE analytics_events;

ALTER TABLE analytics_events_v2 RENAME TO analytics_events;
ALTER TABLE analytics_query_periods_v2 RENAME TO analytics_query_periods;

CREATE INDEX IF NOT EXISTS analytics_events_created_at_idx ON analytics_events(created_at);
CREATE INDEX IF NOT EXISTS analytics_events_type_idx ON analytics_events(event_type, created_at);
CREATE INDEX IF NOT EXISTS analytics_events_session_idx ON analytics_events(session_id, created_at);
CREATE INDEX IF NOT EXISTS analytics_query_periods_period_idx ON analytics_query_periods(period);

PRAGMA defer_foreign_keys = OFF;
