import mongoose from 'mongoose';
import User from '../models/User.js';
import Course from '../models/Course.js';
import Lesson from '../models/Lesson.js';
import Enrollment from '../models/Enrollment.js';
import LearningProgress from '../models/LearningProgress.js';
import LearningSession from '../models/LearningSession.js';
import LearningActivity from '../models/LearningActivity.js';
import Attempt from '../models/Attempt.js';
import StudentPresence from '../models/StudentPresence.js';
import StudentDailyStudy from '../models/StudentDailyStudy.js';
import ExerciseSubmission from '../models/ExerciseSubmission.js';
import Part1Dictation from '../models/Part1Dictation.js';
import VocabularyDictation from '../models/VocabularyDictation.js';
import HardWordsDictation from '../models/HardWordsDictation.js';
import Part2ChallengeQuestion from '../models/Part2ChallengeQuestion.js';
import GrammarExerciseQuestion, { GRAMMAR_EXERCISE_TYPES } from '../models/GrammarExerciseQuestion.js';
import { getHoChiMinhDateKey, getHoChiMinhDateKeyOffset, getHoChiMinhWeekDateRange } from '../services/studentTracking.js';
import { getLegacyStandardExerciseAttempts } from '../services/legacyExerciseHistory.js';
import {
  compareStudentGroupIdentities,
  getStudentGroupIdentity,
} from '../utils/studentGroupName.js';

const isObjectId = (value) => typeof value === 'string' && /^[\da-f]{24}$/i.test(value);
const toObjectId = (value) => new mongoose.Types.ObjectId(value);
const PRESENCE_ACTIVE_WINDOW_MS = 45 * 1000;
const STUDY_REPORT_DAYS = 30;
const MAX_ALL_STUDENTS = 1000;

const GRAMMAR_EXERCISE_LABELS = {
  'tense-classification': 'Phân loại thì và dạng câu',
  'active-to-passive': 'Chuyển câu chủ động thành câu bị động',
};

const exerciseTypeLabels = {
  'part1-dictation': 'Chép chính tả Part 1',
  'vocabulary-dictation': 'Chép chính tả từ vựng',
  'hard-words-dictation': 'Hard Words Dictation',
  'part2-challenge': 'Part 2 Challenge',
  'grammar-tense-classification': GRAMMAR_EXERCISE_LABELS['tense-classification'],
  'grammar-active-to-passive': GRAMMAR_EXERCISE_LABELS['active-to-passive'],
  'standard-assessment': 'Bài tập Standard (dữ liệu cũ)',
};

const toFiniteNumber = (value) => value === null || value === undefined || value === ''
  ? null
  : Number.isFinite(Number(value)) ? Number(value) : null;

const exerciseKey = (row) => `${row.exerciseType || 'unknown'}:${row.sourceId || row.sourceTitle || 'global'}`;

const buildExerciseCatalog = async () => {
  const [part1, vocabulary, hardWords, part2Count, grammarCounts] = await Promise.all([
    Part1Dictation.find({ isVisible: true }).select('_id title answers').lean(),
    VocabularyDictation.find({ isVisible: true }).select('_id title answers testNumber sectionNumber').lean(),
    HardWordsDictation.find({ isVisible: true }).select('_id title answers testNumber sectionNumber').lean(),
    Part2ChallengeQuestion.countDocuments({ isVisible: true }),
    GrammarExerciseQuestion.aggregate([
      { $match: { isVisible: true } },
      { $group: { _id: '$exerciseType', questionCount: { $sum: 1 } } },
    ]),
  ]);

  const dictationItems = (items, exerciseType) => items
    .sort((left, right) => (left.testNumber || 0) - (right.testNumber || 0)
      || (left.sectionNumber || 0) - (right.sectionNumber || 0)
      || String(left.title || '').localeCompare(String(right.title || ''), 'vi', { numeric: true }))
    .map((item) => ({
      id: `${exerciseType}:${item._id}`,
      exerciseType,
      exerciseTypeLabel: exerciseTypeLabels[exerciseType],
      sourceId: String(item._id),
      title: item.title,
      questionCount: Array.isArray(item.answers) ? item.answers.length : null,
      available: true,
    }));

  const catalog = [
    ...dictationItems(part1, 'part1-dictation'),
    ...dictationItems(vocabulary, 'vocabulary-dictation'),
    ...dictationItems(hardWords, 'hard-words-dictation'),
  ];

  if (part2Count > 0) {
    catalog.push({
      id: 'part2-challenge:global',
      exerciseType: 'part2-challenge',
      exerciseTypeLabel: exerciseTypeLabels['part2-challenge'],
      sourceId: null,
      title: 'Part 2 Challenge',
      questionCount: part2Count,
      available: true,
    });
  }

  for (const type of GRAMMAR_EXERCISE_TYPES) {
    const questionCount = grammarCounts.find((row) => row._id === type)?.questionCount || 0;
    if (questionCount > 0) {
      const exerciseType = `grammar-${type}`;
      catalog.push({
        id: `${exerciseType}:global`,
        exerciseType,
        exerciseTypeLabel: exerciseTypeLabels[exerciseType],
        sourceId: null,
        title: GRAMMAR_EXERCISE_LABELS[type],
        questionCount,
        available: true,
      });
    }
  }

  return catalog;
};

const normalizeExerciseHistory = (rows) => {
  const sorted = [...rows].sort((left, right) => new Date(left.submittedAt || 0) - new Date(right.submittedAt || 0)
    || String(left._id).localeCompare(String(right._id)));
  const counts = new Map();
  return sorted.map((row) => {
    const key = exerciseKey(row);
    const attemptNumber = (counts.get(key) || 0) + 1;
    counts.set(key, attemptNumber);
    return {
      ...row,
      _id: String(row._id),
      exerciseTypeLabel: row.exerciseTypeLabel || exerciseTypeLabels[row.exerciseType] || 'Bài tập',
      attemptNumber,
      detailsAvailable: row.detailsAvailable !== false && Array.isArray(row.questions) && row.questions.length > 0,
    };
  }).sort((left, right) => new Date(right.submittedAt || 0) - new Date(left.submittedAt || 0)
    || String(right._id).localeCompare(String(left._id)));
};

const buildExerciseHistorySummary = (history, catalog) => {
  const completedKeys = new Set(history.map(exerciseKey));
  const totalQuestions = history.reduce((sum, row) => sum + (toFiniteNumber(row.total) ?? (Array.isArray(row.questions) ? row.questions.length : 0)), 0);
  const correctCount = history.reduce((sum, row) => sum + (toFiniteNumber(row.correctCount) || 0), 0);
  const answeredCount = history.reduce((sum, row) => {
    const total = toFiniteNumber(row.total) ?? (Array.isArray(row.questions) ? row.questions.length : 0);
    const unanswered = toFiniteNumber(row.unansweredCount) || 0;
    return sum + Math.max(0, total - unanswered);
  }, 0);
  const latestWithDuration = history.find((row) => toFiniteNumber(row.duration) !== null);
  const latestSubmission = history[0] || null;

  return {
    totalSubmissionCount: history.length,
    completedExerciseCount: completedKeys.size,
    allowedExerciseCount: catalog.filter((item) => item.available !== false).length,
    totalQuestionCount: totalQuestions,
    answeredQuestionCount: answeredCount,
    correctQuestionCount: correctCount,
    accuracy: answeredCount > 0 ? Math.round((correctCount / answeredCount) * 100) : null,
    latestDuration: latestWithDuration?.duration ?? null,
    latestSubmittedAt: latestSubmission?.submittedAt || null,
  };
};

const getTimeDataQuality = (recordedSeconds, legacySeconds) => {
  const recorded = Number(recordedSeconds) || 0;
  const legacy = Number(legacySeconds) || 0;
  if (recorded > 0 && legacy > 0) return 'CANONICAL_AND_LEGACY_OVERLAP_UNKNOWN';
  if (recorded > 0) return 'CANONICAL';
  if (legacy > 0) return 'LEGACY_ONLY';
  return 'NO_DATA';
};

const foldSearchText = (value) =>
  String(value || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

const parseInteger = (value, fallback, { min = 1, max = 100 } = {}) => {
  if (value === undefined || value === '') return fallback;
  if (!/^[0-9]+$/.test(String(value))) return null;
  const num = Number(value);
  return Number.isSafeInteger(num) && num >= min && num <= max ? num : null;
};

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const isValidDateKey = (value) => {
  if (!DATE_KEY_PATTERN.test(String(value || ''))) return false;
  const [year, month, day] = String(value).split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
};

const getLearningReportRange = (query, now = new Date()) => {
  const period = String(query.period || 'week').toLowerCase();
  const todayKey = getHoChiMinhDateKey(now);
  const [year, month] = todayKey.split('-').map(Number);
  const { weekStartDateKey } = getHoChiMinhWeekDateRange(now);

  if (!['today', 'week', 'month', 'all', 'custom'].includes(period)) {
    return { error: 'Khoảng thời gian không hợp lệ.' };
  }

  if (period === 'all') {
    return { period, todayKey, startDateKey: null, endDateKey: null };
  }

  if (period === 'custom') {
    const startDateKey = String(query.from || query.startDate || '');
    const endDateKey = String(query.to || query.endDate || '');
    if (!isValidDateKey(startDateKey) || !isValidDateKey(endDateKey) || startDateKey > endDateKey) {
      return { error: 'Khoảng ngày tùy chọn không hợp lệ.' };
    }
    return { period, todayKey, startDateKey, endDateKey };
  }

  const startDateKey = period === 'today'
    ? todayKey
    : period === 'month'
      ? `${year}-${String(month).padStart(2, '0')}-01`
      : weekStartDateKey;

  return { period, todayKey, startDateKey, endDateKey: todayKey };
};

const getGroupIdentityFromRow = (student) => getStudentGroupIdentity(student?.groupName);

const applyCanonicalGroupToStudent = (student) => {
  const identity = getGroupIdentityFromRow(student);
  return {
    ...student,
    groupKey: identity.groupKey,
    groupName: identity.canonicalName,
    groupNormalizationStatus: identity.normalizationStatus,
  };
};

const buildGroupSummaries = (students) => {
  const groups = new Map();
  for (const student of students) {
    const identity = getGroupIdentityFromRow(student);
    if (!groups.has(identity.groupKey)) {
      groups.set(identity.groupKey, {
        ...identity,
        // Keep the UI-facing field explicit. `canonicalName` is used by the
        // normalization helpers, while the monitoring table consumes
        // `groupName` just like the student rows do.
        groupName: identity.canonicalName,
        totalStudents: 0,
        activeStudents: 0,
        inactiveStudents: 0,
        onlineStudents: 0,
        studiedTodayStudents: 0,
        notStudiedTodayStudents: 0,
        totalStudySeconds: 0,
        averageStudySeconds: 0,
      });
    }
    const group = groups.get(identity.groupKey);
    group.totalStudents += 1;
    if (student.status === 'active') group.activeStudents += 1;
    else group.inactiveStudents += 1;
    if (student.activityStatus === 'ACTIVE') group.onlineStudents += 1;
    if ((Number(student.studyTodaySeconds) || 0) > 0) group.studiedTodayStudents += 1;
    group.totalStudySeconds += Number(student.periodStudySeconds) || 0;
  }

  return [...groups.values()]
    .map((group) => ({
      ...group,
      notStudiedTodayStudents: group.totalStudents - group.studiedTodayStudents,
      averageStudySeconds: group.totalStudents ? Math.round(group.totalStudySeconds / group.totalStudents) : 0,
    }))
    .sort(compareStudentGroupIdentities);
};

const resolveStudentIdsForGroupKey = async (groupKey) => {
  if (!groupKey) return null;
  const users = await User.find({ role: 'student', status: { $ne: 'rejected' } })
    .select('_id groupName')
    .lean();
  return users
    .filter((student) => getGroupIdentityFromRow(student).groupKey === groupKey)
    .map((student) => student._id);
};

/**
 * @desc    Get overall learning monitoring dashboard metrics
 * @route   GET /api/v1/admin/learning/overview
 * @access  Private (Admin/Teacher)
 */
export const getLearningOverview = async (req, res, next) => {
  try {
    const studentFilter = { role: 'student', status: { $ne: 'rejected' } };
    const [totalStudents, totalStudentAccounts, excludedRejectedStudents, totalCourses] = await Promise.all([
      User.countDocuments(studentFilter),
      User.countDocuments({ role: 'student' }),
      User.countDocuments({ role: 'student', status: 'rejected' }),
      Course.countDocuments({ isPublished: true }),
    ]);

    const now = new Date();
    const todayKey = getHoChiMinhDateKey(now);
    const { weekStartDateKey, weekEndDateKey } = getHoChiMinhWeekDateRange(now);
    const firstStudyDateKey = getHoChiMinhDateKeyOffset(STUDY_REPORT_DAYS - 1, now);
    const [currentlyActiveAgg, dailyStudySummary, weeklyLeaderboard] = await Promise.all([
      StudentPresence.aggregate([
        { $match: { lastActiveAt: { $gte: new Date(now.getTime() - PRESENCE_ACTIVE_WINDOW_MS) } } },
        {
          $lookup: {
            from: User.collection.name,
            localField: '_id',
            foreignField: '_id',
            as: 'student',
          },
        },
        { $unwind: '$student' },
        { $match: { 'student.role': 'student', 'student.status': { $ne: 'rejected' } } },
        { $count: 'total' },
      ]),
      StudentDailyStudy.aggregate([
        { $match: { dateKey: { $gte: firstStudyDateKey, $lte: todayKey }, activeSeconds: { $gt: 0 } } },
        {
          $group: {
            _id: '$student',
            totalSeconds: { $sum: '$activeSeconds' },
            studyDays: { $sum: 1 },
          },
        },
        {
          $group: {
            _id: null,
            averageDailyStudySeconds: { $avg: { $divide: ['$totalSeconds', '$studyDays'] } },
            studentCount: { $sum: 1 },
          },
        },
      ]),
      StudentDailyStudy.aggregate([
        { $match: { dateKey: { $gte: weekStartDateKey, $lte: todayKey }, activeSeconds: { $gt: 0 } } },
        { $group: { _id: '$student', activeSeconds: { $sum: '$activeSeconds' } } },
        {
          $lookup: {
            from: User.collection.name,
            localField: '_id',
            foreignField: '_id',
            as: 'student',
          },
        },
        { $unwind: '$student' },
        { $match: { 'student.role': 'student', 'student.status': { $ne: 'rejected' } } },
        { $sort: { activeSeconds: -1, _id: 1 } },
        { $limit: 10 },
        {
          $project: {
            _id: 1,
            fullName: '$student.fullName',
            email: '$student.email',
            avatar: '$student.avatar',
            activeSeconds: 1,
          },
        },
      ]),
    ]);

    const currentlyActiveStudents = currentlyActiveAgg[0]?.total || 0;

    // Active learners: scoped students who have at least one in_progress or completed lesson, or active session.
    const scopedStudentIds = await User.distinct('_id', studentFilter);
    const [progressStudentIds, sessionStudentIds] = await Promise.all([
      LearningProgress.distinct('student', {
        student: { $in: scopedStudentIds },
        $or: [
          { status: { $in: ['in_progress', 'completed'] } },
          { totalActiveSeconds: { $gt: 0 } },
          { visitCount: { $gt: 0 } },
        ],
      }),
      LearningSession.distinct('student', {
        student: { $in: scopedStudentIds },
        accumulatedActiveSeconds: { $gt: 0 },
      }),
    ]);

    const activeLearnerSet = new Set([
      ...progressStudentIds.map(String),
      ...sessionStudentIds.map(String),
    ]);
    const activeLearners = activeLearnerSet.size;
    const notStartedStudents = Math.max(0, totalStudents - activeLearners);

    // Sum of all active learning time from LearningSession & LearningProgress
    const [sessionTimeAgg, progressTimeAgg, dailyStudyTimeAgg] = await Promise.all([
      LearningSession.aggregate([
        { $match: { student: { $in: scopedStudentIds } } },
        { $group: { _id: null, totalSeconds: { $sum: '$accumulatedActiveSeconds' } } },
      ]),
      LearningProgress.aggregate([
        { $match: { student: { $in: scopedStudentIds } } },
        { $group: { _id: null, totalSeconds: { $sum: '$totalActiveSeconds' } } },
      ]),
      StudentDailyStudy.aggregate([
        { $match: { student: { $in: scopedStudentIds } } },
        { $group: { _id: null, totalSeconds: { $sum: '$activeSeconds' } } },
      ]),
    ]);

    const sessionTotalSeconds = sessionTimeAgg[0]?.totalSeconds || 0;
    const progressTotalSeconds = progressTimeAgg[0]?.totalSeconds || 0;
    const dailyStudyTotalSeconds = dailyStudyTimeAgg[0]?.totalSeconds || 0;
    const legacyEstimatedLearningSeconds = Math.max(sessionTotalSeconds, progressTotalSeconds);
    // StudentDailyStudy is the only date-keyed ledger and is therefore the
    // authoritative source for all reported learning-time totals. The legacy
    // ledgers remain visible as a separate compatibility signal because their
    // overlap with canonical time cannot be reconstructed safely.
    const totalLearningSeconds = dailyStudyTotalSeconds;

    // Average course completion percentage from Enrollment
    const enrollmentAgg = await Enrollment.aggregate([
      {
        $group: {
          _id: null,
          avgProgress: { $avg: '$progress' },
          completedEnrollments: { $sum: { $cond: [{ $gte: ['$progress', 100] }, 1, 0] } },
          totalEnrollments: { $sum: 1 },
        },
      },
    ]);

    const avgProgress = enrollmentAgg[0]?.avgProgress || 0;
    const averageCompletionPercentage = Math.round(avgProgress);

    // Students who completed all learning: either completed course activity or 100% progress
    const completedStudentsAgg = await Enrollment.aggregate([
      {
        $group: {
          _id: '$student',
          minProgress: { $min: '$progress' },
          courseCount: { $sum: 1 },
        },
      },
      {
        $match: {
          courseCount: { $gt: 0 },
          minProgress: { $gte: 100 },
        },
      },
      { $count: 'total' },
    ]);
    const completedStudents = completedStudentsAgg[0]?.total || 0;

    return res.json({
      status: 'success',
      data: {
        totalStudents,
        totalStudentAccounts,
        excludedRejectedStudents,
        activeLearners,
        currentlyActiveStudents,
        currentlyInactiveStudents: Math.max(0, totalStudents - currentlyActiveStudents),
        averageDailyStudySeconds: Math.round(dailyStudySummary[0]?.averageDailyStudySeconds || 0),
        recordedLearningSeconds: totalLearningSeconds,
        legacyEstimatedLearningSeconds,
        timeDataQuality: getTimeDataQuality(totalLearningSeconds, legacyEstimatedLearningSeconds),
        studyAveragePeriodDays: STUDY_REPORT_DAYS,
        weeklyLeaderboard,
        weekStartDateKey,
        weekEndDateKey,
        notStartedStudents,
        completedStudents,
        totalLearningSeconds,
        averageCompletionPercentage,
        totalCourses,
      },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * @desc    Get paginated students list with learning progress and duration
 * @route   GET /api/v1/admin/learning/students
 * @access  Private (Admin/Teacher)
 */
export const getLearningStudents = async (req, res, next) => {
  try {
    const page = parseInteger(req.query.page, 1, { min: 1, max: 1000000 });
    const requestedLimit = String(req.query.limit || '25').toLowerCase();
    const limit = requestedLimit === 'all'
      ? 'all'
      : parseInteger(requestedLimit, 25, { min: 1, max: 100 });
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const requestedGroupKey = typeof req.query.groupKey === 'string' ? req.query.groupKey.trim() : '';
    const courseId = isObjectId(String(req.query.courseId)) ? toObjectId(String(req.query.courseId)) : null;
    const statusFilter = String(req.query.status || 'all').toLowerCase();
    const activityStatus = String(req.query.activityStatus || (
      ['active', 'inactive'].includes(statusFilter) ? statusFilter : 'all'
    )).toLowerCase();
    const sort = String(req.query.sort || 'study_desc').toLowerCase();
    const now = new Date();
    const reportRange = getLearningReportRange(req.query, now);

    if (page === null || limit === null || reportRange.error) {
      return res.status(400).json({
        status: 'error',
        code: reportRange.error ? 'INVALID_REPORT_RANGE' : 'INVALID_PAGINATION',
        message: reportRange.error || 'Trang hoặc số dòng mỗi trang không hợp lệ.',
      });
    }

    const userFilter = { role: 'student', status: { $ne: 'rejected' } };
    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      userFilter.$or = [
        { fullName: { $regex: escaped, $options: 'i' } },
        { email: { $regex: escaped, $options: 'i' } },
        { username: { $regex: escaped, $options: 'i' } },
        { groupName: { $regex: escaped, $options: 'i' } },
      ];

      const searchGroupIdentity = getStudentGroupIdentity(search);
      if (searchGroupIdentity.normalizationStatus === 'CANONICAL') {
        const matchingGroupIds = await resolveStudentIdsForGroupKey(searchGroupIdentity.groupKey);
        userFilter.$or.push({ _id: { $in: matchingGroupIds } });
      }
    }

    if (requestedGroupKey) {
      const matchingGroupIds = await resolveStudentIdsForGroupKey(requestedGroupKey);
      userFilter._id = { $in: matchingGroupIds };
    }

    if (courseId) {
      const [enrolledStudentIds, legacyCourse] = await Promise.all([
        Enrollment.distinct('student', { course: courseId }),
        Course.findOne({ _id: courseId, isPublished: true }).select('students').lean(),
      ]);
      const courseStudentIds = [...new Set([
          ...enrolledStudentIds.map(String),
          ...((legacyCourse?.students || []).map(String)),
        ])].map(toObjectId);
      if (userFilter._id?.$in) {
        const courseIds = new Set(courseStudentIds.map(String));
        userFilter._id = { $in: userFilter._id.$in.filter((id) => courseIds.has(String(id))) };
      } else {
        userFilter._id = { $in: courseStudentIds };
      }
    }

    const todayKey = getHoChiMinhDateKey(now);
    const periodCondition = reportRange.period === 'all'
      ? true
      : {
        $and: [
          { $gte: ['$dateKey', reportRange.startDateKey] },
          { $lte: ['$dateKey', reportRange.endDateKey] },
        ],
      };

    const userSearchFilter = { $match: userFilter };
    const pipeline = [
      userSearchFilter,
      {
        $lookup: {
          from: StudentDailyStudy.collection.name,
          let: { studentId: '$_id' },
          pipeline: [
            { $match: { $expr: { $eq: ['$student', '$$studentId'] } } },
            {
              $group: {
                _id: null,
                allTimeSeconds: { $sum: { $ifNull: ['$activeSeconds', 0] } },
                periodSeconds: {
                  $sum: { $cond: [periodCondition, { $ifNull: ['$activeSeconds', 0] }, 0] },
                },
                periodStudyDays: {
                  $sum: {
                    $cond: [
                      { $and: [periodCondition, { $gt: ['$activeSeconds', 0] }] },
                      1,
                      0,
                    ],
                  },
                },
                coverageFrom: {
                  $min: {
                    $cond: [{ $gt: ['$activeSeconds', 0] }, '$dateKey', null],
                  },
                },
                todaySeconds: {
                  $sum: {
                    $cond: [{ $eq: ['$dateKey', todayKey] }, { $ifNull: ['$activeSeconds', 0] }, 0],
                  },
                },
              },
            },
          ],
          as: 'dailyStudy',
        },
      },
      {
        $lookup: {
          from: LearningSession.collection.name,
          let: { studentId: '$_id' },
          pipeline: [
            { $match: { $expr: { $eq: ['$student', '$$studentId'] } } },
            {
              $group: {
                _id: null,
                seconds: { $sum: { $ifNull: ['$accumulatedActiveSeconds', 0] } },
                latestHeartbeat: { $max: '$lastHeartbeatAt' },
              },
            },
          ],
          as: 'sessions',
        },
      },
      {
        $lookup: {
          from: LearningProgress.collection.name,
          let: { studentId: '$_id' },
          pipeline: [
            { $match: { $expr: { $eq: ['$student', '$$studentId'] } } },
            {
              $group: {
                _id: null,
                seconds: { $sum: { $ifNull: ['$totalActiveSeconds', 0] } },
                completedLessons: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
                inProgressLessons: { $sum: { $cond: [{ $eq: ['$status', 'in_progress'] }, 1, 0] } },
                latestAccess: { $max: '$lastAccessedAt' },
              },
            },
          ],
          as: 'progress',
        },
      },
      {
        $lookup: {
          from: StudentPresence.collection.name,
          localField: '_id',
          foreignField: '_id',
          pipeline: [{ $project: { lastSeenAt: 1, lastActiveAt: 1 } }],
          as: 'presence',
        },
      },
      {
        $lookup: {
          from: Enrollment.collection.name,
          let: { studentId: '$_id' },
          pipeline: [
            { $match: { $expr: { $eq: ['$student', '$$studentId'] } } },
            { $project: { course: 1 } },
          ],
          as: 'enrollments',
        },
      },
      {
        $set: {
          fullName: { $ifNull: ['$fullName', { $ifNull: ['$username', '$email'] }] },
          dailyStudy: { $ifNull: [{ $arrayElemAt: ['$dailyStudy', 0] }, {}] },
          sessionStats: { $ifNull: [{ $arrayElemAt: ['$sessions', 0] }, {}] },
          progressStats: { $ifNull: [{ $arrayElemAt: ['$progress', 0] }, {}] },
          presenceStats: { $ifNull: [{ $arrayElemAt: ['$presence', 0] }, {}] },
          enrolledCourseIds: {
            $map: { input: '$enrollments', as: 'enrollment', in: '$$enrollment.course' },
          },
        },
      },
      {
        $lookup: {
          from: Course.collection.name,
          let: { studentId: '$_id', enrolledCourseIds: '$enrolledCourseIds' },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $eq: ['$isPublished', true] },
                    {
                      $or: [
                        { $in: ['$_id', '$$enrolledCourseIds'] },
                        { $in: ['$$studentId', { $ifNull: ['$students', []] }] },
                      ],
                    },
                  ],
                },
              },
            },
            { $project: { _id: 1, title: 1 } },
          ],
          as: 'enrolledCourses',
        },
      },
      {
        $lookup: {
          from: Lesson.collection.name,
          let: { courseIds: '$enrolledCourses._id' },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $eq: ['$status', 'published'] },
                    { $in: ['$course', '$$courseIds'] },
                  ],
                },
              },
            },
            { $count: 'total' },
          ],
          as: 'lessonCounts',
        },
      },
      {
        $set: {
          totalLessons: { $ifNull: [{ $arrayElemAt: ['$lessonCounts.total', 0] }, 0] },
          completedLessons: { $ifNull: ['$progressStats.completedLessons', 0] },
          inProgressLessons: { $ifNull: ['$progressStats.inProgressLessons', 0] },
          periodStudySeconds: { $ifNull: ['$dailyStudy.periodSeconds', 0] },
          periodStudyDays: { $ifNull: ['$dailyStudy.periodStudyDays', 0] },
          studyTodaySeconds: { $ifNull: ['$dailyStudy.todaySeconds', 0] },
          dailyAllTimeSeconds: { $ifNull: ['$dailyStudy.allTimeSeconds', 0] },
          sessionSeconds: { $ifNull: ['$sessionStats.seconds', 0] },
          progressSeconds: { $ifNull: ['$progressStats.seconds', 0] },
          presenceLastActiveAt: { $ifNull: ['$presenceStats.lastActiveAt', null] },
          lastSeenAt: { $ifNull: ['$presenceStats.lastSeenAt', null] },
          latestSessionHeartbeat: { $ifNull: ['$sessionStats.latestHeartbeat', null] },
          latestProgressAccess: { $ifNull: ['$progressStats.latestAccess', null] },
        },
      },
      {
        $set: {
          recordedLearningSeconds: '$dailyAllTimeSeconds',
          legacyEstimatedLearningSeconds: { $max: ['$sessionSeconds', '$progressSeconds'] },
          totalLearningSeconds: '$dailyAllTimeSeconds',
          averageDailyStudySeconds: {
            $cond: [
              { $gt: ['$periodStudyDays', 0] },
              { $round: [{ $divide: ['$periodStudySeconds', '$periodStudyDays'] }, 0] },
              0,
            ],
          },
          lastActivityAt: { $max: ['$presenceLastActiveAt', '$latestSessionHeartbeat', '$latestProgressAccess'] },
          activityStatus: {
            $cond: [
              {
                $gte: [
                  '$presenceLastActiveAt',
                  new Date(now.getTime() - PRESENCE_ACTIVE_WINDOW_MS),
                ],
              },
              'ACTIVE',
              'INACTIVE',
            ],
          },
        },
      },
      // The canonical daily ledger only contains study recorded since its
      // rollout. For an all-time report, retain legacy-only learners by using
      // the larger ledger estimate; never add the ledgers because they may
      // describe the same study sessions.
      {
        $set: {
          allTimeStudySeconds: { $max: ['$recordedLearningSeconds', '$legacyEstimatedLearningSeconds'] },
          periodStudySeconds: reportRange.period === 'all'
            ? { $max: ['$recordedLearningSeconds', '$legacyEstimatedLearningSeconds'] }
            : '$periodStudySeconds',
        },
      },
      {
        $set: {
          progressPercentage: {
            $cond: [
              { $gt: ['$totalLessons', 0] },
              { $min: [100, { $round: [{ $multiply: [{ $divide: ['$completedLessons', '$totalLessons'] }, 100] }, 0] }] },
              0,
            ],
          },
        },
      },
      {
        $set: {
          learningStatus: {
            $cond: [
              { $and: [{ $gt: ['$totalLessons', 0] }, { $gte: ['$completedLessons', '$totalLessons'] }] },
              'COMPLETED',
              {
                $cond: [
                  {
                    $or: [
                      { $gt: ['$completedLessons', 0] },
                      { $gt: ['$inProgressLessons', 0] },
                      { $gt: ['$legacyEstimatedLearningSeconds', 0] },
                    ],
                  },
                  'IN_PROGRESS',
                  'NOT_STARTED',
                ],
              },
            ],
          },
        },
      },
    ];

    if (['active', 'inactive'].includes(activityStatus)) {
      pipeline.push({ $match: { activityStatus: activityStatus.toUpperCase() } });
    }
    if (['not_started', 'in_progress', 'completed'].includes(statusFilter)) {
      pipeline.push({ $match: { learningStatus: statusFilter.toUpperCase() } });
    }

    const sortSpec = {
      // Keep the selected-period time as the primary metric. When students
      // tie (especially at 0 seconds for "Tuần này"), use the canonical
      // recorded lifetime total before falling back to the name. Otherwise a
      // student with hours of recorded study can appear before students with
      // only a few minutes simply because of alphabetical ordering.
      study_desc: { periodStudySeconds: -1, allTimeStudySeconds: -1, fullName: 1, _id: 1 },
      study_asc: { periodStudySeconds: 1, allTimeStudySeconds: 1, fullName: 1, _id: 1 },
      time_desc: { periodStudySeconds: -1, allTimeStudySeconds: -1, fullName: 1, _id: 1 },
      time_asc: { periodStudySeconds: 1, allTimeStudySeconds: 1, fullName: 1, _id: 1 },
      name_asc: { fullName: 1, _id: 1 },
      name_desc: { fullName: -1, _id: 1 },
      active_desc: { activityStatus: -1, lastActivityAt: -1, fullName: 1, _id: 1 },
      last_activity_asc: { lastActivityAt: 1, periodStudySeconds: 1, fullName: 1, _id: 1 },
      progress_desc: { progressPercentage: -1, fullName: 1, _id: 1 },
    }[sort] || { periodStudySeconds: -1, fullName: 1, _id: 1 };
    const skip = limit === 'all' ? 0 : (page - 1) * limit;
    const learningStudentProjection = {
      _id: 1,
      fullName: 1,
      email: 1,
      username: 1,
      phoneNumber: 1,
      status: 1,
      groupName: 1,
      avatar: 1,
      createdAt: 1,
      enrolledCourses: 1,
      lastActivityAt: 1,
      presenceLastActiveAt: 1,
      activityStatus: 1,
      studyTodaySeconds: 1,
      periodStudySeconds: 1,
      averageDailyStudySeconds: 1,
      periodStudyDays: 1,
      recordedLearningSeconds: 1,
      legacyEstimatedLearningSeconds: 1,
      trackingCoverageFrom: '$dailyStudy.coverageFrom',
      totalLearningSeconds: 1,
      completedLessons: 1,
      totalLessons: 1,
      progressPercentage: 1,
      learningStatus: 1,
    };
    const rowsPipeline = [{ $sort: sortSpec }];
    if (limit === 'all') rowsPipeline.push({ $limit: MAX_ALL_STUDENTS });
    else rowsPipeline.push({ $skip: skip }, { $limit: limit });
    rowsPipeline.push({ $project: learningStudentProjection });

    const [[aggregationResult], allMatchingStudents] = await Promise.all([
      User.aggregate([
        ...pipeline,
        {
          $facet: {
            metadata: [{ $count: 'total' }],
            rows: rowsPipeline,
          },
        },
      ]),
      User.aggregate([...pipeline, { $project: learningStudentProjection }]),
    ]);
    const total = aggregationResult?.metadata?.[0]?.total || 0;
    const paginatedRows = aggregationResult?.rows || [];
    const groups = buildGroupSummaries(allMatchingStudents || []);
    const mappedStudents = paginatedRows.map((student, index) => ({
      ...applyCanonicalGroupToStudent(student),
      rank: skip + index + 1,
      studentCode: student.username || String(student._id),
      lastActiveTime: student.lastActivityAt || null,
      recordedLearningSeconds: student.recordedLearningSeconds || 0,
      legacyEstimatedLearningSeconds: student.legacyEstimatedLearningSeconds || 0,
      timeDataQuality: getTimeDataQuality(student.recordedLearningSeconds, student.legacyEstimatedLearningSeconds),
      trackingCoverageFrom: student.trackingCoverageFrom || null,
      period: reportRange.period,
      periodStartDateKey: reportRange.startDateKey,
      periodEndDateKey: reportRange.endDateKey || todayKey,
      studyDaysInPeriod: student.periodStudyDays || 0,
      averageDailyStudySeconds: student.averageDailyStudySeconds || 0,
    }));

    return res.json({
      status: 'success',
      data: {
        students: mappedStudents,
        groups,
        pagination: {
          page,
          limit,
          total,
          pages: limit === 'all' ? (total > 0 ? 1 : 0) : (Math.ceil(total / limit) || 1),
          returned: paginatedRows.length,
          truncated: limit === 'all' && total > MAX_ALL_STUDENTS,
          maxAll: MAX_ALL_STUDENTS,
        },
        filters: {
          period: reportRange.period,
          startDateKey: reportRange.startDateKey,
          endDateKey: reportRange.endDateKey || todayKey,
          activityStatus,
          sort: sortSpec,
        },
      },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * @desc    Get detailed student learning profile and summary
 * @route   GET /api/v1/admin/learning/students/:studentId
 * @access  Private (Admin/Teacher)
 */
export const getLearningStudentDetail = async (req, res, next) => {
  try {
    const { studentId: rawStudentId } = req.params;
    if (!isObjectId(rawStudentId)) {
      return res.status(400).json({
        status: 'error',
        code: 'INVALID_STUDENT_ID',
        message: 'Mã học viên không hợp lệ.',
      });
    }

    const studentId = toObjectId(rawStudentId);
    const student = await User.findOne({ _id: studentId, role: 'student' })
      .select('_id fullName email username phoneNumber groupName avatar createdAt status approvedAt')
      .lean();

    if (!student) {
      return res.status(404).json({
        status: 'error',
        code: 'STUDENT_NOT_FOUND',
        message: 'Không tìm thấy thông tin học viên.',
      });
    }
    const studentGroup = getStudentGroupIdentity(student.groupName);

    // Enrolled courses
    const [enrollments, legacyCourses] = await Promise.all([
      Enrollment.find({ student: studentId }).populate('course', 'title description level englishType isPublished').lean(),
      Course.find({ students: studentId, isPublished: true }).select('title description level englishType isPublished').lean(),
    ]);

    const enrolledCourseMap = new Map();
    enrollments.forEach((enr) => {
      if (enr.course) {
        enrolledCourseMap.set(String(enr.course._id), {
          _id: enr.course._id,
          title: enr.course.title,
          level: enr.course.level,
          englishType: enr.course.englishType,
          progress: enr.progress || 0,
          enrolledAt: enr.enrolledAt || enr.createdAt,
        });
      }
    });

    legacyCourses.forEach((c) => {
      const cId = String(c._id);
      if (!enrolledCourseMap.has(cId)) {
        enrolledCourseMap.set(cId, {
          _id: c._id,
          title: c.title,
          level: c.level,
          englishType: c.englishType,
          progress: 0,
          enrolledAt: null,
        });
      }
    });

    const enrolledCourses = Array.from(enrolledCourseMap.values());
    const courseIds = enrolledCourses.map((c) => c._id);

    // Published lessons in enrolled courses
    const publishedLessons = courseIds.length
      ? await Lesson.find({ course: { $in: courseIds }, status: 'published' }).select('_id course').lean()
      : [];
    const totalLessons = publishedLessons.length;
    const publishedLessonIds = publishedLessons.map((l) => l._id);

    // Progress records
    const progressRecords = publishedLessonIds.length
      ? await LearningProgress.find({ student: studentId, lesson: { $in: publishedLessonIds } }).lean()
      : [];

    let completedLessons = 0;
    let inProgressLessons = 0;
    let progressTotalSeconds = 0;
    let lastActivityTime = null;

    progressRecords.forEach((p) => {
      progressTotalSeconds += p.totalActiveSeconds || 0;
      if (p.status === 'completed') completedLessons++;
      else if (p.status === 'in_progress') inProgressLessons++;
      if (p.lastAccessedAt && (!lastActivityTime || new Date(p.lastAccessedAt) > lastActivityTime)) {
        lastActivityTime = new Date(p.lastAccessedAt);
      }
    });

    const notStartedLessons = Math.max(0, totalLessons - completedLessons - inProgressLessons);
    const overallCompletionPercentage = totalLessons > 0
      ? Math.min(100, Math.round((completedLessons / totalLessons) * 100))
      : 0;

    // Total learning time from sessions
    const now = new Date();
    const todayKey = getHoChiMinhDateKey(now);
    const firstStudyDateKey = getHoChiMinhDateKeyOffset(STUDY_REPORT_DAYS - 1, now);
    const [sessionTimeAgg, presence, dailyStudyRows, dailyStudyTotalAgg] = await Promise.all([
      LearningSession.aggregate([
        { $match: { student: studentId } },
        {
          $group: {
            _id: null,
            totalSeconds: { $sum: '$accumulatedActiveSeconds' },
            lastHeartbeat: { $max: '$lastHeartbeatAt' },
          },
        },
      ]),
      StudentPresence.findById(studentId).select('lastSeenAt lastActiveAt currentRoute').lean(),
      StudentDailyStudy.find({
        student: studentId,
        dateKey: { $gte: firstStudyDateKey, $lte: todayKey },
      }).sort({ dateKey: -1 }).lean(),
      StudentDailyStudy.aggregate([
        { $match: { student: studentId } },
        {
          $group: {
            _id: null,
            totalSeconds: { $sum: { $ifNull: ['$activeSeconds', 0] } },
            coverageFrom: {
              $min: { $cond: [{ $gt: ['$activeSeconds', 0] }, '$dateKey', null] },
            },
          },
        },
      ]),
    ]);
    const sessionTotalSeconds = sessionTimeAgg[0]?.totalSeconds || 0;
    if (sessionTimeAgg[0]?.lastHeartbeat && (!lastActivityTime || new Date(sessionTimeAgg[0].lastHeartbeat) > lastActivityTime)) {
      lastActivityTime = new Date(sessionTimeAgg[0].lastHeartbeat);
    }

    const studyTotalSeconds = dailyStudyRows.reduce((total, row) => total + (row.activeSeconds || 0), 0);
    const allTimeStudyTotalSeconds = dailyStudyTotalAgg[0]?.totalSeconds || 0;
    const legacyEstimatedLearningSeconds = Math.max(sessionTotalSeconds, progressTotalSeconds);
    const studyDays = dailyStudyRows.filter((row) => row.activeSeconds > 0).length;
    const todayStudySeconds = dailyStudyRows.find((row) => row.dateKey === todayKey)?.activeSeconds || 0;
    // StudentDailyStudy is authoritative for the reported total. Legacy
    // session/progress totals are returned separately because their overlap
    // with canonical buckets is unknown.
    const totalLearningSeconds = allTimeStudyTotalSeconds;
    if (presence?.lastActiveAt && (!lastActivityTime || new Date(presence.lastActiveAt) > lastActivityTime)) {
      lastActivityTime = new Date(presence.lastActiveAt);
    }
    const activityStatus = presence?.lastActiveAt
      && now.getTime() - new Date(presence.lastActiveAt).getTime() <= PRESENCE_ACTIVE_WINDOW_MS
      ? 'ACTIVE'
      : 'INACTIVE';

    return res.json({
      status: 'success',
      data: {
        student: {
          _id: student._id,
          fullName: student.fullName || student.username || student.email,
          email: student.email,
          username: student.username || '',
          phoneNumber: student.phoneNumber || '',
          groupName: studentGroup.canonicalName,
          groupKey: studentGroup.groupKey,
          groupNormalizationStatus: studentGroup.normalizationStatus,
          avatar: student.avatar || '',
          status: student.status,
          createdAt: student.createdAt,
          approvedAt: student.approvedAt,
          activityStatus,
          lastActiveAt: presence?.lastActiveAt || null,
        },
        enrolledCourses,
        lastLearningActivity: lastActivityTime,
        learningOverview: {
          totalLearningSeconds,
          recordedLearningSeconds: totalLearningSeconds,
          legacyEstimatedLearningSeconds,
          timeDataQuality: getTimeDataQuality(totalLearningSeconds, legacyEstimatedLearningSeconds),
          trackingCoverageFrom: dailyStudyTotalAgg[0]?.coverageFrom || null,
          studyTodaySeconds: todayStudySeconds,
          averageDailyStudySeconds: studyDays ? Math.round(studyTotalSeconds / studyDays) : 0,
          studyDaysInLast30Days: studyDays,
          studyPeriodDays: STUDY_REPORT_DAYS,
          completedLessons,
          inProgressLessons,
          notStartedLessons,
          overallCompletionPercentage,
          totalLessons,
        },
      },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * @desc    Get student course progress in hierarchy: Course → Chapter → Lesson
 * @route   GET /api/v1/admin/learning/students/:studentId/progress
 * @access  Private (Admin/Teacher)
 */
export const getLearningStudentProgress = async (req, res, next) => {
  try {
    const { studentId: rawStudentId } = req.params;
    if (!isObjectId(rawStudentId)) {
      return res.status(400).json({
        status: 'error',
        code: 'INVALID_STUDENT_ID',
        message: 'Mã học viên không hợp lệ.',
      });
    }

    const studentId = toObjectId(rawStudentId);
    const requestedCourseId = req.query.courseId && isObjectId(String(req.query.courseId))
      ? toObjectId(String(req.query.courseId))
      : null;

    // Fetch enrolled courses
    const [enrollments, legacyCourses] = await Promise.all([
      Enrollment.find({ student: studentId }).populate('course', 'title description level englishType isPublished').lean(),
      Course.find({ students: studentId, isPublished: true }).select('title description level englishType isPublished').lean(),
    ]);

    const enrolledCourseMap = new Map();
    enrollments.forEach((enr) => {
      if (enr.course) {
        enrolledCourseMap.set(String(enr.course._id), enr.course);
      }
    });
    legacyCourses.forEach((c) => {
      const cId = String(c._id);
      if (!enrolledCourseMap.has(cId)) enrolledCourseMap.set(cId, c);
    });

    let targetCourseIds = Array.from(enrolledCourseMap.keys()).map(toObjectId);
    if (requestedCourseId) {
      targetCourseIds = targetCourseIds.filter((id) => String(id) === String(requestedCourseId));
    }

    if (targetCourseIds.length === 0) {
      return res.json({
        status: 'success',
        data: {
          courses: [],
        },
      });
    }

    // Get published lessons for these courses
    const lessons = await Lesson.find({
      course: { $in: targetCourseIds },
      status: 'published',
    })
      .select('_id title description topic chapter duration difficulty order course createdAt')
      .sort({ course: 1, order: 1, _id: 1 })
      .lean();

    const lessonIds = lessons.map((l) => l._id);

    // Fetch progress and session data for these lessons
    const [progressRows, sessionAgg] = await Promise.all([
      LearningProgress.find({ student: studentId, lesson: { $in: lessonIds } }).lean(),
      LearningSession.aggregate([
        { $match: { student: studentId, lesson: { $in: lessonIds } } },
        {
          $group: {
            _id: '$lesson',
            totalSeconds: { $sum: '$accumulatedActiveSeconds' },
            sessionCount: { $sum: 1 },
          },
        },
      ]),
    ]);

    const progressByLesson = new Map(progressRows.map((p) => [String(p.lesson), p]));
    const sessionByLesson = new Map(sessionAgg.map((s) => [String(s._id), s]));

    // Build hierarchy: Course → Chapter → Lesson
    const coursesHierarchy = targetCourseIds.map((cId) => {
      const courseDoc = enrolledCourseMap.get(String(cId));
      const courseLessons = lessons.filter((l) => String(l.course) === String(cId));

      // Group lessons into chapters
      const chapterMap = new Map();

      courseLessons.forEach((lesson) => {
        const chapterName = (lesson.chapter && lesson.chapter.trim())
          || (lesson.topic && lesson.topic.trim())
          || 'Chương chung';

        if (!chapterMap.has(chapterName)) {
          chapterMap.set(chapterName, []);
        }

        const prog = progressByLesson.get(String(lesson._id));
        const sess = sessionByLesson.get(String(lesson._id));

        const rawStatus = (prog?.status || 'not_started').toLowerCase();
        let status = 'NOT_STARTED';
        if (rawStatus === 'completed' || prog?.progress === 100) {
          status = 'COMPLETED';
        } else if (rawStatus === 'in_progress' || (sess?.totalSeconds || 0) > 0 || (prog?.visitCount || 0) > 0) {
          status = 'IN_PROGRESS';
        }

        const activeSec = Math.max(prog?.totalActiveSeconds || 0, sess?.totalSeconds || 0);
        const visitCount = Math.max(prog?.visitCount || 0, sess?.sessionCount || 0);

        chapterMap.get(chapterName).push({
          _id: lesson._id,
          title: lesson.title,
          order: lesson.order || 0,
          duration: lesson.duration || 0,
          difficulty: lesson.difficulty || null,
          status,
          progress: status === 'COMPLETED' ? 100 : (Number(prog?.progress) || 0),
          startedAt: prog?.startedAt || null,
          lastAccessedTime: prog?.lastAccessedAt || null,
          totalActiveDuration: activeSec,
          completionDate: prog?.completedAt || null,
          numberOfVisits: visitCount,
        });
      });

      const chapters = Array.from(chapterMap.entries()).map(([chapterTitle, chapterLessons]) => {
        const completedCount = chapterLessons.filter((l) => l.status === 'COMPLETED').length;
        return {
          chapterTitle,
          totalLessons: chapterLessons.length,
          completedLessons: completedCount,
          lessons: chapterLessons.sort((a, b) => (a.order - b.order) || a.title.localeCompare(b.title, 'vi')),
        };
      });

      const totalCourseLessons = courseLessons.length;
      const completedCourseLessons = courseLessons.filter((l) => {
        const p = progressByLesson.get(String(l._id));
        return p?.status === 'completed' || p?.progress === 100;
      }).length;

      return {
        _id: courseDoc._id,
        title: courseDoc.title,
        level: courseDoc.level,
        englishType: courseDoc.englishType,
        totalLessons: totalCourseLessons,
        completedLessons: completedCourseLessons,
        completionPercentage: totalCourseLessons > 0
          ? Math.round((completedCourseLessons / totalCourseLessons) * 100)
          : 0,
        chapters,
      };
    });

    return res.json({
      status: 'success',
      data: {
        courses: coursesHierarchy,
      },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * @desc    Get student learning activity timeline history
 * @route   GET /api/v1/admin/learning/students/:studentId/history
 * @access  Private (Admin/Teacher)
 */
export const getLearningStudentHistory = async (req, res, next) => {
  try {
    const { studentId: rawStudentId } = req.params;
    if (!isObjectId(rawStudentId)) {
      return res.status(400).json({
        status: 'error',
        code: 'INVALID_STUDENT_ID',
        message: 'Mã học viên không hợp lệ.',
      });
    }

    const studentId = toObjectId(rawStudentId);
    const page = parseInteger(req.query.page, 1, { min: 1, max: 1000000 });
    const limit = parseInteger(req.query.limit, 20, { min: 1, max: 100 });

    if (page === null || limit === null) {
      return res.status(400).json({
        status: 'error',
        code: 'INVALID_PAGINATION',
        message: 'Trang hoặc số dòng mỗi trang không hợp lệ.',
      });
    }

    const filter = { student: studentId };
    if (req.query.eventType) {
      filter.eventType = String(req.query.eventType).toLowerCase();
    }
    if (req.query.courseId && isObjectId(String(req.query.courseId))) {
      filter.course = toObjectId(String(req.query.courseId));
    }

    const [activities, total] = await Promise.all([
      LearningActivity.find(filter)
        .populate('course', 'title')
        .populate('lesson', 'title chapter topic')
        .populate('assessment', 'title type examFormat')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      LearningActivity.countDocuments(filter),
    ]);

    const formattedActivities = activities.map((act) => ({
      _id: act._id,
      eventType: act.eventType,
      timestamp: act.createdAt,
      course: act.course ? { _id: act.course._id, title: act.course.title } : null,
      lesson: act.lesson ? { _id: act.lesson._id, title: act.lesson.title } : null,
      assessment: act.assessment ? { _id: act.assessment._id, title: act.assessment.title, type: act.assessment.type } : null,
      metadata: act.metadata || {},
    }));

    return res.json({
      status: 'success',
      data: {
        activities: formattedActivities,
        pagination: {
          page,
          limit,
          total,
          pages: Math.ceil(total / limit) || 1,
        },
      },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * @desc    Get the student's daily active study time for the last 30 calendar days
 * @route   GET /api/v1/admin/learning/students/:studentId/daily-study
 * @access  Private (Admin/Teacher)
 */
export const getLearningStudentDailyStudy = async (req, res, next) => {
  try {
    const { studentId: rawStudentId } = req.params;
    if (!isObjectId(rawStudentId)) {
      return res.status(400).json({ status: 'error', code: 'INVALID_STUDENT_ID', message: 'Mã học viên không hợp lệ.' });
    }

    const studentId = toObjectId(rawStudentId);
    const studentExists = await User.exists({ _id: studentId, role: 'student' });
    if (!studentExists) {
      return res.status(404).json({ status: 'error', code: 'STUDENT_NOT_FOUND', message: 'Không tìm thấy thông tin học viên.' });
    }

    const now = new Date();
    const todayKey = getHoChiMinhDateKey(now);
    const { weekStartDateKey, weekEndDateKey } = getHoChiMinhWeekDateRange(now);
    const firstDateKey = getHoChiMinhDateKeyOffset(STUDY_REPORT_DAYS - 1, now);
    const rows = await StudentDailyStudy.find({
      student: studentId,
      dateKey: { $gte: firstDateKey, $lte: todayKey },
    }).sort({ dateKey: -1 }).lean();
    const studyDays = rows.filter((row) => row.activeSeconds > 0).length;
    const totalActiveSeconds = rows.reduce((total, row) => total + (row.activeSeconds || 0), 0);

    return res.json({
      status: 'success',
      data: {
        rows,
        totalActiveSeconds,
        studyDays,
        averageDailyStudySeconds: studyDays ? Math.round(totalActiveSeconds / studyDays) : 0,
        periodDays: STUDY_REPORT_DAYS,
        firstDateKey,
        lastDateKey: todayKey,
        weekStartDateKey,
        weekEndDateKey,
      },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * @desc    Get the student's submitted exercise history, separate from TOEIC attempts
 * @route   GET /api/v1/admin/learning/students/:studentId/exercise-submissions
 * @access  Private (Admin/Teacher)
 */
export const getLearningStudentExerciseSubmissions = async (req, res, next) => {
  try {
    const { studentId: rawStudentId } = req.params;
    if (!isObjectId(rawStudentId)) {
      return res.status(400).json({ status: 'error', code: 'INVALID_STUDENT_ID', message: 'Mã học viên không hợp lệ.' });
    }

    const studentId = toObjectId(rawStudentId);
    const studentExists = await User.exists({ _id: studentId, role: 'student' });
    if (!studentExists) {
      return res.status(404).json({ status: 'error', code: 'STUDENT_NOT_FOUND', message: 'Không tìm thấy thông tin học viên.' });
    }

    const [submissions, legacyAttempts, catalog] = await Promise.all([
      ExerciseSubmission.find({ student: studentId })
        .sort({ submittedAt: -1, _id: -1 })
        .lean(),
      getLegacyStandardExerciseAttempts(studentId),
      buildExerciseCatalog(),
    ]);

    const history = normalizeExerciseHistory([
      ...submissions.map((submission) => ({
        ...submission,
        historySource: 'exercise-submission',
        exerciseTypeLabel: exerciseTypeLabels[submission.exerciseType],
      })),
      ...legacyAttempts.map((attempt) => ({
        ...attempt,
        historySource: 'legacy-attempt',
        exerciseTypeLabel: exerciseTypeLabels[attempt.exerciseType],
        detailsAvailable: false,
      })),
    ]);

    const catalogByKey = new Map(catalog.map((item) => [exerciseKey(item), item]));
    for (const row of history) {
      const key = exerciseKey(row);
      if (!catalogByKey.has(key)) {
        catalog.push({
          id: `${row.exerciseType}:${row.sourceId || row.sourceTitle || 'global'}`,
          exerciseType: row.exerciseType,
          exerciseTypeLabel: row.exerciseTypeLabel,
          sourceId: row.sourceId ? String(row.sourceId) : null,
          title: row.sourceTitle || row.exerciseTypeLabel || 'Bài tập đã lưu',
          questionCount: null,
          available: false,
        });
        catalogByKey.set(key, catalog[catalog.length - 1]);
      }
    }

    const historyByKey = new Map();
    history.forEach((row) => {
      const key = exerciseKey(row);
      if (!historyByKey.has(key)) historyByKey.set(key, []);
      historyByKey.get(key).push(row);
    });

    const progress = catalog.map((item) => {
      const rows = historyByKey.get(exerciseKey(item)) || [];
      const latest = rows[0] || null;
      const answered = latest
        ? Math.max(0, (toFiniteNumber(latest.total) ?? (Array.isArray(latest.questions) ? latest.questions.length : 0)) - (toFiniteNumber(latest.unansweredCount) || 0))
        : 0;
      const correct = latest ? (toFiniteNumber(latest.correctCount) || 0) : 0;
      return {
        ...item,
        status: latest ? 'completed' : 'not_started',
        submissionCount: rows.length,
        latestSubmittedAt: latest?.submittedAt || null,
        latestDuration: latest?.duration ?? null,
        latestCorrectCount: latest ? correct : null,
        latestTotalCount: latest ? (toFiniteNumber(latest.total) ?? (Array.isArray(latest.questions) ? latest.questions.length : null)) : null,
        latestAccuracy: latest && answered > 0 ? Math.round((correct / answered) * 100) : null,
        latestSubmissionId: latest?._id || null,
      };
    });

    return res.json({
      status: 'success',
      data: {
        submissions,
        total: submissions.length,
        legacyAttempts,
        legacyAttemptTotal: legacyAttempts.length,
        history,
        catalog,
        progress,
        summary: buildExerciseHistorySummary(history, catalog),
      },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * @desc    Get course-level learning statistics and lesson breakdown
 * @route   GET /api/v1/admin/learning/courses/:courseId/stats
 * @access  Private (Admin/Teacher)
 */
export const getCourseStats = async (req, res, next) => {
  try {
    const { courseId: rawCourseId } = req.params;
    if (!isObjectId(rawCourseId)) {
      return res.status(400).json({
        status: 'error',
        code: 'INVALID_COURSE_ID',
        message: 'Mã khóa học không hợp lệ.',
      });
    }

    const courseId = toObjectId(rawCourseId);
    const course = await Course.findById(courseId)
      .select('title description level englishType isPublished students createdAt')
      .lean();

    if (!course) {
      return res.status(404).json({
        status: 'error',
        code: 'COURSE_NOT_FOUND',
        message: 'Không tìm thấy khóa học.',
      });
    }

    // Enrolled students in this course
    const enrollments = await Enrollment.find({ course: courseId }).select('student progress enrolledAt').lean();
    const enrolledStudentIds = new Set(enrollments.map((e) => String(e.student)));
    if (Array.isArray(course.students)) {
      course.students.forEach((s) => enrolledStudentIds.add(String(s)));
    }

    const enrolledStudentsCount = enrolledStudentIds.size;
    const enrolledIdsArray = Array.from(enrolledStudentIds).map(toObjectId);

    // Published lessons in this course
    const publishedLessons = await Lesson.find({ course: courseId, status: 'published' })
      .select('_id title chapter topic order duration')
      .sort({ order: 1, _id: 1 })
      .lean();

    const lessonIds = publishedLessons.map((l) => l._id);

    // Progress aggregation for these lessons and enrolled students
    const [progressAgg, sessionAgg] = await Promise.all([
      LearningProgress.aggregate([
        { $match: { course: courseId, lesson: { $in: lessonIds } } },
        {
          $group: {
            _id: '$lesson',
            completedCount: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
            inProgressCount: { $sum: { $cond: [{ $eq: ['$status', 'in_progress'] }, 1, 0] } },
            totalActiveSeconds: { $sum: '$totalActiveSeconds' },
            totalVisits: { $sum: '$visitCount' },
            distinctStudents: { $addToSet: '$student' },
          },
        },
      ]),
      LearningSession.aggregate([
        { $match: { course: courseId, lesson: { $in: lessonIds } } },
        {
          $group: {
            _id: '$lesson',
            totalActiveSeconds: { $sum: '$accumulatedActiveSeconds' },
            sessionVisits: { $sum: 1 },
          },
        },
      ]),
    ]);

    const progressByLesson = new Map(progressAgg.map((p) => [String(p._id), p]));
    const sessionByLesson = new Map(sessionAgg.map((s) => [String(s._id), s]));

    // Students who started learning (have at least one progress record with status != not_started or > 0 active seconds)
    const startedStudentIds = await LearningProgress.distinct('student', {
      course: courseId,
      $or: [
        { status: { $in: ['in_progress', 'completed'] } },
        { totalActiveSeconds: { $gt: 0 } },
        { visitCount: { $gt: 0 } },
      ],
    });
    const startedStudents = startedStudentIds.filter((id) => enrolledStudentIds.has(String(id))).length;

    // Students who completed all published lessons
    let completedStudents = 0;
    if (publishedLessons.length > 0 && enrolledIdsArray.length > 0) {
      const studentCompletedLessons = await LearningProgress.aggregate([
        {
          $match: {
            course: courseId,
            student: { $in: enrolledIdsArray },
            status: 'completed',
            lesson: { $in: lessonIds },
          },
        },
        {
          $group: {
            _id: '$student',
            completedCount: { $sum: 1 },
          },
        },
        {
          $match: {
            completedCount: { $gte: publishedLessons.length },
          },
        },
      ]);
      completedStudents = studentCompletedLessons.length;
    }

    // Average completion percentage from Enrollments
    const avgProgress = enrollments.length
      ? Math.round(enrollments.reduce((sum, e) => sum + (e.progress || 0), 0) / enrollments.length)
      : (publishedLessons.length > 0 && enrolledStudentsCount > 0
          ? Math.round((completedStudents / enrolledStudentsCount) * 100)
          : 0);

    // Total course learning time
    const totalLessonActiveSeconds = publishedLessons.reduce((sum, l) => {
      const prog = progressByLesson.get(String(l._id));
      const sess = sessionByLesson.get(String(l._id));
      return sum + Math.max(prog?.totalActiveSeconds || 0, sess?.totalActiveSeconds || 0);
    }, 0);

    const averageActiveLearningSeconds = enrolledStudentsCount > 0
      ? Math.round(totalLessonActiveSeconds / enrolledStudentsCount)
      : 0;

    // Detailed lesson breakdown
    const lessonStats = publishedLessons.map((lesson) => {
      const prog = progressByLesson.get(String(lesson._id));
      const sess = sessionByLesson.get(String(lesson._id));
      const completedCount = prog?.completedCount || 0;
      const inProgressCount = prog?.inProgressCount || 0;
      const totalSec = Math.max(prog?.totalActiveSeconds || 0, sess?.totalActiveSeconds || 0);
      const totalVisits = Math.max(prog?.totalVisits || 0, sess?.sessionVisits || 0);
      const completionRate = enrolledStudentsCount > 0
        ? Math.round((completedCount / enrolledStudentsCount) * 100)
        : 0;
      const avgActiveSec = enrolledStudentsCount > 0
        ? Math.round(totalSec / enrolledStudentsCount)
        : 0;

      return {
        _id: lesson._id,
        title: lesson.title,
        order: lesson.order || 0,
        chapter: lesson.chapter || lesson.topic || 'Chương chung',
        duration: lesson.duration || 0,
        completedStudentsCount: completedCount,
        inProgressStudentsCount: inProgressCount,
        completionRate,
        totalActiveSeconds: totalSec,
        averageActiveSeconds: avgActiveSec,
        totalVisits,
      };
    });

    return res.json({
      status: 'success',
      data: {
        course: {
          _id: course._id,
          title: course.title,
          description: course.description,
          level: course.level,
          englishType: course.englishType,
          isPublished: course.isPublished,
          totalLessons: publishedLessons.length,
        },
        enrolledStudents: enrolledStudentsCount,
        startedStudents,
        completedStudents,
        averageCompletionPercentage: avgProgress,
        averageActiveLearningSeconds,
        totalActiveSeconds: totalLessonActiveSeconds,
        lessons: lessonStats,
      },
    });
  } catch (error) {
    return next(error);
  }
};
