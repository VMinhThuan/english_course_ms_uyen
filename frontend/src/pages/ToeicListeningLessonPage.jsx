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

const SeekIcon = ({ direction }) => (
  <svg className="toeic-listening-seek-button__icon" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
    {direction === 'backward' ? (
      <>
        <path d="M53 27a23 23 0 0 0-41-11" />
        <path d="M12 16l3 11 11-3" />
      </>
    ) : (
      <>
        <path d="M11 27a23 23 0 0 1 41-11" />
        <path d="M52 16l-3 11-11-3" />
      </>
    )}
  </svg>
);

export default function ToeicListeningLessonPage() {
  const { dayNumber } = useParams();
  const navigate = useNavigate();
  const audioRef = useRef(null);
  const [lesson, setLesson] = useState(null);
  const [audioStreamUrl, setAudioStreamUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState('script');
  const [showScript, setShowScript] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [completing, setCompleting] = useState(false);

  const loadLesson = useCallback(async () => {
    setLoading(true);
    setError('');
    setActiveTab('script');
    setShowScript(false);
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

  const seek = (offset) => {
    if (!audioRef.current) return;
    audioRef.current.currentTime = Math.max(0, Math.min(duration || 0, audioRef.current.currentTime + offset));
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
          <div><span className="ds-eyebrow">Audio luyện nghe</span><strong>Questions {lesson.questionStart}–{lesson.questionEnd}</strong></div>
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
          <button type="button" className="ds-button ds-button--secondary toeic-listening-seek-button" onClick={() => seek(-10)} aria-label="Lùi 10 giây">
            <SeekIcon direction="backward" />
            <span className="toeic-listening-seek-button__value">10</span>
          </button>
          <button type="button" className="ds-button ds-button--secondary toeic-listening-seek-button" onClick={() => seek(10)} aria-label="Tiến 10 giây">
            <SeekIcon direction="forward" />
            <span className="toeic-listening-seek-button__value">10</span>
          </button>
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

      <section className="toeic-listening-content">
        <div className="toeic-listening-tabs" role="tablist" aria-label="Nội dung bài nghe">
          {[
            ['script', 'Script tiếng Anh'],
            ['translation', 'Dịch nghĩa song ngữ'],
            ['vocabulary', 'Từ vựng & cụm từ'],
          ].map(([tab, label]) => <button key={tab} type="button" role="tab" aria-selected={activeTab === tab} className={activeTab === tab ? 'active' : ''} onClick={() => setActiveTab(tab)}>{label}</button>)}
        </div>
        <article className="toeic-listening-text-panel">
          {activeTab === 'script' && (
            showScript ? <div className="toeic-listening-preserved-text">{lesson.script}</div>
              : <div className="toeic-listening-hidden-script"><p>Hãy nghe trước khi xem script để luyện khả năng bắt âm.</p><button type="button" className="ds-button ds-button--secondary" onClick={() => setShowScript(true)}>Hiện script</button></div>
          )}
          {activeTab === 'translation' && <div className="toeic-listening-preserved-text">{lesson.bilingualTranslation}</div>}
          {activeTab === 'vocabulary' && <div className="toeic-listening-preserved-text">{lesson.vocabulary}</div>}
        </article>
      </section>

      <div className="toeic-listening-navigation">
        {previousDay ? <Link className="ds-button ds-button--secondary" to={`/student/toeic-listening/${previousDay}`} onClick={(event) => navigateAway(event, `/student/toeic-listening/${previousDay}`)}>← Bài trước</Link> : <span />}
        <button type="button" className="ds-button ds-button--primary" onClick={completeLesson} disabled={lesson.isCompleted || completing}>{lesson.isCompleted ? 'Đã đánh dấu hoàn thành' : completing ? 'Đang lưu…' : 'Đánh dấu hoàn thành'}</button>
        {nextDay ? <Link className="ds-button ds-button--secondary" to={`/student/toeic-listening/${nextDay}`} onClick={(event) => navigateAway(event, `/student/toeic-listening/${nextDay}`)}>Bài tiếp theo →</Link> : <Link className="ds-button ds-button--secondary" to="/student/toeic-listening">Về danh sách</Link>}
      </div>
    </div>
  );
}
