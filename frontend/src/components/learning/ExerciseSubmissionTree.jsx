import { useMemo, useState } from 'react';
import './ExerciseSubmissionTree.css';

const dateTime = (value) => value
  ? new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(value))
  : '—';
const dateOnly = (value) => value
  ? new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(value))
  : '—';
const duration = (value) => {
  if (value === null || value === undefined || value === '') return 'Chưa có dữ liệu';
  if (!Number.isFinite(Number(value))) return 'Chưa có dữ liệu';
  const seconds = Math.max(0, Math.round(Number(value)));
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes} phút${seconds % 60 ? ` ${seconds % 60} giây` : ''}` : `${seconds} giây`;
};
const percentage = (correct, total, unanswered = 0) => {
  const answered = Math.max(0, Number(total || 0) - Number(unanswered || 0));
  return answered > 0 ? Math.round((Number(correct || 0) / answered) * 100) : null;
};
const historyKey = (row) => `${row.exerciseType || 'unknown'}:${row.sourceId || row.sourceTitle || 'global'}`;
const answerLabels = { tense: 'Thì', sentenceForm: 'Dạng câu', answer: 'Câu trả lời' };
const formatAnswer = (value) => {
  if (value === undefined || value === null || value === '') return 'Chưa trả lời';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(formatAnswer).join(', ');
  return Object.entries(value).filter(([, answer]) => answer !== undefined && answer !== null && answer !== '')
    .map(([key, answer]) => `${answerLabels[key] || key}: ${formatAnswer(answer)}`).join(' · ') || 'Chưa trả lời';
};
const submittedAnswer = (question) => question.submittedAnswer ?? question.selectedAnswer ?? question.userAnswer
  ?? (question.submittedTense !== undefined || question.submittedSentenceForm !== undefined
    ? { tense: question.submittedTense, sentenceForm: question.submittedSentenceForm } : undefined);
const correctAnswer = (question) => question.correctAnswer ?? question.answer
  ?? (question.correctTense !== undefined || question.correctSentenceForm !== undefined
    ? { tense: question.correctTense, sentenceForm: question.correctSentenceForm } : undefined);
const questionStatus = (question) => question.status || (question.isCorrect === true ? 'correct' : question.isCorrect === false ? 'incorrect' : 'unanswered');
const statusCopy = { correct: 'Đúng', incorrect: 'Sai', partial: 'Một phần', unanswered: 'Chưa trả lời' };
const buildFallbackCatalog = (rows) => {
  const seen = new Map();
  rows.forEach((row) => {
    const key = historyKey(row);
    if (!seen.has(key)) seen.set(key, {
      id: key, exerciseType: row.exerciseType, exerciseTypeLabel: row.exerciseTypeLabel || 'Bài tập',
      sourceId: row.sourceId || null, title: row.sourceTitle || row.exerciseTypeLabel || 'Bài tập đã lưu', available: false,
    });
  });
  return [...seen.values()];
};

function Metric({ label, value, hint, tone = '' }) {
  return <article className={`exercise-history-metric ${tone ? `is-${tone}` : ''}`}><span>{label}</span><strong>{value}</strong><small>{hint}</small></article>;
}

function QuestionReview({ question, index }) {
  const status = questionStatus(question);
  const audioUrl = question.audioUrl || question.audio;
  const imageUrl = question.imageUrl || question.image;
  return <li className={`exercise-history-question is-${status}`}>
    <div className="exercise-history-question__top"><span className="exercise-history-question__number">Câu {question.number ?? index + 1}</span><strong>{question.prompt || question.questionText || `Câu ${question.number ?? index + 1}`}</strong><span className={`exercise-history-question__status is-${status}`}>{statusCopy[status] || 'Đã nộp'}</span></div>
    {imageUrl && <img className="exercise-history-question__image" src={imageUrl} alt="Hình ảnh liên quan đến câu hỏi" />}
    {audioUrl && <audio className="exercise-history-question__audio" controls preload="metadata" src={audioUrl}>Trình duyệt không hỗ trợ audio.</audio>}
    <div className="exercise-history-question__answers"><p><b>Học viên trả lời</b><span>{formatAnswer(submittedAnswer(question))}</span></p><p><b>Đáp án chính xác</b><span>{formatAnswer(correctAnswer(question))}</span></p></div>
    {question.choices?.length > 0 && <p className="exercise-history-question__extra"><b>Lựa chọn:</b> {question.choices.map((choice) => `${choice.letter}. ${choice.text}`).join(' · ')}</p>}
    {(question.script || question.correctTranslation || question.translation) && <p className="exercise-history-question__extra"><b>{question.script ? 'Script' : 'Dịch nghĩa'}:</b> {question.script || question.correctTranslation || question.translation}</p>}
  </li>;
}

function SubmissionDrawer({ submission, rows, onClose }) {
  const [questionFilter, setQuestionFilter] = useState('all');
  if (!submission) return null;
  const questions = (submission.questions || []).filter((question) => questionFilter === 'all' || questionStatus(question) === questionFilter);
  const total = submission.total ?? submission.questions?.length ?? 0;
  const accuracy = percentage(submission.correctCount, total, submission.unansweredCount);
  return <div className="exercise-history-drawer-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <aside className="exercise-history-drawer" role="dialog" aria-modal="true" aria-labelledby="exercise-history-drawer-title">
      <header className="exercise-history-drawer__header"><div><span className="exercise-history-eyebrow">Chi tiết lượt nộp</span><h3 id="exercise-history-drawer-title">{submission.sourceTitle || submission.exerciseTypeLabel || 'Bài tập'}</h3><p>{submission.exerciseTypeLabel} · Lần {submission.attemptNumber || 1} · {dateTime(submission.submittedAt)}</p></div><button type="button" className="exercise-history-icon-button" onClick={() => onClose()} aria-label="Đóng chi tiết">×</button></header>
      <div className="exercise-history-drawer__body"><div className="exercise-history-drawer__stats"><div><strong>{submission.correctCount ?? 0}/{total || '—'}</strong><span>Câu đúng</span></div><div><strong>{accuracy === null ? '—' : `${accuracy}%`}</strong><span>Tỷ lệ đúng</span></div><div><strong>{duration(submission.duration)}</strong><span>Thời lượng</span></div></div>
        {submission.detailsAvailable === false || !submission.questions?.length ? <div className="exercise-history-detail-note"><strong>Chưa có dữ liệu câu trả lời</strong><p>Lượt nộp này vẫn được giữ trong lịch sử và kết quả tổng hợp, nhưng hệ thống chưa lưu đủ chi tiết từng câu để hiển thị.</p></div> : <><div className="exercise-history-question-toolbar"><div><strong>Đối chiếu câu trả lời</strong><span>{questions.length}/{submission.questions.length} câu</span></div><div className="exercise-history-segmented" role="group" aria-label="Lọc câu hỏi">{['all', 'correct', 'incorrect', 'unanswered'].map((filter) => <button key={filter} type="button" className={questionFilter === filter ? 'is-active' : ''} onClick={() => setQuestionFilter(filter)}>{filter === 'all' ? 'Tất cả' : statusCopy[filter]}</button>)}</div></div>{questions.length ? <ol className="exercise-history-question-list">{questions.map((question, index) => <QuestionReview key={`${question.number ?? index}-${index}`} question={question} index={index} />)}</ol> : <div className="exercise-history-detail-note"><strong>Không có câu phù hợp</strong><p>Thử chọn một bộ lọc khác.</p></div>}</>}
        {rows.length > 1 && <div className="exercise-history-related"><strong>Các lần làm khác</strong>{rows.filter((row) => row._id !== submission._id).map((row) => <button type="button" key={row._id} onClick={() => onClose(row)}><span>Lần {row.attemptNumber || 1}</span><span>{dateOnly(row.submittedAt)}</span><b>{row.correctCount ?? 0}/{row.total ?? row.questions?.length ?? '—'}</b></button>)}</div>}
      </div>
    </aside>
  </div>;
}

export default function ExerciseSubmissionTree({ submissions = [], legacyAttempts = [], history: historyProp = [], catalog: catalogProp = [], progress: progressProp = [], summary: summaryProp = null, loading = false, error = '' }) {
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selectedSubmission, setSelectedSubmission] = useState(null);

  const history = historyProp.length ? historyProp : [...submissions, ...legacyAttempts];
  const catalog = catalogProp.length ? catalogProp : buildFallbackCatalog(history);
  const progress = progressProp.length ? progressProp : catalog.map((item) => {
    const rows = history.filter((row) => historyKey(row) === historyKey(item));
    const latest = [...rows].sort((left, right) => new Date(right.submittedAt || 0) - new Date(left.submittedAt || 0))[0];
    return { ...item, status: latest ? 'completed' : 'not_started', submissionCount: rows.length, latestSubmissionId: latest?._id, latestSubmittedAt: latest?.submittedAt, latestCorrectCount: latest?.correctCount, latestTotalCount: latest?.total ?? latest?.questions?.length, latestAccuracy: latest ? percentage(latest.correctCount, latest.total ?? latest.questions?.length, latest.unansweredCount) : null };
  });
  const summary = summaryProp || { totalSubmissionCount: history.length, completedExerciseCount: new Set(history.map(historyKey)).size, allowedExerciseCount: catalog.filter((item) => item.available !== false).length, correctQuestionCount: history.reduce((sum, row) => sum + (Number(row.correctCount) || 0), 0), totalQuestionCount: history.reduce((sum, row) => sum + (Number(row.total) || row.questions?.length || 0), 0), answeredQuestionCount: history.reduce((sum, row) => sum + Math.max(0, (Number(row.total) || row.questions?.length || 0) - (Number(row.unansweredCount) || 0)), 0), accuracy: null, latestDuration: history.find((row) => Number.isFinite(Number(row.duration)))?.duration ?? null, latestSubmittedAt: history[0]?.submittedAt || null };
  const typeOptions = useMemo(() => [...new Map(catalog.map((item) => [item.exerciseType, item.exerciseTypeLabel || 'Bài tập'])).entries()], [catalog]);
  const filteredProgress = useMemo(() => {
    const now = Date.now(); const days = dateFilter === 'all' ? null : Number(dateFilter); const query = search.trim().toLocaleLowerCase();
    return progress.filter((item) => statusFilter === 'all' || (statusFilter === 'done' ? item.status === 'completed' : item.status !== 'completed')).filter((item) => typeFilter === 'all' || item.exerciseType === typeFilter).filter((item) => !days || (item.latestSubmittedAt && now - new Date(item.latestSubmittedAt).getTime() <= days * 86400000)).filter((item) => !query || `${item.title} ${item.exerciseTypeLabel}`.toLocaleLowerCase().includes(query)).sort((left, right) => Number(right.status === 'completed') - Number(left.status === 'completed') || new Date(right.latestSubmittedAt || 0) - new Date(left.latestSubmittedAt || 0) || String(left.title).localeCompare(String(right.title), 'vi', { numeric: true }));
  }, [dateFilter, progress, search, statusFilter, typeFilter]);
  const filteredHistory = useMemo(() => {
    const query = search.trim().toLocaleLowerCase(); const now = Date.now(); const days = dateFilter === 'all' ? null : Number(dateFilter);
    return history.filter((row) => typeFilter === 'all' || row.exerciseType === typeFilter).filter((row) => !query || `${row.sourceTitle} ${row.exerciseTypeLabel}`.toLocaleLowerCase().includes(query)).filter((row) => !days || (row.submittedAt && now - new Date(row.submittedAt).getTime() <= days * 86400000)).sort((left, right) => new Date(right.submittedAt || 0) - new Date(left.submittedAt || 0));
  }, [dateFilter, history, search, typeFilter]);
  const openProgressDetails = (item) => { const latest = history.find((row) => row._id === item.latestSubmissionId) || history.find((row) => historyKey(row) === historyKey(item)); if (latest) setSelectedSubmission(latest); };

  if (loading) return <div className="exercise-history-state is-loading" role="status"><i /><i /><i /></div>;
  if (error) return <div className="exercise-history-state is-error" role="alert">{error}</div>;

  return <div className="exercise-history" aria-label="Lịch sử bài tập">
    <section className="exercise-history-overview"><div className="exercise-history-overview__heading"><div><span className="exercise-history-eyebrow">Tổng quan kết quả</span><h3>Nhìn nhanh tiến độ của học viên</h3></div><span className="exercise-history-overview__note">Dữ liệu bài tập và lịch sử cũ được tách nguồn, không cộng trùng lượt.</span></div><div className="exercise-history-metrics"><Metric label="Tổng lượt nộp" value={summary.totalSubmissionCount ?? 0} hint="Tất cả các lần đã ghi nhận" tone="coffee" /><Metric label="Bài đã làm" value={`${summary.completedExerciseCount ?? 0}/${summary.allowedExerciseCount ?? 0}`} hint="Theo bài tập con đang mở" /><Metric label="Câu đúng" value={`${summary.correctQuestionCount ?? 0}/${summary.answeredQuestionCount ?? 0}`} hint="Không tính câu bỏ trống" tone="success" /><Metric label="Tỷ lệ chính xác" value={summary.accuracy === null || summary.accuracy === undefined ? '—' : `${summary.accuracy}%`} hint="Tính trên câu đã trả lời" tone="success" /><Metric label="Làm gần nhất" value={summary.latestSubmittedAt ? dateOnly(summary.latestSubmittedAt) : '—'} hint={summary.latestDuration === null || summary.latestDuration === undefined ? 'Chưa có thời lượng' : duration(summary.latestDuration)} /></div></section>
    <section className="exercise-history-section"><div className="exercise-history-section__heading"><div><span className="exercise-history-eyebrow">Khu vực A · Tiến độ bài tập</span><h3>Bài tập được phép học</h3></div><span>{filteredProgress.length}/{progress.length} bài</span></div><div className="exercise-history-toolbar"><div className="exercise-history-tabs" role="tablist" aria-label="Lọc trạng thái bài tập">{[['all', 'Tất cả'], ['done', 'Đã làm'], ['todo', 'Chưa làm']].map(([value, label]) => <button type="button" role="tab" aria-selected={statusFilter === value} className={statusFilter === value ? 'is-active' : ''} key={value} onClick={() => setStatusFilter(value)}>{label}<b>{value === 'all' ? progress.length : value === 'done' ? progress.filter((item) => item.status === 'completed').length : progress.filter((item) => item.status !== 'completed').length}</b></button>)}</div><div className="exercise-history-controls"><label className="exercise-history-search"><span className="sr-only">Tìm kiếm bài tập</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm tên bài tập…" /></label><label><span className="sr-only">Loại bài tập</span><select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)}><option value="all">Tất cả loại</option>{typeOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label><span className="sr-only">Khoảng thời gian</span><select value={dateFilter} onChange={(event) => setDateFilter(event.target.value)}><option value="all">Mọi thời gian</option><option value="7">7 ngày qua</option><option value="30">30 ngày qua</option><option value="90">3 tháng qua</option></select></label></div></div>{progress.length === 0 ? <div className="exercise-history-empty"><strong>Chưa có danh mục bài tập khả dụng</strong><p>Hệ thống chưa trả về bài tập đang mở cho học viên này.</p></div> : filteredProgress.length === 0 ? <div className="exercise-history-empty"><strong>Không có bài tập phù hợp</strong><p>Thử đổi bộ lọc hoặc từ khóa tìm kiếm.</p></div> : <div className="exercise-history-progress-table-wrap"><table className="exercise-history-table"><thead><tr><th>Bài tập</th><th>Trạng thái</th><th>Lượt nộp</th><th>Kết quả gần nhất</th><th>Độ chính xác</th><th>Làm gần nhất</th><th><span className="sr-only">Thao tác</span></th></tr></thead><tbody>{filteredProgress.map((item) => <tr className={item.status !== 'completed' ? 'is-not-started' : ''} key={item.id || historyKey(item)}><td><div className="exercise-history-title"><strong>{item.title}</strong><span>{item.exerciseTypeLabel}{item.questionCount ? ` · ${item.questionCount} câu` : ''}</span></div></td><td><span className={`exercise-history-status is-${item.status === 'completed' ? 'done' : 'todo'}`}><i />{item.status === 'completed' ? 'Đã làm' : 'Chưa làm'}</span></td><td>{item.submissionCount || 0}</td><td>{item.status === 'completed' && item.latestCorrectCount !== null && item.latestCorrectCount !== undefined ? `${item.latestCorrectCount}/${item.latestTotalCount ?? '—'} câu` : '—'}</td><td>{item.latestAccuracy === null || item.latestAccuracy === undefined ? '—' : `${item.latestAccuracy}%`}</td><td>{item.latestSubmittedAt ? dateTime(item.latestSubmittedAt) : '—'}</td><td>{item.status === 'completed' && <button type="button" className="exercise-history-link" onClick={() => openProgressDetails(item)}>Xem chi tiết <span aria-hidden="true">↗</span></button>}</td></tr>)}</tbody></table></div>}</section>
    <section className="exercise-history-section"><div className="exercise-history-section__heading"><div><span className="exercise-history-eyebrow">Khu vực B · Lịch sử từng lượt nộp</span><h3>Hoạt động gần đây</h3></div><span>{filteredHistory.length} lượt</span></div>{filteredHistory.length === 0 ? <div className="exercise-history-empty"><strong>Chưa có lượt nộp trong bộ lọc này</strong><p>Lịch sử sẽ xuất hiện sau khi học viên hoàn thành bài tập.</p></div> : <div className="exercise-history-submission-table-wrap"><table className="exercise-history-table exercise-history-table--submissions"><thead><tr><th>Bài tập</th><th>Lần làm</th><th>Ngày giờ nộp</th><th>Thời lượng</th><th>Đúng / Sai</th><th>Điểm / tỷ lệ</th><th><span className="sr-only">Thao tác</span></th></tr></thead><tbody>{filteredHistory.map((row) => { const total = row.total ?? row.questions?.length ?? 0; const accuracy = percentage(row.correctCount, total, row.unansweredCount); return <tr key={row._id}><td><div className="exercise-history-title"><strong>{row.sourceTitle || row.exerciseTypeLabel || 'Bài tập'}</strong><span>{row.exerciseTypeLabel}{row.legacy ? ' · Lịch sử cũ' : ''}</span></div></td><td><span className="exercise-history-attempt">Lần {row.attemptNumber || 1}</span></td><td>{dateTime(row.submittedAt)}</td><td>{duration(row.duration)}</td><td><span className="exercise-history-correct">✓ {row.correctCount ?? 0}</span><span className="exercise-history-wrong">✕ {row.incorrectCount ?? 0}</span></td><td><strong>{row.score !== undefined && row.score !== null ? row.score : '—'}</strong><span className="exercise-history-cell-sub">{accuracy === null ? 'Chưa đủ dữ liệu' : `${accuracy}% chính xác`}</span></td><td><button type="button" className="exercise-history-link" onClick={() => setSelectedSubmission(row)}>Xem chi tiết <span aria-hidden="true">↗</span></button></td></tr>; })}</tbody></table></div>}</section>
    <SubmissionDrawer submission={selectedSubmission} rows={selectedSubmission ? history.filter((row) => historyKey(row) === historyKey(selectedSubmission)) : []} onClose={(nextSubmission) => nextSubmission ? setSelectedSubmission(nextSubmission) : setSelectedSubmission(null)} />
  </div>;
}
