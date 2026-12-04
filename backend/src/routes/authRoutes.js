import { Router } from 'express';
import { login, me, register, setupAdmin } from '../controllers/authController.js';
import { protect } from '../middleware/auth.js';
const router = Router();
router.post('/register', register);
router.post('/login', login);
router.post('/setup-admin', setupAdmin);
router.get('/me', protect, me);
export default router;
