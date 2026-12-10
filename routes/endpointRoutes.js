const express = require('express');
const { requireAuth, requireRole } = require('../middleware/auth');
const controller = require('../controllers/endpointController');
const validate = require('../middleware/validate');
const { endpointImportSchema } = require('../utils/schemas');

const router = express.Router();
router.use(requireAuth, requireRole('admin', 'superadmin'));
router.get('/', controller.list);
router.post('/import', validate(endpointImportSchema), controller.import);
module.exports = router;
