const Asset = require('../models/Asset');
const Assignment = require('../models/Assignment');
const Maintenance = require('../models/Maintenance');
const AuditLog = require('../models/AuditLog');
const ApprovalRequest = require('../models/ApprovalRequest');
const Vendor = require('../models/Vendor');
const License = require('../models/License');
const Endpoint = require('../models/Endpoint');
const Ticket = require('../models/Ticket');
const ServiceWorkflowRecord = require('../models/ServiceWorkflowRecord');
const asyncHandler = require('../utils/asyncHandler');
const Institution = require('../models/Institution');
const { ForbiddenError, ValidationError } = require('../utils/errors');
const { scopeInstitution } = require('../utils/institutionScope');

async function getDisabledModules(req) {
  const scope = scopeInstitution(req, {});
  const institutionId = scope.institution;
  if (!institutionId) return new Set();
  const active = req.user?.institution;
  const activeId = active?._id?.toString?.() || active?.toString?.();
  if (activeId === String(institutionId) && Array.isArray(active?.disabledModules)) {
    return new Set(active.disabledModules);
  }
  const institution = await Institution.findById(institutionId).select('disabledModules').lean();
  return new Set(institution?.disabledModules || []);
}

const REPORT_MODULE = {
  assets: 'assets',
  assignments: 'assignments',
  maintenance: 'maintenance',
  tickets: 'tickets',
  approvals: 'approvals',
  vendors: 'vendors',
  licenses: 'inventory',
  endpoints: 'endpoint-inventory',
  vulnerabilities: 'endpoint-inventory',
  tasks: 'tasks',
  problems: 'problems',
  changes: 'changes',
  releases: 'releases',
  'knowledge-base': 'knowledge-base',
  deployments: 'deployment-tracking',
  logs: 'audit-log',
};

const WORKFLOW_REPORT_TYPES = {
  tasks: 'tasks',
  problems: 'problems',
  changes: 'changes',
  releases: 'releases',
  'knowledge-base': 'knowledge-base',
  deployments: 'deployment-tracking',
};
const REPORT_TYPES = ['assets', 'assignments', 'maintenance', 'logs', 'approvals', 'vendors', 'licenses', 'endpoints', 'tickets', 'vulnerabilities', ...Object.keys(WORKFLOW_REPORT_TYPES)];

const WORKFLOW_REPORT_FIELDS = 'workflowType title description status priority category requestedBy assignee dueAt impact risk rootCause resolution windowStart windowEnd version environment body createdAt updatedAt';

const csvEscape = (value) => {
  const raw = value && typeof value === 'object' ? JSON.stringify(value) : String(value ?? '');
  const normalized = /^[\s\u0000-\u001f\uFEFF]*[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${normalized.replace(/"/g, '""')}"`;
};

exports.overview = asyncHandler(async (req, res) => {
  const disabled = await getDisabledModules(req);
  const scope = scopeInstitution(req, {});
  const query = (key, load) => disabled.has(key) ? Promise.resolve([]) : load();
  const workflowQuery = (workflowType) => ServiceWorkflowRecord.find({ ...scope, workflowType })
    .select(WORKFLOW_REPORT_FIELDS)
    .populate('requestedBy', 'name')
    .populate('assignee', 'name')
    .limit(5000)
    .lean();
  const [assets, assignments, maintenance, logs, approvals, vendors, licenses, endpoints, tickets, tasks, problems, changes, releases, knowledgeBase, deployments] = await Promise.all([
    query('assets', () => Asset.find(scope).select('assetTag name category brand model serialNumber status purchaseDate purchaseCost vendor warrantyExpiry location createdAt').limit(5000).lean()),
    query('assignments', () => Assignment.find(scope).populate('asset', 'assetTag name').limit(5000).lean()),
    query('maintenance', () => Maintenance.find(scope).populate('asset', 'assetTag name').limit(5000).lean()),
    query('audit-log', () => AuditLog.find(scope).sort({ createdAt: -1 }).limit(5000).lean()),
    query('approvals', () => ApprovalRequest.find(scope).select('requestType title category amount status requestedBy reviewedBy createdAt reviewedAt').populate('requestedBy', 'name').populate('reviewedBy', 'name').limit(5000).lean()),
    query('vendors', () => Vendor.find(scope).select('name contactName email phone status createdAt').limit(5000).lean()),
    query('inventory', () => License.find(scope).select('name vendor vendorId category licenseType seats seatAssignments purchaseDate expirationDate cost currency').limit(5000).lean()),
    query('endpoint-inventory', () => Endpoint.find(scope).select('hostname serialNumber manufacturer model operatingSystem osVersion lastSeenAt patchLevel patchStatus software vulnerabilities createdAt').limit(5000).lean()),
    query('tickets', () => Ticket.find(scope).select('number title category priority status requester assignee responseDueAt resolutionDueAt firstResponseAt resolvedAt createdAt').populate('requester', 'name').populate('assignee', 'name').limit(5000).lean()),
    query('tasks', () => workflowQuery('tasks')),
    query('problems', () => workflowQuery('problems')),
    query('changes', () => workflowQuery('changes')),
    query('releases', () => workflowQuery('releases')),
    query('knowledge-base', () => workflowQuery('knowledge-base')),
    query('deployment-tracking', () => workflowQuery('deployment-tracking')),
  ]);
  const now = new Date();
  const ticketRows = tickets.map((ticket) => ({
    ...ticket,
    responseSla: !ticket.responseDueAt ? 'not_configured' : ticket.firstResponseAt ? (ticket.firstResponseAt <= ticket.responseDueAt ? 'met' : 'breached') : (now <= ticket.responseDueAt ? 'on_time' : 'breached'),
    resolutionSla: !ticket.resolutionDueAt ? 'not_configured' : ticket.resolvedAt ? (ticket.resolvedAt <= ticket.resolutionDueAt ? 'met' : 'breached') : (now <= ticket.resolutionDueAt ? 'on_time' : 'breached'),
  }));
  const vulnerabilityRows = endpoints.flatMap((endpoint) => (endpoint.vulnerabilities || []).map((finding) => ({
    hostname: endpoint.hostname,
    serialNumber: endpoint.serialNumber,
    operatingSystem: endpoint.operatingSystem,
    patchStatus: endpoint.patchStatus,
    ...finding,
  })));
  res.json({
    generatedAt: new Date().toISOString(),
    totals: {
      assets: assets.length,
      assignments: assignments.length,
      maintenance: maintenance.length,
      logs: logs.length,
      approvals: approvals.length,
      vendors: vendors.length,
      licenses: licenses.length,
      endpoints: endpoints.length,
      tickets: ticketRows.length,
      slaBreached: ticketRows.filter((ticket) => ticket.responseSla === 'breached' || ticket.resolutionSla === 'breached').length,
      vulnerabilities: vulnerabilityRows.filter((finding) => finding.status !== 'remediated').length,
      tasks: tasks.length,
      problems: problems.length,
      changes: changes.length,
      releases: releases.length,
      'knowledge-base': knowledgeBase.length,
      deployments: deployments.length,
    },
    assets,
    assignments,
    maintenance,
    logs,
    approvals,
    vendors,
    licenses,
    endpoints,
    tickets: ticketRows,
    vulnerabilityFindings: vulnerabilityRows,
    tasks,
    problems,
    changes,
    releases,
    knowledgeBase,
    deployments,
  });
});

exports.download = asyncHandler(async (req, res) => {
  const type = req.query.type || 'assets';
  if (!REPORT_TYPES.includes(type)) throw new ValidationError('Unsupported report type');
  const data = await exports._getRows(type, req);
  const headers = data.length ? Object.keys(data[0]) : ['message'];
  const rows = data.length ? data : [{ message: 'No records found' }];
  const csv = [headers.map(csvEscape).join(','), ...rows.map((row) => headers.map((key) => csvEscape(row[key])).join(','))].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="assetrak-${type}-report-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(csv);
});

exports._getRows = async (type, req) => {
  if (!REPORT_TYPES.includes(type)) throw new ValidationError('Unsupported report type');
  const disabled = await getDisabledModules(req);
  if (disabled.has(REPORT_MODULE[type])) throw new ForbiddenError('This report is disabled for this institution');
  const institutionScope = scopeInstitution(req, {});
  if (type === 'assets') return Asset.find(institutionScope).select('assetTag name category brand model serialNumber status purchaseDate purchaseCost vendor warrantyExpiry location createdAt').lean();
  if (type === 'assignments') return Assignment.find(institutionScope).populate('asset', 'assetTag name').lean();
  if (type === 'maintenance') return Maintenance.find(institutionScope).populate('asset', 'assetTag name').lean();
  if (type === 'approvals') return ApprovalRequest.find(institutionScope).select('requestType title category amount status requestedBy reviewedBy createdAt reviewedAt').populate('requestedBy', 'name').populate('reviewedBy', 'name').lean();
  if (type === 'vendors') return Vendor.find(institutionScope).select('name contactName email phone status createdAt').lean();
  if (type === 'licenses') return License.find(institutionScope).select('name vendor vendorId category licenseType seats seatAssignments purchaseDate expirationDate cost currency').lean();
  if (type === 'endpoints') return Endpoint.find(institutionScope).select('hostname serialNumber manufacturer model operatingSystem osVersion lastSeenAt patchLevel patchStatus software vulnerabilities createdAt').lean();
  if (type === 'vulnerabilities') {
    const endpoints = await Endpoint.find(institutionScope).select('hostname serialNumber operatingSystem patchStatus vulnerabilities').limit(5000).lean();
    return endpoints.flatMap((endpoint) => (endpoint.vulnerabilities || []).map((finding) => ({
      hostname: endpoint.hostname,
      serialNumber: endpoint.serialNumber,
      operatingSystem: endpoint.operatingSystem,
      patchStatus: endpoint.patchStatus,
      ...finding,
    })));
  }
  if (type === 'tickets') {
    const tickets = await Ticket.find(institutionScope).select('number title category priority status requester assignee responseDueAt resolutionDueAt firstResponseAt resolvedAt createdAt').populate('requester', 'name').populate('assignee', 'name').limit(5000).lean();
    const now = new Date();
    return tickets.map((ticket) => ({
      ...ticket,
      responseSla: !ticket.responseDueAt ? 'not_configured' : ticket.firstResponseAt ? (ticket.firstResponseAt <= ticket.responseDueAt ? 'met' : 'breached') : (now <= ticket.responseDueAt ? 'on_time' : 'breached'),
      resolutionSla: !ticket.resolutionDueAt ? 'not_configured' : ticket.resolvedAt ? (ticket.resolvedAt <= ticket.resolutionDueAt ? 'met' : 'breached') : (now <= ticket.resolutionDueAt ? 'on_time' : 'breached'),
    }));
  }
  if (WORKFLOW_REPORT_TYPES[type]) {
    return ServiceWorkflowRecord.find({
      ...institutionScope,
      workflowType: WORKFLOW_REPORT_TYPES[type],
    })
      .select(WORKFLOW_REPORT_FIELDS)
      .populate('requestedBy', 'name')
      .populate('assignee', 'name')
      .limit(5000)
      .lean();
  }
  return AuditLog.find(institutionScope).sort({ createdAt: -1 }).limit(5000).lean();
};

exports._csvEscape = csvEscape;
