import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { fileURLToPath } from 'node:url';

import connectDB from '../configs/database.js';
import User from '../models/User.js';
import { getStudentGroupIdentity } from '../utils/studentGroupName.js';

dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)) });

export const auditStudentGroups = async ({ includeRejected = true } = {}) => {
  const scope = { role: 'student', ...(includeRejected ? {} : { status: { $ne: 'rejected' } }) };
  const students = await User.find(scope).select('_id fullName email groupName role status isActive').lean();
  const rawGroups = new Map();
  const canonicalGroups = new Map();
  const statusCounts = new Map();
  let affectedStudentCount = 0;

  for (const student of students) {
    const rawLabel = typeof student.groupName === 'string' ? student.groupName : null;
    const rawKey = rawLabel === null ? '<null>' : rawLabel;
    const identity = getStudentGroupIdentity(student.groupName);
    rawGroups.set(rawKey, (rawGroups.get(rawKey) || 0) + 1);
    statusCounts.set(student.status || '<null>', (statusCounts.get(student.status || '<null>') || 0) + 1);
    if (rawLabel !== identity.canonicalName) affectedStudentCount += 1;

    if (!canonicalGroups.has(identity.groupKey)) {
      canonicalGroups.set(identity.groupKey, {
        groupKey: identity.groupKey,
        groupName: identity.canonicalName,
        normalizationStatus: identity.normalizationStatus,
        totalStudents: 0,
        rawAliases: new Map(),
      });
    }
    const group = canonicalGroups.get(identity.groupKey);
    group.totalStudents += 1;
    group.rawAliases.set(rawKey, (group.rawAliases.get(rawKey) || 0) + 1);
  }

  const serializeAliases = (aliases) => [...aliases.entries()]
    .sort(([left], [right]) => left.localeCompare(right, 'vi', { sensitivity: 'base' }))
    .map(([rawGroupName, count]) => ({ rawGroupName, count }));

  return {
    mode: 'dry-run',
    scope: includeRejected ? 'all student accounts' : 'student accounts with status != rejected',
    totalStudentsBeforeGrouping: students.length,
    totalStudentsAfterGrouping: students.length,
    distinctRawGroupCount: rawGroups.size,
    distinctCanonicalGroupCount: canonicalGroups.size,
    affectedStudentCount,
    statusCounts: Object.fromEntries([...statusCounts.entries()].sort(([left], [right]) => left.localeCompare(right))),
    rawGroups: [...rawGroups.entries()]
      .sort(([left], [right]) => left.localeCompare(right, 'vi', { sensitivity: 'base' }))
      .map(([rawGroupName, count]) => ({ rawGroupName, count })),
    canonicalGroups: [...canonicalGroups.values()]
      .map((group) => ({ ...group, rawAliases: serializeAliases(group.rawAliases) }))
      .sort((left, right) => left.groupName.localeCompare(right.groupName, 'vi', { numeric: true, sensitivity: 'base' })),
    needsReview: [...canonicalGroups.values()]
      .filter((group) => group.normalizationStatus === 'NEEDS_REVIEW')
      .map((group) => ({ groupKey: group.groupKey, groupName: group.groupName, rawAliases: serializeAliases(group.rawAliases), totalStudents: group.totalStudents })),
  };
};

const run = async () => {
  if (process.argv.includes('--apply')) {
    throw new Error('This audit script is read-only. No group migration is implemented or permitted by this command.');
  }
  await connectDB();
  const report = await auditStudentGroups({ includeRejected: true });
  console.log(JSON.stringify(report, null, 2));
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await run();
  } finally {
    await mongoose.disconnect();
  }
}
