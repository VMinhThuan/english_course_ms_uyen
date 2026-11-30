import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import mongoose from 'mongoose';
import ToeicListeningLesson from '../models/ToeicListeningLesson.js';
import {
  deleteToeicListeningAudio,
  ensureToeicListeningGridFsIndexes,
  findToeicListeningAudioById,
  findToeicListeningAudioBySha256,
  hashAudioFile,
  listToeicListeningAudioFiles,
  uploadToeicListeningAudio,
} from '../utils/toeicListeningGridFs.js';
import { buildLessonsFromRows, parseWorkbookBuffer, validateCompleteToeicListeningDaySet } from '../utils/toeicListeningWorkbook.js';

const args = new Set(process.argv.slice(2));
const valueOf = (name) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};
const inputPath = valueOf('--input');
const manifestPath = valueOf('--manifest');
const audioDir = valueOf('--audio-dir');
const applying = args.has('--apply');

const usage = 'Dùng --input file.xlsx --audio-dir directory [--dry-run|--apply --confirm-toeic-listening].';
if (!inputPath) throw new Error(`Thiếu --input. ${usage}`);
if (applying && !args.has('--confirm-toeic-listening')) {
  throw new Error('Apply cần thêm --confirm-toeic-listening. Không có thay đổi nào được ghi.');
}
if (applying && !process.env.APP_ENV) {
  throw new Error('Apply yêu cầu APP_ENV được đặt rõ ràng (development, test, staging hoặc production).');
}
if (String(process.env.APP_ENV || '').toLowerCase() === 'production'
  && applying
  && process.env.ALLOW_PRODUCTION_TOEIC_LISTENING_SEED !== 'true') {
  throw new Error('Production seed bị khóa. Chỉ tiếp tục khi ALLOW_PRODUCTION_TOEIC_LISTENING_SEED=true.');
}
if (!audioDir && !manifestPath) throw new Error(`Thiếu --audio-dir hoặc --manifest. ${usage}`);

const readAudioManifest = async () => {
  if (manifestPath) {
    const manifest = JSON.parse(await fs.readFile(path.resolve(manifestPath), 'utf8'));
    return Object.fromEntries(Object.entries(manifest).map(([dayNumber, item]) => [
      dayNumber,
      typeof item === 'string' ? { audioFilePath: item } : { audioFilePath: item?.audioFilePath },
    ]));
  }

  const names = await fs.readdir(path.resolve(audioDir));
  const manifest = {};
  for (const filename of names) {
    const match = filename.match(/^Day (\d+)\.mp3$/i);
    if (!match) continue;
    manifest[Number(match[1])] = { audioFilePath: path.resolve(audioDir, filename) };
  }
  if (!Object.keys(manifest).length) throw new Error('Audio directory không có file theo mẫu Day N.mp3.');
  return manifest;
};

const contentOf = (item) => ({
  dayNumber: item.dayNumber,
  title: item.title,
  toeicPart: item.toeicPart,
  questionStart: item.questionStart,
  questionEnd: item.questionEnd,
  script: item.script,
  bilingualTranslation: item.bilingualTranslation,
  vocabulary: item.vocabulary,
});

const isSameContent = (existing, lesson) =>
  JSON.stringify(contentOf(existing)) === JSON.stringify(contentOf(lesson));

const idString = (value) => String(value);

const cleanupUnreferencedFiles = async () => {
  const lessons = await ToeicListeningLesson.find({}).select('audioFileId').lean();
  const referenced = new Set(lessons.map(({ audioFileId }) => idString(audioFileId)));
  const files = await listToeicListeningAudioFiles();
  const orphanIds = files.filter((file) => !referenced.has(idString(file._id))).map((file) => file._id);
  await Promise.all(orphanIds.map((fileId) => deleteToeicListeningAudio(fileId)));
  return { orphanCountBeforeCleanup: orphanIds.length, orphanCountAfterCleanup: 0 };
};

const main = async () => {
  const [workbookBuffer, audioManifest] = await Promise.all([
    fs.readFile(path.resolve(inputPath)),
    readAudioManifest(),
  ]);
  const lessons = validateCompleteToeicListeningDaySet(
    buildLessonsFromRows(parseWorkbookBuffer(workbookBuffer), audioManifest, {
      allowLocalAudio: false,
      allowAudioFilePath: true,
    }),
  );

  const prepared = [];
  for (const lesson of lessons) {
    const filePath = lesson.audioFilePath;
    if (!filePath) throw new Error(`Day ${lesson.dayNumber}: thiếu audio file path.`);
    const stats = await fs.stat(filePath);
    if (!stats.isFile() || stats.size <= 0) throw new Error(`Day ${lesson.dayNumber}: audio file rỗng hoặc không hợp lệ.`);
    const hash = await hashAudioFile(filePath);
    prepared.push({ ...lesson, ...hash, filename: `Day ${lesson.dayNumber}.mp3` });
  }

  const report = {
    mode: applying ? 'apply' : 'dry-run',
    bucket: 'toeic_listening_audio',
    input: path.resolve(inputPath),
    count: prepared.length,
    totalAudioBytes: prepared.reduce((total, item) => total + item.size, 0),
    days: prepared.map(({ dayNumber, toeicPart, questionStart, questionEnd, sha256, size }) => ({
      dayNumber, toeicPart, questionStart, questionEnd, sha256, size,
    })),
  };

  if (!applying) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required for apply.');
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 15000, bufferCommands: false });
  const newlyUploaded = [];
  try {
    await ensureToeicListeningGridFsIndexes();
    await ToeicListeningLesson.init();
    const existing = await ToeicListeningLesson.find({ dayNumber: { $in: prepared.map(({ dayNumber }) => dayNumber) } }).lean();
    const existingByDay = new Map(existing.map((item) => [item.dayNumber, item]));

    for (const lesson of prepared) {
      const current = existingByDay.get(lesson.dayNumber);
      if (!current) continue;
      if (!current.audioFileId || !isSameContent(current, lesson)
        || current.audioSha256 !== lesson.sha256 || current.audioSize !== lesson.size
        || current.audioContentType !== 'audio/mpeg') {
        throw new Error(`Existing document differs for Day ${lesson.dayNumber}. No documents were changed.`);
      }
      const file = await findToeicListeningAudioById(current.audioFileId);
      if (!file || file.length !== lesson.size || file.metadata?.sha256 !== lesson.sha256) {
        throw new Error(`GridFS audio reference is invalid for Day ${lesson.dayNumber}. No documents were changed.`);
      }
    }

    const fileIds = new Map();
    for (const lesson of prepared) {
      const current = existingByDay.get(lesson.dayNumber);
      if (current) {
        fileIds.set(lesson.dayNumber, current.audioFileId);
        continue;
      }
      let file = await findToeicListeningAudioBySha256(lesson.sha256);
      if (!file) {
        try {
          file = await uploadToeicListeningAudio({
            filePath: lesson.audioFilePath,
            dayNumber: lesson.dayNumber,
            filename: lesson.filename,
            sha256: lesson.sha256,
            size: lesson.size,
          });
          newlyUploaded.push(file._id);
        } catch (error) {
          if (error?.code !== 11000) throw error;
          file = await findToeicListeningAudioBySha256(lesson.sha256);
          if (!file) throw error;
        }
      }
      if (file.length !== lesson.size || file.metadata?.sha256 !== lesson.sha256) {
        throw new Error(`GridFS checksum verification failed for Day ${lesson.dayNumber}.`);
      }
      fileIds.set(lesson.dayNumber, file._id);
    }

    const operations = prepared.map((lesson) => ({
      updateOne: {
        filter: { dayNumber: lesson.dayNumber },
        update: {
          $setOnInsert: {
            dayNumber: lesson.dayNumber,
            title: lesson.title,
            toeicPart: lesson.toeicPart,
            questionStart: lesson.questionStart,
            questionEnd: lesson.questionEnd,
            script: lesson.script,
            bilingualTranslation: lesson.bilingualTranslation,
            vocabulary: lesson.vocabulary,
            audioFileId: fileIds.get(lesson.dayNumber),
            audioSha256: lesson.sha256,
            audioSize: lesson.size,
            audioContentType: 'audio/mpeg',
            isPublished: true,
          },
        },
        upsert: true,
      },
    }));
    await ToeicListeningLesson.bulkWrite(operations, { ordered: true });
    const verified = await ToeicListeningLesson.find({ dayNumber: { $in: prepared.map(({ dayNumber }) => dayNumber) } }).lean();
    if (verified.length !== prepared.length) throw new Error('Post-apply verification failed: expected 23 lesson documents.');
    const cleanup = await cleanupUnreferencedFiles();
    console.log(JSON.stringify({
      ...report,
      insertedOrPresent: verified.length,
      gridFsFiles: (await listToeicListeningAudioFiles()).length,
      newlyUploaded: newlyUploaded.length,
      ...cleanup,
      verified: true,
    }, null, 2));
  } catch (error) {
    const referenced = new Set((await ToeicListeningLesson.find({ audioFileId: { $in: newlyUploaded } }).select('audioFileId').lean())
      .map(({ audioFileId }) => idString(audioFileId)));
    await Promise.all(newlyUploaded
      .filter((fileId) => !referenced.has(idString(fileId)))
      .map((fileId) => deleteToeicListeningAudio(fileId)));
    throw error;
  } finally {
    await mongoose.disconnect().catch(() => {});
  }
};

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
