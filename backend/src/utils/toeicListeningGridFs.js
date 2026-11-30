import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import mongoose from 'mongoose';

export const TOEIC_LISTENING_GRIDFS_BUCKET = 'toeic_listening_audio';
export const TOEIC_LISTENING_GRIDFS_MODULE = 'toeic-listening';

const getDb = () => {
  if (!mongoose.connection.db) throw new Error('MongoDB connection is not ready.');
  return mongoose.connection.db;
};

export const getToeicListeningBucket = () => new mongoose.mongo.GridFSBucket(getDb(), {
  bucketName: TOEIC_LISTENING_GRIDFS_BUCKET,
});

export const getToeicListeningFilesCollection = () =>
  getDb().collection(`${TOEIC_LISTENING_GRIDFS_BUCKET}.files`);

export const toObjectId = (value) => {
  if (!value || !mongoose.mongo.ObjectId.isValid(value)) return null;
  return new mongoose.mongo.ObjectId(value);
};

export const hashAudioFile = async (filePath) => {
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of fs.createReadStream(filePath)) {
    const buffer = Buffer.from(chunk);
    size += buffer.length;
    hash.update(buffer);
  }
  return { sha256: hash.digest('hex'), size };
};

export const findToeicListeningAudioBySha256 = async (sha256) =>
  getToeicListeningFilesCollection().findOne({
    'metadata.module': TOEIC_LISTENING_GRIDFS_MODULE,
    'metadata.sha256': sha256,
  });

export const findToeicListeningAudioById = async (fileId) => {
  const objectId = toObjectId(fileId);
  if (!objectId) return null;
  return getToeicListeningFilesCollection().findOne({
    _id: objectId,
    'metadata.module': TOEIC_LISTENING_GRIDFS_MODULE,
  });
};

export const uploadToeicListeningAudio = async ({ filePath, dayNumber, filename, sha256, size }) => {
  const bucket = getToeicListeningBucket();
  const uploadStream = bucket.openUploadStream(filename, {
    contentType: 'audio/mpeg',
    metadata: {
      module: TOEIC_LISTENING_GRIDFS_MODULE,
      dayNumber,
      sha256,
      size,
      contentType: 'audio/mpeg',
      originalFilename: filename,
    },
  });
  try {
    await pipeline(fs.createReadStream(filePath), uploadStream);
    const file = await findToeicListeningAudioById(uploadStream.id);
    if (!file) throw new Error(`GridFS upload verification failed for ${filename}.`);
    return file;
  } catch (error) {
    await bucket.delete(uploadStream.id).catch(() => {});
    throw error;
  }
};

export const deleteToeicListeningAudio = async (fileId) => {
  const objectId = toObjectId(fileId);
  if (!objectId) return;
  await getToeicListeningBucket().delete(objectId).catch((error) => {
    if (error?.code !== 'ENOENT' && error?.code !== 27) throw error;
  });
};

export const ensureToeicListeningGridFsIndexes = async () => {
  const files = getToeicListeningFilesCollection();
  await files.createIndex(
    { 'metadata.module': 1, 'metadata.sha256': 1 },
    {
      name: 'toeic_listening_audio_sha256_unique',
      unique: true,
      partialFilterExpression: { 'metadata.module': TOEIC_LISTENING_GRIDFS_MODULE },
    },
  );
  await files.createIndex(
    { 'metadata.module': 1, 'metadata.dayNumber': 1 },
    {
      name: 'toeic_listening_audio_day_unique',
      unique: true,
      partialFilterExpression: { 'metadata.module': TOEIC_LISTENING_GRIDFS_MODULE },
    },
  );
};

export const listToeicListeningAudioFiles = async () =>
  getToeicListeningFilesCollection().find({ 'metadata.module': TOEIC_LISTENING_GRIDFS_MODULE }).toArray();
