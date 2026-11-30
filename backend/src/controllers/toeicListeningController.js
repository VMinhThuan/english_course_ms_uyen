import { createHash } from 'node:crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { jwtConfig } from '../configs/jwt.js';
import LearningActivity from '../models/LearningActivity.js';
import ToeicListeningLesson from '../models/ToeicListeningLesson.js';
import { getToeicListeningBucket, findToeicListeningAudioById } from '../utils/toeicListeningGridFs.js';

const parseDayNumber = (value) => {
  if (!/^[1-9]\d*$/.test(String(value))) return null;
  const dayNumber = Number(value);
  return Number.isSafeInteger(dayNumber) && dayNumber > 0 ? dayNumber : null;
};

const completionId = (studentId, dayNumber) => new mongoose.Types.ObjectId(
  createHash('sha256')
    .update(`toeic-listening:${studentId}:${dayNumber}`)
    .digest('hex')
    .slice(0, 24),
);

const getCompletedDayNumbers = async (studentId) => {
  const activities = await LearningActivity.find({
    student: studentId,
    eventType: 'completed_listening',
    'metadata.module': 'toeic-listening',
  }).select('metadata.dayNumber').lean();
  return new Set(activities.map(({ metadata }) => Number(metadata?.dayNumber)).filter(Number.isInteger));
};

const toListItem = (lesson, completedDays) => ({
  _id: lesson._id,
  dayNumber: lesson.dayNumber,
  title: lesson.title,
  toeicPart: lesson.toeicPart,
  questionStart: lesson.questionStart,
  questionEnd: lesson.questionEnd,
  audioDuration: lesson.audioDuration,
  isCompleted: completedDays.has(lesson.dayNumber),
});

const toDetail = (lesson, previous, next, completedDays) => ({
  _id: lesson._id,
  dayNumber: lesson.dayNumber,
  title: lesson.title,
  toeicPart: lesson.toeicPart,
  questionStart: lesson.questionStart,
  questionEnd: lesson.questionEnd,
  script: lesson.script,
  bilingualTranslation: lesson.bilingualTranslation,
  vocabulary: lesson.vocabulary,
  audioAvailable: Boolean(lesson.audioFileId),
  audioDuration: lesson.audioDuration,
  previousDayNumber: previous?.dayNumber || null,
  nextDayNumber: next?.dayNumber || null,
  isCompleted: completedDays.has(lesson.dayNumber),
});

const jwtOptions = () => ({
  expiresIn: '1h',
  ...(jwtConfig.issuer ? { issuer: jwtConfig.issuer } : {}),
  ...(jwtConfig.audience ? { audience: jwtConfig.audience } : {}),
});

const audioTokenFor = (req, dayNumber) => jwt.sign({
  userId: String(req.user._id),
  ...(req.authSessionId ? { sid: req.authSessionId } : {}),
  typ: 'access',
  purpose: 'toeic-listening-audio',
  dayNumber,
}, jwtConfig.secret, jwtOptions());

export const issueToeicListeningAudioToken = async (req, res, next) => {
  try {
    const dayNumber = parseDayNumber(req.params.dayNumber);
    if (!dayNumber) return res.status(400).json({ status: 'error', message: 'Day không hợp lệ.' });
    const lesson = await ToeicListeningLesson.findOne({ dayNumber, isPublished: true })
      .select('dayNumber audioFileId').lean();
    if (!lesson) return res.status(404).json({ status: 'error', message: 'Không tìm thấy bài nghe.' });
    if (!lesson.audioFileId) return res.status(503).json({ status: 'error', message: 'Audio chưa sẵn sàng.' });
    const file = await findToeicListeningAudioById(lesson.audioFileId);
    if (!file) return res.status(503).json({ status: 'error', message: 'Audio chưa sẵn sàng.' });
    const token = audioTokenFor(req, dayNumber);
    return res.json({
      status: 'success',
      data: { streamPath: `/api/v1/toeic-listening/${dayNumber}/audio?token=${encodeURIComponent(token)}` },
    });
  } catch (error) {
    return next(error);
  }
};

const parseRange = (value, size) => {
  if (!value) return null;
  const match = String(value).match(/^bytes=(\d*)-(\d*)$/);
  if (!match || (!match[1] && !match[2])) return { invalid: true };
  let start = match[1] ? Number(match[1]) : null;
  let end = match[2] ? Number(match[2]) : null;
  if (start === null) {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return { invalid: true };
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else {
    if (!Number.isSafeInteger(start) || start < 0 || start >= size) return { invalid: true };
    end = end === null ? size - 1 : end;
    if (!Number.isSafeInteger(end) || end < start) return { invalid: true };
    end = Math.min(end, size - 1);
  }
  return { start, end };
};

export const streamToeicListeningAudio = async (req, res, next) => {
  try {
    const dayNumber = parseDayNumber(req.params.dayNumber);
    if (!dayNumber) return res.status(400).json({ status: 'error', message: 'Day không hợp lệ.' });
    const lesson = await ToeicListeningLesson.findOne({ dayNumber, isPublished: true })
      .select('audioFileId audioSha256 audioSize').lean();
    if (!lesson?.audioFileId) return res.status(404).json({ status: 'error', message: 'Không tìm thấy audio.' });
    const file = await findToeicListeningAudioById(lesson.audioFileId);
    if (!file || file.length !== lesson.audioSize || file.metadata?.sha256 !== lesson.audioSha256) {
      return res.status(404).json({ status: 'error', message: 'Không tìm thấy audio.' });
    }
    const range = parseRange(req.headers.range, file.length);
    if (range?.invalid) {
      res.set('Content-Range', `bytes */${file.length}`);
      return res.status(416).end();
    }
    const start = range?.start ?? 0;
    const end = range?.end ?? file.length - 1;
    const contentLength = end - start + 1;
    res.status(range ? 206 : 200).set({
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, no-store',
      'Content-Type': 'audio/mpeg',
      'Content-Length': String(contentLength),
      ...(range ? { 'Content-Range': `bytes ${start}-${end}/${file.length}` } : {}),
      'Content-Disposition': `inline; filename="Day ${dayNumber}.mp3"`,
      'X-Content-Type-Options': 'nosniff',
    });
    const stream = getToeicListeningBucket().openDownloadStream(lesson.audioFileId, {
      start,
      end: end + 1,
    });
    stream.on('error', (error) => {
      if (!res.headersSent) return next(error);
      res.destroy(error);
    });
    return stream.pipe(res);
  } catch (error) {
    return next(error);
  }
};

export const listToeicListeningLessons = async (req, res, next) => {
  try {
    const part = req.query.part === undefined ? null : Number(req.query.part);
    if (part !== null && ![3, 4].includes(part)) {
      return res.status(400).json({ status: 'error', message: 'Part phải là 3 hoặc 4.' });
    }

    const [lessons, completedDays] = await Promise.all([
      ToeicListeningLesson.find({ isPublished: true, ...(part ? { toeicPart: part } : {}) })
        .sort({ dayNumber: 1 })
        .lean(),
      getCompletedDayNumbers(req.user._id),
    ]);

    return res.json({
      status: 'success',
      data: { lessons: lessons.map((lesson) => toListItem(lesson, completedDays)) },
    });
  } catch (error) {
    return next(error);
  }
};

export const getToeicListeningLesson = async (req, res, next) => {
  try {
    const dayNumber = parseDayNumber(req.params.dayNumber);
    if (!dayNumber) return res.status(400).json({ status: 'error', message: 'Day không hợp lệ.' });

    const [lesson, previous, next, completedDays] = await Promise.all([
      ToeicListeningLesson.findOne({ dayNumber, isPublished: true }).lean(),
      ToeicListeningLesson.findOne({ dayNumber: { $lt: dayNumber }, isPublished: true }).sort({ dayNumber: -1 }).select('dayNumber').lean(),
      ToeicListeningLesson.findOne({ dayNumber: { $gt: dayNumber }, isPublished: true }).sort({ dayNumber: 1 }).select('dayNumber').lean(),
      getCompletedDayNumbers(req.user._id),
    ]);
    if (!lesson) return res.status(404).json({ status: 'error', message: 'Không tìm thấy bài nghe.' });

    return res.json({
      status: 'success',
      data: {
        lesson: {
          ...toDetail(lesson, previous, next, completedDays),
        },
      },
    });
  } catch (error) {
    return next(error);
  }
};

export const completeToeicListeningLesson = async (req, res, next) => {
  try {
    const dayNumber = parseDayNumber(req.params.dayNumber);
    if (!dayNumber) return res.status(400).json({ status: 'error', message: 'Day không hợp lệ.' });

    const lesson = await ToeicListeningLesson.findOne({ dayNumber, isPublished: true })
      .select('dayNumber title toeicPart questionStart questionEnd')
      .lean();
    if (!lesson) return res.status(404).json({ status: 'error', message: 'Không tìm thấy bài nghe.' });

    const activityId = completionId(req.user._id, dayNumber);
    const activityUpdate = {
      $setOnInsert: {
        _id: activityId,
        student: req.user._id,
        eventType: 'completed_listening',
        metadata: {
          module: 'toeic-listening',
          dayNumber,
          title: lesson.title,
          toeicPart: lesson.toeicPart,
        },
      },
    };
    let activity;
    try {
      activity = await LearningActivity.findOneAndUpdate(
        { _id: activityId },
        activityUpdate,
        { upsert: true, new: true, setDefaultsOnInsert: true },
      ).lean();
    } catch (error) {
      // Two tabs/devices can race on the deterministic id. The winner is still
      // the same idempotent completion; re-read it instead of returning 500.
      if (error?.code !== 11000) throw error;
      activity = await LearningActivity.findById(activityId).lean();
      if (!activity) throw error;
    }

    return res.json({ status: 'success', data: { completed: true, activityId: activity._id } });
  } catch (error) {
    return next(error);
  }
};
