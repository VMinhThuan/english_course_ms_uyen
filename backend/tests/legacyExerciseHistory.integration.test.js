import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import express from 'express';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';

import studentExerciseSubmissionRoutes from '../src/routes/studentExerciseSubmissionRoutes.js';
import attemptRoutes from '../src/routes/attemptRoutes.js';
import User from '../src/models/User.js';
import Assessment from '../src/models/Assessment.js';
import Attempt from '../src/models/Attempt.js';
import ExerciseSubmission from '../src/models/ExerciseSubmission.js';

const dbName = `legacy_exercise_history_${randomUUID().replaceAll('-', '')}`;
let mongoServer;
let server;
let baseUrl;
let studentWithLegacy;
let studentWithNew;
let studentWithBoth;
let studentWithoutHistory;

const request = async (path, token) => {
  const response = await fetch(`${baseUrl}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return { response, json: await response.json() };
};

const tokenFor = (user) => jwt.sign({ userId: user._id }, process.env.JWT_SECRET, { expiresIn: '1h' });

test.before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = `legacy-history-${randomUUID()}`;
  mongoServer = await MongoMemoryServer.create({ instance: { ip: '127.0.0.1', dbName } });
  await mongoose.connect(mongoServer.getUri(dbName), { serverSelectionTimeoutMS: 5000, autoIndex: true });
  await Promise.all([User.init(), Assessment.init(), Attempt.init(), ExerciseSubmission.init()]);

  const [legacy, newer, both, empty] = await User.create([
    { email: 'legacy-history@test.local', password: 'password123', fullName: 'Legacy', role: 'student', status: 'active', isActive: true },
    { email: 'new-history@test.local', password: 'password123', fullName: 'New', role: 'student', status: 'active', isActive: true },
    { email: 'both-history@test.local', password: 'password123', fullName: 'Both', role: 'student', status: 'active', isActive: true },
    { email: 'empty-history@test.local', password: 'password123', fullName: 'Empty', role: 'student', status: 'active', isActive: true },
  ]);
  studentWithLegacy = legacy;
  studentWithNew = newer;
  studentWithBoth = both;
  studentWithoutHistory = empty;

  const assessment = await Assessment.create({
    title: 'Legacy Standard Exercise',
    type: 'exercise',
    examFormat: 'standard',
    status: 'published',
    totalScore: 2,
  });
  await Attempt.create({
    student: studentWithLegacy._id,
    assessment: assessment._id,
    assessmentType: 'exercise',
    engine: 'standard',
    startedAt: new Date('2025-01-01T10:00:00Z'),
    deadlineAt: new Date('2025-01-01T11:00:00Z'),
    submittedAt: new Date('2025-01-01T10:20:00Z'),
    status: 'submitted',
    score: 1,
    maxScore: 2,
    correctCount: 1,
    incorrectCount: 1,
    questionSnapshots: [{ questionId: 'q1', type: 'single_choice', questionText: 'Q1', correctAnswers: ['A'], score: 1 }],
  });

  await ExerciseSubmission.create({
    _id: `${studentWithNew._id}:part1-dictation:global:new-1`,
    student: studentWithNew._id,
    clientSubmissionId: 'new-1',
    exerciseType: 'part1-dictation',
    submittedAt: new Date('2025-02-01T10:00:00Z'),
    total: 1,
    correctCount: 1,
  });
  await ExerciseSubmission.create({
    _id: `${studentWithBoth._id}:part1-dictation:global:both-1`,
    student: studentWithBoth._id,
    clientSubmissionId: 'both-1',
    exerciseType: 'part1-dictation',
    submittedAt: new Date('2025-02-01T10:00:00Z'),
    total: 1,
    correctCount: 1,
  });
  await Attempt.create({
    student: studentWithBoth._id,
    assessment: assessment._id,
    assessmentType: 'exercise',
    engine: 'standard',
    startedAt: new Date('2025-02-02T10:00:00Z'),
    deadlineAt: new Date('2025-02-02T11:00:00Z'),
    submittedAt: new Date('2025-02-02T10:20:00Z'),
    status: 'completed',
    score: 2,
    maxScore: 2,
    correctCount: 2,
    questionSnapshots: [{ questionId: 'q2', type: 'single_choice', questionText: 'Q2', correctAnswers: ['B'], score: 1 }],
  });

  const app = express();
  app.use('/api/v1/exercise-submissions', studentExerciseSubmissionRoutes);
  app.use('/api/v1/attempts', attemptRoutes);
  app.use((error, _req, res, _next) => res.status(500).json({ status: 'error', message: error.message }));
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

test('legacy-only student gets read-only Attempt compatibility history', async () => {
  const result = await request('/api/v1/exercise-submissions/mine', tokenFor(studentWithLegacy));
  assert.equal(result.response.status, 200);
  assert.equal(result.json.data.submissions.length, 0);
  assert.equal(result.json.data.legacyAttempts.length, 1);
  assert.equal(result.json.data.legacyAttempts[0].source, 'Attempt');
  assert.equal(result.json.data.legacyAttempts[0].legacy, true);
  assert.equal(await ExerciseSubmission.countDocuments({ student: studentWithLegacy._id }), 0);

  const canonicalHistory = await request('/api/v1/attempts/history', tokenFor(studentWithLegacy));
  assert.equal(canonicalHistory.response.status, 200);
  assert.equal(canonicalHistory.json.data.history.length, 1);
});

test('new-only, both-source, and no-history students are separated without duplicates', async () => {
  const [newResult, bothResult, emptyResult] = await Promise.all([
    request('/api/v1/exercise-submissions/mine', tokenFor(studentWithNew)),
    request('/api/v1/exercise-submissions/mine', tokenFor(studentWithBoth)),
    request('/api/v1/exercise-submissions/mine', tokenFor(studentWithoutHistory)),
  ]);

  assert.equal(newResult.response.status, 200);
  assert.equal(newResult.json.data.submissions.length, 1);
  assert.equal(newResult.json.data.legacyAttempts.length, 0);

  assert.equal(bothResult.response.status, 200);
  assert.equal(bothResult.json.data.submissions.length, 1);
  assert.equal(bothResult.json.data.legacyAttempts.length, 1);
  assert.notEqual(bothResult.json.data.submissions[0]._id, bothResult.json.data.legacyAttempts[0]._id);

  assert.equal(emptyResult.response.status, 200);
  assert.deepEqual(emptyResult.json.data.submissions, []);
  assert.deepEqual(emptyResult.json.data.legacyAttempts, []);
});

test('student cannot receive another student\'s submissions', async () => {
  const result = await request('/api/v1/exercise-submissions/mine', tokenFor(studentWithoutHistory));
  assert.equal(result.response.status, 200);
  assert.equal(result.json.data.submissions.length, 0);
  assert.equal(result.json.data.legacyAttempts.length, 0);
});
