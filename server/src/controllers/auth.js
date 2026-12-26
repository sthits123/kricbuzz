import { LoginSchema, RegisterSchema } from '../dtos/user.js';
import { logger } from '../logger/logger.js';
import { createUser, findUserByEmail } from '../repositories/user.js';
import { hashPassword, verifyPassword } from '../utils/hash_password.js';
import { createAuthToken } from '../utils/jwt.js';

function validationError(res) {
  return res.status(400).json({ message: 'Invalid input data' });
}

function authResponse(user) {
  const publicUser = {
    id: String(user.id),
    name: user.name,
    email: user.email,
    role: user.role,
  };
  return { token: createAuthToken(publicUser), user: publicUser };
}

export async function signup(req, res) {
  const result = RegisterSchema.safeParse(req.body);
  if (!result.success) {
    return validationError(res);
  }

  const { email, name, password } = result.data;
  try {
    const existingUser = await findUserByEmail(email);
    if (existingUser) {
      return res.status(409).json({ message: 'User already exists' });
    }

    const user = await createUser(email, name, await hashPassword(password));
    return res.status(201).json(authResponse(user));
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === '23505') {
      return res.status(409).json({ message: 'User already exists' });
    }
    logger.error({ err: error }, 'Error creating user');
    return res.status(500).json({ message: 'Internal server error' });
  }
}

export async function login(req, res) {
  const result = LoginSchema.safeParse(req.body);
  if (!result.success) {
    return validationError(res);
  }

  try {
    const user = await findUserByEmail(result.data.email);
    if (!user || !(await verifyPassword(result.data.password, user.password))) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    return res.status(200).json(authResponse(user));
  } catch (error) {
    logger.error({ err: error }, 'Error logging in');
    return res.status(500).json({ message: 'Internal server error' });
  }
}

export function currentUser(req, res) {
  return res.json({ user: req.user });
}
