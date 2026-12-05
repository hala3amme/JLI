import { Pool } from 'pg';
import { config } from '../config';
import { seedReference } from './seed-reference';

const pool = new Pool({ connectionString: config.databaseUrl });
seedReference(pool).then(() => pool.end());
