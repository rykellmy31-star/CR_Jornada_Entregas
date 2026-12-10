// =============================================================================
// CR JORNADA ENTREGAS — SCRIPT DE EXECUÇÃO DE MIGRAÇÕES SQL
// =============================================================================

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalD1Database, initializeDatabase } from '../src/backend/d1-adapter.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'cr_jornada_entregas.sqlite');
const migrationsDir = path.join(__dirname, '..', 'migrations');

const db = new LocalD1Database(dbPath);
await initializeDatabase(db, migrationsDir, process.env);
db.close();
console.log('Migração SQL aplicada com sucesso em:', dbPath);
