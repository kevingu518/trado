import express from 'express';
import analysisController from '../controller/analysisController.js';
import { authenticate } from '../middleware/auth.js';
import { asyncHandler } from '../utils/index.js';

const router = express.Router();

router.use(authenticate);

router.get('/tearsheet', asyncHandler(analysisController.getTearsheet));
router.get('/diagnostics', asyncHandler(analysisController.getDiagnostics));
router.get('/discipline', asyncHandler(analysisController.getDiscipline));
router.get('/violations', asyncHandler(analysisController.getViolationAudit));

export default router;
