const express = require('express');
const router = express.Router();
const {
  getMyDashboard,
  getAssignments,
  getAssignment,
  checkoutAsset,
  checkinAsset,
  transferAsset,
  deleteAssignment,
  bulkCheckoutAssets,
} = require('../controllers/assignmentController');
const { bulkCheckoutSchema } = require('../utils/schemas');
const validate = require('../middleware/validate');

const { requireAuth, requireRole } = require('../middleware/auth');

router.use(requireAuth);

router.get('/my-dashboard', getMyDashboard);
router.use(requireRole('admin', 'superadmin', 'asset_manager'));
router.get('/', getAssignments);
router.get('/:id', getAssignment);
router.post('/checkout', checkoutAsset);
router.post('/bulk-checkout', validate(bulkCheckoutSchema), bulkCheckoutAssets);
router.patch('/:id/checkin', checkinAsset);
router.patch('/:id/transfer', transferAsset);
router.delete('/:id', deleteAssignment);

module.exports = router;