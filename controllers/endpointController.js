const Endpoint = require('../models/Endpoint');
const { scopeInstitution } = require('../utils/institutionScope');
const { ConflictError, ForbiddenError } = require('../utils/errors');
const asyncHandler = require('../utils/asyncHandler');
const { recordAudit } = require('../utils/audit');

exports.list = asyncHandler(async (req, res) => {
  const query = scopeInstitution(req, {});
  if (req.query.patchStatus && req.query.patchStatus !== 'all') query.patchStatus = req.query.patchStatus;
  if (req.query.search) {
    query.$or = [
      { hostname: { $regex: req.query.search, $options: 'i' } },
      { serialNumber: { $regex: req.query.search, $options: 'i' } },
      { operatingSystem: { $regex: req.query.search, $options: 'i' } },
    ];
  }
  const data = await Endpoint.find(query).sort({ hostname: 1 }).limit(500).lean();
  res.json({ data, source: 'manual_import' });
});

exports.import = asyncHandler(async (req, res) => {
  const scope = scopeInstitution(req, {});
  const institution = scope.institution || req.body.institutionId;
  if (!institution) throw new ForbiddenError('Select an institution before importing endpoint records');
  const records = req.body.records;
  const normalizedRecords = records.map((record) => ({
    ...record,
    serialNumber: record.serialNumber.trim().toUpperCase(),
  }));
  const serials = normalizedRecords.map((record) => record.serialNumber.toLowerCase());
  if (new Set(serials).size !== serials.length) throw new ConflictError('Endpoint import contains duplicate serial numbers');
  const existing = await Endpoint.find({ institution, serialNumber: { $in: normalizedRecords.map((record) => record.serialNumber) } })
    .select('serialNumber').lean();
  if (existing.length) throw new ConflictError(`Endpoint serial numbers already exist: ${existing.map((item) => item.serialNumber).join(', ')}`);
  const docs = normalizedRecords.map((record) => ({
    ...record,
    lastSeenAt: record.lastSeenAt || undefined,
    institution,
    importedBy: req.user._id,
    source: 'manual_import',
  }));
  const imported = await Endpoint.insertMany(docs, { ordered: true });
  await recordAudit({
    req,
    action: 'import',
    entityType: 'Endpoint',
    entityLabel: `${imported.length} endpoint records`,
    changes: { imported: imported.length },
  });
  res.status(201).json({ imported: imported.length, records: imported, source: 'manual_import' });
});
