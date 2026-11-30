import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import PageHeader from '../components/ui/PageHeader.jsx';
import StatusBadge from '../components/ui/StatusBadge.jsx';
import { toeicListeningApi } from '../api/toeicListeningApi.js';
import './ToeicListening.css';

export default function ToeicListeningListPage() {
  const [lessons, setLessons] = useState([]);
  const [part, setPart] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadLessons = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await toeicListeningApi.list();
      setLessons(response.data?.lessons || []);
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Không thể tải danh sách bài nghe.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadLessons(); }, [loadLessons]);

  const filteredLessons = lessons.filter((lesson) => part === 'all' || lesson.toeicPart === Number(part));

  return (
    <div className="toeic-listening-page">
      <PageHeader
        eyebrow="TOEIC Listening"
        title="TOEIC Listening – Part 3 & Part 4"
        description="Luyện nghe theo từng ngày với audio, script tiếng Anh, bản dịch song ngữ và từ vựng trọng tâm."
        actions={(
          <div className="toeic-listening-filters" aria-label="Lọc Part TOEIC Listening">
            {[['all', 'Tất cả'], ['3', 'Part 3'], ['4', 'Part 4']].map(([value, label]) => (
              <button key={value} type="button" className={part === value ? 'active' : ''} onClick={() => setPart(value)}>
                {label}
              </button>
            ))}
          </div>
        )}
      />

      {loading && <div className="ds-loading-state">Đang tải bài nghe…</div>}
      {!loading && error && (
        <div className="ds-error-state toeic-listening-message">
          <strong>{error}</strong>
          <button type="button" className="ds-button ds-button--danger" onClick={loadLessons}>Thử lại</button>
        </div>
      )}
      {!loading && !error && !filteredLessons.length && (
        <div className="ds-empty-state toeic-listening-message">Chưa có bài nghe được xuất bản.</div>
      )}
      {!loading && !error && filteredLessons.length > 0 && (
        <div className="toeic-listening-grid">
          {filteredLessons.map((lesson) => (
            <article key={lesson._id || lesson.dayNumber} className="toeic-listening-card">
              <div className="toeic-listening-card__meta">
                <span className="toeic-listening-day">Day {lesson.dayNumber}</span>
                <StatusBadge label={`Part ${lesson.toeicPart}`} variant="warning" />
                {lesson.isCompleted && <StatusBadge status="completed" />}
              </div>
              <h2>{lesson.title}</h2>
              <p>Questions {lesson.questionStart}–{lesson.questionEnd} · Audio hội thoại/thông báo TOEIC</p>
              <Link className="ds-button ds-button--primary" to={`/student/toeic-listening/${lesson.dayNumber}`}>
                {lesson.isCompleted ? 'Ôn lại bài nghe →' : 'Bắt đầu luyện nghe →'}
              </Link>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
