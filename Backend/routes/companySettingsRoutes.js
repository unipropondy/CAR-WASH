const express = require('express');
const router = express.Router();
const companySettingsController = require('../controllers/companySettingsController');

router.get('/', companySettingsController.getCompanySettings);
router.put('/', companySettingsController.updateCompanySettings);
router.post('/', companySettingsController.updateCompanySettings);

// Company logo & banner image endpoints (DB-driven)
router.get('/logo', companySettingsController.getCompanyLogo);
router.get('/banner', companySettingsController.getCompanyBanner);
router.post('/logo', companySettingsController.uploadCompanyLogo);
router.post('/banner', companySettingsController.uploadCompanyBanner);

// Kiosk Header Image endpoints
router.get('/kiosk-header', companySettingsController.getKioskHeaderImage);
router.get('/kiosk-header-image', companySettingsController.getKioskHeaderImage);
router.post('/kiosk-header', companySettingsController.uploadKioskHeaderImage);
router.post('/kiosk-header-image', companySettingsController.uploadKioskHeaderImage);
router.delete('/kiosk-header', companySettingsController.deleteKioskHeaderImage);
router.delete('/kiosk-header-image', companySettingsController.deleteKioskHeaderImage);
router.post('/kiosk-header/delete', companySettingsController.deleteKioskHeaderImage);

module.exports = router;

