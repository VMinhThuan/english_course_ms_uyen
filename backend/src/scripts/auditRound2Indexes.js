import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { fileURLToPath } from 'node:url';

import connectDB from '../configs/database.js';
import LearningSession from '../models/LearningSession.js';
import LearningActivity from '../models/LearningActivity.js';
import ExerciseSubmission from '../models/ExerciseSubmission.js';
import StudentDailyStudy from '../models/StudentDailyStudy.js';
import StudentPresence from '../models/StudentPresence.js';

dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)) });

export const ROUND2_INDEX_MODELS = [
  LearningSession,
  LearningActivity,
  ExerciseSubmission,
  StudentDailyStudy,
  StudentPresence,
];

const DUPLICATE_CHECKS = [
  {
    id: 'learning_session_active_per_student',
    model: LearningSession,
    pipeline: [
      { $match: { status: 'active' } },
      { $group: { _id: '$student', count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
      { $limit: 50 },
    ],
  },
  {
    id: 'exercise_submission_logical_identity',
    model: ExerciseSubmission,
    pipeline: [
      { $group: { _id: { student: '$student', exerciseType: '$exerciseType', sourceId: '$sourceId', clientSubmissionId: '$clientSubmissionId' }, count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
      { $limit: 50 },
    ],
  },
  {
    id: 'student_daily_study_bucket',
    model: StudentDailyStudy,
    pipeline: [
      { $group: { _id: { student: '$student', dateKey: '$dateKey' }, count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
      { $limit: 50 },
    ],
  },
];

const indexName = (key) => Object.entries(key).map(([field, direction]) => `${field}_${direction}`).join('_');

const normalizeDefinition = ([key, options = {}]) => ({
  name: options.name || indexName(key),
  key,
  ...(options.unique ? { unique: true } : {}),
  ...(options.sparse ? { sparse: true } : {}),
  ...(options.expireAfterSeconds !== undefined ? { expireAfterSeconds: options.expireAfterSeconds } : {}),
  ...(options.partialFilterExpression ? { partialFilterExpression: options.partialFilterExpression } : {}),
});

export const expectedIndexDefinitions = (model) => [
  { name: '_id_', key: { _id: 1 }, unique: true },
  ...model.schema.indexes().map(normalizeDefinition),
].filter((definition, index, definitions) => definitions.findIndex((item) => item.name === definition.name) === index);

const sameJson = (left, right) => JSON.stringify(left) === JSON.stringify(right);

const sameDefinition = (actual, expected) => {
  if (!sameJson(actual.key, expected.key)) return false;
  if (expected.name === '_id_') return true;
  return Boolean(actual.unique) === Boolean(expected.unique)
    && Boolean(actual.sparse) === Boolean(expected.sparse)
    && (actual.expireAfterSeconds ?? null) === (expected.expireAfterSeconds ?? null)
    && sameJson(actual.partialFilterExpression || null, expected.partialFilterExpression || null);
};

const collectionExists = async (db, name) => {
  const cursor = db.listCollections({ name }, { nameOnly: true });
  return cursor.hasNext();
};

const listIndexes = async (db, model) => {
  if (!(await collectionExists(db, model.collection.name))) return [];
  return db.collection(model.collection.name).listIndexes().toArray();
};

const getMissingIndexes = (expected, actual, exists) => expected.filter((definition) => (
  definition.name !== '_id_' || exists
) && !actual.some((item) => item.name === definition.name));

const getConflicts = (expected, actual) => expected.flatMap((definition) => actual
  .filter((item) => (item.name === definition.name || sameJson(item.key, definition.key))
    && (item.name !== definition.name || !sameDefinition(item, definition)))
  .map((item) => ({ expected: definition, actual: { name: item.name, key: item.key } })));

const runDuplicateChecks = async () => {
  const duplicates = [];
  for (const check of DUPLICATE_CHECKS) {
    const rows = await check.model.aggregate(check.pipeline).allowDiskUse(true);
    if (rows.length) duplicates.push({ id: check.id, collection: check.model.collection.name, rows });
  }
  return duplicates;
};

export const auditRound2Indexes = async ({ db = mongoose.connection.db, apply = false } = {}) => {
  const duplicateGroups = await runDuplicateChecks();
  if (apply && duplicateGroups.length) {
    const error = new Error('Refusing to apply indexes while duplicate rows exist. Resolve duplicates and rerun dry-run first.');
    error.code = 'ROUND2_INDEX_DUPLICATES';
    error.duplicateGroups = duplicateGroups;
    throw error;
  }

  if (apply) {
    for (const model of ROUND2_INDEX_MODELS) {
      const expected = expectedIndexDefinitions(model);
      const actual = await listIndexes(db, model);
      const conflicts = getConflicts(expected, actual);
      if (conflicts.length) {
        const error = new Error(`Refusing to apply indexes with conflicting existing definitions on ${model.collection.name}.`);
        error.code = 'ROUND2_INDEX_CONFLICTS';
        error.conflicts = conflicts;
        throw error;
      }
    }
  }

  const collections = [];
  for (const model of ROUND2_INDEX_MODELS) {
    const expected = expectedIndexDefinitions(model);
    const exists = await collectionExists(db, model.collection.name);
    const actual = await listIndexes(db, model);
    const missing = getMissingIndexes(expected, actual, exists);
    const conflicts = getConflicts(expected, actual);

    if (apply && missing.length) {
      for (const definition of missing) {
        if (definition.name === '_id_') continue;
        await db.collection(model.collection.name).createIndex(definition.key, {
          name: definition.name,
          ...(definition.unique ? { unique: true } : {}),
          ...(definition.sparse ? { sparse: true } : {}),
          ...(definition.expireAfterSeconds !== undefined ? { expireAfterSeconds: definition.expireAfterSeconds } : {}),
          ...(definition.partialFilterExpression ? { partialFilterExpression: definition.partialFilterExpression } : {}),
        });
      }
    }

    const finalExists = await collectionExists(db, model.collection.name);
    const finalActual = apply && missing.length ? await listIndexes(db, model) : actual;
    const finalMissing = apply ? getMissingIndexes(expected, finalActual, finalExists) : missing;
    collections.push({
      model: model.modelName,
      collection: model.collection.name,
      exists: finalExists,
      expected,
      actual: finalActual.map(({ name, key, unique, sparse, expireAfterSeconds, partialFilterExpression }) => ({
        name,
        key,
        ...(unique ? { unique: true } : {}),
        ...(sparse ? { sparse: true } : {}),
        ...(expireAfterSeconds !== undefined ? { expireAfterSeconds } : {}),
        ...(partialFilterExpression ? { partialFilterExpression } : {}),
      })),
      missing: finalMissing,
      conflicts,
    });
  }

  return {
    mode: apply ? 'apply' : 'check',
    database: mongoose.connection.name,
    duplicateGroups,
    collections,
    missingIndexCount: collections.reduce((total, item) => total + item.missing.length, 0),
    conflictCount: collections.reduce((total, item) => total + item.conflicts.length, 0),
    ready: duplicateGroups.length === 0
      && collections.every((item) => item.missing.length === 0 && item.conflicts.length === 0),
  };
};

const allowApply = () => {
  const appEnv = String(process.env.APP_ENV || '').toLowerCase();
  return appEnv === 'staging' || String(process.env.ALLOW_PRODUCTION_ROUND2_INDEXES).toLowerCase() === 'true';
};

const main = async () => {
  const apply = process.argv.includes('--apply');
  if (apply && !allowApply()) {
    throw new Error('Refusing to apply Round 2 indexes outside staging. Set APP_ENV=staging, or use ALLOW_PRODUCTION_ROUND2_INDEXES=true only after backup and approval.');
  }

  await connectDB();
  try {
    const report = await auditRound2Indexes({ apply });
    console.log(JSON.stringify(report, null, 2));
    if (!report.ready) process.exitCode = 2;
  } finally {
    await mongoose.disconnect();
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
