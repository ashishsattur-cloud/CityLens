import Report from '../models/Report.js';
import Comment from '../models/Comment.js';
import StatusHistory from '../models/StatusHistory.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { nextReferenceId, isValidObjectId } from '../utils/referenceId.js';
import { normalizeUploadedFiles, deletePhotos } from '../config/uploads.js';
import { checkPhotos } from '../services/photoCheck.js';
import { sendAuthorityAlert } from '../services/mailer.js';
import { calculateSeverity, scoreReport } from '../services/severity.js';

async function recalculatePriority(reportId) {
  // Compare the supporter count on write so a slower concurrent request cannot
  // overwrite a newer community score with an older snapshot.
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const current = await Report.findById(reportId);
    if (!current) return null;
    await scoreReport(current, Report);
    const result = await Report.updateOne(
      { _id: current._id, supporters: current.supporters },
      { $set: { severity: current.severity } },
      { timestamps: false }
    );
    if (result.matchedCount === 1) return Report.findById(reportId);
  }
  throw Object.assign(new Error('Priority score is being updated. Please retry.'), { status: 409 });
}

async function refreshOpenReportScores() {
  const openReports = await Report.find({ status: { $nin: ['resolved', 'rejected'] } });
  for (const report of openReports) {
    const severity = calculateSeverity(report, report.severity?.nearbyReportsCount || 0);
    await Report.updateOne({ _id: report._id }, { $set: { severity } }, { timestamps: false });
  }
}

const isAdmin = (req) => req.user?.role === 'admin';
// Claims the report before sending, so two requests cannot send two emails.
async function claimAndSend(reportId, extraFilter, updatedBy, remarks) {
  const report = await Report.findOneAndUpdate(
    { _id: reportId, escalatedAt: null, hidden: { $ne: true }, status: { $nin: ['resolved', 'rejected'] }, ...extraFilter },
    { $set: { escalatedAt: new Date() } },
    { new: true, timestamps: false }
  );
  if (!report) return null;
  report.severity = calculateSeverity(report, report.severity?.nearbyReportsCount || 0);
  try {
    await sendAuthorityAlert(report);
  } catch (error) {
    await Report.updateOne({ _id: report._id }, { $set: { escalatedAt: null } }, { timestamps: false });
    throw error;
  }
  await StatusHistory.create({ report: report._id, previousStatus: report.status, newStatus: report.status, updatedBy, remarks });
  return report;
}

// Runs in the background: a mail problem must not fail a submission or confirmation.
export async function autoEscalate(report) {
  if (process.env.AUTO_ESCALATE !== 'true') return;
  if (Number(report.severity?.score || 0) < 75 && Number(report.supporters || 0) < 10) return;
  try {
    await claimAndSend(report._id, { 'photoCheck.verdict': { $in: ['match', 'approved'] } }, null, 'Alert sent automatically to the concerned authority.');
  } catch (error) {
    console.error(`Automatic alert failed for ${report.referenceId}:`, error.message);
  }
}

const populate = (query) => query.populate('reportedBy', 'name');
const parsePoint = (body) => {
  const lat = Number(body.latitude);
  const lng = Number(body.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) throw Object.assign(new Error('A valid map location is required.'), { status: 400 });
  return { type: 'Point', coordinates: [lng, lat], address: String(body.address || '').trim(), locality: String(body.locality || 'Bengaluru').trim(), ward: 'Pending assignment' };
};

export const listReports = asyncHandler(async (req, res) => {
  const { q, category, status, severity, page = 1, limit = 100 } = req.query;
  if (severity) await refreshOpenReportScores();
  const filter = isAdmin(req) ? {} : { hidden: { $ne: true } };
  if (category) filter.category = category;
  if (status) filter.status = status;
  if (severity) filter['severity.level'] = severity;
  if (q) filter.$or = [ { title: new RegExp(escapeRegex(q), 'i') }, { description: new RegExp(escapeRegex(q), 'i') }, { 'location.address': new RegExp(escapeRegex(q), 'i') }, { 'location.locality': new RegExp(escapeRegex(q), 'i') }, { referenceId: new RegExp(escapeRegex(q), 'i') } ];
  const pageNum = Math.max(1, Number(page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(limit) || 100));
  const [reports, total] = await Promise.all([
    populate(Report.find(filter).sort({ createdAt: -1 }).skip((pageNum - 1) * pageSize).limit(pageSize)),
    Report.countDocuments(filter)
  ]);
  reports.forEach((report) => { report.severity = calculateSeverity(report, report.severity?.nearbyReportsCount || 0); });
  res.json({ reports, pagination: { page: pageNum, limit: pageSize, total, pages: Math.ceil(total / pageSize) } });
});
function escapeRegex(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

export const getReport = asyncHandler(async (req, res) => {
  const report = await populate(Report.findOne({ $or: [{ _id: isValidObjectId(req.params.id) ? req.params.id : null }, { referenceId: req.params.id }] }));
  const isOwner = Boolean(req.user && report?.reportedBy && String(report.reportedBy._id) === String(req.user._id));
  if (!report || (report.hidden && !isAdmin(req) && !isOwner)) return res.status(404).json({ message: 'Issue not found.' });
  report.severity = calculateSeverity(report, report.severity?.nearbyReportsCount || 0);
  const confirmedByMe = Boolean(req.user?._id && report.confirmedBy?.some((id) => String(id) === String(req.user._id)));
  const [comments, history] = await Promise.all([
    Comment.find({ report: report._id }).sort({ createdAt: 1 }).populate('user', 'name'),
    StatusHistory.find({ report: report._id }).sort({ createdAt: 1 }).populate('updatedBy', 'name')
  ]);
  res.json({ report, comments, history, community: { confirmedByMe, confirmations: Number(report.supporters || report.confirmedBy?.length || 0), lastConfirmedAt: report.lastConfirmedAt || null } });
});

export const createReport = asyncHandler(async (req, res) => {
  const { title, description, category, impactLevel, peopleAffected, criticalLocation } = req.body;
  if (!title?.trim() || title.trim().length < 6) return res.status(400).json({ message: 'Title must be at least 6 characters.' });
  if (!description?.trim() || description.trim().length < 20) return res.status(400).json({ message: 'Description must be at least 20 characters.' });
  if (!['footpath', 'blocked', 'crossing', 'pothole', 'accessibility'].includes(category)) return res.status(400).json({ message: 'Choose a valid issue category.' });
  const location = parsePoint(req.body);
  if (!location.address) return res.status(400).json({ message: 'Street or landmark is required.' });
  // Must run before the upload step, which removes the local copies.
  const photoCheck = await checkPhotos(req.files || [], category);
  const photos = await normalizeUploadedFiles(req.files || []);
  if (!photos.length) return res.status(400).json({ message: 'Upload at least one issue photo.' });
  const report = await Report.create({
    referenceId: await nextReferenceId(Report), title: title.trim(), description: description.trim(), category,
    location, photos, photoCheck, reportedBy: req.user?._id || null, reporterName: req.user?.name || String(req.body.reporterName || 'Community member').trim(),
    impactLevel: ['low', 'moderate', 'high', 'critical'].includes(impactLevel) ? impactLevel : 'moderate',
    peopleAffected: Math.max(1, Math.min(1000000, Number(peopleAffected) || 10)),
    criticalLocation: ['none', 'residential', 'market', 'school', 'transit', 'hospital', 'emergency'].includes(criticalLocation) ? criticalLocation : 'none'
  });
  await scoreReport(report, Report);
  await report.save();
  await StatusHistory.create({ report: report._id, previousStatus: 'new', newStatus: 'reported', updatedBy: req.user?._id || null, remarks: 'Issue submitted.' });
  autoEscalate(report);
  res.status(201).json({ report });
});

export const myReports = asyncHandler(async (req, res) => {
  const reports = await Report.find({ reportedBy: req.user._id }).sort({ createdAt: -1 });
  res.json({ reports });
});

export const updateReport = asyncHandler(async (req, res) => {
  const report = await Report.findById(req.params.id);
  if (!report) return res.status(404).json({ message: 'Issue not found.' });
  if (req.user.role !== 'admin' && String(report.reportedBy) !== String(req.user._id)) return res.status(403).json({ message: 'You can only edit your own reports.' });
  const allowed = ['title', 'description'];
  for (const key of allowed) if (typeof req.body[key] === 'string') report[key] = req.body[key].trim();
  await report.save();
  res.json({ report });
});

export const deleteReport = asyncHandler(async (req, res) => {
  const report = await Report.findById(req.params.id);
  if (!report) return res.status(404).json({ message: 'Issue not found.' });
  if (req.user.role !== 'admin' && String(report.reportedBy) !== String(req.user._id)) return res.status(403).json({ message: 'You can only delete your own reports.' });
  await Promise.all([report.deleteOne(), Comment.deleteMany({ report: report._id }), StatusHistory.deleteMany({ report: report._id })]);
  await deletePhotos(report.photos);
  res.json({ message: 'Report deleted.' });
});

export const addComment = asyncHandler(async (req, res) => {
  const report = await Report.findById(req.params.id);
  if (!report) return res.status(404).json({ message: 'Issue not found.' });
  if (report.hidden && !isAdmin(req)) return res.status(404).json({ message: 'Issue not found.' });
  const message = String(req.body.message || '').trim();
  if (message.length < 2) return res.status(400).json({ message: 'Comment is too short.' });
  const comment = await Comment.create({ report: report._id, user: req.user?._id || null, authorName: req.user?.name || 'Community member', message });
  res.status(201).json({ comment });
});


export const confirmReport = asyncHandler(async (req, res) => {
  const report = await Report.findById(req.params.id);
  if (!report) return res.status(404).json({ message: 'Issue not found.' });
  if (report.hidden) return res.status(404).json({ message: 'Issue not found.' });
  if (['resolved', 'rejected'].includes(report.status)) return res.status(400).json({ message: 'Closed issues cannot receive new confirmations.' });
  const alreadyConfirmed = report.confirmedBy?.some((id) => String(id) === String(req.user._id));
  if (alreadyConfirmed) return res.status(409).json({ message: 'You have already confirmed this issue.' });
  const updated = await Report.findOneAndUpdate(
    { _id: report._id, confirmedBy: { $ne: req.user._id } },
    { $addToSet: { confirmedBy: req.user._id }, $inc: { supporters: 1 }, $set: { lastConfirmedAt: new Date() } },
    { new: true }
  );
  if (!updated) return res.status(409).json({ message: 'You have already confirmed this issue.' });
  const current = await recalculatePriority(updated._id);
  autoEscalate(current);
  res.json({ confirmations: current.supporters, confirmedByMe: true, lastConfirmedAt: current.lastConfirmedAt, severity: current.severity });
});

export const withdrawConfirmation = asyncHandler(async (req, res) => {
  const updated = await Report.findOneAndUpdate(
    { _id: req.params.id, confirmedBy: req.user._id, supporters: { $gt: 0 } },
    { $pull: { confirmedBy: req.user._id }, $inc: { supporters: -1 } },
    { new: true }
  );
  if (!updated) {
    const exists = await Report.exists({ _id: req.params.id });
    return res.status(exists ? 409 : 404).json({ message: exists ? 'You have not confirmed this issue.' : 'Issue not found.' });
  }
  const current = await recalculatePriority(updated._id);
  res.json({ confirmations: current.supporters, confirmedByMe: false, lastConfirmedAt: current.lastConfirmedAt, severity: current.severity });
});

export const updateStatus = asyncHandler(async (req, res) => {
  const { status, remarks = '' } = req.body;
  if (!['reported', 'in_progress', 'resolved', 'rejected'].includes(status)) return res.status(400).json({ message: 'Invalid status.' });
  const report = await Report.findById(req.params.id);
  if (!report) return res.status(404).json({ message: 'Issue not found.' });
  const previousStatus = report.status;
  report.status = status;
  report.resolvedAt = status === 'resolved' ? new Date() : null;
  await scoreReport(report, Report);
  await report.save();
  await StatusHistory.create({ report: report._id, previousStatus, newStatus: status, updatedBy: req.user._id, remarks: String(remarks).slice(0, 500) });
  res.json({ report });
});

export const dashboardStats = asyncHandler(async (_req, res) => {
  await refreshOpenReportScores();
  const [total, grouped, recent] = await Promise.all([
    Report.countDocuments(),
    Report.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    Report.find().sort({ createdAt: -1 }).limit(5).select('referenceId title status severity category location createdAt')
  ]);
  const statusCounts = Object.fromEntries(grouped.map((g) => [g._id, g.count]));
  const highSeverity = await Report.countDocuments({ 'severity.score': { $gte: 50 }, status: { $nin: ['resolved', 'rejected'] } });
  res.json({ stats: { total, reported: statusCounts.reported || 0, inProgress: statusCounts.in_progress || 0, resolved: statusCounts.resolved || 0, highSeverity }, recent });
});

export const publicStats = asyncHandler(async (_req, res) => {
  await refreshOpenReportScores();
  const [total, grouped] = await Promise.all([
    Report.countDocuments({ hidden: { $ne: true } }),
    Report.aggregate([{ $match: { hidden: { $ne: true } } }, { $group: { _id: '$status', count: { $sum: 1 } } }])
  ]);
  const statusCounts = Object.fromEntries(grouped.map((g) => [g._id, g.count]));
  const highSeverity = await Report.countDocuments({ 'severity.score': { $gte: 50 }, status: { $nin: ['resolved', 'rejected'] }, hidden: { $ne: true } });
  const localities = await Report.distinct('location.locality', { hidden: { $ne: true } });
  res.json({ stats: { total, reported: statusCounts.reported || 0, inProgress: statusCounts.in_progress || 0, resolved: statusCounts.resolved || 0, highSeverity, localities: localities.length } });
});

export const setVisibility = asyncHandler(async (req, res) => {
  const { hidden } = req.body;
  if (typeof hidden !== 'boolean') return res.status(400).json({ message: 'hidden must be true or false.' });
  const report = await Report.findByIdAndUpdate(req.params.id, { $set: { hidden } }, { new: true, timestamps: false });
  if (!report) return res.status(404).json({ message: 'Issue not found.' });
  res.json({ report });
});

export const escalateReport = asyncHandler(async (req, res) => {
  const report = await claimAndSend(req.params.id, {}, req.user._id, 'Alert sent to the concerned authority.');
  if (!report) return res.status(409).json({ message: 'This report was already sent, or is hidden or closed.' });
  res.json({ report });
});

// An admin looked at a doubtful photo and found it acceptable.
export const approvePhoto = asyncHandler(async (req, res) => {
  const report = await Report.findOneAndUpdate(
    { _id: req.params.id, 'photoCheck.verdict': 'doubtful' },
    { $set: { 'photoCheck.verdict': 'approved' } },
    { new: true, timestamps: false }
  );
  if (!report) return res.status(409).json({ message: 'This report has no doubtful photo to approve.' });
  res.json({ report });
});
