import express from 'express';
import { config } from './config/config.js';
import { LoginSchema, RegisterSchema } from './dtos/user.js';
import { createUser } from './repositories/user.js';
import { findUserByEmail } from './repositories/user.js';
import { hashPassword, verifyPassword } from './utils/hash_password.js';
import { logger } from './logger/logger.js';

const app = express();

function getErrorDetails(error) {
  const details = {
    error: error instanceof Error ? error.message || error.name : String(error),
  };

  if (error && typeof error === 'object' && 'code' in error) {
    details.code = String(error.code);
  }

  if (error instanceof AggregateError) {
    details.causeCodes = [
      ...new Set(
        error.errors.map((cause) =>
          cause && typeof cause === 'object' && 'code' in cause
            ? String(cause.code)
            : 'UNKNOWN',
        ),
      ),
    ];
  }

  return details;
}

app.use(express.json());

app.get('/api/health', (req, res) => {
  return res.json({ status: 'Ok' });
});

app.post('/api/auth/signup', async (req, res) => {
  const { email, name, password } = req.body;

  const validationResult = RegisterSchema.safeParse({ email, name, password });
  if (!validationResult.success) {
    return res.status(400).json({ message: 'Invalid input data' });
  }
   try {
     if (await findUserByEmail(email)) {
       return res.status(409).json({ message: 'User already exists' });
     }

     const hashedPassword = await hashPassword(password);
     await createUser(email, name, hashedPassword);
     return res.status(201).json({ message: 'User created successfully' });
   } catch (error) {
     if (error.code === '23505') {
       return res.status(409).json({ message: 'User already exists' });
     }
     logger.error(getErrorDetails(error), 'Error creating user');
     return res.status(500).json({ message: 'Internal server error' });
   }
});

app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body;

  const validationResult = LoginSchema.safeParse({ email, password });
  if (!validationResult.success) {
    return res.status(400).json({ message: 'Invalid input data' });
  }

  try {
    const user = await findUserByEmail(email);
    if (!user || !(await verifyPassword(password, user.password))) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    return res.status(200).json({ message: 'Login successful' });
  } catch (error) {
    logger.error(getErrorDetails(error), 'Error logging in');
    return res.status(500).json({ message: 'Internal server error' });
  }
});

const PORT = config.port;
app.listen(PORT, () => {
  logger.info(`Server is running on port ${PORT}`);
});