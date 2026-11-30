import express from 'express';
import jwt from 'jsonwebtoken';
import {
  completeToeicListeningLesson,
  getToeicListeningLesson,
  issueToeicListeningAudioToken,
  listToeicListeningLessons,
  streamToeicListeningAudio,
} from '../controllers/toeicListeningController.js';
import { jwtConfig } from '../configs/jwt.js';
import { requireActiveStudent, verifyToken } from '../middlewares/auth.js';

const router = express.Router();

const verifyAudioToken = (req, res, next) => {
  const token = typeof req.query.token === 'string' ? req.query.token : null;
  if (!token) return verifyToken(req, res, next);
  try {
    const decoded = jwt.verify(token, jwtConfig.secret, {
      ...(jwtConfig.issuer ? { issuer: jwtConfig.issuer } : {}),
      ...(jwtConfig.audience ? { audience: jwtConfig.audience } : {}),
    });
    const dayNumber = Number(req.params.dayNumber);
    if (decoded.purpose !== 'toeic-listening-audio' || decoded.dayNumber !== dayNumber) {
      return res.status(401).json({ status: 'error', message: 'Invalid audio token.' });
    }
    req.headers.authorization = `Bearer ${token}`;
    return verifyToken(req, res, next);
  } catch {
    return res.status(401).json({ status: 'error', message: 'Invalid audio token.' });
  }
};

router.get('/:dayNumber/audio', verifyAudioToken, requireActiveStudent, streamToeicListeningAudio);
router.use(verifyToken, requireActiveStudent);
router.get('/', listToeicListeningLessons);
router.get('/:dayNumber/audio-token', issueToeicListeningAudioToken);
router.get('/:dayNumber', getToeicListeningLesson);
router.post('/:dayNumber/complete', completeToeicListeningLesson);

export default router;
