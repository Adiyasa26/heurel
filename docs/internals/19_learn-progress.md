# Learn progress

A learner's results live in `progress.sqlite` in the course's private folder, not in the Heurel
database. The folder then answers whose results these are: copying, moving, or restoring a course
takes them along, development and installed apps see the same ones, and one damaged file costs one
course. There is no central table to keep in step, so do not add one for anything but a cache.

## Never lose results

- **"Cannot be opened" is not "missing".** Windows scanners, sync programs, and backups lock files
  for a moment. Only an absent or empty file is missing. Anything else is an error, and an error never
  allows an import, a replacement, or the removal of a folder.
- The file is opened for one read or one save and closed again, or Windows could not move or delete
  the course. That is also why it does not use WAL. A journal left by a crash belongs to SQLite.
- [Safety copies](../../apps/server/src/learn/LearnSafetyCopies.ts) lie outside the course, because
  `git clean`, a tutor, or the learner can remove the private folder.
- Heurel uses other results only after the learner chose them. A copy that fits is offered, never
  taken, and what the course had before stays in the list.
- Every choice, even of the results already in the folder, gives them a new results key. Whatever
  the learner does to them carries the key they were read with and is refused under another one,
  because a second window or app cannot know that the learner chose in the first. So only the learner
  moves an answer across. The tutor's tools send no key: they work with the results of now.
- An answer that could not be saved keeps all newer ones of its course behind it. Sent out of order,
  an old answer would take back what a newer one finished.
- Known limit: when the connection breaks after a save and before its reply, the client sends the answer
  again and it counts twice, for example as two reviews. Nothing is lost, so answers have no id yet.
- An import or a format update compares every field with what it read before it commits.

`identity.json` version 3 locks out a Heurel from before this file: it cannot read that version, so it
cannot go on writing the old JSON and split the results. The old JSON stays as it was. For the way
back, [learn-progress-to-json.ts](../../apps/server/scripts/learn-progress-to-json.ts) makes a copy of
the course that such an app can open.

## A course follows its chat

A run that ends does not decide what becomes of a course that is being made or a staged chapter that
is being written: its tutor's chat can go on after a usage limit, a restart, or a message from the
learner. So every event only makes Learn
[look at the chat as it is now](../../apps/server/src/learn/LearnDraftService.ts) (and the same for
[staged chapters](../../apps/server/src/learn/LearnChapterWriter.ts)), and a course or chapter that
failed or paused is working again as soon as its chat works. Only work that is ready stays ready.
What must not go on, for example because another tutor takes over, needs a
[closed chat](../../apps/server/src/learn/LearnChats.ts): `closedAt` says that the chat was given up,
not that it is quiet. Whoever starts another tutor in the folder, or deletes it, waits until it is.

## Which lesson is it

Results belong to a lesson ID that Heurel makes, because tutors rename lessons freely. The
[rules](../../apps/server/src/learn/learnLessonRules.ts) match the whole map at once and prefer a new
empty lesson over a guess: results on the wrong lesson are worse than results that the checker asks
the tutor about. The rules, the checker's messages, and the tutor's instructions rely on each other,
so change them together.

Heurel writes the IDs into `tree.json` only in courses that it made, and only while no agent works
there. Everywhere else they stay in the progress file, also in an older course whose Git history
Heurel took over.

A request names the lesson by its ID as well as its name, since a check can take minutes and end
after a rename. The reply to a course read carries `resultsIssue` only for clients that say they can
show it. Others get an error, because without it a course would look like one nobody studied.
