import jwt from 'jsonwebtoken';
import { config } from '../config/config.js';

export function createAuthToken(user) {
  return jwt.sign(
    {
      id: String(user.id),
      name: user.name,
      email: user.email,
      role: user.role,
    },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn, algorithm: 'HS256' },
  );
}

export function verifyAuthToken(token) {
  return jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
}
