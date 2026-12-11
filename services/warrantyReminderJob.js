const Asset = require('../models/Asset');
const User = require('../models/User');
const { notifyUser } = require('../utils/notifications');

const WARRANTY_WINDOWS = [90, 60, 30, 7];
const DAY_MS = 24 * 60 * 60 * 1000;

async function runWarrantyReminderJob({ now = new Date() } = {}) {
  const startOfToday = new Date(now);
  startOfToday.setUTCHours(0, 0, 0, 0);
  const recipientsByInstitution = new Map();
  let created = 0;

  for (const days of WARRANTY_WINDOWS) {
    const start = new Date(startOfToday.getTime() + days * DAY_MS);
    const end = new Date(start.getTime() + DAY_MS);
    const assets = await Asset.find({
      status: { $ne: 'deleted' },
      warrantyExpiry: { $gte: start, $lt: end },
    }).select('_id institution assetTag name warrantyExpiry').lean();

    for (const asset of assets) {
      const institutionId = asset.institution.toString();
      if (!recipientsByInstitution.has(institutionId)) {
        const recipients = await User.find({
          institution: asset.institution,
          role: { $in: ['admin', 'asset_manager'] },
          active: true,
          deletedAt: null,
        }).select('_id name email').lean();
        recipientsByInstitution.set(institutionId, recipients);
      }

      for (const user of recipientsByInstitution.get(institutionId)) {
        const notification = await notifyUser({
          user,
          type: 'system',
          title: `Warranty expires in ${days} days`,
          message: `${asset.name} (${asset.assetTag}) warranty expires on ${asset.warrantyExpiry.toISOString().slice(0, 10)}.`,
          entityType: 'Asset',
          entityId: asset._id,
          dedupeKey: `warranty:${asset._id}:${days}:${user._id}`,
        });
        if (notification) created += 1;
      }
    }
  }

  return created;
}

module.exports = { runWarrantyReminderJob, WARRANTY_WINDOWS };
