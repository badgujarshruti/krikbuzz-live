const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

const dbPath = path.join(__dirname, '..', 'krikbuzz.db');
let rawDb = null;

function save() {
  if (!rawDb) return;
  const data = rawDb.export();
  fs.writeFileSync(dbPath, Buffer.from(data));
}

function normalizeParams(params) {
  return params.map((p) => (p === undefined ? null : p));
}

const db = {
  async init() {
    if (rawDb) return;
    const SQL = await initSqlJs();
    if (fs.existsSync(dbPath)) {
      rawDb = new SQL.Database(fs.readFileSync(dbPath));
    } else {
      rawDb = new SQL.Database();
    }

    rawDb.run(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'fan' CHECK(role IN ('fan', 'admin')),
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS matches (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        team_a TEXT NOT NULL,
        team_b TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'live',
        overs_limit INTEGER NOT NULL DEFAULT 5
      );

      CREATE TABLE IF NOT EXISTS balls (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        match_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        innings INTEGER NOT NULL,
        over_num INTEGER NOT NULL,
        ball_in_over INTEGER NOT NULL,
        is_legal INTEGER NOT NULL DEFAULT 1,
        batter TEXT NOT NULL,
        bowler TEXT NOT NULL,
        runs INTEGER NOT NULL,
        extras INTEGER NOT NULL DEFAULT 0,
        extra_type TEXT,
        is_wicket INTEGER NOT NULL DEFAULT 0,
        wicket_type TEXT,
        commentary TEXT DEFAULT '',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(match_id, seq)
      );

      CREATE TABLE IF NOT EXISTS predictions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        match_id TEXT NOT NULL,
        user_id INTEGER NOT NULL,
        innings INTEGER NOT NULL,
        over_num INTEGER NOT NULL,
        bucket TEXT NOT NULL CHECK(bucket IN ('0-5', '6-10', '11+')),
        points INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(match_id, user_id, innings, over_num)
      );

      CREATE TABLE IF NOT EXISTS chat_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        match_id TEXT NOT NULL,
        user_id INTEGER NOT NULL,
        user_name TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);

    this.prepare(`
      INSERT OR IGNORE INTO matches (id, title, team_a, team_b, status, overs_limit)
      VALUES ('demo', 'IND vs AUS · Live Demo T5', 'IND', 'AUS', 'live', 5)
    `).run();

    const adminEmail = process.env.ADMIN_EMAIL || 'admin@krikbuzz.local';
    const adminPassword = process.env.ADMIN_PASSWORD || 'AdminPass123!';
    const existingAdmin = this.prepare('SELECT id FROM users WHERE email = ?').get(adminEmail);
    if (!existingAdmin) {
      const hash = bcrypt.hashSync(adminPassword, 10);
      this.prepare('INSERT INTO users (email, password_hash, name, role) VALUES (?, ?, ?, ?)')
        .run(adminEmail, hash, 'Admin', 'admin');
    }

    save();
  },

  prepare(sql) {
    return {
      run(...params) {
        rawDb.run(sql, normalizeParams(params));
        const res = rawDb.exec('SELECT last_insert_rowid() AS id');
        const lastInsertRowid = res.length && res[0].values.length ? res[0].values[0][0] : 0;
        save();
        return { lastInsertRowid };
      },
      get(...params) {
        const stmt = rawDb.prepare(sql);
        stmt.bind(normalizeParams(params));
        const row = stmt.step() ? stmt.getAsObject() : undefined;
        stmt.free();
        return row;
      },
      all(...params) {
        const stmt = rawDb.prepare(sql);
        stmt.bind(normalizeParams(params));
        const rows = [];
        while (stmt.step()) rows.push(stmt.getAsObject());
        stmt.free();
        return rows;
      },
    };
  },
};

module.exports = db;