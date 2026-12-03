import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { fileURLToPath } from 'node:url';

import connectDB from '../configs/database.js';
import Attempt from '../models/Attempt.js';
import Course from '../models/Course.js';
import Enrollment from '../models/Enrollment.js';
import ExerciseSubmission from '../models/ExerciseSubmission.js';
import LearningActivity from '../models/LearningActivity.js';
import LearningProgress from '../models/LearningProgress.js';
import LearningSession from '../models/LearningSession.js';
import Review from '../models/Review.js';
import StudentDailyStudy from '../models/StudentDailyStudy.js';
import StudentPresence from '../models/StudentPresence.js';
import User from '../models/User.js';

dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)) });

const TEST_EMAIL_PATTERN = /@example\.com$/i;
const TARGET_STATUSES = ['pending', 'rejected', 'suspended'];
const shouldApply = process.argv.includes('--apply');

const targetFilter = {
  role: 'student',
  $or: [
    { status: { $in: TARGET_STATUSES } },
    { email: { $regex: TEST_EMAIL_PATTERN } },
  ],
};

const getTargetUsers = () => User.find(targetFilter)
  .select('_id fullName email status groupName')
  .sort({ status: 1, email: 1 })
  .lean();

const getReferenceCounts = async (ids) => {
  if (!ids.length) return {};
  const studentIds = { $in: ids };
  const [enrollment, progress, session, dailyStudy, activity, exerciseSubmission, attempt, presence, review, courses] = await Promise.all([
    Enrollment.countDocuments({ student: studentIds }),
    LearningProgress.countDocuments({ student: studentIds }),
    LearningSession.countDocuments({ $or: [{ student: studentIds }, { userId: studentIds }] }),
    StudentDailyStudy.countDocuments({ student: studentIds }),
    LearningActivity.countDocuments({ $or: [{ student: studentIds }, { userId: studentIds }] }),
    ExerciseSubmission.countDocuments({ student: studentIds }),
    Attempt.countDocuments({ student: studentIds }),
    StudentPresence.countDocuments({ _id: studentIds }),
    Review.countDocuments({ user: studentIds }),
    Course.countDocuments({ students: studentIds }),
  ]);
  return { enrollment, progress, session, dailyStudy, activity, exerciseSubmission, attempt, presence, review, courses };
};

export const getPurgeTargetFilter = () => targetFilter;

const purge = async (session, ids) => {
  if (!ids.length) return {};
  const studentIds = { $in: ids };
  const results = {};

  results.enrollment = (await Enrollment.deleteMany({ student: studentIds }, { session })).deletedCount;
  results.progress = (await LearningProgress.deleteMany({ student: studentIds }, { session })).deletedCount;
  results.session = (await LearningSession.deleteMany({ $or: [{ student: studentIds }, { userId: studentIds }] }, { session })).deletedCount;
  results.dailyStudy = (await StudentDailyStudy.deleteMany({ student: studentIds }, { session })).deletedCount;
  results.activity = (await LearningActivity.deleteMany({ $or: [{ student: studentIds }, { userId: studentIds }] }, { session })).deletedCount;
  results.exerciseSubmission = (await ExerciseSubmission.deleteMany({ student: studentIds }, { session })).deletedCount;
  results.attempt = (await Attempt.deleteMany({ student: studentIds }, { session })).deletedCount;
  results.presence = (await StudentPresence.deleteMany({ _id: studentIds }, { session })).deletedCount;
  results.review = (await Review.deleteMany({ user: studentIds }, { session })).deletedCount;
  results.courseMemberships = (await Course.updateMany({ students: studentIds }, { $pull: { students: { $in: ids } } }, { session })).modifiedCount;
  results.users = (await User.deleteMany({ _id: studentIds, role: 'student' }, { session })).deletedCount;
  return results;
};

const run = async () => {
  await connectDB();
  const users = await getTargetUsers();
  const ids = users.map((user) => user._id);
  const report = {
    mode: shouldApply ? 'apply' : 'dry-run',
    targetStatuses: TARGET_STATUSES,
    testEmailDomain: '@example.com',
    targetCount: users.length,
    targets: users,
    referenceCountsBefore: await getReferenceCounts(ids),
  };
  console.log(JSON.stringify(report, null, 2));

  if (!shouldApply || !ids.length) return;

  const session = await mongoose.startSession();
  try {
    let results;
    await session.withTransaction(async () => {
      results = await purge(session, ids);
    });
    console.log(JSON.stringify({ mode: 'applied', results }, null, 2));
  } finally {
    await session.endSession();
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await run();
  } finally {
    await mongoose.disconnect();
  }
}
