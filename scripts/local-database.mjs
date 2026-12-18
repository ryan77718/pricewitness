import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";

export function localDatabase(path) {
  const connection = new DatabaseSync(path);
  const initialized = connection.prepare("SELECT 1 FROM sqlite_master WHERE name = 'threads'").get();
  if (!initialized) connection.exec(readFileSync(new URL("../drizzle/0000_community.sql", import.meta.url), "utf8"));

  connection.exec(readFileSync(new URL("../drizzle/0001_price_index.sql", import.meta.url), "utf8"));
  if (!connection.prepare("SELECT 1 FROM sqlite_master WHERE name='price_feeds'").get()) {
    connection.exec("BEGIN IMMEDIATE");
    try {
      if (!connection.prepare("SELECT 1 FROM sqlite_master WHERE name='price_feeds'").get())
        connection.exec(readFileSync(new URL("../drizzle/0002_connected_feeds.sql", import.meta.url), "utf8"));
      connection.exec("COMMIT");
    } catch (error) {
      connection.exec("ROLLBACK");
      throw error;
    }
  }
  if (!connection.prepare("SELECT 1 FROM sqlite_master WHERE name='evidence_log'").get()) {
    connection.exec("BEGIN IMMEDIATE");
    try {
      if (!connection.prepare("SELECT 1 FROM sqlite_master WHERE name='evidence_log'").get())
        connection.exec(readFileSync(new URL("../drizzle/0003_evidence.sql", import.meta.url), "utf8"));
      connection.exec("COMMIT");
    } catch (error) {
      connection.exec("ROLLBACK");
      throw error;
    }
  }
  if (!connection.prepare("SELECT 1 FROM sqlite_master WHERE name='comment_reports'").get()) {
    connection.exec("BEGIN IMMEDIATE");
    try {
      if (!connection.prepare("SELECT 1 FROM sqlite_master WHERE name='comment_reports'").get())
        connection.exec(readFileSync(new URL("../drizzle/0004_comment_reports.sql", import.meta.url), "utf8"));
      connection.exec("COMMIT");
    } catch (error) {
      connection.exec("ROLLBACK");
      throw error;
    }
  }
  // Safe to run every time: it only adds an index if it is missing.
  connection.exec(readFileSync(new URL("../drizzle/0005_proof_index.sql", import.meta.url), "utf8"));
  connection.exec(readFileSync(new URL("../drizzle/0006_comment_reports_owner.sql", import.meta.url), "utf8"));
  connection.exec(readFileSync(new URL("../drizzle/0007_removed_recently.sql", import.meta.url), "utf8"));
  class Statement {
    constructor(sql, params = []) {
      this.sql = sql;
      this.params = params;
    }
    bind(...params) {
      return new Statement(this.sql, params);
    }
    first() {
      return connection.prepare(this.sql).get(...this.params);
    }
    run() {
      return {results: connection.prepare(this.sql).all(...this.params)};
    }
  }

  return {
    prepare: sql => new Statement(sql),
    batch(queries) {
      connection.exec("BEGIN");
      try {
        const results = queries.map(query => query.run());
        connection.exec("COMMIT");
        return results;
      } catch (error) {
        connection.exec("ROLLBACK");
        throw error;
      }
    },
    close: () => connection.close()
  };
}
