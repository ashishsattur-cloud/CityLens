// The original five factors retain their relative proportions (85% total).
// Community confirmation contributes up to 15%, with diminishing returns.
const BASE_WEIGHTS = { impact: 25.5, peopleAffected: 17, nearbyReports: 12.75, duration: 12.75, criticalLocation: 17 };
const COMMUNITY_WEIGHT = 15;
function confirmationBand(count = 0) {
  if (count <= 0) return 0;
  if (count === 1) return 1;
  if (count <= 4) return 2;
  if (count <= 9) return 3;
  if (count <= 24) return 4;
  return 5;
}
const impactValues = { low: 1, moderate: 2, high: 4, critical: 5 };
const locationValues = { none: 0, residential: 1, market: 2, school: 4, transit: 4, hospital: 5, emergency: 5 };

function peopleBand(n = 1) {
  if (n <= 10) return 1;
  if (n <= 50) return 2;
  if (n <= 200) return 3;
  if (n <= 1000) return 4;
  return 5;
}
function nearbyBand(n = 0) {
  if (n === 0) return 1;
  if (n <= 2) return 2;
  if (n <= 5) return 3;
  if (n <= 10) return 4;
  return 5;
}
function durationBand(days = 0) {
  if (days <= 1) return 1;
  if (days <= 3) return 2;
  if (days <= 7) return 3;
  if (days <= 14) return 4;
  return 5;
}

export function calculateSeverity(report, nearbyCount = 0, now = new Date()) {
  const ageDays = Math.max(0, Math.floor((now - new Date(report.createdAt || now)) / 86400000));
  const confirmedCount = Math.max(Number(report.supporters || 0), Array.isArray(report.confirmedBy) ? report.confirmedBy.length : 0);
  const factors = {
    impact: impactValues[report.impactLevel] ?? 2,
    peopleAffected: peopleBand(Number(report.peopleAffected || 1)),
    nearbyReports: nearbyBand(nearbyCount),
    duration: ['resolved', 'rejected'].includes(report.status) ? 1 : durationBand(ageDays),
    criticalLocation: locationValues[report.criticalLocation] ?? 0,
    communityConfirmations: confirmationBand(confirmedCount)
  };
  const explanation = [
    { factor: 'Reported danger / impact', contribution: factors.impact * BASE_WEIGHTS.impact / 5, detail: `${report.impactLevel || 'moderate'} impact selected by the reporter (${BASE_WEIGHTS.impact}% weight).` },
    { factor: 'People affected', contribution: factors.peopleAffected * BASE_WEIGHTS.peopleAffected / 5, detail: `Estimated ${Number(report.peopleAffected || 1).toLocaleString('en-IN')} people affected (${BASE_WEIGHTS.peopleAffected}% weight).` },
    { factor: 'Nearby reports', contribution: factors.nearbyReports * BASE_WEIGHTS.nearbyReports / 5, detail: `${nearbyCount} other report(s) within 500 metres in the last 30 days (${BASE_WEIGHTS.nearbyReports}% weight).` },
    { factor: 'Time unresolved', contribution: factors.duration * BASE_WEIGHTS.duration / 5, detail: ['resolved', 'rejected'].includes(report.status) ? 'Closed report; duration factor is reduced.' : `Open for ${ageDays} day(s) (${BASE_WEIGHTS.duration}% weight).` },
    { factor: 'Critical location', contribution: factors.criticalLocation * BASE_WEIGHTS.criticalLocation / 5, detail: `${report.criticalLocation || 'none'} location context (${BASE_WEIGHTS.criticalLocation}% weight).` },
    { factor: 'Community confirmations', contribution: factors.communityConfirmations * COMMUNITY_WEIGHT / 5, detail: `${confirmedCount} unique community confirmation(s). This factor contributes up to ${COMMUNITY_WEIGHT}% with diminishing returns.` }
  ];
  const score = Math.round(explanation.reduce((sum, item) => sum + item.contribution, 0));
  const level = score >= 75 ? 'critical' : score >= 50 ? 'high' : score >= 25 ? 'moderate' : 'low';
  return { score, level, factors, nearbyReportsCount: nearbyCount, explanation, calculatedAt: now };
}

export async function scoreReport(report, ReportModel) {
  const coords = report.location?.coordinates;
  let nearbyCount = 0;
  if (Array.isArray(coords) && coords.length === 2 && coords.every(Number.isFinite)) {
    nearbyCount = await ReportModel.countDocuments({
      _id: { $ne: report._id },
      hidden: { $ne: true },
      createdAt: { $gte: new Date(Date.now() - 30 * 86400000) },
      location: { $geoWithin: { $centerSphere: [coords, 500 / 6378100] } }
    });
  }
  report.severity = calculateSeverity(report, nearbyCount);
  return report.severity;
}
