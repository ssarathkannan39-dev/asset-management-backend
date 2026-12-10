const Institution = require('../models/Institution');
const { scopeInstitution } = require('../utils/institutionScope');
const { ForbiddenError, NotFoundError } = require('../utils/errors');
const asyncHandler = require('../utils/asyncHandler');
const { recordAudit } = require('../utils/audit');

const getInstitutionId = (req) => {
  const scope = scopeInstitution(req, {});
  return scope.institution || null;
};

exports.get = asyncHandler(async (req, res) => {
  const institutionId = getInstitutionId(req);
  if (!institutionId) throw new ForbiddenError('Select an institution to view setup configuration');
  const institution = await Institution.findById(institutionId).select('configuration');
  if (!institution) throw new NotFoundError('Institution not found');
  res.json({ configuration: institution.configuration || {} });
});

exports.update = asyncHandler(async (req, res) => {
  const institutionId = getInstitutionId(req) || req.body.institutionId;
  if (!institutionId) throw new ForbiddenError('Select an institution to update setup configuration');
  const updates = {};
  Object.entries(req.body).forEach(([key, value]) => {
    if (key !== 'institutionId') updates[`configuration.${key}`] = value;
  });
  const institution = await Institution.findByIdAndUpdate(
    institutionId,
    { $set: updates },
    { new: true, runValidators: true },
  ).select('configuration');
  if (!institution) throw new NotFoundError('Institution not found');
  await recordAudit({
    req,
    action: 'update',
    entityType: 'Institution',
    entityId: institution._id,
    entityLabel: 'Setup configuration',
    changes: Object.keys(req.body).filter((key) => key !== 'institutionId'),
  });
  res.json({ configuration: institution.configuration });
});
