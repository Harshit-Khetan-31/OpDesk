// Password hashing with bcrypt (bcryptjs, pure JavaScript). One place for the work factor.
import bcrypt from 'bcryptjs';

/** bcrypt work factor: 2^12 rounds, about a quarter of a second per hash with bcryptjs. */
export const BCRYPT_COST = 12;

export const hashPassword = (plain: string): Promise<string> => bcrypt.hash(plain, BCRYPT_COST);
