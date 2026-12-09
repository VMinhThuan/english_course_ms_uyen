import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import learningApi from '../../api/learningApi.js';
import PageHeader from '../../components/ui/PageHeader.jsx';
import UiButton from '../../components/ui/UiButton.jsx';
import './AdminStudentMonitoring.css';

const DEFAULT_LIMIT = '25';

const formatDuration = (totalSeconds) => {
  const seconds = Math.max(0, Math.round(Number(totalSeconds) || 0));
  if (seconds < 60) return `${seconds} giây`;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours > 0) return `${hours} giờ${minutes ? ` ${minutes} phút` : ''}`;
  return `${minutes} phút`;
};

const formatDateTime = (value) => {
  if (!value) return 'Chưa có hoạt động';
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Ho_Chi_Minh',
    }).format(new Date(value));
  } catch {
    return '—';
  }
};

const formatRelativeLastActive = (value) => {
  if (!value) return 'Chưa có hoạt động';
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return 'Chưa có hoạt động';
  const elapsedMs = Math.max(0, Date.now() - timestamp);
  if (elapsedMs < 60_000) return 'Vừa hoạt động';
  if (elapsedMs < 60 * 60_000) return `${Math.floor(elapsedMs / 60_000)} phút trước`;
  if (elapsedMs < 24 * 60 * 60_000) return `${Math.floor(elapsedMs / (60 * 60_000))} giờ trước`;
  return `${Math.floor(elapsedMs / (24 * 60 * 60_000))} ngày trước`;
};

const formatDateKey = (value) => {
  if (!value) return '';
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      timeZone: 'Asia/Ho_Chi_Minh',
    }).format(new Date(`${value}T12:00:00+07:00`));
  } catch {
    return value;
  }
};

const periodLabels = {
  today: 'Hôm nay',
  week: 'Tuần này',
  month: 'Tháng này',
  all: 'Toàn thời gian',
  custom: 'Khoảng tùy chọn',
};

const STALE_ACTIVITY_DAYS = 7;
const STALE_ACTIVITY_MS = STALE_ACTIVITY_DAYS * 24 * 60 * 60 * 1000;

const isStaleStudent = (student) => {
  if (!student.lastActivityAt && !student.presenceLastActiveAt) return true;
  const timestamp = new Date(student.lastActivityAt || student.presenceLastActiveAt).getTime();
  return !Number.isFinite(timestamp) || Date.now() - timestamp >= STALE_ACTIVITY_MS;
};

const getPageNumbers = (page, pages) => {
  if (pages <= 7) return Array.from({ length: pages }, (_, index) => index + 1);
  const values = [1];
  if (page > 4) values.push('…');
  for (let value = Math.max(2, page - 1); value <= Math.min(pages - 1, page + 1); value += 1) values.push(value);
  if (page < pages - 3) values.push('…');
  values.push(pages);
  return values;
};

const getInitialDateKey = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(new Date());

const useCompactLayout = () => {
  const [isCompact, setIsCompact] = useState(() => (
    typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches
  ));

  useEffect(() => {
    const mediaQuery = window.matchMedia('(max-width: 760px)');
    const handleChange = (event) => setIsCompact(event.matches);
    setIsCompact(mediaQuery.matches);
    mediaQuery.addEventListener?.('change', handleChange);
    return () => mediaQuery.removeEventListener?.('change', handleChange);
  }, []);

  return isCompact;
};

export default function AdminStudentMonitoringPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [overview, setOverview] = useState(null);
  const [students, setStudents] = useState([]);
  const [groupStudents, setGroupStudents] = useState([]);
  const [groupSummaries, setGroupSummaries] = useState([]);
  const [leastStudents, setLeastStudents] = useState([]);
  const [staleStudents, setStaleStudents] = useState([]);
  const [groupSummaryPagination, setGroupSummaryPagination] = useState({ total: 0, returned: 0, truncated: false });
  const [expandedGroupKey, setExpandedGroupKey] = useState('');
  const [groupMembers, setGroupMembers] = useState([]);
  const [groupMembersPagination, setGroupMembersPagination] = useState({ page: 1, pages: 0, total: 0, returned: 0 });
  const [groupMembersLoading, setGroupMembersLoading] = useState(false);
  const [groupSearchInput, setGroupSearchInput] = useState('');
  const [pagination, setPagination] = useState({ page: 1, limit: DEFAULT_LIMIT, total: 0, pages: 0, returned: 0, truncated: false, maxAll: 1000 });
  const [filtersMeta, setFiltersMeta] = useState({ period: 'week', startDateKey: '', endDateKey: '' });
  const [loading, setLoading] = useState(true);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [error, setError] = useState('');
  const isCompactLayout = useCompactLayout();
  const studentsRequestIdRef = useRef(0);
  const summaryRequestIdRef = useRef(0);
  const groupMembersRequestIdRef = useRef(0);

  const page = Number(searchParams.get('page') || 1);
  const search = searchParams.get('search') || '';
  const period = searchParams.get('period') || 'week';
  const from = searchParams.get('from') || '';
  const to = searchParams.get('to') || '';
  const activityStatus = searchParams.get('activityStatus') || 'all';
  const sort = searchParams.get('sort') || 'study_desc';
  const limit = searchParams.get('limit') || DEFAULT_LIMIT;
  const groupKey = searchParams.get('groupKey') || '';
  const [searchInput, setSearchInput] = useState(search);
  const activeGroupKey = useMemo(() => {
    if (!groupKey || summaryLoading || groupSummaries.length === 0) return '';
    return groupSummaries.some((group) => group.groupKey === groupKey) ? groupKey : '';
  }, [groupKey, groupSummaries, summaryLoading]);

  useEffect(() => setSearchInput(search), [search]);

  useEffect(() => {
    let active = true;
    const loadOverview = () => {
      learningApi.getOverview()
        .then((res) => { if (active) setOverview(res.data); })
        .catch((err) => console.warn('Failed to load learning overview:', err))
        .finally(() => { if (active) setOverviewLoading(false); });
    };
    setOverviewLoading(true);
    loadOverview();
    const timerId = window.setInterval(loadOverview, 30_000);
    return () => { active = false; window.clearInterval(timerId); };
  }, []);

  const loadStudents = useCallback(async (silent = false) => {
    const requestId = ++studentsRequestIdRef.current;
    if (!silent) setLoading(true);
    setError('');
    try {
      const response = await learningApi.getStudents({
        page,
        limit,
        search,
        period,
        ...(activeGroupKey ? { groupKey: activeGroupKey } : {}),
        ...(period === 'custom' ? { from, to } : {}),
        activityStatus,
        sort,
      });
      if (requestId !== studentsRequestIdRef.current) return;
      setStudents(response.data?.students || []);
      setPagination(response.data?.pagination || { page: 1, limit, total: 0, pages: 0, returned: 0, truncated: false, maxAll: 1000 });
      setFiltersMeta(response.data?.filters || { period, startDateKey: from, endDateKey: to });
    } catch (err) {
      if (requestId !== studentsRequestIdRef.current) return;
      setError(err?.response?.data?.message || 'Không thể tải danh sách tiến độ học tập.');
    } finally {
      if (!silent && requestId === studentsRequestIdRef.current) setLoading(false);
    }
  }, [activityStatus, activeGroupKey, from, limit, page, period, search, sort, to]);

  useEffect(() => { loadStudents(); }, [loadStudents]);
  useEffect(() => {
    const timerId = window.setInterval(() => loadStudents(true), 30_000);
    return () => window.clearInterval(timerId);
  }, [loadStudents]);

  const loadSummary = useCallback(async (silent = false) => {
    const requestId = ++summaryRequestIdRef.current;
    if (!silent) setSummaryLoading(true);
    try {
      const baseParams = {
        page: 1,
        period,
        ...(period === 'custom' ? { from, to } : {}),
        activityStatus: 'all',
      };
      const [groupsResponse, leastResponse, staleResponse] = await Promise.all([
        learningApi.getStudents({ ...baseParams, limit: 'all', sort: 'study_desc' }),
        learningApi.getStudents({ ...baseParams, limit: 10, sort: 'study_asc' }),
        learningApi.getStudents({ ...baseParams, limit: 10, sort: 'last_activity_asc' }),
      ]);
      if (requestId !== summaryRequestIdRef.current) return;
      const groupsData = groupsResponse.data || {};
      setGroupStudents(groupsData.students || []);
      setGroupSummaries(groupsData.groups || []);
      setGroupSummaryPagination(groupsData.pagination || { total: 0, returned: 0, truncated: false });
      setLeastStudents(leastResponse.data?.students || []);
      setStaleStudents((staleResponse.data?.students || []).filter(isStaleStudent));
    } catch (err) {
      if (requestId !== summaryRequestIdRef.current) return;
      if (!silent) setError(err?.response?.data?.message || 'Không thể tải tổng quan theo nhóm.');
    } finally {
      if (!silent && requestId === summaryRequestIdRef.current) setSummaryLoading(false);
    }
  }, [from, period, to]);

  useEffect(() => { loadSummary(); }, [loadSummary]);
  useEffect(() => {
    const timerId = window.setInterval(() => loadSummary(true), 30_000);
    return () => window.clearInterval(timerId);
  }, [loadSummary]);

  useEffect(() => {
    if (!groupKey || summaryLoading || groupSummaries.length === 0) return;
    if (!activeGroupKey) {
      updateParams({ groupKey: '', page: 1 });
    }
  }, [activeGroupKey, groupKey, groupSummaries.length, summaryLoading]);

  const updateParams = (changes) => {
    const next = new URLSearchParams(searchParams);
    Object.entries(changes).forEach(([key, value]) => {
      if (value === '' || value === null || value === undefined || (value === 'all' && key === 'activityStatus')) next.delete(key);
      else next.set(key, String(value));
    });
    setSearchParams(next);
  };

  const applySearch = (value) => updateParams({ search: value.trim(), groupKey: '', page: 1 });
  const handleSearchSubmit = (event) => { event.preventDefault(); applySearch(searchInput); };
  const handlePeriodChange = (value) => {
    const changes = { period: value, page: 1 };
    if (value === 'custom' && (!from || !to)) {
      const today = getInitialDateKey();
      changes.from = from || today;
      changes.to = to || today;
    }
    updateParams(changes);
  };
  const handleClearSearch = () => { setSearchInput(''); applySearch(''); };
  const changePage = (nextPage) => updateParams({ page: nextPage });
  const changeLimit = (value) => updateParams({ limit: value === DEFAULT_LIMIT ? '' : value, page: 1 });

  const periodTitle = periodLabels[filtersMeta.period] || periodLabels.week;
  const periodRange = filtersMeta.startDateKey && filtersMeta.endDateKey
    ? `${formatDateKey(filtersMeta.startDateKey)} – ${formatDateKey(filtersMeta.endDateKey)}`
    : 'Tất cả dữ liệu đã ghi nhận';
  const maxVisibleStudySeconds = useMemo(() => Math.max(1, ...students.map((student) => Number(student.periodStudySeconds) || 0)), [students]);
  const visibleGroupSummaries = useMemo(() => {
    const query = groupSearchInput.trim().toLocaleLowerCase('vi');
    if (!query) return groupSummaries;
    return groupSummaries.filter((group) => String(group.groupName || '').toLocaleLowerCase('vi').includes(query));
  }, [groupSearchInput, groupSummaries]);

  const loadGroupMembers = useCallback(async (groupKey, memberPage = 1) => {
    const requestId = ++groupMembersRequestIdRef.current;
    setGroupMembersLoading(true);
    try {
      const response = await learningApi.getStudents({
        groupKey,
        page: memberPage,
        limit: 10,
        period,
        ...(period === 'custom' ? { from, to } : {}),
        activityStatus: 'all',
        sort: 'name_asc',
      });
      if (requestId !== groupMembersRequestIdRef.current) return;
      setGroupMembers(response.data?.students || []);
      setGroupMembersPagination(response.data?.pagination || { page: memberPage, pages: 0, total: 0, returned: 0 });
    } catch (err) {
      if (requestId !== groupMembersRequestIdRef.current) return;
      setError(err?.response?.data?.message || 'Không thể tải danh sách học viên trong nhóm.');
      setGroupMembers([]);
    } finally {
      if (requestId === groupMembersRequestIdRef.current) setGroupMembersLoading(false);
    }
  }, [from, period, to]);

  const toggleGroup = (groupKey) => {
    if (expandedGroupKey === groupKey) {
      setExpandedGroupKey('');
      setGroupMembers([]);
      return;
    }
    setExpandedGroupKey(groupKey);
    loadGroupMembers(groupKey, 1);
  };

  const filterByGroup = (groupKey) => updateParams({ groupKey, search: '', page: 1 });

  const getStudentInitials = (student) => {
    const source = String(student.fullName || student.email || student.avatar || 'H').trim();
    const words = source.split(/\s+/).filter(Boolean);
    return words.length > 1
      ? `${words[0].charAt(0)}${words[words.length - 1].charAt(0)}`.toUpperCase()
      : source.slice(0, 2).toUpperCase();
  };

  const renderAvatar = (student) => {
    const avatarValue = typeof student.avatar === 'string' ? student.avatar.trim() : '';
    const hasImageAvatar = /^(https?:\/\/|data:image\/|blob:|\/)/i.test(avatarValue);

    if (!hasImageAvatar) {
      return <div className="student-avatar-thumb" aria-hidden="true">{getStudentInitials(student)}</div>;
    }

    return <span className="student-avatar-thumb student-avatar-thumb--image">
      <img src={avatarValue} alt="" onError={(event) => {
        event.currentTarget.hidden = true;
        event.currentTarget.nextElementSibling.hidden = false;
      }} />
      <span hidden aria-hidden="true">{getStudentInitials(student)}</span>
    </span>;
  };
  const renderStatus = (student) => (
    <span className={`activity-status-badge ${student.activityStatus === 'ACTIVE' ? 'is-active' : 'is-inactive'}`}>
      <i aria-hidden="true" />
      {student.activityStatus === 'ACTIVE' ? 'Đang hoạt động' : 'Không hoạt động'}
    </span>
  );
  const renderPeriodStudy = (student) => {
    const seconds = Number(student.periodStudySeconds) || 0;
    const percent = seconds > 0 ? Math.max(8, Math.round((seconds / maxVisibleStudySeconds) * 100)) : 0;
    return <div className="study-period-cell"><strong>{formatDuration(seconds)}</strong><div className="study-period-track" aria-hidden="true"><span style={{ width: `${percent}%` }} /></div></div>;
  };
  const renderRecordedStudy = (student) => {
    const recordedSeconds = Number(student.recordedLearningSeconds ?? student.totalLearningSeconds) || 0;
    const legacySeconds = Number(student.legacyEstimatedLearningSeconds) || 0;
    return <div className="recorded-time-cell"><strong>{formatDuration(recordedSeconds)}</strong>{legacySeconds > 0 && <small>Lịch sử cũ: {formatDuration(legacySeconds)} · ước tính</small>}</div>;
  };
  const renderStudentIdentity = (student) => (
    <div className="student-user-cell">
      {renderAvatar(student)}
      <div className="student-user-copy"><strong>{student.fullName || 'Chưa đặt tên'}</strong><span>{student.email}</span><small>{student.studentCode}</small></div>
    </div>
  );
  const renderStudentGroup = (student) => (
    <div className="monitoring-student-group">
      <span className="monitoring-student-group__dot" aria-hidden="true" />
      <span>{student.groupName || 'Chưa phân nhóm'}</span>
    </div>
  );
  const renderInsightRow = (student, index, suffix) => (
    <li className="monitoring-insight-row" key={`${suffix}-${student._id}`}>
      <span className="monitoring-insight-rank">{index + 1}</span>
      {renderAvatar(student)}
      <div className="monitoring-insight-copy"><Link to={`/admin/learning-progress/students/${student._id}`}>{student.fullName || 'Chưa đặt tên'}</Link><small>{student.groupName || 'Chưa phân nhóm'}</small></div>
      <strong>{formatDuration(student.periodStudySeconds)}</strong>
    </li>
  );

  return (
    <div className="admin-page-container monitoring-page">
      <div className="monitoring-header"><PageHeader title="Tiến độ học tập" subtitle="Theo dõi toàn bộ học viên, thời gian học và hoạt động gần nhất trong một bảng quản lý thống nhất." /></div>

      <section className="monitoring-kpi-grid" aria-label="Chỉ số hoạt động học tập">
        <div className="kpi-card"><span className="kpi-card-label">Học viên trong phạm vi</span><strong className="kpi-card-value">{overviewLoading ? '...' : (overview?.totalStudents ?? 0)}</strong><span className="kpi-card-sub">{overviewLoading ? 'Đang kiểm tra phạm vi' : `${overview?.totalStudentAccounts ?? overview?.totalStudents ?? 0} tài khoản · ${overview?.excludedRejectedStudents ?? 0} bị từ chối không tính`}</span></div>
        <div className="kpi-card"><span className="kpi-card-label">Đang hoạt động</span><strong className="kpi-card-value kpi-card-value--active">{overviewLoading ? '...' : (overview?.currentlyActiveStudents ?? 0)}</strong><span className="kpi-card-sub">Online trong 45 giây gần nhất</span></div>
        <div className="kpi-card"><span className="kpi-card-label">Không hoạt động</span><strong className="kpi-card-value kpi-card-value--inactive">{overviewLoading ? '...' : (overview?.currentlyInactiveStudents ?? 0)}</strong><span className="kpi-card-sub">Không có hoạt động gần đây</span></div>
        <div className="kpi-card"><span className="kpi-card-label">Thời gian TB mỗi ngày học</span><strong className="kpi-card-value kpi-card-value--duration">{overviewLoading ? '...' : formatDuration(overview?.averageDailyStudySeconds ?? 0)}</strong><span className="kpi-card-sub">30 ngày gần nhất · ngày có học</span></div>
      </section>

      <section className="monitoring-controls-card" aria-label="Bộ lọc tiến độ học tập">
        <div className="monitoring-controls-heading"><div><span className="monitoring-eyebrow">BẢNG CHI TIẾT THEO THỜI GIAN HỌC</span><h2>{periodTitle}</h2></div><span className="monitoring-period-chip">{periodRange}</span></div>
        <div className="monitoring-controls-grid">
          <form className="monitoring-search-box" onSubmit={handleSearchSubmit}>
            <label htmlFor="learning-progress-search">Tìm học viên hoặc nhóm</label>
            <div className="monitoring-search-input-wrap"><input id="learning-progress-search" type="search" aria-label="Tìm theo tên, email, mã học viên hoặc nhóm" placeholder="Tên, email, mã học viên hoặc nhóm..." value={searchInput} onChange={(event) => setSearchInput(event.target.value)} />{searchInput && <button type="button" className="monitoring-search-clear" onClick={handleClearSearch} title="Xóa tìm kiếm" aria-label="Xóa tìm kiếm">×</button>}</div>
            <button type="submit" className="monitoring-search-submit">Tìm kiếm</button>
          </form>
          <label className="monitoring-control-field"><span>Khoảng thời gian</span><select value={period} onChange={(event) => handlePeriodChange(event.target.value)}><option value="today">Hôm nay</option><option value="week">Tuần này</option><option value="month">Tháng này</option><option value="all">Toàn thời gian</option><option value="custom">Khoảng tùy chọn</option></select></label>
          <label className="monitoring-control-field"><span>Trạng thái</span><select value={activityStatus} onChange={(event) => updateParams({ activityStatus: event.target.value, page: 1 })}><option value="all">Tất cả trạng thái</option><option value="active">Đang hoạt động</option><option value="inactive">Không hoạt động</option></select></label>
          <label className="monitoring-control-field"><span>Sắp xếp</span><select value={sort} onChange={(event) => updateParams({ sort: event.target.value, page: 1 })}><option value="study_desc">Thời gian: cao → thấp</option><option value="study_asc">Thời gian: thấp → cao</option><option value="name_asc">Tên: A → Z</option><option value="name_desc">Tên: Z → A</option><option value="active_desc">Hoạt động gần nhất</option></select></label>
          <label className="monitoring-control-field monitoring-limit-field"><span>Hiển thị</span><select value={limit} onChange={(event) => changeLimit(event.target.value)}><option value="25">25 học viên</option><option value="50">50 học viên</option><option value="100">100 học viên</option><option value="all">Tất cả (tối đa 1.000)</option></select></label>
          {period === 'custom' && <div className="monitoring-custom-dates"><label className="monitoring-control-field"><span>Từ ngày</span><input type="date" value={from} onChange={(event) => updateParams({ from: event.target.value, page: 1 })} /></label><label className="monitoring-control-field"><span>Đến ngày</span><input type="date" value={to} onChange={(event) => updateParams({ to: event.target.value, page: 1 })} /></label></div>}
        </div>
        <div className="monitoring-controls-footer"><span>{pagination.total.toLocaleString('vi-VN')} học viên · đang hiển thị {pagination.returned || 0} kết quả</span><div className="monitoring-controls-actions"><span className="monitoring-data-note">StudentDailyStudy là nguồn thời gian chính · gồm cả học viên 0 giây</span><UiButton variant="outline" size="sm" onClick={() => loadStudents()}>Làm mới</UiButton></div></div>
        {pagination.truncated && <div className="monitoring-limit-warning" role="status">Đang hiển thị {pagination.returned.toLocaleString('vi-VN')} / {pagination.total.toLocaleString('vi-VN')} học viên. Để xem đầy đủ, hãy dùng phân trang 25, 50 hoặc 100 học viên.</div>}
      </section>

      {error && <div className="admin-error">{error}</div>}
      <section className="monitoring-summary-section" aria-label="Tổng quan theo nhóm và học viên cần chú ý">
        <div className="monitoring-summary-heading"><div><span className="monitoring-eyebrow">TỔNG QUAN</span><h2>Học viên theo nhóm</h2></div><span>{groupSummaryPagination.total.toLocaleString('vi-VN')} học viên · {groupSummaries.length} nhóm chuẩn hóa</span></div>
        {groupSummaryPagination.truncated && <div className="monitoring-limit-warning" role="status">Tổng quan đang hiển thị {groupSummaryPagination.returned.toLocaleString('vi-VN')} / {groupSummaryPagination.total.toLocaleString('vi-VN')} học viên. Các bảng xếp hạng vẫn lấy đúng Top 10; dùng bảng chi tiết để phân trang đầy đủ.</div>}
        <div className="monitoring-group-toolbar"><label htmlFor="group-summary-search">Tìm trong danh sách nhóm</label><input id="group-summary-search" type="search" value={groupSearchInput} onChange={(event) => setGroupSearchInput(event.target.value)} placeholder="Ví dụ: Nhóm 45" /><span>{visibleGroupSummaries.length} nhóm</span></div>
        {summaryLoading ? <div className="monitoring-summary-skeleton" aria-label="Đang tải tổng quan theo nhóm"><i /><i /><i /></div> : visibleGroupSummaries.length === 0 ? <div className="monitoring-empty-summary">Chưa có nhóm phù hợp với bộ lọc.</div> : <div className="monitoring-group-table-wrap"><table className="monitoring-group-table"><thead><tr><th>Tên nhóm</th><th>Tổng HV</th><th>Online</th><th>Đã học hôm nay</th><th>Chưa học hôm nay</th><th>Tổng thời gian</th><th>TB / học viên</th><th>Thao tác</th></tr></thead><tbody>{visibleGroupSummaries.map((group) => <Fragment key={group.groupKey}>
          <tr key={group.groupKey} className={expandedGroupKey === group.groupKey ? 'is-expanded' : ''}><td><div className="monitoring-group-name"><span className={`monitoring-group-status-dot ${group.normalizationStatus === 'NEEDS_REVIEW' ? 'is-review' : ''}`} aria-hidden="true" /><div><strong>{group.groupName}</strong>{group.normalizationStatus === 'NEEDS_REVIEW' && <small>Cần admin xác nhận</small>}</div></div></td><td><strong>{group.totalStudents}</strong></td><td><span className="monitoring-group-positive">{group.onlineStudents}</span></td><td><span className="monitoring-group-positive">{group.studiedTodayStudents}</span></td><td><span className="monitoring-group-muted">{group.notStudiedTodayStudents}</span></td><td>{formatDuration(group.totalStudySeconds)}</td><td>{formatDuration(group.averageStudySeconds)}</td><td><div className="monitoring-group-actions"><button type="button" className="monitoring-group-expand" onClick={() => toggleGroup(group.groupKey)} aria-expanded={expandedGroupKey === group.groupKey}>{expandedGroupKey === group.groupKey ? 'Thu gọn' : 'Xem học viên'}</button><button type="button" className="monitoring-group-filter" onClick={() => filterByGroup(group.groupKey)}>Lọc nhóm</button></div></td></tr>
          {expandedGroupKey === group.groupKey && <tr key={`${group.groupKey}-members`} className="monitoring-group-members-row"><td colSpan="8"><div className="monitoring-group-members"><div className="monitoring-group-members-heading"><strong>{group.groupName}</strong><span>{group.totalStudents} học viên · hiển thị {groupMembersPagination.returned || 0}/{groupMembersPagination.total || group.totalStudents}</span></div>{groupMembersLoading ? <div className="monitoring-group-members-loading">Đang tải học viên...</div> : <><div className="monitoring-group-members-list">{groupMembers.map((student) => <div className="monitoring-group-member" key={student._id}>{renderAvatar(student)}<div><Link to={`/admin/learning-progress/students/${student._id}`}>{student.fullName || 'Chưa đặt tên'}</Link><small>{student.email} · {formatDuration(student.periodStudySeconds)}</small></div><span className={`monitoring-group-member-status ${student.activityStatus === 'ACTIVE' ? 'is-active' : ''}`}>{student.activityStatus === 'ACTIVE' ? 'Online' : 'Offline'}</span></div>)}</div>{groupMembersPagination.pages > 1 && <div className="monitoring-group-members-pagination"><button type="button" disabled={groupMembersPagination.page <= 1} onClick={() => loadGroupMembers(group.groupKey, groupMembersPagination.page - 1)}>‹</button><span>Trang {groupMembersPagination.page}/{groupMembersPagination.pages}</span><button type="button" disabled={groupMembersPagination.page >= groupMembersPagination.pages} onClick={() => loadGroupMembers(group.groupKey, groupMembersPagination.page + 1)}>›</button></div>}</>}</div></td></tr>}
        </Fragment>)}</tbody></table></div>}
      </section>

      <section className="monitoring-insight-grid" aria-label="Xếp hạng và học viên cần theo dõi">
        <article className="monitoring-insight-card"><header><div><span className="monitoring-eyebrow">TOP 10</span><h2>Học nhiều nhất</h2></div><span className="monitoring-insight-period">{periodTitle}</span></header><ol>{summaryLoading ? <li className="monitoring-insight-empty">Đang tải...</li> : groupStudents.slice(0, 10).map((student, index) => renderInsightRow(student, index, 'most'))}</ol></article>
        <article className="monitoring-insight-card"><header><div><span className="monitoring-eyebrow">TOP 10</span><h2>Học ít nhất</h2></div><span className="monitoring-insight-period">{periodTitle}</span></header><ol>{summaryLoading ? <li className="monitoring-insight-empty">Đang tải...</li> : leastStudents.map((student, index) => renderInsightRow(student, index, 'least'))}</ol></article>
        <article className={`monitoring-insight-card monitoring-insight-card--attention${!summaryLoading && staleStudents.length === 0 ? ' is-empty' : ''}`}><header><div><span className="monitoring-eyebrow">CẦN THEO DÕI</span><h2>Chưa hoạt động 7+ ngày</h2></div><span className="monitoring-insight-period">{staleStudents.length} học viên</span></header><ol>{summaryLoading ? <li className="monitoring-insight-empty">Đang tải...</li> : staleStudents.length === 0 ? <li className="monitoring-insight-empty">Không có học viên nào trong nhóm này.</li> : staleStudents.map((student, index) => renderInsightRow(student, index, 'stale'))}</ol></article>
      </section>

      <div className="monitoring-table-container">
        <div className="monitoring-table-heading">
          <div>
            <span className="monitoring-eyebrow">DANH SÁCH CẦN THEO DÕI</span>
            <h2>Bảng chi tiết hoạt động học viên</h2>
            <p>Giúp admin kiểm tra trạng thái, thời gian học và lần hoạt động gần nhất theo bộ lọc phía trên.</p>
          </div>
          <div className="monitoring-table-tools">
            <label className="monitoring-table-group-filter">
              <span>Lọc theo nhóm</span>
              <select value={activeGroupKey} onChange={(event) => filterByGroup(event.target.value)} aria-label="Lọc học viên theo nhóm">
                <option value="">Tất cả nhóm</option>
                {groupSummaries.map((group) => <option key={group.groupKey} value={group.groupKey}>{group.groupName} · {group.totalStudents} HV</option>)}
              </select>
            </label>
            <span className="monitoring-table-count">{pagination.total.toLocaleString('vi-VN')} học viên</span>
          </div>
        </div>
        {loading ? <div className="monitoring-table-skeleton" aria-label="Đang tải dữ liệu">{Array.from({ length: 6 }, (_, index) => <i key={index} />)}</div> : students.length === 0 ? <div className="admin-empty monitoring-empty-state"><strong>Không tìm thấy học viên</strong><span>Thử đổi bộ lọc hoặc từ khóa tìm kiếm.</span></div> : (
          <>
            {isCompactLayout ? <div className="monitoring-mobile-list monitoring-mobile-list--rendered">{students.map((student) => <article className="monitoring-mobile-card" key={student._id}><header><span className="monitoring-mobile-rank">#{student.rank}</span>{renderStudentIdentity(student)}{renderStatus(student)}</header><div className="monitoring-mobile-group-row"><span>Nhóm</span>{renderStudentGroup(student)}</div><div className="monitoring-mobile-metrics"><div><span>Hôm nay</span><strong>{formatDuration(student.studyTodaySeconds)}</strong></div><div><span>{periodTitle}</span><strong>{formatDuration(student.periodStudySeconds)}</strong></div><div><span>TB / ngày</span><strong>{formatDuration(student.averageDailyStudySeconds)}</strong></div><div><span>Đã ghi nhận</span>{renderRecordedStudy(student)}</div></div><footer><span>{formatRelativeLastActive(student.lastActivityAt || student.presenceLastActiveAt)}</span><Link to={`/admin/learning-progress/students/${student._id}`} className="admin-primary-button small">Xem chi tiết</Link></footer></article>)}</div> : <div className="monitoring-table-scroll"><table className="monitoring-table monitoring-unified-table"><thead><tr><th className="monitoring-rank-heading">#</th><th>Học viên</th><th>Nhóm</th><th>Trạng thái</th><th>Hôm nay</th><th>{periodTitle}</th><th>TB / ngày học</th><th>Đã ghi nhận</th><th>Lần hoạt động gần nhất</th><th className="monitoring-action-heading">Thao tác</th></tr></thead><tbody>
              {students.map((student) => <tr key={student._id}><td className="monitoring-rank-cell">{student.rank}</td><td>{renderStudentIdentity(student)}</td><td className="monitoring-group-cell">{renderStudentGroup(student)}</td><td><div className="activity-status-cell">{renderStatus(student)}<small>{student.activityStatus === 'ACTIVE' ? 'Online hiện tại' : 'Đã rời phiên học'}</small></div></td><td><strong className="monitoring-duration-value">{formatDuration(student.studyTodaySeconds)}</strong></td><td>{renderPeriodStudy(student)}</td><td><strong className="monitoring-duration-value">{formatDuration(student.averageDailyStudySeconds)}</strong><small className="monitoring-metric-note">{student.studyDaysInPeriod || 0} ngày có học</small></td><td>{renderRecordedStudy(student)}</td><td><div className="last-active-cell"><strong>{formatRelativeLastActive(student.lastActivityAt || student.presenceLastActiveAt)}</strong><time>{formatDateTime(student.lastActivityAt || student.presenceLastActiveAt)}</time></div></td><td className="monitoring-action-cell"><Link to={`/admin/learning-progress/students/${student._id}`} className="admin-primary-button small">Xem chi tiết</Link></td></tr>)}
            </tbody></table></div>}
          </>
        )}
      </div>

      {pagination.pages > 1 && <nav className="monitoring-pagination" aria-label="Phân trang danh sách học viên"><button type="button" disabled={pagination.page <= 1} onClick={() => changePage(pagination.page - 1)}>‹ Trước</button><div>{getPageNumbers(pagination.page, pagination.pages).map((value, index) => value === '…' ? <span key={`ellipsis-${index}`}>…</span> : <button key={value} type="button" className={value === pagination.page ? 'is-current' : ''} onClick={() => changePage(value)}>{value}</button>)}</div><button type="button" disabled={pagination.page >= pagination.pages} onClick={() => changePage(pagination.page + 1)}>Sau ›</button></nav>}
    </div>
  );
}
