# Selective Release Final Audit

## Scope and audit boundary

- Branch: `release/round2-selected-features`
- Base: `dbc76c027b826d72bb8e8b6fa3ede42ea0dbb68d`
- Release commit audited: `e5c355d27afa335b243362cc4081e4d42d6d7d6e`
- Code remediation commit: `632495e3d03bac2ad5e25c981af07bc88482c50a`
- `origin/main` currently resolves to the base commit; there is no additional main-vs-base delta.
- This remediation is local and uncommitted. No merge, push, deploy, production migration, or production database connection was performed.

## Executive result

The release source was re-audited against the actual Git diff. The only intended runtime groups are Single Active Session, Student Management, and their direct dependencies. The schema residue found in `LearningSession` was removed. Legacy `Attempt` history is now exposed through a read-only compatibility view; no synthetic `ExerciseSubmission` documents are written.

Production readiness remains **CONDITIONAL GO / not approved for merge** because the real staging database index inventory and migration rehearsal were not run. No staging credentials were available and no application `.env` target was used.

| Gate | Result | Evidence / limitation |
|---|---|---|
| Feature Leakage | PASS | No active `Learning Streak`, gamification, quest, Redis/Upstash, Cloudinary payment migration, or excluded route was added by the release diff. `mini_game`, `interactive`, and `startupCreditGranted` were removed from the release schema. |
| Feature Completeness | PASS | Student monitoring, history, progress, exercise submission reporting, RBAC, and session enforcement have isolated coverage. |
| Round 1 Regression | CONDITIONAL PASS | Phase 1–3, Phase 5 CORS, frontend unit/build, and session regressions pass. Phase 4 remains blocked by its existing disposable-fixture `Enrollment.init()`/`createCollection` failure. |
| Database Compatibility | BLOCKED | Isolated MongoMemoryServer inventory/apply tests pass; real staging/production collection/index state is unverified. |
| Git Diff Hygiene | PASS | Clean working tree and staged remediation diff pass `git diff --check`; the broader `origin/main..HEAD` comparison still exposes inherited CRLF warnings from the original release commit. |
| Production Readiness | CONDITIONAL GO | Requires staging dry-run, duplicate review, backup, and approved staging apply before merge/deploy. |

## A. Git diff accounting

The release commit diff reports **79 files**, **7,821 additions**, and **187 deletions**:

```text
git diff --stat dbc76c0 e5c355d
79 files changed, 7821 insertions(+), 187 deletions(-)
```

After the approved remediation and audit documents, `origin/main..HEAD` is **85 files**, **8,606 additions**, and **266 deletions**. The increase is the six new remediation/report files; the package line-ending normalization is mechanical.

`git status`, `git fetch origin`, `git diff --name-status`, full diff, commit log, and `git diff --check` were run. The committed release contains CRLF warnings in some changed hunks; the remediation normalizes only `backend/package.json`. The working tree is clean and the staged remediation diff passed `git diff --check`. The broader `git diff --check origin/main HEAD` still reports inherited CRLF warnings in pre-existing release files; no logic or UI change is associated with those warnings.

### File classification

Every file in the 79-file release diff falls into one of the following categories. Files with both session and monitoring changes are explicitly marked mixed rather than counted twice.

| Classification | Files / file groups | Notes |
|---|---|---|
| `ALLOWED_AUTH_SESSION` | `backend/src/configs/jwt.js`; `backend/src/controllers/authController.js`; `backend/src/middlewares/auth.js`; `backend/src/middlewares/protectedUploads.js`; `backend/src/models/User.js`; `backend/src/routes/authRoutes.js`; `backend/src/security/accountAccessPolicy.js`; `backend/src/security/authSession.js`; `backend/src/utils/generateToken.js`; `frontend/src/App.jsx`; `frontend/src/api/authApi.js`; `frontend/src/api/axiosConfig.js`; `frontend/src/components/auth/SessionReplacementModal.{jsx,css}`; `frontend/src/store/authStore.js`; `frontend/src/utils/authEvents.js`; `frontend/e2e/single-active-session*.mjs`; auth/session test files | Session claims, refresh fencing, stale-token handling, logout, modal, and cross-tab synchronization. |
| `ALLOWED_STUDENT_MANAGEMENT` | `backend/src/controllers/adminLearningController.js`; `backend/src/controllers/learningSessionController.js`; `backend/src/controllers/progressController.js`; `backend/src/controllers/studentExerciseSubmissionController.js`; `backend/src/controllers/attemptController.js`; exercise-controller tracking hunks in `grammarExerciseController.js`, `hardWordsDictationController.js`, `part1DictationController.js`, `part2ChallengeController.js`, `toeicController.js`, `vocabularyDictationController.js`; `backend/src/models/ExerciseSubmission.js`, `LearningActivity.js`, `LearningProgress.js`, `LearningSession.js`, `StudentDailyStudy.js`, `StudentPresence.js`; `backend/src/routes/adminLearningRoutes.js`, `learningSessionRoutes.js`, `studentExerciseSubmissionRoutes.js`; `backend/src/services/studentTracking.js`; admin monitoring/detail/course-report pages; `StudentHistoryPage`; `ExerciseSubmissionTree`; learning APIs/hooks; monitoring navigation/routes/styles | Monitoring, progress, history, generic learning sessions/heartbeat, daily-study statistics, exercise submission reporting, and required admin/student views. Existing exercise screens receive tracking calls only; their exercise business logic is not a new release feature. |
| `REQUIRED_DEPENDENCY` | `backend/src/controllers/adminController.js`; `backend/src/routes/adminRoutes.js`; `backend/src/app.js`; `backend/package.json`; `frontend/package.json`; `frontend/src/utils/featureFlags.js`; `frontend/src/utils/createSubmissionId.js`; `backend/src/scripts/seedMonitoringDemoData.js`; `backend/tests/phase2ToeicPart5Import.test.js`; `backend/tests/phase3Admin.integration.test.js`; `SELECTIVE_FEATURE_INTEGRATION_REPORT.md` | RBAC/session wiring, idempotent submission identity, monitoring flag, test scripts, and demo fixtures needed to exercise the two allowed groups. |
| `MIXED_HUNK` | `backend/src/controllers/authController.js`; `backend/src/controllers/learningSessionController.js`; `backend/src/models/LearningSession.js`; `frontend/src/App.jsx`; existing exercise controllers and APIs | Each mixed file was reviewed hunk-by-hunk. Session-specific hunks implement session authority; monitoring hunks implement generic learning/activity/submission tracking. No excluded feature hunk was retained. |
| `OUT_OF_SCOPE` | None found in the release diff after source review. | Existing Round 1 exercise/TOEIC/payment/media code is not leakage merely because the release adds a tracking call or preserves its existing route. |
| `UNCERTAIN` | No source file classified as uncertain. Operational status is separately blocked for real staging index verification and Phase 4 fixture setup. | Uncertainty is not converted to PASS in the production gate. |

## B. Leakage audit

The following excluded areas were searched across backend/frontend source, routes, models, feature flags, package scripts, and environment references. No new active implementation was found in the release diff: Learning Streak, 15-minute streak tracking, streak heartbeat fields, 20-word challenge, Vocabulary Quest, Mini Games, broad gamification/achievements, Redis/Upstash, MongoDB rate limiter, Cloudinary payment-proof migration, Exercise Import, diagnostic endpoints, unrelated dashboard/UI changes, and unrelated email/payment/order/enrollment changes.

The remaining generic heartbeat/activity code is required by Student Management. It records presence, learning sessions, daily study buckets, progress, and admin charts; it is not streak-specific. The `activityId` match in `studentTracking.js` is a deterministic submission activity identifier, not the removed `LearningSession.activityId` schema field.

## C. Legacy exercise-history compatibility

`backend/src/services/legacyExerciseHistory.js:7-13` documents the non-destructive rule. `:15-25` restricts fallback reads to the requesting student, terminal `Attempt` states, exercise assessments, and Standard engine records. `:26-57` returns a separate compatibility DTO and deliberately does not expose question snapshots/correct-answer secrets or create an `ExerciseSubmission`.

Student and admin exercise-submission responses include the separate compatibility list at:

- `backend/src/controllers/studentExerciseSubmissionController.js:5-27`
- `backend/src/controllers/adminLearningController.js:979-994`

The isolated test `backend/tests/legacyExerciseHistory.integration.test.js` covers legacy-only, new-only, both sources without duplicate IDs, no history, student isolation, and canonical Attempt history. Result: **3/3 passed**. There is no backfill migration and no data mutation.

Student charts/statistics are backed by database reads: `adminLearningController.js:324-367` reads `LearningProgress`, `LearningSession`, `StudentPresence`, and `StudentDailyStudy`; `:593-623` builds student totals from sessions, progress, and daily buckets; `studentTracking.js:45-124` persists idempotent exercise submissions/activity. The monitoring UI consumes API values at `AdminStudentMonitoringPage.jsx:137-180`; it does not generate demo values or force missing data to a fake non-zero result. A student with no history is represented as zero/empty, covered by the isolated monitoring and legacy-history tests.

## D. Database/index audit

The model inventory covers every index declared by the new Student Management/session models, including `_id_`, field indexes, compound indexes, unique constraints, partial filters, and TTL metadata when present:

| Collection | Index inventory |
|---|---|
| `learningsessions` | `_id_`; field indexes for `student`, `authSessionId`, `userId`, `course`, `courseId`, `lesson`, `lessonId`, `status`; compound lookup indexes; `learning_session_one_active_per_student` on `{student:1,status:1}`, unique, partial `{status:"active"}`. |
| `learningactivities` | `_id_`; field indexes for student/user/course/courseId/lesson/lessonId/assessment/eventType/createdAt; student/course/lesson time-series lookup indexes. |
| `exercisesubmissions` | `_id_`; `exercise_submission_student_date` on `{student:1,submittedAt:-1}`; `exercise_submission_student_type_date` on `{student:1,exerciseType:1,submittedAt:-1}`. |
| `studentdailystudies` | `_id_`; `student_daily_study_lookup` on `{student:1,dateKey:-1}`; `student_daily_study_weekly_leaderboard` on `{dateKey:1,student:1}`. |
| `studentpresences` | `_id_`; the document `_id` is the student identity and enforces one presence row. |

`backend/src/scripts/auditRound2Indexes.js:14-20` defines the complete model scope. `:22-51` performs duplicate checks for active sessions, logical exercise submissions, and daily-study buckets. `:64-78` normalizes expected definitions, including uniqueness, sparse, partial, and TTL properties. `:108-182` performs read-only inventory or guarded idempotent apply; it never drops an index/collection or deletes data. `:185-193` rejects apply outside staging unless an explicit override is supplied.

Isolated test result: `backend/tests/round2IndexAudit.test.js` **3/3 passed**, including read-only dry-run, duplicate refusal, same-name/different-key conflict detection, apply, and second idempotent apply. Real staging inventory remains **BLOCKED**.

Procedure and rollback guidance are in `backend/docs/ROUND2_INDEX_MIGRATION.md:5-31`. No migration was run against production.

## E. Single Active Session verification

- Student last-login-wins and concurrent-login behavior: `backend/tests/singleActiveSession.integration.test.js`, **3/3 passed**.
- Admin/teacher exemption and multi-app MongoDB authority: `backend/tests/singleActiveSession.replica.integration.test.js`, **1/1 passed**.
- Old access token rejection is enforced by `backend/src/middlewares/auth.js:82-88` when student enforcement is enabled.
- Refresh token session binding/rotation/reuse fencing is implemented in `backend/src/controllers/authController.js` around the refresh path; stale refresh tokens are rejected and the matching session is cleared.
- Conditional logout matches `authSession.sessionId` before clearing state (`backend/src/controllers/authController.js:480-515`), so a stale tab cannot log out the replacement session.
- Cross-tab synchronization uses `storage` and `BroadcastChannel` (`frontend/src/utils/authEvents.js:45-78`) and shows the replacement modal in `frontend/src/App.jsx:39-55`.
- The unique partial index is declared at `backend/src/models/LearningSession.js:97-104`.
- Flags are explicit: `AUTH_SESSION_ENFORCEMENT_STUDENTS`, `AUTH_REFRESH_ROTATION`, and `AUTH_LEGACY_JWT_MIGRATION`. `MONGODB_URI`, `JWT_SECRET`, and `JWT_REFRESH_SECRET` remain required. No new Redis/Upstash or external session store is required.
- Replica-set/concurrent behavior: **PASS in isolated MongoMemoryReplSet**; production topology still needs staging verification.

### Required environment matrix

| ENV | Required value / default | Component | Preview | Production | Required? | Activation |
|---|---|---|---|---|---|---|
| `AUTH_SESSION_ENFORCEMENT_STUDENTS` | `true` to enforce; default `false` | Backend | Optional; enable only in a verified preview/staging rollout | Set `true` after staging | Optional rollout flag; required for strict one-session behavior | Enable together with refresh rotation after staging |
| `AUTH_REFRESH_ROTATION` | `true` to rotate refresh tokens; default `false` | Backend | Optional; test with replica-set support | Set `true` after staging | Optional rollout flag; recommended with enforcement | Enable together with student enforcement |
| `AUTH_LEGACY_JWT_MIGRATION` | Unset defaults to `true`; explicit `false` disables compatibility | Backend | Keep `true` during rollout | Keep `true` during compatibility window | Optional | Set before strict enforcement and retain until legacy tokens expire |
| `VITE_ENABLE_STUDENT_MONITORING` | Production default `false`; development default enabled | Frontend | Set `true` only for intended preview/staging admin UI | Set `true` only for intended production build | Conditional: required to expose monitoring UI | Build-time flag; rebuild frontend after change |
| `JWT_SECRET` | No default; non-empty secret required | Backend | Required | Required | Required | Configure before backend start; do not rotate as part of this release |
| `JWT_REFRESH_SECRET` | No default; non-empty secret required | Backend | Required | Required | Required | Configure before backend start; do not rotate as part of this release |
| `MONGODB_URI` | No default; valid MongoDB URI required | Backend | Required | Required | Required | Configure target database; do not point dry-run/apply at production without approval |

With strict student enforcement enabled, an old access or refresh JWT without `sid` is rejected as `SESSION_REPLACED`; an actively logged-in student using such a token must sign in again. Admin and teacher tokens remain outside this policy. Secret values were not printed or changed.

## F. Round 1 regression results

| Suite | Result |
|---|---:|
| Auth/session unit | 3/3 |
| Single Active Session integration | 3/3 |
| Single Active Session replica | 1/1 |
| Student Monitoring integration | 12/12 |
| Legacy exercise compatibility | 3/3 |
| Index audit/apply safety | 3/3 |
| Phase 1 security | 19/19 |
| Phase 2 | 20/20 |
| Phase 3 | 14/14 |
| Database readiness | 7/7 |
| Phase 5 CORS | 2/2 |
| Frontend unit | 20/20 |
| Frontend production build | PASS |
| Phase 4 learning integration | **BLOCKED/SKIPPED** |

Phase 4 fails during its existing disposable setup with `Cannot read properties of undefined (reading 'createCollection')` from Mongoose while initializing `Enrollment`; its test body did not execute. This was not silently counted as a pass and was not changed because it is unrelated to the requested two features.

The repository's old Phase 5 script referenced a missing `tests/phase5ToeicPart1.test.js`. The script now runs the existing `tests/phase5Cors.test.js`; this does not add TOEIC functionality. The existing Part 5 test remains available as a separate file and was not broadened into this release.

## G. Deployment and rollback plan

The repository contains GitHub Actions FTPS deployment workflows, not an automatic Vercel deploy workflow. Both workflows trigger on `push` to `main`, but production upload additionally requires deployment secrets and explicit target-verification gates. `backend/vercel.json` and `frontend/vercel.json` exist, so an independently connected Vercel project could still act on repository events; that external project setting was not accessible from this workspace and must be verified before merge.

Recommended sequence:

```bash
# 1. Staging-only backup and read-only inventory
export STAGING_MONGODB_URI='mongodb+srv://<staging>'
mongodump --uri "$STAGING_MONGODB_URI" --archive="round2-pre-index-$(date +%Y%m%d%H%M%S).archive" --gzip
cd backend
APP_ENV=staging MONGODB_URI="$STAGING_MONGODB_URI" npm run round2:indexes

# 2. After duplicate/conflict review and approval, staging apply
APP_ENV=staging MONGODB_URI="$STAGING_MONGODB_URI" npm run round2:indexes -- --apply

# 3. Build verification
npm ci
npm run test:phase1
cd ../frontend
npm ci
VITE_API_URL='https://api.msuyenclass.vn/api/v1' npm run test:unit
VITE_API_URL='https://api.msuyenclass.vn/api/v1' npm run build

# 4. Post-deploy smoke checks after an approved merge/deploy
curl --fail https://api.msuyenclass.vn/health
curl --fail -I https://msuyenclass.vn/
```

Activate `AUTH_SESSION_ENFORCEMENT_STUDENTS=true` and `AUTH_REFRESH_ROTATION=true` together only after staging verification. Keep `AUTH_LEGACY_JWT_MIGRATION=true` during the compatibility window; once strict enforcement is enabled, students holding legacy access/refresh JWTs without `sid` must log in again. Disable the two strict flags and roll back application code/configuration if session errors or auth 503s increase. Do not drop the unique index or delete session/history data as rollback.

## H. Final handoff

1. Review code remediation commit `632495e3d03bac2ad5e25c981af07bc88482c50a`.
2. In isolated staging, run `npm run round2:indexes` and archive the JSON output.
3. Take a verified backup, resolve duplicate/conflicting indexes, then use `APP_ENV=staging npm run round2:indexes -- --apply` only after approval.
4. Verify MongoDB replica-set/transaction support, Vercel project settings, FTPS workflow gates, and production env flags in staging.
5. Re-run Phase 4 after its independent fixture issue is repaired.

| Final decision | Result |
|---|---|
| Ready for Merge | **NO** — staging database/index verification and Phase 4 baseline repair remain outstanding. |
| Ready for Production | **NO** — no production credentials/verification were available, and no production migration or deployment was performed. |

No production data was read, changed, backfilled, migrated, or deleted during this remediation.
