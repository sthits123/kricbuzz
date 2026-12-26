import { pool } from '../database/connect.js';

export async function findUserByEmail(email) {
  const query = 'SELECT id, email, name, password, role FROM users WHERE email = $1';
  const result = await pool.query(query, [email]);
  return result.rows[0] ?? null;
}

export async function createUser(email, name, password) {
  const query = `INSERT INTO users (email, name, password)
                 VALUES ($1, $2, $3)
                 RETURNING id, name, email, role`;
  const result = await pool.query(query, [email, name, password]);
  return result.rows[0];
}