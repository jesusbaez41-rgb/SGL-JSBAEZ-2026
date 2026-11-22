const router = require('express').Router();
const controller = require('./monitoring.controller');
const { requirePermission } = require('../../middlewares/rbac.middleware');

// HU-COM-10: monitoreo en tiempo real y KVM (RN-017, RN-020).
router.get('/overview', requirePermission('monitoring:read'), controller.overview);
router.get('/sessions', requirePermission('monitoring:read'), controller.sessions);
router.post('/sessions/:id/kvm', requirePermission('monitoring:read'), controller.kvm);

module.exports = router;
