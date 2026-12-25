-- The made-up course of learnProgressRecords.ts as version 1 stored it. Never changes.
CREATE TABLE course (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  uid TEXT NOT NULL,
  course_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  rev INTEGER NOT NULL,
  results_key TEXT NOT NULL
) STRICT;
CREATE TABLE summary (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  title TEXT NOT NULL,
  saved_at TEXT NOT NULL,
  finished INTEGER NOT NULL,
  total INTEGER NOT NULL,
  active_slug TEXT,
  active_title TEXT,
  next_slug TEXT,
  next_title TEXT,
  last_active_at TEXT,
  intro_seen_at TEXT,
  handoff TEXT,
  result_slugs TEXT NOT NULL
) STRICT;
CREATE TABLE lessons (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL,
  map_id TEXT,
  added_rev INTEGER NOT NULL,
  removed_rev INTEGER
) STRICT;
CREATE TABLE lesson_names (
  slug TEXT NOT NULL,
  lesson_id TEXT NOT NULL REFERENCES lessons (id),
  PRIMARY KEY (slug, lesson_id)
) STRICT, WITHOUT ROWID;
CREATE TABLE progress (
  lesson_id TEXT PRIMARY KEY REFERENCES lessons (id),
  data TEXT NOT NULL
) STRICT;
CREATE TABLE history (
  seq INTEGER PRIMARY KEY,
  lesson_id TEXT NOT NULL REFERENCES lessons (id),
  at TEXT NOT NULL,
  checked TEXT,
  quiz TEXT,
  evidence TEXT
) STRICT;
CREATE TABLE mistakes (
  seq INTEGER PRIMARY KEY,
  lesson_id TEXT NOT NULL REFERENCES lessons (id),
  data TEXT NOT NULL
) STRICT;
CREATE TABLE disputes (
  seq INTEGER PRIMARY KEY,
  lesson_id TEXT NOT NULL REFERENCES lessons (id),
  data TEXT NOT NULL
) STRICT;
CREATE TABLE routes (
  seq INTEGER PRIMARY KEY,
  data TEXT NOT NULL
) STRICT;
CREATE TABLE state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX lessons_current ON lessons (slug) WHERE removed_rev IS NULL;
CREATE INDEX history_lesson ON history (lesson_id, seq);
INSERT INTO course (id, uid, course_id, version, rev, results_key) VALUES (1, 'uid-sample', 'sample', 1, 1, 'first');
INSERT INTO summary (id, title, saved_at, finished, total, active_slug, active_title, next_slug, next_title, last_active_at, intro_seen_at, handoff, result_slugs) VALUES (1, 'Sample course', '2026-05-03T10:00:00.000Z', 1, 3, 'loops', 'Loops', NULL, NULL, '2026-05-01T10:40:00.000Z', '2026-05-01T10:00:00.000Z', 'Stopped at quotes', '["loops","history","ghost","intro"]');
INSERT INTO lessons (id, slug, map_id, added_rev, removed_rev) VALUES ('fc6c0890-a94c-4dbf-8639-f88a360050e2', 'intro', NULL, 1, NULL);
INSERT INTO lessons (id, slug, map_id, added_rev, removed_rev) VALUES ('3573c97d-91ca-4421-8ecf-f3a7988bfd0e', 'loops', NULL, 1, NULL);
INSERT INTO lessons (id, slug, map_id, added_rev, removed_rev) VALUES ('5a066243-1b13-4780-a8e3-38b00523e2fb', 'unread', NULL, 1, NULL);
INSERT INTO lessons (id, slug, map_id, added_rev, removed_rev) VALUES ('394f276c-8b6c-40e7-95f7-e1d9489eefad', 'history', NULL, 0, 0);
INSERT INTO lessons (id, slug, map_id, added_rev, removed_rev) VALUES ('d316f3f5-4ff0-4aea-b16e-4f63c96f4fbe', 'ghost', NULL, 0, 0);
INSERT INTO lesson_names (slug, lesson_id) VALUES ('ghost', 'd316f3f5-4ff0-4aea-b16e-4f63c96f4fbe');
INSERT INTO lesson_names (slug, lesson_id) VALUES ('history', '394f276c-8b6c-40e7-95f7-e1d9489eefad');
INSERT INTO lesson_names (slug, lesson_id) VALUES ('intro', 'fc6c0890-a94c-4dbf-8639-f88a360050e2');
INSERT INTO lesson_names (slug, lesson_id) VALUES ('loops', '3573c97d-91ca-4421-8ecf-f3a7988bfd0e');
INSERT INTO lesson_names (slug, lesson_id) VALUES ('unread', '5a066243-1b13-4780-a8e3-38b00523e2fb');
INSERT INTO progress (lesson_id, data) VALUES ('3573c97d-91ca-4421-8ecf-f3a7988bfd0e', '{"hintLevel":2,"twinRep":{"id":"twin-1","conceptTag":"loop","prompt":"Again, with other numbers","status":"pending","createdAt":"2026-05-01T10:08:00.000Z","lastCheck":{"passed":false,"exitCode":null,"output":"ok\n„Ünïcode“ \u0000","truncated":false,"usedDirenv":false,"ranAt":"2026-05-01T10:05:00.000Z","verifier":"quiz","score":0.75,"outcomeStatus":"passed","variant":"main","assessmentRevision":"rev-1","sandboxed":true},"assistedPassAt":"2026-05-01T10:09:00.000Z","startedAt":"2026-05-01T10:10:00.000Z","lessonId":"3573c97d-91ca-4421-8ecf-f3a7988bfd0e"},"lastCheck":{"passed":true,"exitCode":0,"output":"ok\n„Ünïcode“ \u0000","truncated":false,"usedDirenv":false,"ranAt":"2026-05-01T10:05:00.000Z","verifier":"quiz","score":0.75,"outcomeStatus":"passed","variant":"main","assessmentRevision":"rev-1","sandboxed":true},"completedStepIds":["step-1","step-2"],"readAt":"2026-05-01T10:06:00.000Z"}');
INSERT INTO progress (lesson_id, data) VALUES ('fc6c0890-a94c-4dbf-8639-f88a360050e2', '{"hintLevel":0,"fsrs":{"stability":2.5,"difficulty":5.1,"retrievability":0.9,"dueAt":"2026-05-01T10:50:00.000Z","lastReviewedAt":"2026-05-01T10:05:00.000Z","reps":3,"lapses":1,"isDue":false},"lastCheckCriteria":[{"label":"Prints","passed":true,"detail":"yes"}],"testedOut":true}');
INSERT INTO progress (lesson_id, data) VALUES ('394f276c-8b6c-40e7-95f7-e1d9489eefad', '{"hintLevel":4}');
INSERT INTO history (seq, lesson_id, at, checked, quiz, evidence) VALUES (1, '3573c97d-91ca-4421-8ecf-f3a7988bfd0e', '2026-05-01T10:03:00.000Z', '{"ranAt":"2026-05-01T10:03:00.000Z","passed":false,"reasonCode":"exit_nonzero","misconceptionTag":"off-by-1"}', NULL, NULL);
INSERT INTO history (seq, lesson_id, at, checked, quiz, evidence) VALUES (2, '3573c97d-91ca-4421-8ecf-f3a7988bfd0e', '2026-05-01T10:04:00.000Z', '{"ranAt":"2026-05-01T10:04:00.000Z","passed":false}', NULL, NULL);
INSERT INTO history (seq, lesson_id, at, checked, quiz, evidence) VALUES (3, '3573c97d-91ca-4421-8ecf-f3a7988bfd0e', '2026-05-01T10:04:00.000Z', '{"ranAt":"2026-05-01T10:04:00.000Z","passed":true,"variant":"twin"}', NULL, NULL);
INSERT INTO history (seq, lesson_id, at, checked, quiz, evidence) VALUES (4, '3573c97d-91ca-4421-8ecf-f3a7988bfd0e', '2026-05-01T10:02:00.000Z', NULL, '{"ranAt":"2026-05-01T10:02:00.000Z","passed":false,"answers":[{"questionId":"q1","passed":false}]}', NULL);
INSERT INTO history (seq, lesson_id, at, checked, quiz, evidence) VALUES (5, '3573c97d-91ca-4421-8ecf-f3a7988bfd0e', '2026-05-01T10:05:00.000Z', '{"ranAt":"2026-05-01T10:05:00.000Z","passed":true,"outcomeStatus":"passed","assessmentRevision":"rev-1"}', '{"ranAt":"2026-05-01T10:05:00.000Z","passed":true,"assisted":true,"answers":[{"questionId":"q1","passed":true,"answer":"for"}]}', '{"id":"e-late","kind":"check_result","observedAt":"2026-05-01T10:05:00.000Z","assessmentRevision":"rev-1","variant":"main","verdict":"supports","assessor":"deterministic","assistance":"none","environmentValid":true}');
INSERT INTO history (seq, lesson_id, at, checked, quiz, evidence) VALUES (6, '3573c97d-91ca-4421-8ecf-f3a7988bfd0e', '2026-05-01T10:04:00.000Z', NULL, NULL, '{"id":"e-twice","kind":"check_result","observedAt":"2026-05-01T10:04:00.000Z","verdict":"contradicts","assessor":"deterministic","assistance":"none","environmentValid":true}');
INSERT INTO history (seq, lesson_id, at, checked, quiz, evidence) VALUES (7, 'fc6c0890-a94c-4dbf-8639-f88a360050e2', '2026-05-01T10:01:00.000Z', NULL, NULL, '{"id":"e-guess","kind":"prediction_wager","observedAt":"2026-05-01T10:01:00.000Z","verdict":"supports","assessor":"deterministic","assistance":"none","environmentValid":true,"confidence":"guessing","challengeInstanceId":"challenge-1","selectedOptionId":"b","correct":false}');
INSERT INTO history (seq, lesson_id, at, checked, quiz, evidence) VALUES (8, '3573c97d-91ca-4421-8ecf-f3a7988bfd0e', '2026-05-01T10:03:00.000Z', NULL, NULL, '{"id":"e-first","kind":"transfer_attempt","observedAt":"2026-05-01T10:03:00.000Z","criterionId":"c1","verdict":"supports","assessor":"deterministic","assistance":"none","environmentValid":true}');
INSERT INTO history (seq, lesson_id, at, checked, quiz, evidence) VALUES (9, 'd316f3f5-4ff0-4aea-b16e-4f63c96f4fbe', '2026-05-01T10:05:00.000Z', NULL, NULL, '{"id":"e-ghost","kind":"explanation","observedAt":"2026-05-01T10:05:00.000Z","verdict":"supports","assessor":"deterministic","assistance":"none","environmentValid":true,"summary":"Said it well"}');
INSERT INTO history (seq, lesson_id, at, checked, quiz, evidence) VALUES (10, 'fc6c0890-a94c-4dbf-8639-f88a360050e2', '2026-05-01T10:05:00.000Z', '{"ranAt":"2026-05-01T10:05:00.000Z","passed":true,"sandboxed":false}', NULL, NULL);
INSERT INTO history (seq, lesson_id, at, checked, quiz, evidence) VALUES (11, '394f276c-8b6c-40e7-95f7-e1d9489eefad', '2026-05-01T10:01:00.000Z', '{"ranAt":"2026-05-01T10:01:00.000Z","passed":true}', NULL, NULL);
INSERT INTO mistakes (seq, lesson_id, data) VALUES (1, '3573c97d-91ca-4421-8ecf-f3a7988bfd0e', '{"id":"mistake-1","category":"concept","summary":"Counts from one","detail":"Starts at 1","status":"active","cleanReps":0,"requiredCleanReps":2,"createdAt":"2026-05-01T10:03:00.000Z","updatedAt":"2026-05-01T10:03:00.000Z"}');
INSERT INTO mistakes (seq, lesson_id, data) VALUES (2, 'fc6c0890-a94c-4dbf-8639-f88a360050e2', '{"id":"mistake-2","category":"system","summary":"","status":"resolved","cleanReps":2,"requiredCleanReps":2,"createdAt":"2026-05-01T10:02:00.000Z","updatedAt":"2026-05-01T10:05:00.000Z"}');
INSERT INTO disputes (seq, lesson_id, data) VALUES (1, '3573c97d-91ca-4421-8ecf-f3a7988bfd0e', '{"id":"dispute-1","criterionId":"c1","learnerClaim":"My answer was right","status":"upheld","createdAt":"2026-05-01T10:04:00.000Z","updatedAt":"2026-05-01T10:07:00.000Z","resolutionNote":"It was"}');
INSERT INTO routes (seq, data) VALUES (1, '{"id":"route-1","name":"Short way","createdAt":"2026-05-01T10:11:00.000Z","updatedAt":"2026-05-01T10:12:00.000Z","goalId":"3573c97d-91ca-4421-8ecf-f3a7988bfd0e","stepIds":["fc6c0890-a94c-4dbf-8639-f88a360050e2","3573c97d-91ca-4421-8ecf-f3a7988bfd0e"]}');
INSERT INTO routes (seq, data) VALUES (2, '{"id":"route-2","name":"Old way","forkedFrom":"route-1","deactivatedAt":"2026-05-01T10:14:00.000Z","createdAt":"2026-05-01T10:13:00.000Z","updatedAt":"2026-05-01T10:14:00.000Z","stepIds":["394f276c-8b6c-40e7-95f7-e1d9489eefad","fc6c0890-a94c-4dbf-8639-f88a360050e2"]}');
INSERT INTO state (id, data) VALUES (1, '{"depth":"guided","lastSessionHandoff":{"summary":"Stopped at quotes","updatedAt":"2026-05-01T10:39:00.000Z","lessonId":"fc6c0890-a94c-4dbf-8639-f88a360050e2"},"lastActiveAt":"2026-05-01T10:40:00.000Z","introSeenAt":"2026-05-01T10:00:00.000Z","activeRoute":{"kind":"goal","goalId":"3573c97d-91ca-4421-8ecf-f3a7988bfd0e"},"activeLessonId":"3573c97d-91ca-4421-8ecf-f3a7988bfd0e"}');
