import ExerciseSubmission from '../models/ExerciseSubmission.js';
import { getLegacyStandardExerciseAttempts } from '../services/legacyExerciseHistory.js';

export const getMyExerciseSubmissions = async (req, res, next) => {
  try {
    const filter = { student: req.user._id };
    const [submissions, legacyAttempts] = await Promise.all([
      ExerciseSubmission.find(filter)
        .select('-student')
        .sort({ submittedAt: -1, _id: -1 })
        .lean(),
      getLegacyStandardExerciseAttempts(req.user._id),
    ]);

    return res.json({
      status: 'success',
      data: {
        submissions,
        total: submissions.length,
        // Legacy Attempts are returned as a separate read-only compatibility
        // view. They are already rendered by the assessment-history UI and
        // must not be persisted as synthetic ExerciseSubmission documents.
        legacyAttempts,
        legacyAttemptTotal: legacyAttempts.length,
      },
    });
  } catch (error) {
    return next(error);
  }
};
