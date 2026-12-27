import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity, AlertTriangle, CheckCircle2, ClipboardList, RefreshCw, ShieldCheck, Users,
  Search, SlidersHorizontal, MapPin, Clock3, ChevronRight, X, ExternalLink,
  LayoutDashboard, ListFilter, Map as MapIcon, TrendingUp, CircleAlert,
  Save, LoaderCircle, RotateCcw
} from 'lucide-react';
import api, { assetUrl, fetchReport } from '../lib/api';
import CityMap from '../components/CityMap';
import { CATEGORIES, SEVERITIES, STATUSES, formatDate, severityTone } from '../lib/format';
import { SeverityBadge, SeverityMeter, StatusBadge } from '../components/IssueBits';

const TABS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'reports', label: 'Manage reports', icon: ListFilter },
  { id: 'map', label: 'Issue map', icon: MapIcon }
];

const STATUS_OPTIONS = Object.entries(STATUSES);
// A report is flagged for escalation once it crosses either limit.
const needsEscalation = (r) => !r.escalatedAt && !r.hidden && !['resolved', 'rejected'].includes(r.status) && (Number(r.severity?.score || 0) >= 75 || Number(r.supporters || 0) >= 10);
const isDoubtful = (r) => r.photoCheck?.verdict === 'doubtful';
const EMPTY_STATS = { total: 0, reported: 0, inProgress: 0, resolved: 0, highSeverity: 0 };

function StatCard({ icon: Icon, label, value, note, tone = '' }) {
  return <article className={`admin-stat-card ${tone}`}>
    <div className="admin-stat-icon"><Icon size={18}/></div>
    <div className="admin-stat-copy"><span>{label}</span><strong>{value ?? '—'}</strong><small>{note}</small></div>
  </article>;
}

function IssuePreview({ report, selected, onClick }) {
  const score = report.severity?.score ?? 0;
  return <button type="button" className={`admin-issue-card ${selected ? 'selected' : ''}`} onClick={onClick}>
    <div className="admin-issue-card-top">
      <span className="admin-reference">{report.referenceId}{report.hidden ? ' · HIDDEN' : ''}{needsEscalation(report) ? ' · ESCALATE' : ''}{report.escalatedAt ? ' · SENT' : ''}</span>
      {isDoubtful(report) && <span className="admin-doubtful-badge">⚠ Doubtful photo</span>}
      <SeverityBadge severity={report.severity}/>
    </div>
    <h3>{report.title}</h3>
    <p className="admin-issue-address"><MapPin size={13}/>{report.location?.locality || 'Bengaluru'} · {report.location?.address || 'Location not provided'}</p>
    <p className="admin-community-count"><Users size={12}/> {Number(report.supporters || report.confirmedBy?.length || 0)} community confirmations</p>
    <div className="admin-issue-card-bottom">
      <StatusBadge status={report.status}/>
      <span className="admin-issue-date"><Clock3 size={12}/>{formatDate(report.createdAt)}</span>
    </div>
    <div className="admin-mini-meter"><i className={severityTone(report.severity?.level)} style={{ width: `${score}%` }}/></div>
  </button>;
}

function DetailPanel({ report, detail, loading, onClose, draftStatus, setDraftStatus, remarks, setRemarks, saving, onSave, onToggleHidden, onEscalate, onApprovePhoto }) {
  if (!report) return <aside className="admin-detail-panel admin-detail-empty">
    <div className="admin-detail-empty-icon"><ClipboardList size={25}/></div>
    <h3>Select a report</h3>
    <p>Choose an issue from the queue to inspect its evidence, location, severity factors and status history.</p>
  </aside>;

  const current = detail?.report || report;
  const photo = current.photos?.[0];
  const explanation = current.severity?.explanation || [];
  return <aside className="admin-detail-panel">
    <div className="admin-detail-head">
      <div><p className="eyebrow">Report inspector</p><span className="admin-reference">{current.referenceId}</span></div>
      <button type="button" className="admin-close-detail" onClick={onClose} aria-label="Close report details"><X size={17}/></button>
    </div>
    {loading ? <div className="admin-detail-loading"><LoaderCircle className="spin" size={20}/> Loading report details…</div> : <>
      {photo && <img className="admin-detail-photo" src={assetUrl(typeof photo === 'string' ? photo : photo.url)} alt="Submitted civic issue evidence"/>}
      <div className="admin-detail-content">
        <div className="admin-detail-badges"><StatusBadge status={current.status}/><SeverityBadge severity={current.severity}/></div>
        <h2>{current.title}</h2>
        <p className="admin-detail-description">{current.description}</p>
        <div className="admin-detail-meta">
          <span><MapPin size={14}/>{current.location?.address || 'Location unavailable'}</span>
          <span><Clock3 size={14}/>{formatDate(current.createdAt)}</span>
          <span><ShieldCheck size={14}/>{current.reporterName || current.reportedBy?.name || 'Community member'}</span>
        </div>
        {current.photoCheck?.checkedAt && <p className={`admin-photo-check ${isDoubtful(current) ? 'is-doubtful' : ''}`}>AI photo check: {current.photoCheck.verdict}. {current.photoCheck.reason}</p>}
        {isDoubtful(current) && <button type="button" className="button button-light" onClick={onApprovePhoto} disabled={saving}>Mark photo as OK</button>}
        <div className="admin-detail-map"><CityMap reports={[current]} zoom={15} height="190px" onSelect={() => {}}/></div>
        <div className="admin-detail-section">
          <div className="admin-detail-section-title"><div><p className="eyebrow">Decision support</p><h3>Severity breakdown</h3></div><strong className={`admin-score ${severityTone(current.severity?.level)}`}>{current.severity?.score ?? '—'}<small>/100</small></strong></div>
          <SeverityMeter severity={current.severity}/>
          <div className="admin-factor-list">{explanation.map((factor) => <div className="admin-factor" key={factor.factor}><div><strong>{factor.factor}</strong><span>{factor.detail}</span></div><b>{Math.round(factor.contribution)} pts</b></div>)}</div>
          <p className="admin-caution">Automated score is a triage aid. Review the evidence and local context before making a decision.</p>
        </div>
        <div className="admin-detail-section admin-status-editor">
          <p className="eyebrow">Workflow action</p><h3>Update report status</h3>
          <label className="admin-field-label">New status
            <select value={draftStatus} onChange={(e) => setDraftStatus(e.target.value)}>
              {STATUS_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="admin-field-label">Internal / public update note
            <textarea rows="3" maxLength="500" value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Explain the action taken or what happens next…"/>
            <small>{remarks.length}/500 characters</small>
          </label>
          <button type="button" className="button button-dark admin-save-button" onClick={onSave} disabled={saving || draftStatus === current.status}>
            {saving ? <LoaderCircle className="spin" size={15}/> : <Save size={15}/>} {saving ? 'Saving update…' : 'Save status update'}
          </button>
        </div>
        <div className="admin-detail-section">
          <p className="eyebrow">Activity</p><h3>Status history</h3>
          <div className="admin-history">
            {(detail?.history || []).length ? detail.history.slice().reverse().map((item, index) => <div className="admin-history-item" key={item._id || index}><i/><div><strong>{STATUSES[item.newStatus] || item.newStatus}</strong><span>{item.remarks || 'Status updated'} · {formatDate(item.createdAt || item.updatedAt)}</span></div></div>) : <p className="admin-muted">No status changes recorded yet.</p>}
          </div>
        </div>
        <div className="admin-detail-section">
          <p className="eyebrow">Visibility</p><h3>{current.hidden ? 'Hidden from the public' : 'Visible to the public'}</h3>
          <button type="button" className="button button-light" onClick={onToggleHidden} disabled={saving}>{current.hidden ? 'Unhide report' : 'Hide report'}</button>
        </div>
        <div className="admin-detail-section">
          <p className="eyebrow">Escalation</p><h3>{current.escalatedAt ? `Sent on ${formatDate(current.escalatedAt)}` : needsEscalation(current) ? 'Ready to escalate' : 'Not sent'}</h3>
          <button type="button" className="button button-dark" onClick={onEscalate} disabled={saving || Boolean(current.escalatedAt) || current.hidden || ['resolved', 'rejected'].includes(current.status)}>Send to authority</button>
        </div>
        <Link className="admin-open-public" to={`/issues/${current.referenceId}`} target="_blank" rel="noreferrer">Open public issue page <ExternalLink size={14}/></Link>
      </div>
    </>}
  </aside>;
}

export default function Admin() {
  const [stats, setStats] = useState(EMPTY_STATS);
  const [reports, setReports] = useState([]);
  const [activeTab, setActiveTab] = useState('overview');
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [severityFilter, setSeverityFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [sortBy, setSortBy] = useState('priority');
  const [draftStatus, setDraftStatus] = useState('');
  const [remarks, setRemarks] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true); else setLoading(true);
    try {
      const [s, r] = await Promise.all([
        api.get('/admin/dashboard'),
        api.get('/admin/reports', { params: { limit: 100 } })
      ]);
      setStats(s.data.stats || EMPTY_STATS);
      setReports(r.data.reports || []);
      setError('');
    } catch (e) { setError(e.message); }
    finally { setLoading(false); setRefreshing(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!selectedId) { setDetail(null); return; }
    let live = true;
    setDetailLoading(true);
    fetchReport(selectedId)
      .then((data) => { if (live) setDetail(data); })
      .catch((e) => { if (live) setError(e.message); })
      .finally(() => { if (live) setDetailLoading(false); });
    return () => { live = false; };
  }, [selectedId]);

  const doubtfulReports = reports.filter((r) => isDoubtful(r) && !r.hidden && !['resolved', 'rejected'].includes(r.status));
  const filteredReports = useMemo(() => {
    const term = query.trim().toLowerCase();
    const list = reports.filter((r) => {
      const matchesText = !term || [r.title, r.description, r.referenceId, r.location?.address, r.location?.locality].some((v) => String(v || '').toLowerCase().includes(term));
      return matchesText && (!statusFilter || r.status === statusFilter) && (!severityFilter || r.severity?.level === severityFilter) && (!categoryFilter || r.category === categoryFilter);
    });
    return list.sort((a, b) => {
      if (sortBy === 'newest') return new Date(b.createdAt) - new Date(a.createdAt);
      if (sortBy === 'oldest') return new Date(a.createdAt) - new Date(b.createdAt);
      return (b.severity?.score || 0) - (a.severity?.score || 0);
    });
  }, [reports, query, statusFilter, severityFilter, categoryFilter, sortBy]);

  const selectedReport = reports.find((r) => r._id === selectedId) || null;
  const hasFilters = query || statusFilter || severityFilter || categoryFilter;
  const categoryCounts = useMemo(() => Object.entries(CATEGORIES).map(([key, item]) => ({ key, label: item.short, count: reports.filter((r) => r.category === key).length, color: item.color })).sort((a, b) => b.count - a.count), [reports]);
  const openCount = (stats.reported || 0) + (stats.inProgress || 0);

  async function saveStatus() {
    if (!selectedReport || draftStatus === selectedReport.status) return;
    setSaving(true); setError(''); setNotice('');
    try {
      await api.patch(`/reports/${selectedReport._id}/status`, { status: draftStatus, remarks: remarks.trim() });
      setNotice(`${selectedReport.referenceId} updated to ${STATUSES[draftStatus]}.`);
      setRemarks('');
      await load(true);
      const fresh = await fetchReport(selectedReport.referenceId);
      setDetail(fresh);
      setDraftStatus(fresh.report.status);
    } catch (e) { setError(e.message); }
    finally { setSaving(false); }
  }

  async function toggleHidden() {
    if (!selectedReport) return;
    const hidden = !selectedReport.hidden;
    setSaving(true); setError(''); setNotice('');
    try {
      await api.patch(`/reports/${selectedReport._id}/visibility`, { hidden });
      setNotice(`${selectedReport.referenceId} is now ${hidden ? 'hidden' : 'visible'}.`);
      await load(true);
      setDetail(await fetchReport(selectedReport.referenceId));
    } catch (e) { setError(e.message); }
    finally { setSaving(false); }
  }

  async function escalate() {
    if (!selectedReport || !window.confirm(`Email ${selectedReport.referenceId} to the authority?`)) return;
    setSaving(true); setError(''); setNotice('');
    try {
      await api.post(`/reports/${selectedReport._id}/escalate`);
      setNotice(`${selectedReport.referenceId} sent to the authority.`);
      await load(true);
      setDetail(await fetchReport(selectedReport.referenceId));
    } catch (e) { setError(e.message); }
    finally { setSaving(false); }
  }

  async function approvePhoto() {
    if (!selectedReport) return;
    setSaving(true); setError(''); setNotice('');
    try {
      await api.patch(`/reports/${selectedReport._id}/photo-approval`);
      setNotice(`${selectedReport.referenceId}: photo marked as OK.`);
      await load(true);
      setDetail(await fetchReport(selectedReport.referenceId));
    } catch (e) { setError(e.message); }
    finally { setSaving(false); }
  }

  function selectReport(report) {
    setSelectedId(report._id);
    setDraftStatus(report.status);
    setRemarks('');
    setNotice('');
  }

  function resetFilters() { setQuery(''); setStatusFilter(''); setSeverityFilter(''); setCategoryFilter(''); setSortBy('priority'); }

  return <div className="admin-page admin-page-redesign">
    <div className="admin-topline page-wrap">
      <div className="admin-heading">
        <div><p className="eyebrow"><span className="admin-live-dot"/> CITYLENS / OPERATIONS CENTRE</p><h1>Good work starts with <em>visibility.</em></h1><p>Review reports, understand their urgency and keep residents informed.</p></div>
        <div className="admin-heading-actions">
          <span className="admin-secure-label"><ShieldCheck size={14}/> Secure admin session</span>
          <button className="button button-light button-small" onClick={() => load(true)} disabled={refreshing}>{refreshing ? <LoaderCircle className="spin" size={14}/> : <RefreshCw size={14}/>} Refresh data</button>
        </div>
      </div>
      {error && <div className="admin-alert admin-alert-error"><CircleAlert size={16}/><span>{error}</span><button onClick={() => setError('')} aria-label="Dismiss error"><X size={14}/></button></div>}
      {doubtfulReports.length > 0 && <div className="admin-doubtful-banner" role="alert">
        <strong>⚠ {doubtfulReports.length} open report(s) with a doubtful photo</strong>
        {doubtfulReports.map((r) => <button type="button" key={r._id} onClick={() => selectReport(r)}>{r.referenceId}</button>)}
      </div>}
      {notice && <div className="admin-alert admin-alert-success"><CheckCircle2 size={16}/><span>{notice}</span><button onClick={() => setNotice('')} aria-label="Dismiss message"><X size={14}/></button></div>}
      <div className="admin-stat-grid admin-stat-grid-new">
        <StatCard icon={ClipboardList} label="Total reports" value={stats.total} note="All recorded community issues"/>
        <StatCard icon={Activity} label="Needs attention" value={openCount} note="Reported + in progress" tone="attention"/>
        <StatCard icon={CheckCircle2} label="Resolved" value={stats.resolved} note="Issues marked complete" tone="resolved"/>
        <StatCard icon={AlertTriangle} label="High / critical" value={stats.highSeverity} note="Open reports scoring 50+" tone="critical"/>
      </div>
    </div>

    <div className="admin-workspace page-wrap">
      <div className="admin-workspace-main">
        <div className="admin-tabs" role="tablist" aria-label="Admin dashboard views">
          {TABS.map(({ id, label, icon: Icon }) => <button key={id} type="button" role="tab" aria-selected={activeTab === id} className={activeTab === id ? 'active' : ''} onClick={() => setActiveTab(id)}><Icon size={15}/>{label}{id === 'reports' && <span>{reports.length}</span>}</button>)}
        </div>

        {loading ? <div className="admin-loading"><LoaderCircle className="spin" size={22}/><span>Loading CityLens operations data…</span></div> : <>
          {activeTab === 'overview' && <section className="admin-overview">
            <div className="admin-overview-head"><div><p className="eyebrow">Today at a glance</p><h2>Operations snapshot</h2><p>Live summary of the civic issues currently visible in CityLens.</p></div><button className="admin-text-action" onClick={() => setActiveTab('reports')}>Review all reports <ChevronRight size={15}/></button></div>
            <div className="admin-overview-grid">
              <div className="admin-overview-card admin-priority-card"><div className="admin-card-top"><span>Priority queue</span><AlertTriangle size={17}/></div><strong>{filteredReports.filter((r) => ['high', 'critical'].includes(r.severity?.level) && !['resolved', 'rejected'].includes(r.status)).length}</strong><p>High and critical open issues</p><button onClick={() => { setSeverityFilter('high'); setActiveTab('reports'); }}>View high priority <ChevronRight size={14}/></button></div>
              <div className="admin-overview-card"><div className="admin-card-top"><span>Unassigned / new</span><Clock3 size={17}/></div><strong>{stats.reported || 0}</strong><p>Reports awaiting first action</p><button onClick={() => { setStatusFilter('reported'); setActiveTab('reports'); }}>Review new reports <ChevronRight size={14}/></button></div>
              <div className="admin-overview-card"><div className="admin-card-top"><span>Resolution progress</span><TrendingUp size={17}/></div><strong>{stats.total ? Math.round((stats.resolved / stats.total) * 100) : 0}<small>%</small></strong><p>Share of all reports resolved</p><div className="admin-progress"><i style={{ width: `${stats.total ? (stats.resolved / stats.total) * 100 : 0}%` }}/></div></div>
            </div>
            <div className="admin-category-panel"><div className="admin-overview-head"><div><p className="eyebrow">Report distribution</p><h2>Issues by category</h2></div><span className="admin-muted">{reports.length} records</span></div><div className="admin-category-bars">{categoryCounts.map((item) => <button key={item.key} type="button" className="admin-category-bar" onClick={() => { setCategoryFilter(item.key); setActiveTab('reports'); }}><span>{item.label}</span><div><i style={{ width: `${reports.length ? item.count / reports.length * 100 : 0}%`, background: item.color }}/></div><b>{item.count}</b></button>)}</div></div>
            <div className="admin-recent-panel"><div className="admin-overview-head"><div><p className="eyebrow">Latest submissions</p><h2>Recently reported</h2></div><button className="admin-text-action" onClick={() => setActiveTab('reports')}>Open queue <ChevronRight size={15}/></button></div><div className="admin-recent-list">{[...reports].sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0,5).map((r) => <button className="admin-recent-row" key={r._id} onClick={() => { selectReport(r); setActiveTab('reports'); }}><span className="admin-recent-id">{r.referenceId}</span><span className="admin-recent-title"><strong>{r.title}</strong><small>{r.location?.locality || 'Bengaluru'} · {formatDate(r.createdAt)}</small></span><SeverityBadge severity={r.severity}/><ChevronRight size={15}/></button>)}</div></div>
          </section>}

          {activeTab === 'reports' && <section className="admin-reports-view">
            <div className="admin-overview-head"><div><p className="eyebrow">Case management</p><h2>Report queue <span className="admin-count-pill">{filteredReports.length}</span></h2><p>Search, filter and select an issue to inspect its evidence and take action.</p></div></div>
            <div className="admin-filter-toolbar">
              <label className="admin-search"><Search size={16}/><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search title, locality or reference ID"/>{query && <button onClick={() => setQuery('')} aria-label="Clear search"><X size={14}/></button>}</label>
              <label><span>Status</span><select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}><option value="">All statuses</option>{STATUS_OPTIONS.map(([v,l]) => <option key={v} value={v}>{l}</option>)}</select></label>
              <label><span>Severity</span><select value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value)}><option value="">All levels</option>{Object.entries(SEVERITIES).map(([v,l]) => <option key={v} value={v}>{l}</option>)}</select></label>
              <label><span>Category</span><select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}><option value="">All categories</option>{Object.entries(CATEGORIES).map(([v,item]) => <option key={v} value={v}>{item.label}</option>)}</select></label>
              <label><span>Sort by</span><select value={sortBy} onChange={(e) => setSortBy(e.target.value)}><option value="priority">Highest severity</option><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></label>
              {hasFilters && <button className="admin-reset-filter" onClick={resetFilters}><RotateCcw size={13}/> Reset</button>}
            </div>
            <div className={`admin-report-layout ${selectedReport ? 'has-selection' : ''}`}>
              <div className="admin-issue-queue">
                <div className="admin-queue-head"><span>{filteredReports.length} matching reports</span><span><SlidersHorizontal size={13}/> Select a report to review</span></div>
                {filteredReports.length ? filteredReports.map((r) => <IssuePreview key={r._id} report={r} selected={r._id === selectedId} onClick={() => selectReport(r)}/>) : <div className="admin-no-results"><Search size={22}/><strong>No matching reports</strong><span>Try changing or clearing your filters.</span><button onClick={resetFilters}>Clear filters</button></div>}
              </div>
              {selectedReport && <DetailPanel report={selectedReport} detail={detail} loading={detailLoading} onClose={() => setSelectedId('')} draftStatus={draftStatus} setDraftStatus={setDraftStatus} remarks={remarks} setRemarks={setRemarks} saving={saving} onSave={saveStatus} onToggleHidden={toggleHidden} onEscalate={escalate} onApprovePhoto={approvePhoto}/>}
            </div>
          </section>}

          {activeTab === 'map' && <section className="admin-map-view"><div className="admin-overview-head"><div><p className="eyebrow">Geospatial overview</p><h2>Where issues are happening</h2><p>Explore reported issues across Bengaluru. Marker colours indicate calculated severity.</p></div><span className="admin-map-count"><MapPin size={14}/>{reports.length} mapped reports</span></div><div className="admin-map-shell"><CityMap reports={reports} onSelect={(id) => { const r = reports.find((x) => (x.referenceId || x._id) === id); if (r) { selectReport(r); setActiveTab('reports'); } }} height="590px"/></div><div className="admin-map-legend"><span><i className="severity-low"/>Low</span><span><i className="severity-moderate"/>Moderate</span><span><i className="severity-high"/>High</span><span><i className="severity-critical"/>Critical</span><small>Click any marker to inspect the report.</small></div></section>}
        </>}
      </div>
    </div>
    <div className="admin-bottom-note page-wrap"><ShieldCheck size={15}/><span>Severity is calculated from six weighted factors. Use it as decision support alongside the report description, photos and location context.</span></div>
  </div>;
}
