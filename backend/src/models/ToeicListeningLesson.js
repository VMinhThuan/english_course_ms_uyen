import mongoose from 'mongoose';

const toeicListeningLessonSchema = new mongoose.Schema({
  dayNumber: { type: Number, required: true, min: 1, max: 23 },
  title: { type: String, required: true, trim: true, maxlength: 200 },
  toeicPart: { type: Number, required: true, enum: [3, 4] },
  questionStart: { type: Number, required: true, min: 32, max: 100 },
  questionEnd: {
    type: Number,
    required: true,
    min: 32,
    max: 100,
    validate: {
      validator(value) { return !this.questionStart || value >= this.questionStart; },
      message: 'questionEnd must not be before questionStart',
    },
  },
  script: { type: String, required: true, maxlength: 20000 },
  bilingualTranslation: { type: String, required: true, maxlength: 20000 },
  vocabulary: { type: String, required: true, maxlength: 20000 },
  audioFileId: { type: mongoose.Schema.Types.ObjectId, required: true },
  audioSha256: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
  audioSize: { type: Number, required: true, min: 1 },
  audioContentType: { type: String, required: true, enum: ['audio/mpeg'], default: 'audio/mpeg' },
  audioDuration: { type: Number, min: 0, default: null },
  isPublished: { type: Boolean, default: false, index: true },
}, {
  timestamps: true,
  versionKey: false,
});

toeicListeningLessonSchema.index(
  { dayNumber: 1 },
  { unique: true, name: 'toeic_listening_lesson_day_unique' },
);
toeicListeningLessonSchema.index(
  { isPublished: 1, dayNumber: 1 },
  { name: 'toeic_listening_published_day' },
);
toeicListeningLessonSchema.index(
  { audioFileId: 1 },
  { unique: true, name: 'toeic_listening_audio_file_unique' },
);

const ToeicListeningLesson = mongoose.model('ToeicListeningLesson', toeicListeningLessonSchema);

export default ToeicListeningLesson;
