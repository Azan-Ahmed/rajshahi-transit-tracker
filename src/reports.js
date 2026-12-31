'use strict';
/**
 * Crowdsourced delay reports: trust points, staleness decay, outlier rejection
 * and fusion with the simulated/scheduled delay.
 *
 * Outlier rejection (documented, implemented below):
 *   With >= 3 reports for a trip we compute the median reported delay and the
 *   MAD (median absolute deviation). A report is rejected when it deviates
 *   from the median by more than max(10 min, 3 * 1.4826 * MAD). The 10-minute
 *   floor stops a tight cluster (MAD ~ 0) from rejecting honest small
 *   disagreements; the MAD term widens the gate when reports genuinely spread.
 *   With < 3 reports there is no consensus to reject against, so all are kept
 *   but the fusion weight of a lone report is capped (see fuseDelay).
 *
 * Staleness: weight halves every HALF_LIFE_MIN minutes: w = 0.5^(age/20).
 * Trust: each reporter starts at 0 points; an accepted report that lands
 * within 5 min of the final consensus earns +2, an accepted-but-off one +1,
 * a rejected outlier -3 (floor -10). Trust scales weight between 0.5x and 2x.
 * Rate limit: max 5 reports per reporter per 10 minutes.
 */
const HALF_LIFE_MIN = 20;
const RATE_LIMIT = { max: 5, windowMs: 10 * 60 * 1000 };

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

function stalenessWeight(ageMin) {
  if (!Number.isFinite(ageMin) || ageMin <= 0) return 1;
  return Math.pow(0.5, ageMin / HALF_LIFE_MIN);
}

function trustMultiplier(points) {
  const p = Math.max(-10, Math.min(50, Number(points) || 0));
  return p >= 0 ? 1 + Math.min(1, p / 25) : 1 + p / 20; // 0.5x .. 2x
}

/** Split reports into {accepted, rejected:[{report,reason}]} by median/MAD gate. */
function rejectOutliers(reports) {
  if (reports.length < 3) return { accepted: [...reports], rejected: [], medianMin: median(reports.map((r) => r.delayMin)), thresholdMin: null };
  const delays = reports.map((r) => r.delayMin);
  const med = median(delays);
  const mad = median(delays.map((d) => Math.abs(d - med)));
  const threshold = Math.max(10, 3 * 1.4826 * mad);
  const accepted = [], rejected = [];
  for (const r of reports) {
    if (Math.abs(r.delayMin - med) > threshold) rejected.push({ report: r, reason: `deviates ${Math.abs(r.delayMin - med).toFixed(1)} min from median ${med} (gate ${threshold.toFixed(1)})` });
    else accepted.push(r);
  }
  return { accepted, rejected, medianMin: med, madMin: mad, thresholdMin: threshold };
}

/**
 * Fuse simulated delay with accepted reports.
 * reportWeight share grows with total effective weight but is capped so a
 * single fresh report moves the estimate at most ~45% of the way.
 */
function fuseDelay(simDelayMin, accepted, nowMs, trustOf = () => 0) {
  if (!accepted.length) return { delayMin: simDelayMin, source: 'simulation', reportCount: 0, effectiveWeight: 0 };
  let wSum = 0, wdSum = 0;
  for (const r of accepted) {
    const ageMin = Math.max(0, (nowMs - r.atMs) / 60000);
    const w = stalenessWeight(ageMin) * trustMultiplier(trustOf(r.reporterId));
    wSum += w; wdSum += w * r.delayMin;
  }
  const reportDelay = wdSum / wSum;
  const share = Math.min(0.85, 0.45 + 0.15 * (wSum - 1 > 0 ? Math.min(2.67, wSum - 1) : 0));
  const delayMin = simDelayMin * (1 - share) + reportDelay * share;
  return { delayMin: Math.round(delayMin * 10) / 10, source: 'simulation+reports', reportCount: accepted.length, effectiveWeight: Math.round(wSum * 1000) / 1000, reportDelayMin: Math.round(reportDelay * 10) / 10, reportShare: Math.round(share * 100) / 100 };
}

class ReportStore {
  constructor() {
    this.reports = [];           // all reports, insertion order
    this.trust = new Map();      // reporterId -> {points, accepted, rejected}
    this.seq = 0;
  }

  trustOf(reporterId) {
    const t = this.trust.get(reporterId);
    return t ? t.points : 0;
  }

  reporterStats(reporterId) {
    return this.trust.get(reporterId) || { points: 0, accepted: 0, rejected: 0 };
  }

  /** Throws {status, message} on validation / rate-limit failure. */
  add(input, nowMs) {
    const { tripId, reporterId, delayMin, type = 'delay', stationId = null, lat = null, lng = null } = input || {};
    if (!tripId || typeof tripId !== 'string') throw Object.assign(new Error('tripId is required'), { status: 400 });
    if (!reporterId || typeof reporterId !== 'string' || reporterId.length > 80) throw Object.assign(new Error('reporterId is required (max 80 chars)'), { status: 400 });
    if (!Number.isFinite(delayMin) || delayMin < -5 || delayMin > 180) throw Object.assign(new Error('delayMin must be a number between -5 and 180'), { status: 400 });
    if (!['delay', 'checkin'].includes(type)) throw Object.assign(new Error("type must be 'delay' or 'checkin'"), { status: 400 });
    if ((lat === null) !== (lng === null)) throw Object.assign(new Error('lat and lng must be given together'), { status: 400 });
    if (lat !== null && (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180)) {
      throw Object.assign(new Error('lat/lng out of range'), { status: 400 });
    }
    const recent = this.reports.filter((r) => r.reporterId === reporterId && nowMs - r.atMs < RATE_LIMIT.windowMs);
    if (recent.length >= RATE_LIMIT.max) throw Object.assign(new Error(`rate limit: max ${RATE_LIMIT.max} reports per 10 minutes`), { status: 429 });

    const report = { id: `r${++this.seq}`, tripId, reporterId, delayMin, type, stationId, lat, lng, atMs: nowMs };
    this.reports.push(report);

    // Re-evaluate consensus for this trip and update trust for the new report.
    const { accepted, rejected } = rejectOutliers(this.forTrip(tripId));
    const stats = { ...this.reporterStats(reporterId) };
    const wasRejected = rejected.some((x) => x.report.id === report.id);
    if (wasRejected) {
      stats.points = Math.max(-10, stats.points - 3); stats.rejected++;
    } else {
      const consensus = median(accepted.map((r) => r.delayMin));
      stats.points += Math.abs(delayMin - consensus) <= 5 ? 2 : 1;
      stats.accepted++;
    }
    this.trust.set(reporterId, stats);
    return { report, accepted: !wasRejected, trust: stats };
  }

  forTrip(tripId) { return this.reports.filter((r) => r.tripId === tripId); }

  /** Full fused estimate for a trip. */
  estimate(tripId, simDelayMin, nowMs) {
    const all = this.forTrip(tripId);
    const { accepted, rejected, medianMin, thresholdMin } = rejectOutliers(all);
    const fused = fuseDelay(simDelayMin, accepted, nowMs, (id) => this.trustOf(id));
    return { ...fused, rejectedCount: rejected.length, medianReportMin: medianMin, outlierGateMin: thresholdMin };
  }
}

module.exports = { median, stalenessWeight, trustMultiplier, rejectOutliers, fuseDelay, ReportStore, HALF_LIFE_MIN, RATE_LIMIT };
