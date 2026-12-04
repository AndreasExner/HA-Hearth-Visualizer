import { ENTITY_ID } from './sensors.mjs';

/** Fixed server-generated metadata template. Read live State attributes rather
 * than the cached JSON fragment used by get_states/state_changed. now() keeps
 * the HA subscription updating each minute even if values never change. */
export function reportingTemplate(entityIds) {
  if (!entityIds.every(id => ENTITY_ID.test(id))) throw new Error('Ungültige Meldezeit-Quelle');
  return `{% set ns = namespace(reports=[]) %}
{% for id in ${JSON.stringify([...new Set(entityIds)])} %}
{% set s = states[id] %}{% if s is defined and s is not none %}
{% set ns.reports = ns.reports + [{'entityId':id,'state':s.state,'updatedAt':s.last_updated.isoformat(),'reportedAt':s.last_reported.isoformat()}] %}
{% endif %}{% endfor %}
{{ {'schemaVersion':1,'generatedAt':now().isoformat(),'reports':ns.reports}|tojson }}`;
}

export function parseReports(text, allowed) {
  // HA template tracking may return a parsed object, while other transports
  // return the rendered JSON string. Both are part of the read contract.
  let data; try { data = typeof text === 'string' ? JSON.parse(text) : text; } catch { return null; }
  if (!data || typeof data !== 'object' || data.schemaVersion !== 1 || !Array.isArray(data.reports) || data.reports.length > allowed.size) return null;
  const reports = new Map();
  for (const report of data.reports) {
    if (!allowed.has(report?.entityId) || typeof report.state !== 'string'
      || !Number.isFinite(Date.parse(report.updatedAt)) || !Number.isFinite(Date.parse(report.reportedAt))) continue;
    reports.set(report.entityId, report);
  }
  return reports;
}

export function confirmState(entity, reports, now = Date.now()) {
  const report = reports.get(entity.entity_id);
  const matched = !!report && report.state === entity.state
    && Date.parse(report.updatedAt) === Date.parse(entity.last_updated);
  return {
    ...entity,
    verified_at: new Date(now).toISOString(),
    reported_time_cached: !matched,
    ...(matched ? { last_reported: report.reportedAt } : {}),
  };
}