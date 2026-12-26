import z from 'zod';

export const RegisterSchema = z.object({
  name: z.string().trim().min(2).max(100),
  password: z.string().min(8).max(72).refine(
    (password) => Buffer.byteLength(password, 'utf8') <= 72,
    'Password must be at most 72 bytes',
  ),
  email: z.string().trim().pipe(z.email()).transform((email) => email.toLowerCase()),
});

export const LoginSchema = z.object({
  password: z.string().min(8).max(72),
  email: z.string().trim().pipe(z.email()).transform((email) => email.toLowerCase()),
});