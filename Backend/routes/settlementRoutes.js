const express = require('express');
const router = express.Router();
const settlementController = require('../controllers/settlementController');

router.get('/summary', settlementController.getSettlementSummary);
router.post('/cash-movement', settlementController.addCashMovement);
router.get('/history', settlementController.getSettlementHistory);
router.post('/day-end', settlementController.confirmDayEnd);
router.post('/update-amounts', settlementController.updateAmounts);
router.post('/print-report', settlementController.printSettlementReport);

module.exports = router;
