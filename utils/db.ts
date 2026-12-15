import { Pool, QueryResult, QueryResultRow } from 'pg';

const globalForPg = globalThis as typeof globalThis & {
  __sueChefPgPool?: Pool;
};

function getPool(): Pool {
  if (globalForPg.__sueChefPgPool) {
    return globalForPg.__sueChefPgPool;
  }

  const connectionString =
    process.env.POSTGRES_URL ||
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL_NON_POOLING;

  if (!connectionString) {
    throw new Error('Missing POSTGRES_URL or DATABASE_URL environment variable');
  }

  const isLocal =
    connectionString.includes('localhost') ||
    connectionString.includes('127.0.0.1');

  const pool = new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    ssl: isLocal ? undefined : { rejectUnauthorized: false },
  });

  globalForPg.__sueChefPgPool = pool;
  return pool;
}

/**
 * Drop-in tagged-template SQL helper backed by standard `pg.Pool`.
 * Works with any PostgreSQL provider (Neon, Supabase, Railway Postgres, local).
 */
export async function sql<T extends QueryResultRow = any>(
  strings: TemplateStringsArray,
  ...values: any[]
): Promise<QueryResult<T>> {
  let text = strings[0];
  for (let i = 0; i < values.length; i++) {
    text += `$${i + 1}${strings[i + 1]}`;
  }
  return getPool().query<T>(text, values);
}
