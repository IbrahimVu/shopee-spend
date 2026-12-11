export const APP_TABLES = [
  "household",
  "sessions",
  "login_limits",
  "shopee_accounts",
  "site_users",
  "account_access",
  "upload_keys",
  "upload_access",
  "payment_instruments",
  "payment_annotations",
];
export const PG_TYPES = {
  bigint: {
    to: 20,
    from: [20],
    serialize: String,
    parse(value) {
      const n = Number(value);
      if (!Number.isSafeInteger(n))
        throw new Error("Database integer is outside the exact range");
      return n;
    },
  },
};
export function compileStatement(input) {
  if (
    typeof input !== "string" ||
    !/^(SELECT|INSERT|UPDATE|DELETE)\b/i.test(input) ||
    input.includes(";")
  )
    throw new Error("Unsupported application statement");
  const ignore = /^INSERT OR IGNORE INTO /i.test(input);
  let query = input.replace(/^INSERT OR IGNORE INTO /i, "INSERT INTO ");
  if (/^INSERT INTO login_limits\b/.test(query))
    query = query
      .replace(/\bexpires_at\s*<=/g, "login_limits.expires_at<=")
      .replace(/ELSE attempts\s*\+\s*1/g, "ELSE login_limits.attempts+1")
      .replace(/ELSE expires_at END/g, "ELSE login_limits.expires_at END");
  const names = APP_TABLES.join("|");
  query = query.replace(
    new RegExp(`\\b(FROM|JOIN|INTO|UPDATE)\\s+(${names})\\b`, "gi"),
    (_m, keyword, table) => `${keyword} shopee_private.${table}`,
  );
  let index = 0;
  query = query.replace(/\?/g, () => `$${++index}`);
  if (ignore) query += " ON CONFLICT DO NOTHING";
  return { query, parameters: index };
}
export function createPostgresDB(sql) {
  const execute = async (client, statement) => {
    const c = compileStatement(statement.query);
    if (c.parameters !== statement.args.length)
      throw new Error("Database argument count does not match");
    const rows = await client.unsafe(c.query, statement.args);
    return { results: [...rows], meta: { changes: rows.count || 0 } };
  };
  const DB = {
    prepare(query) {
      const statement = {
        query,
        args: [],
        bind(...args) {
          return {
            ...statement,
            args,
            first: statement.first,
            all: statement.all,
            run: statement.run,
          };
        },
        async first() {
          return (await execute(sql, this)).results[0] ?? null;
        },
        all() {
          return execute(sql, this);
        },
        run() {
          return execute(sql, this);
        },
      };
      return statement;
    },
    async batch(statements) {
      return sql.begin(async (client) => {
        const out = [];
        for (const s of statements) out.push(await execute(client, s));
        return out;
      });
    },
  };
  return DB;
}
