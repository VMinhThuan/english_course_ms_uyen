import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import { auditRound2Indexes } from '../src/scripts/auditRound2Indexes.js';
import LearningSession from '../src/models/LearningSession.js';
import StudentDailyStudy from '../src/models/StudentDailyStudy.js';

let mongoServer;

test.before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { ip: '127.0.0.1', dbName: `round2_indexes_${randomUUID().replaceAll('-', '')}` } });
  await mongoose.connect(mongoServer.getUri(), { serverSelectionTimeoutMS: 5000, autoIndex: false });
});

test.after(async () => {
  await mongoose.disconnect();
  await mongoServer?.stop();
});

test('dry-run is read-only and reports the complete new-schema index inventory', async () => {
  const before = await mongoose.connection.db.listCollections().toArray();
  const report = await auditRound2Indexes({ apply: false });
  const after = await mongoose.connection.db.listCollections().toArray();

  assert.deepEqual(after.map((item) => item.name), before.map((item) => item.name));
  assert.equal(report.mode, 'check');
  assert.ok(report.collections.some((item) => item.collection === LearningSession.collection.name));
  assert.ok(report.collections.find((item) => item.collection === 'exercisesubmissions'));
  assert.ok(report.collections.find((item) => item.collection === 'studentdailystudies'));
  assert.ok(report.missingIndexCount > 0);
});

test('duplicate detection blocks unsafe apply and apply is idempotent after cleanup', async () => {
  const student = new mongoose.Types.ObjectId();
  const course = new mongoose.Types.ObjectId();
  const lesson = new mongoose.Types.ObjectId();
  await LearningSession.collection.insertMany([
    { student, course, lesson, status: 'active', startedAt: new Date(), lastHeartbeatAt: new Date() },
    { student, course, lesson, status: 'active', startedAt: new Date(), lastHeartbeatAt: new Date() },
  ]);

  const duplicateReport = await auditRound2Indexes({ apply: false });
  assert.ok(duplicateReport.duplicateGroups.some((group) => group.id === 'learning_session_active_per_student'));
  await assert.rejects(
    auditRound2Indexes({ apply: true }),
    (error) => error.code === 'ROUND2_INDEX_DUPLICATES',
  );

  await LearningSession.collection.deleteOne({ student, status: 'active' });
  const applied = await auditRound2Indexes({ apply: true });
  assert.equal(applied.ready, true);
  assert.equal(applied.missingIndexCount, 0);
  assert.equal(applied.conflictCount, 0);

  const secondApply = await auditRound2Indexes({ apply: true });
  assert.equal(secondApply.ready, true);
  assert.equal(secondApply.missingIndexCount, 0);
});

test('same-name index with different keys is reported as a conflict', async () => {
  const collection = mongoose.connection.db.collection(StudentDailyStudy.collection.name);
  await collection.dropIndex('student_daily_study_lookup');
  await collection.createIndex({ currentRoute: 1 }, { name: 'student_daily_study_lookup' });

  const report = await auditRound2Indexes({ apply: false });
  const dailyStudy = report.collections.find((item) => item.collection === StudentDailyStudy.collection.name);
  assert.ok(dailyStudy.conflicts.some((conflict) => conflict.actual.name === 'student_daily_study_lookup'));

  await collection.dropIndex('student_daily_study_lookup');
  await collection.createIndex({ student: 1, dateKey: -1 }, { name: 'student_daily_study_lookup' });
});
