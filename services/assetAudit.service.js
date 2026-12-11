const mongoose = require('mongoose');
const Asset = require('../models/Asset');
const AssetAudit = require('../models/AssetAudit');
const Institution = require('../models/Institution');
const { ConflictError, NotFoundError } = require('../utils/errors');

async function getDueAssets({ institution, now = new Date() }) {
  const settings = await Institution.findById(institution).select('configuration.auditIntervalDays').lean();
  if (!settings) throw new NotFoundError('Institution not found');
  const intervalDays = settings.configuration?.auditIntervalDays || 90;
  const assets = await Asset.find({
    institution,
    status: { $nin: ['archived', 'deleted'] },
    deletedAt: null,
  }).select('name assetTag category status location nextAuditAt lastAuditedAt createdAt').lean();
  const due = assets.map((asset) => {
    const auditDueAt = asset.nextAuditAt
      ? new Date(asset.nextAuditAt)
      : new Date(new Date(asset.lastAuditedAt || asset.createdAt).getTime() + intervalDays * 24 * 60 * 60 * 1000);
    return { ...asset, auditDueAt };
  }).filter((asset) => asset.auditDueAt <= now).sort((first, second) => first.auditDueAt - second.auditDueAt);
  return { intervalDays, items: due };
}

async function createAudit({ institution, title, createdBy, assetIds }) {
  if (assetIds?.length) {
    const assets = await Asset.find({
      _id: { $in: assetIds },
      institution,
      status: { $nin: ['archived', 'deleted'] },
      deletedAt: null,
    }).select('_id').lean();
    if (assets.length !== new Set(assetIds.map((id) => id.toString())).size) {
      throw new NotFoundError('One or more selected assets are unavailable');
    }
  }
  return AssetAudit.create({ institution, title, createdBy, assets: assetIds || [] });
}

async function recordScan({ auditId, institution, assetId, result, comment, scannedBy }) {
  const session = await mongoose.startSession();
  try {
    let response;
    await session.withTransaction(async () => {
      const audit = await AssetAudit.findOne({ _id: auditId, institution }).session(session);
      if (!audit) throw new NotFoundError('Asset audit not found');
      if (audit.status !== 'open') throw new ConflictError('This asset audit is complete');
      if (audit.assets.length && !audit.assets.some((id) => id.toString() === assetId.toString())) {
        throw new ConflictError('This asset is not part of the selected audit');
      }

      const asset = await Asset.findOne({ _id: assetId, institution }).session(session);
      if (!asset) throw new NotFoundError('Asset not found');
      if (asset.status === 'archived' || asset.status === 'deleted' || asset.deletedAt) {
        throw new ConflictError('Archived or deleted assets cannot be audited');
      }

      const alreadyScanned = audit.scans.some(
        (scan) => scan.asset.toString() === asset._id.toString() && !scan.duplicate
      );
      const scan = {
        asset: asset._id,
        result,
        duplicate: alreadyScanned,
        comment: comment || '',
        scannedBy,
        scannedAt: new Date(),
      };
      audit.scans.push(scan);

      if (!alreadyScanned) {
        if (result === 'missing') asset.status = 'lost';
        if (result === 'damaged') asset.status = 'in_maintenance';
        if (result !== 'found') await asset.save({ session });
      }
      await audit.save({ session });
      response = { audit, scan: audit.scans[audit.scans.length - 1], asset };
    });
    return response;
  } finally {
    await session.endSession();
  }
}

async function completeAudit({ auditId, institution }) {
  const session = await mongoose.startSession();
  try {
    let completedAudit;
    await session.withTransaction(async () => {
      const audit = await AssetAudit.findOne({ _id: auditId, institution }).session(session);
      if (!audit) throw new NotFoundError('Asset audit not found');
      if (audit.status !== 'open') throw new ConflictError('This asset audit is already complete');
      const assetIds = audit.assets.length
        ? audit.assets.map((id) => id.toString())
        : [...new Set(audit.scans.filter((scan) => !scan.duplicate).map((scan) => scan.asset.toString()))];
      if (!assetIds.length) throw new ConflictError('An audit must include at least one scanned asset');
      const scannedIds = new Set(audit.scans.filter((scan) => !scan.duplicate).map((scan) => scan.asset.toString()));
      if (assetIds.some((id) => !scannedIds.has(id))) {
        throw new ConflictError('Scan every selected asset before completing the audit');
      }

      const completedAt = new Date();
      await Asset.updateMany(
        { _id: { $in: assetIds }, institution },
        { $set: { lastAuditedAt: completedAt, nextAuditAt: null } },
        { session },
      );
      audit.status = 'completed';
      audit.completedAt = completedAt;
      await audit.save({ session });
      completedAudit = audit;
    });
    return completedAudit;
  } finally {
    await session.endSession();
  }
}

async function listAudits({ institution }) {
  return AssetAudit.find({ institution })
    .populate('assets', 'name assetTag category status')
    .populate('scans.asset', 'name assetTag category status')
    .sort({ createdAt: -1 });
}

module.exports = { getDueAssets, createAudit, recordScan, completeAudit, listAudits };
