// API-10: alert rules over app.usage_snapshot(). Pure functions: nothing here sends anything.
export const DEFAULT_THRESHOLDS = Object.freeze({
  dbLimitBytes: 500 * 1024 * 1024, // free tier (ADR-0001 section 4A) [recheck]
  dbAlertPercent: 70,
  backupMaxAgeHours: 26,           // daily backup plus two hours
  restoreDrillMaxAgeDays: 90,
  refusedPer24h: 100,
});

const HOUR = 3600 * 1000;
const isCount = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;

// Age in hours, or null when there is no usable time.
function ageHours(value, now) {
  if (value === null || value === undefined) return null;
  const t = Date.parse(value);
  // A time in the future (beyond clock drift) is not evidence of anything.
  if (Number.isNaN(t) || t - now > 5 * 60 * 1000) return null;
  return (now - t) / HOUR;
}

export function evaluateAlerts(snapshot, thresholds = {}, now = Date.now()) {
  const th = { ...DEFAULT_THRESHOLDS };
  for (const [k, v] of Object.entries(thresholds)) {
    if (v === undefined) continue;
    if (!(k in th) || !isCount(v)) throw new Error('invalid_threshold');
    th[k] = v;
  }
  const alerts = [];
  const add = (code, severity, message) => alerts.push({ code, severity, message });
  const s = snapshot && typeof snapshot === 'object' ? snapshot : {};

  // A snapshot with missing numbers must not read as "all is well".
  if (!isCount(s.db_bytes) || !s.refused_24h || typeof s.refused_24h !== 'object' || !Array.isArray(s.failed_jobs)) {
    add('snapshot_incomplete', 'high', 'The usage snapshot is missing values; checks could not all run.');
  }
  if (isCount(s.db_bytes)) {
    const pct = (s.db_bytes / th.dbLimitBytes) * 100;
    if (pct >= th.dbAlertPercent) {
      add('db_size', pct >= 90 ? 'high' : 'warning', `Database is at ${Math.floor(pct)}% of its size limit.`);
    }
  }
  for (const job of Array.isArray(s.failed_jobs) ? s.failed_jobs : []) {
    add(`job_failed:${job}`, 'high', `The latest ${job} run failed.`);
  }

  const backup = ageHours(s.last_backup_ok_at, now);
  if (backup === null) add('backup_missing', 'high', 'No successful backup is recorded.');
  else if (backup > th.backupMaxAgeHours) add('backup_stale', 'high', `Last successful backup was ${Math.floor(backup)} hours ago.`);

  const drill = ageHours(s.last_restore_drill_ok_at, now);
  if (drill === null) add('restore_drill_missing', 'warning', 'No successful restore drill is recorded.');
  else if (drill > th.restoreDrillMaxAgeDays * 24) add('restore_drill_stale', 'warning', `Last restore drill was ${Math.floor(drill / 24)} days ago.`);

  const refused = Object.values(s.refused_24h || {}).reduce((a, b) => a + (Number(b) || 0), 0);
  if (refused >= th.refusedPer24h) add('requests_refused', 'warning', `${refused} requests were refused by rate limits in 24 hours.`);
  return alerts;
}

// Plain text for an operator. This is the first "cost dashboard": there is no screen.
export function formatReport(snapshot, alerts) {
  const s = snapshot || {};
  const mb = isCount(s.db_bytes) ? (s.db_bytes / 1048576).toFixed(1) + ' MB' : 'unknown';
  const refused = Object.entries(s.refused_24h || {}).map(([k, v]) => `${k}=${v}`).join(', ') || 'none';
  return [
    `Usage at ${s.taken_at ?? 'unknown time'}`,
    `Database size: ${mb}`,
    `Events stored: ${s.events_total ?? 'unknown'} (last 24 h: ${s.events_24h ?? 'unknown'})`,
    `Refused requests (24 h): ${refused}`,
    `Last good backup: ${s.last_backup_ok_at ?? 'never'}`,
    alerts.length ? 'Alerts:' : 'Alerts: none',
    ...alerts.map((a) => `- [${a.severity}] ${a.message}`),
  ].join('\n');
}
