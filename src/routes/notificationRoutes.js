const express = require('express');
const router = express.Router();
const notificationController = require('../controllers/notificationController');
const { authenticate } = require('../middleware/authMiddleware');

router.use(authenticate);

router.get('/', notificationController.getNotifications);
router.patch('/read-all', notificationController.markAllAsRead);
router.patch('/:id/read', notificationController.markAsRead);
router.delete('/clear-all', notificationController.clearAllNotifications);
router.delete('/:id', notificationController.deleteNotification);
router.get('/preferences', notificationController.getPreferences);
router.put('/preferences', notificationController.updatePreferences);
router.post('/trigger-check', notificationController.triggerCheck);
router.post('/test-email', notificationController.sendTestEmail);
router.post('/register-device', notificationController.registerDeviceToken);
router.delete('/register-device', notificationController.unregisterDeviceToken);

module.exports = router;
