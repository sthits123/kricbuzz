import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';

const router = Router();

router.get('/', authenticate, authorize('admin'), (req, res) => {
  return res.json({ message: 'Admin access granted' });
});

export default router;
