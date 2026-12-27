import { verifyAuthToken } from '../utils/jwt.js';

const userRoles = new Set(['fan', 'admin']);

export function authenticate(req, res, next) {
  const authorization = req.get('authorization');
  const match = authorization?.match(/^Bearer\s+(\S+)$/i);
  if (!match) {
    return res.status(401).json({ message: 'Authentication required' });
  }

  try {
    const payload = verifyAuthToken(match[1]);
    if (
      !payload ||
      typeof payload !== 'object' ||
      typeof payload.id !== 'string' ||
      typeof payload.name !== 'string' ||
      typeof payload.email !== 'string' ||
      !userRoles.has(payload.role)
    ) {
      return res.status(401).json({ message: 'Invalid or expired token' });
    }

    req.user = {
      id: payload.id,
      name: payload.name,
      email: payload.email,
      role: payload.role,
    };
    return next();
  } catch {
    return res.status(401).json({ message: 'Invalid or expired token' });
  }
}
