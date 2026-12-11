import {
  HttpError,
  assertPassword,
  passwordRecord,
  passwordMatches,
} from "./auth.js";
import { label, validateAccountIds, requireHousehold } from "./accounts.js";
export function username(value) {
  if (
    typeof value !== "string" ||
    !/^\w[\w.-]{1,47}$/.test(value) ||
    ["admin", "owner", "giadinh-cu"].includes(value.toLowerCase())
  )
    throw new HttpError(
      400,
      "Tên đăng nhập gồm 2–48 ký tự không dấu; không dùng tên dành riêng.",
    );
  return value.toLowerCase();
}
function role(value) {
  if (!["member", "family"].includes(value))
    throw new HttpError(400, "Quyền người dùng không hợp lệ.");
  return value;
}
export async function listUsers(env) {
  const users = await env.DB.prepare(
      "SELECT id,username,name,role,active,created_at FROM site_users ORDER BY name,username",
    ).all(),
    access = await env.DB.prepare(
      "SELECT user_id,account_id FROM account_access",
    ).all();
  return users.results.map((u) => ({
    ...u,
    active: Boolean(u.active),
    accountIds: access.results
      .filter((a) => a.user_id === u.id)
      .map((a) => a.account_id),
  }));
}
export async function createUser(env, body) {
  const login = username(body.username),
    name = label(body.name),
    scope = role(body.role),
    ids = await validateAccountIds(env, body.accountIds ?? []);
  assertPassword(body.password, 8);
  if (
    await passwordMatches(
      body.password,
      (await requireHousehold(env)).owner_password,
    )
  )
    throw new HttpError(
      400,
      "Mật khẩu thành viên phải khác mật khẩu quản trị.",
    );
  if (
    await env.DB.prepare("SELECT id FROM site_users WHERE username=?")
      .bind(login)
      .first()
  )
    throw new HttpError(409, "Tên đăng nhập đã có người sử dụng.");
  const count = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM site_users",
  ).first();
  if (count.n >= 100)
    throw new HttpError(400, "Đã đạt giới hạn 100 người dùng.");
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO site_users (id,username,name,password,role,created_at) VALUES (?,?,?,?,?,?)",
    ).bind(
      id,
      login,
      name,
      await passwordRecord(body.password),
      scope,
      Date.now(),
    ),
    ...ids.map((account) =>
      env.DB.prepare(
        "INSERT INTO account_access (user_id,account_id) VALUES (?,?)",
      ).bind(id, account),
    ),
  ]);
  return { id };
}
export async function updateUser(env, id, body) {
  const old = await env.DB.prepare("SELECT * FROM site_users WHERE id=?")
    .bind(id)
    .first();
  if (!old) throw new HttpError(404, "Không tìm thấy người dùng.");
  const scope = role(body.role ?? old.role),
    name = body.name === undefined ? old.name : label(body.name),
    active =
      body.active === undefined ? old.active : body.active === true ? 1 : 0;
  let ids = null;
  if (Object.hasOwn(body, "accountIds"))
    ids = await validateAccountIds(env, body.accountIds);
  else if (old.role === "family" && scope === "member")
    throw new HttpError(
      400,
      "Chọn rõ các tài khoản được xem khi bỏ quyền toàn gia đình.",
    );
  let password = old.password;
  if (body.password !== undefined && body.password !== "") {
    assertPassword(body.password, 8);
    if (
      await passwordMatches(
        body.password,
        (await requireHousehold(env)).owner_password,
      )
    )
      throw new HttpError(
        400,
        "Mật khẩu thành viên phải khác mật khẩu quản trị.",
      );
    password = await passwordRecord(body.password);
  }
  const statements = [
    env.DB.prepare(
      "UPDATE site_users SET name=?,role=?,active=?,password=? WHERE id=?",
    ).bind(name, scope, active, password, id),
  ];
  if (ids !== null) {
    statements.push(
      env.DB.prepare("DELETE FROM account_access WHERE user_id=?").bind(id),
    );
    for (const account of ids)
      statements.push(
        env.DB.prepare(
          "INSERT INTO account_access (user_id,account_id) VALUES (?,?)",
        ).bind(id, account),
      );
  }
  if (!active || password !== old.password)
    statements.push(
      env.DB.prepare("DELETE FROM sessions WHERE user_id=?").bind(id),
    );
  await env.DB.batch(statements);
  return { ok: true };
}
