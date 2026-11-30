import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import PageHeader from '../components/ui/PageHeader.jsx';
import StatusBadge from '../components/ui/StatusBadge.jsx';
import { toeicListeningApi } from '../api/toeicListeningApi.js';
import './ToeicListening.css';

const formatTime = (value) => {
  if (!Number.isFinite(value)) return '0:00';
  const minutes = Math.floor(value / 60);
  const seconds = Math.floor(value % 60).toString().padStart(2, '0');
  return `${minutes}:${seconds}`;
};

const ANSWER_REVEAL_LENGTH = 15;

export default function ToeicListeningLessonPage() {
  const { dayNumber } = useParams();
  const navigate = useNavigate();
  const audioRef = useRef(null);
  const [lesson, setLesson] = useState(null);
  const [audioStreamUrl, setAudioStreamUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [dictationText, setDictationText] = useState('');
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [completing, setCompleting] = useState(false);

  const loadLesson = useCallback(async () => {
    setLoading(true);
    setError('');
    setDictationText('');
    try {
      const response = await toeicListeningApi.getByDay(dayNumber);
      const nextLesson = response.data?.lesson || null;
      const audioResponse = nextLesson?.audioAvailable
        ? await toeicListeningApi.getAudioToken(dayNumber)
        : null;
      setAudioStreamUrl(audioResponse?.data?.streamPath
        ? toeicListeningApi.streamUrl(audioResponse.data.streamPath)
        : '');
      setLesson(nextLesson);
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Không thể tải bài nghe.');
      setLesson(null);
      setAudioStreamUrl('');
    } finally {
      setLoading(false);
    }
  }, [dayNumber]);

  useEffect(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.currentTime = 0;
    }
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    loadLesson();
    return () => audioRef.current?.pause();
  }, [loadLesson]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = speed;
  }, [speed]);

  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      try {
        await audio.play();
        setPlaying(true);
      } catch {
        setError('Không thể phát audio trên thiết bị này. Hãy chạm lại nút phát.');
      }
    } else {
      audio.pause();
      setPlaying(false);
    }
  };

  const completeLesson = async () => {
    if (lesson?.isCompleted || completing) return;
    setCompleting(true);
    try {
      await toeicListeningApi.complete(dayNumber);
      setLesson((current) => ({ ...current, isCompleted: true }));
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Không thể lưu trạng thái hoàn thành.');
    } finally {
      setCompleting(false);
    }
  };

  const navigateAway = (event, target) => {
    event.preventDefault();
    audioRef.current?.pause();
    navigate(target);
  };

  if (loading) return <div className="ds-loading-state">Đang tải bài nghe…</div>;
  if (error && !lesson) return <div className="ds-error-state toeic-listening-message"><strong>{error}</strong><Link className="ds-button ds-button--secondary" to="/student/toeic-listening">Quay lại danh sách</Link></div>;
  if (!lesson) return null;

  const previousDay = lesson.previousDayNumber;
  const nextDay = lesson.nextDayNumber;
  const dictationCharacterCount = dictationText.trim().length;
  const answerUnlocked = dictationCharacterCount >= ANSWER_REVEAL_LENGTH;

  return (
    <div className="toeic-listening-detail">
      <PageHeader
        backTo="/student/toeic-listening"
        backLabel="Danh sách bài nghe"
        eyebrow={`TOEIC Listening · Part ${lesson.toeicPart}`}
        title={lesson.title}
        description="Nghe trước, sau đó mở script và bản dịch để đối chiếu. Audio không tự phát khi mở bài."
      />

      {error && <div className="toeic-listening-inline-error" role="alert">{error}</div>}

      <section className="toeic-listening-player" aria-label="Audio bài nghe">
        <div className="toeic-listening-player__heading">
          <div><span className="ds-eyebrow">Audio luyện nghe</span><strong>Day {lesson.dayNumber}</strong></div>
          <StatusBadge label={lesson.isCompleted ? 'Đã hoàn thành' : `Part ${lesson.toeicPart}`} variant={lesson.isCompleted ? 'success' : 'warning'} />
        </div>
        <audio
          ref={audioRef}
          preload="metadata"
          src={audioStreamUrl}
          onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)}
          onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onError={() => setError('Không tải được audio. Vui lòng kiểm tra lại đường dẫn lưu trữ.')}
        />
        <div className="toeic-listening-player__controls">
          <button type="button" className="ds-button ds-button--primary" onClick={togglePlay}>{playing ? 'Tạm dừng' : 'Phát audio'}</button>
          <label className="toeic-listening-speed">Tốc độ
            <select value={speed} onChange={(event) => setSpeed(Number(event.target.value))}>
              {[0.75, 1, 1.25, 1.5].map((value) => <option key={value} value={value}>{value}x</option>)}
            </select>
          </label>
        </div>
        <div className="toeic-listening-progress">
          <input type="range" min="0" max={duration || 0} step="0.1" value={Math.min(currentTime, duration || 0)} onChange={(event) => { if (audioRef.current) audioRef.current.currentTime = Number(event.target.value); }} aria-label="Tiến trình audio" />
          <span>{formatTime(currentTime)} / {formatTime(duration)}</span>
        </div>
      </section>

      <section className="toeic-listening-content toeic-listening-dictation" aria-labelledby="toeic-dictation-title">
        <div className="toeic-listening-section-heading">
          <span className="ds-eyebrow">Chép chính tả</span>
          <h2 id="toeic-dictation-title">Nghe và viết lại</h2>
          <p>Nghe audio ở trên rồi nhập lại nội dung tiếng Anh bạn nghe được.</p>
        </div>
        <textarea
          value={dictationText}
          onChange={(event) => setDictationText(event.target.value)}
          rows={6}
          placeholder="Nhập nội dung bạn nghe được tại đây…"
          aria-label="Nội dung chép chính tả"
        />
        <div className="toeic-listening-dictation__progress" role="status">
          {answerUnlocked
            ? 'Đã đủ độ dài để mở đáp án.'
            : `Nhập thêm ${ANSWER_REVEAL_LENGTH - dictationCharacterCount} ký tự để xem đáp án.`}
        </div>
      </section>

      <section className="toeic-listening-content toeic-listening-answer" aria-labelledby="toeic-answer-title">
        <div className="toeic-listening-section-heading">
          <span className="ds-eyebrow">Đáp án</span>
          <h2 id="toeic-answer-title">Đối chiếu bài làm</h2>
        </div>
        {answerUnlocked ? (
          <div className="toeic-listening-answer__sections">
            <article>
              <h3>Script đúng</h3>
              <div className="toeic-listening-preserved-text">{lesson.script}</div>
            </article>
            <article>
              <h3>Dịch nghĩa song ngữ</h3>
              <div className="toeic-listening-preserved-text">{lesson.bilingualTranslation}</div>
            </article>
            <article>
              <h3>Từ vựng quan trọng</h3>
              <div className="toeic-listening-preserved-text">{lesson.vocabulary}</div>
            </article>
          </div>
        ) : (
          <div className="toeic-listening-answer__locked" aria-live="polite">
            <strong>Đáp án đang được khóa</strong>
            <span>Hãy nhập ít nhất {ANSWER_REVEAL_LENGTH} ký tự ở phần chép chính tả để xem script, bản dịch và từ vựng.</span>
          </div>
        )}
      </section>

      <div className="toeic-listening-navigation">
        {previousDay ? <Link className="ds-button ds-button--secondary" to={`/student/toeic-listening/${previousDay}`} onClick={(event) => navigateAway(event, `/student/toeic-listening/${previousDay}`)}>← Bài trước</Link> : <span />}
        <button type="button" className="ds-button ds-button--primary" onClick={completeLesson} disabled={lesson.isCompleted || completing}>{lesson.isCompleted ? 'Đã đánh dấu hoàn thành' : completing ? 'Đang lưu…' : 'Đánh dấu hoàn thành'}</button>
        {nextDay ? <Link className="ds-button ds-button--secondary" to={`/student/toeic-listening/${nextDay}`} onClick={(event) => navigateAway(event, `/student/toeic-listening/${nextDay}`)}>Bài tiếp theo →</Link> : <Link className="ds-button ds-button--secondary" to="/student/toeic-listening">Về danh sách</Link>}
      </div>
    </div>
  );
}
