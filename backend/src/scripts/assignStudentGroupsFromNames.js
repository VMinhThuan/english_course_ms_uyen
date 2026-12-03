import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { fileURLToPath } from 'node:url';

import connectDB from '../configs/database.js';
import User from '../models/User.js';
import {
  extractStudentGroupNumberFromName,
  getStudentGroupIdentity,
} from '../utils/studentGroupName.js';

dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)) });

const shouldApply = process.argv.includes('--apply');

export const findStudentGroupAssignments = (students) => students
  .filter((student) => student.role === 'student' && getStudentGroupIdentity(student.groupName).groupKey === 'unassigned')
  .map((student) => {
    const groupNumber = extractStudentGroupNumberFromName(student.fullName);
    return groupNumber
      ? { student, groupNumber, groupName: `Nhóm ${groupNumber}` }
      : null;
  })
  .filter(Boolean);

const run = async () => {
  await connectDB();
  const students = await User.find({ role: 'student', status: { $ne: 'rejected' } })
    .select('_id fullName email groupName role status')
    .lean();
  const assignments = findStudentGroupAssignments(students);

  console.log(JSON.stringify({
    mode: shouldApply ? 'apply' : 'dry-run',
    candidateCount: assignments.length,
    assignments: assignments.map(({ student, groupName }) => ({
      id: student._id,
      fullName: student.fullName,
      email: student.email,
      from: getStudentGroupIdentity(student.groupName).canonicalName,
      to: groupName,
    })),
  }, null, 2));

  if (!shouldApply) return;

  let updatedCount = 0;
  let skippedCount = 0;
  for (const { student, groupName } of assignments) {
    // Re-check the current value so a concurrent manual assignment wins.
    const current = await User.findOne({ _id: student._id, role: 'student' }).select('groupName').lean();
    if (!current || getStudentGroupIdentity(current.groupName).groupKey !== 'unassigned') {
      skippedCount += 1;
      continue;
    }
    const result = await User.updateOne({ _id: student._id, role: 'student' }, { $set: { groupName } });
    if (result.modifiedCount === 1) updatedCount += 1;
    else skippedCount += 1;
  }

  console.log(JSON.stringify({ mode: 'applied', updatedCount, skippedCount }, null, 2));
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await run();
  } finally {
    await mongoose.disconnect();
  }
}
