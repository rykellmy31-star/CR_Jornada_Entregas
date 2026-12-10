// =============================================================================
// CR JORNADA ENTREGAS — ADAPTADOR COMPATÍVEL COM CLOUDFLARE D1 PARA SQLITE LOCAL
// =============================================================================

import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { generateSalt, hashPassword } from './crypto.js';

class D1PreparedStatement {
  constructor(sqliteDb, sql, boundValues = []) {
    this.sqliteDb = sqliteDb;
    this.sql = sql;
    this.boundValues = boundValues;
  }

  bind(...values) {
    const normalized = values.map((v) => {
      if (v === undefined) return null;
      if (typeof v === 'boolean') return v ? 1 : 0;
      return v;
    });
    return new D1PreparedStatement(this.sqliteDb, this.sql, normalized);
  }

  async first(colName = null) {
    const stmt = this.sqliteDb.prepare(this.sql);
    const row = stmt.get(...this.boundValues) || null;
    if (!row) return null;
    if (colName) return row[colName] ?? null;
    return row;
  }

  async all() {
    const stmt = this.sqliteDb.prepare(this.sql);
    const results = stmt.all(...this.boundValues);
    return {
      success: true,
      results: results || [],
      meta: { changes: 0 }
    };
  }

  async run() {
    const stmt = this.sqliteDb.prepare(this.sql);
    const info = stmt.run(...this.boundValues);
    return {
      success: true,
      meta: {
        changes: info.changes,
        last_row_id: Number(info.lastInsertRowid)
      }
    };
  }
}

export class LocalD1Database {
  constructor(dbFilePath = ':memory:') {
    if (dbFilePath !== ':memory:') {
      const dir = path.dirname(dbFilePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }
    this.sqlite = new Database(dbFilePath);
    this.sqlite.pragma('journal_mode = WAL');
    this.sqlite.pragma('foreign_keys = ON');
  }

  prepare(sql) {
    return new D1PreparedStatement(this.sqlite, sql);
  }

  async exec(sqlScript) {
    this.sqlite.exec(sqlScript);
    return { success: true };
  }

  async batch(statements) {
    const results = [];
    const tx = this.sqlite.transaction((stmts) => {
      for (const s of stmts) {
        const stmt = this.sqlite.prepare(s.sql);
        if (s.sql.trim().toUpperCase().startsWith('SELECT')) {
          results.push({ success: true, results: stmt.all(...s.boundValues) });
        } else {
          const info = stmt.run(...s.boundValues);
          results.push({
            success: true,
            meta: { changes: info.changes, last_row_id: Number(info.lastInsertRowid) }
          });
        }
      }
    });
    tx(statements);
    return results;
  }

  close() {
    this.sqlite.close();
  }
}

/**
 * Inicializa as tabelas do banco D1/SQLite a partir do arquivo de migração SQL
 * e cria o administrador inicial caso variáveis de ambiente estejam definidas.
 */
/**
 * Aplica todas as migrações SQL de um diretório (ou um arquivo único) em ordem.
 * Controla o que já foi aplicado em `schema_migrations`, permitindo atualizar
 * bancos existentes sem erros de "duplicate column name".
 */
export async function initializeDatabase(db, migrationSqlPathOrDir, env = {}) {
  let files = [];
  try {
    const stat = fs.statSync(migrationSqlPathOrDir);
    if (stat.isDirectory()) {
      files = fs
        .readdirSync(migrationSqlPathOrDir)
        .filter((f) => f.endsWith('.sql'))
        .sort()
        .map((f) => path.join(migrationSqlPathOrDir, f));
    } else {
      files = [migrationSqlPathOrDir];
    }
  } catch (err) {
    throw new Error(`Diretório/arquivo de migração não encontrado: ${migrationSqlPathOrDir}`);
  }

  await db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (filename TEXT PRIMARY KEY, applied_at TEXT)');

  for (const file of files) {
    const filename = path.basename(file);
    const sql = fs.readFileSync(file, 'utf-8');
    const already = await db
      .prepare('SELECT filename FROM schema_migrations WHERE filename = ?')
      .bind(filename)
      .first();

    if (already) continue;

    try {
      await db.exec(sql);
    } catch (err) {
      // Bancos antigos (criados antes do controle de migrações) já têm a 0001.
      if (filename.startsWith('0001')) {
        // Ignora apenas se o erro for de estrutura já existente
        const msg = String(err?.message || err);
        if (!/already exists|duplicate column/i.test(msg)) throw err;
      } else {
        throw new Error(`Falha ao aplicar a migração ${filename}: ${err?.message || err}`);
      }
    }
    await db
      .prepare("INSERT OR REPLACE INTO schema_migrations (filename, applied_at) VALUES (?, datetime('now'))")
      .bind(filename)
      .run();
  }

  const adminCountRow = await db
    .prepare("SELECT COUNT(*) as total FROM users WHERE role = 'admin'")
    .first();

  if ((!adminCountRow || Number(adminCountRow.total) === 0) && env.INITIAL_ADMIN_USERNAME && env.INITIAL_ADMIN_PASSWORD) {
    const salt = generateSalt();
    const hash = await hashPassword(env.INITIAL_ADMIN_PASSWORD, salt);
    await db
      .prepare(
        `INSERT INTO users (role, name, username, email, password_hash, password_salt, is_active)
         VALUES ('admin', ?, ?, ?, ?, ?, 1)`
      )
      .bind(
        env.INITIAL_ADMIN_NAME || 'Proprietário CR Jornada',
        env.INITIAL_ADMIN_USERNAME,
        env.INITIAL_ADMIN_EMAIL || '',
        hash,
        salt
      )
      .run();
  }
}
