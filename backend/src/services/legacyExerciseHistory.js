import Attempt from '../models/Attempt.js';

const TERMINAL_ATTEMPT_STATES = ['submitted', 'completed'];

const resolveEngine = (attempt) => attempt.engine || attempt.assessment?.examFormat || null;

/**
 * Read-only compatibility view for legacy Standard exercise assessments.
 *
 * These rows intentionally remain separate from ExerciseSubmission. An Attempt
 * does not carry the tracked exercise type/client submission key required for a
 * lossless ExerciseSubmission conversion, so this view never writes or
 * fabricates a submission document.
 */
export const getLegacyStandardExerciseAttempts = async (studentId) => {
  const attempts = await Attempt.find({
    student: studentId,
    status: { $in: TERMINAL_ATTEMPT_STATES },
  })
    .populate('assessment', 'title type examFormat totalScore passScore')
    .sort({ submittedAt: -1, _id: -1 })
    .lean();

  return attempts
    .filter((attempt) => attempt.assessment?.type === 'exercise' && resolveEngine(attempt) === 'standard')
    .map((attempt) => ({
      _id: String(attempt._id),
      attemptId: attempt._id,
      source: 'Attempt',
      legacy: true,
      exerciseType: 'standard-assessment',
      sourceId: attempt.assessment?._id || attempt.assessment,
      sourceTitle: attempt.assessment?.title || 'Bài tập Standard',
      submittedAt: attempt.submittedAt || attempt.updatedAt || attempt.startedAt,
      total: attempt.maxScore || attempt.questionSnapshots?.length || attempt.assessment?.totalScore || 0,
      correctCount: attempt.correctCount || 0,
      incorrectCount: attempt.incorrectCount || 0,
      partialCount: 0,
      unansweredCount: attempt.unansweredCount || 0,
      score: attempt.score || 0,
      maxScore: attempt.maxScore || attempt.assessment?.totalScore || 0,
      scorePercentage: attempt.scorePercentage ?? null,
      passed: typeof attempt.passed === 'boolean' ? attempt.passed : null,
      duration: Number.isFinite(attempt.duration) ? attempt.duration : null,
      metadata: {
        legacyAttempt: true,
        assessmentType: attempt.assessment?.type || attempt.assessmentType || 'exercise',
        examFormat: resolveEngine(attempt),
        historySource: 'attempt-history',
        questionCount: attempt.questionSnapshots?.length || 0,
        detailsAvailableIn: 'attempt-history',
      },
      // Attempt snapshots contain grading secrets and do not have the
      // per-exercise submission shape. The canonical Attempt history remains
      // the safe detail view; do not expose synthetic question answers here.
      questions: [],
    }));
};
