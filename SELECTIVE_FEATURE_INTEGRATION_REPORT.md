# Selective Feature Integration Report

## Scope and source

- Source branch: `origin/development`
- Source SHA: `1b9d437da49dffb7ea3526b7b4b54fc5182be900`
- Target base: `origin/main`
- Target SHA: `dbc76c027b826d72bb8e8b6fa3ede42ea0dbb68d`
- Merge-base: `dbc76c027b826d72bb8e8b6fa3ede42ea0dbb68d`
- Release branch: `release/round2-selected-features`
- Main/development history was not reset, rewritten, force-pushed, merged, or deployed.
- Working tree was clean before work began; no user changes were overwritten.

## Integration result

The release branch contains only:

1. Single Active Session for students.
2. Student Management / Student Learning Monitoring, including activity, progress, history, exercise submissions, daily study reporting, and admin course/student views.
3. Shared dependencies required by those two groups.

No literal cherry-pick was used because the source commits were mixed. Content was applied selectively from these commits:

- `1147045` — monitoring foundation; selected feature modules and integration hunks only.
- `b2db32d` — student activity and exercise submission tracking.
- `237fd19` — student exercise history API/UI.
- `7f9e91f` — history and monitoring view refinement.
- `bb12718` — daily study charts.
- `7f36e28` — chart labels.
- `9f69264` — learning progress and lesson roadmap.
- `1b9d437` — authentication/session core only, plus session tests and migration script.

The following were excluded: exercise import/spreadsheet editor, gamification, Learning Streak, Vocabulary Quest, rate limiting, Upstash/Redis, staging/preview diagnostics, unrelated deployment changes, and unrelated UI changes.

## Selective file groups

### Single Active Session

Backend: `authController.js`, `auth.js`, `protectedUploads.js`, `User.js`, `accountAccessPolicy.js`, `authSession.js`, `generateToken.js`, `jwt.js`, `authRoutes.js`, `adminController.js`, `LearningSession.js`, and the guarded `learningSessionController.js` changes.

Frontend: `App.jsx`, `authApi.js`, `axiosConfig.js`, `authStore.js`, `authEvents.js`, `SessionReplacementModal.jsx/.css`, and session E2E harnesses.

Tests/scripts: `authSession.test.js`, `singleActiveSession.integration.test.js`, `singleActiveSession.replica.integration.test.js`, and `ensureSingleActiveLearningSessionIndex.js`.

### Student Management

Backend: `adminLearningController.js`, `learningSessionController.js`, `LearningActivity.js`, `LearningProgress.js`, `LearningSession.js`, `StudentPresence.js`, `StudentDailyStudy.js`, `ExerciseSubmission.js`, `studentTracking.js`, `studentExerciseSubmissionController.js`, related admin/student routes, submission tracking in existing exercise controllers, and `seedMonitoringDemoData.js`.

Frontend: `learningApi.js`, learning/activity hooks, `StudentHistoryPage`, `ExerciseSubmissionTree`, admin monitoring/detail/course-report pages and styles, feature routes/navigation, and the existing exercise submission client changes.

## Database and compatibility

- MongoDB-only architecture retained; no Redis or Upstash dependency was added.
- Changes are additive: `User.authSession`, learning-session session fence/activity metadata, learning counters, and `Lesson.chapter`.
- A partial unique index is prepared for one active learning session per student: `learning_session_one_active_per_student`.
- `backend/src/scripts/ensureSingleActiveLearningSessionIndex.js` checks duplicates and supports an explicitly gated apply mode.
- No collection drop, document deletion, reset, destructive migration, payment/course/exercise/progress data rewrite, or production migration was performed.
- Legacy learning rows remain readable because `authSessionId` is nullable.

## Environment changes

Required existing backend secrets remain `MONGODB_URI`, `JWT_SECRET`, and `JWT_REFRESH_SECRET`.

Session rollout flags:

- `AUTH_SESSION_ENFORCEMENT_STUDENTS=true` — enforce one active student session.
- `AUTH_REFRESH_ROTATION=true` — enable refresh-token rotation and reuse fencing.
- `AUTH_LEGACY_JWT_MIGRATION=true` — keep the compatibility window before strict enforcement.

Frontend:

- Existing `VITE_API_URL` remains the API endpoint.
- `VITE_ENABLE_STUDENT_MONITORING=true` is required to expose the new admin monitoring UI in a production build; the code default remains off for production safety.

No `.env`, credential, secret, backup, or test artifact was added.

## Verification

PASS results actually run:

- Auth-session unit: 3/3.
- Single Active Session integration: 3/3.
- Two-app MongoDB replica-set session authority: 1/1.
- Student Monitoring integration: 12/12.
- Backend Phase 1: 19/19.
- Backend Phase 2: 20/20.
- Backend Phase 2 import: 6/6.
- Backend Phase 3: 14/14.
- Database readiness: 7/7.
- CORS regression: 2/2 (direct `phase5Cors.test.js`).
- Frontend unit tests: 20/20.
- Frontend production build: PASS.
- Local Single Active Session Playwright E2E: PASS.
- Backend `node --check` for changed JavaScript: PASS.

Not marked PASS:

- `npm run test:phase5` cannot run as configured because the repository is missing `tests/phase5ToeicPart1.test.js`; the existing CORS suite was run directly and passed.
- Phase 4 integration was skipped by its disposable-fixture setup failure; it was not counted as a pass.
- No repository lint/typecheck scripts were found.
- Shared staging/production browser E2E, production MongoDB topology/index state, migration rehearsal, observability, and Vercel environment state were not verified.

## Production deployment checklist

1. Do not merge or deploy this branch until approval is given.
2. In isolated staging, run the index script in check/read-only mode and inspect duplicate active sessions.
3. Confirm MongoDB replica-set/Atlas support and run the replica/session tests against staging.
4. Deploy with student enforcement and refresh rotation disabled, then verify legacy-token behavior and re-authentication UX.
5. Apply the additive partial unique index only after backup, duplicate review, and explicit approval.
6. Set `VITE_ENABLE_STUDENT_MONITORING=true` only for the intended production frontend build.
7. Enable `AUTH_REFRESH_ROTATION=true` and `AUTH_SESSION_ENFORCEMENT_STUDENTS=true` together after staging verification.
8. Monitor `SESSION_REPLACED`, `REFRESH_REUSE`, authentication 503s, stale-device requests, and learning activity writes.

## Rollback

- Before merge: abandon or delete only this release branch; `main` and `development` remain unchanged.
- After an approved deployment: roll back application code/configuration and disable the two strict session flags.
- Do not drop the unique index, delete session records, or erase learning history as an emergency rollback.
- No production database or deployment mutation was performed by this task.

## Final diff and decision

- Final diff is measured against `origin/main`; all changed files are in the three allowed groups above.
- No excluded feature route, navigation item, import, cron, collection, or environment variable was introduced.
- Release commit: current `HEAD` of this branch (local only, not pushed) pending approval; exact SHA is reported at handoff.

**Status: CONDITIONAL GO — READY FOR REVIEW, NOT READY FOR MERGE/PRODUCTION.**
