import { fromPages, PAGES_ORIGIN } from "./frontend-config.js";
const assets = {};
import {
  HttpError,
  hash,
  randomToken,
  tokenMatches,
  passwordRecord,
  passwordMatches,
  assertPassword,
  assertOrigin,
  sessionFor,
  issueSession,
  createSession,
  EXPIRE_COOKIE,
} from "./auth.js";
import {
  json,
  redirect,
  bodyJson,
  uploadCors,
  SECURITY_HEADERS,
} from "./http.js";
import {
  household,
  requireHousehold,
  ensureLegacyAccount,
  getAccount,
  createAccount,
  clearAccount,
  visibleAccounts,
  authorizedAccounts,
  parseSelected,
  publicAccount,
  reportFor,
  accountId,
  label,
  readAccountSnapshot,
} from "./accounts.js";
import {
  uploadStatus,
  uploadSnapshot,
  createUploadKey,
  listUploadKeys,
} from "./uploads.js";
import { listUsers, createUser, updateUser } from "./members.js";
import {
  listInstruments,
  createInstrument,
  updateInstrument,
  annotateOrders,
} from "./payments.js";
import { filterOrders, validateFilters } from "../shared/report.js";
import { makeCsv } from "../shared/csv.js";
import { METHODS, STATUS } from "../shared/methods.js";

function staticResponse(path) {
  const file = assets[path];
  return file
    ? new Response(file.body, {
        headers: { ...SECURITY_HEADERS, "Content-Type": file.type },
      })
    : json({ error: "Không tìm thấy trang." }, 404);
}
async function limitLogin(request, env, login) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown",
    bucket = await hash(`${ip}:${login}`),
    now = Date.now(),
    expiry = now + 600000;
  const value = await env.DB.prepare(
    "INSERT INTO login_limits (bucket,attempts,expires_at) VALUES (?,1,?) ON CONFLICT(bucket) DO UPDATE SET attempts=CASE WHEN expires_at<=? THEN 1 ELSE attempts+1 END,expires_at=CASE WHEN expires_at<=? THEN ? ELSE expires_at END RETURNING attempts",
  )
    .bind(bucket, expiry, now, now, expiry)
    .first();
  if (value.attempts > 12)
    throw new HttpError(
      429,
      "Đã thử đăng nhập quá nhiều lần. Vui lòng đợi 10 phút.",
    );
  return bucket;
}
async function setup(request, env) {
  if (fromPages(request))
    throw new HttpError(403, "Thiết lập chỉ thực hiện tại máy chủ.");
  assertOrigin(request, env);
  const body = await bodyJson(request);
  if (!(await tokenMatches(body.setupToken, env.SETUP_TOKEN_HASH)))
    throw new HttpError(
      403,
      "Link thiết lập không hợp lệ. Hãy dùng link riêng dành cho chủ trang.",
    );
  if (await household(env))
    throw new HttpError(409, "Website đã được thiết lập.");
  assertPassword(body.ownerPassword, 12);
  const legacy =
    typeof body.viewerPassword === "string" && body.viewerPassword.length > 0;
  if (legacy) {
    assertPassword(body.viewerPassword, 8);
    if (body.viewerPassword === body.ownerPassword)
      throw new HttpError(400, "Mật khẩu xem phải khác mật khẩu quản trị.");
  }
  const result = await env.DB.prepare(
    "INSERT OR IGNORE INTO household (id,owner_password,viewer_password,initialized_at,legacy_viewer_enabled) VALUES (1,?,?,?,?)",
  )
    .bind(
      await passwordRecord(body.ownerPassword),
      await passwordRecord(legacy ? body.viewerPassword : randomToken()),
      Date.now(),
      legacy ? 1 : 0,
    )
    .run();
  if (result.meta.changes !== 1)
    throw new HttpError(409, "Website đã được thiết lập.");
  return json({ ok: true, role: "owner" }, 200, {
    "Set-Cookie": await issueSession(env, "owner"),
  });
}
async function login(request, env) {
  assertOrigin(request, env);
  const body = await bodyJson(request),
    old = await requireHousehold(env);
  const login =
    typeof body.username === "string"
      ? body.username.trim().toLowerCase().slice(0, 48)
      : body.role === "owner"
        ? "admin"
        : "giadinh-cu";
  const bucket = await limitLogin(request, env, login);
  let record,
    role,
    userId = null;
  if (login === "admin") {
    record = old.owner_password;
    role = "owner";
  } else if (login === "giadinh-cu") {
    record = old.viewer_password;
    role = "viewer";
    if (!old.legacy_viewer_enabled)
      throw new HttpError(
        401,
        "Mật khẩu xem chung đã tắt. Hãy dùng tài khoản riêng.",
      );
  } else {
    const user = await env.DB.prepare(
      "SELECT id,password,role,active FROM site_users WHERE username=?",
    )
      .bind(login)
      .first();
    record = user?.password ?? old.viewer_password;
    role = user?.role;
    userId = user?.active === 1 ? user.id : null;
  }
  const valid = await passwordMatches(body.password, record);
  if (!valid || !role || (!["owner", "viewer"].includes(role) && !userId))
    throw new HttpError(401, "Tên đăng nhập hoặc mật khẩu không đúng.");
  await env.DB.prepare(
    "DELETE FROM login_limits WHERE bucket=? OR expires_at<?",
  )
    .bind(bucket, Date.now())
    .run();
  await env.DB.prepare("DELETE FROM sessions WHERE expires_at<?")
    .bind(Date.now())
    .run();
  if (fromPages(request)) {
    const { token, expiresAt } = await createSession(env, role, userId);
    return json({ ok: true, role, sessionToken: token, expiresAt });
  }
  return json({ ok: true, role }, 200, {
    "Set-Cookie": await issueSession(env, role, userId),
  });
}
function reportFilters(url) {
  const filters = {
    basis: url.searchParams.get("basis") || "createdAt",
    from: url.searchParams.get("from") || "",
    to: url.searchParams.get("to") || "",
    status: url.searchParams.get("status") || "all",
    query: url.searchParams.get("query") || "",
    instrument: url.searchParams.get("instrument") || "",
  };
  if (url.searchParams.has("methods")) {
    filters.methods = url.searchParams
      .get("methods")
      .split(",")
      .filter(Boolean);
    if (filters.methods.some((m) => !METHODS.some((x) => x.id === m)))
      throw new HttpError(400, "Bộ lọc thanh toán không hợp lệ.");
  }
  if (filters.status !== "all" && !Object.hasOwn(STATUS, filters.status))
    throw new HttpError(400, "Bộ lọc trạng thái không hợp lệ.");
  try {
    validateFilters(filters);
  } catch (e) {
    throw new HttpError(400, e.message);
  }
  return filters;
}
async function legacySnapshot(env, session) {
  const old = await ensureLegacyAccount(env),
    allowed = await visibleAccounts(env, session);
  const id = old.source_account;
  if (!id || !allowed.some((a) => a.id === id))
    return { snapshot: null, revision: old.revision, uploadedAt: null };
  const { account, snapshot } = await readAccountSnapshot(env, id);
  return {
    snapshot,
    revision: account.revision,
    uploadedAt: account.uploaded_at,
  };
}
async function admin(request, env, ctx, path) {
  await sessionFor(request, env, "owner");
  await ensureLegacyAccount(env);
  if (request.method !== "GET") assertOrigin(request, env);
  const method = request.method;
  if (path === "/api/admin" && method === "GET") {
    const row = await requireHousehold(env);
    return json({
      hasUploadKey: Boolean(row.upload_hash),
      revision: row.revision,
      syncedAt: row.synced_at,
      uploadedAt: row.uploaded_at,
      sourceAccount: row.source_account,
      legacyViewerEnabled: Boolean(row.legacy_viewer_enabled),
    });
  }
  if (path === "/api/admin/accounts" && method === "GET")
    return json({
      accounts: (
        await env.DB.prepare(
          "SELECT * FROM shopee_accounts ORDER BY label,id",
        ).all()
      ).results.map(publicAccount),
    });
  if (path === "/api/admin/accounts" && method === "POST") {
    const b = await bodyJson(request),
      id = accountId(b.id);
    if (await getAccount(env, id))
      throw new HttpError(409, "Tài khoản Shopee đã được đăng ký.");
    await createAccount(env, id, b.label || "Shopee " + id);
    return json({ id }, 201);
  }
  const accountMatch = path.match(
    /^\/api\/admin\/accounts\/(\d+)(\/snapshot)?$/,
  );
  if (accountMatch) {
    const id = accountId(accountMatch[1]);
    if (!(await getAccount(env, id)))
      throw new HttpError(404, "Không tìm thấy tài khoản.");
    if (method === "PATCH" && !accountMatch[2]) {
      const b = await bodyJson(request);
      const row = await getAccount(env, id);
      await env.DB.prepare(
        "UPDATE shopee_accounts SET label=?,active=? WHERE id=?",
      )
        .bind(
          b.label === undefined ? row.label : label(b.label),
          b.active === undefined ? row.active : b.active === true ? 1 : 0,
          id,
        )
        .run();
      return json({ ok: true });
    }
    if (method === "DELETE" && accountMatch[2]) {
      await clearAccount(env, id, ctx);
      return json({ ok: true });
    }
  }
  if (path === "/api/admin/users" && method === "GET")
    return json({ users: await listUsers(env) });
  if (path === "/api/admin/users" && method === "POST")
    return json(await createUser(env, await bodyJson(request)), 201);
  const userMatch = path.match(/^\/api\/admin\/users\/([a-z0-9-]{36})$/);
  if (userMatch && method === "PATCH")
    return json(await updateUser(env, userMatch[1], await bodyJson(request)));
  if (path === "/api/admin/keys" && method === "GET")
    return json({ keys: await listUploadKeys(env) });
  if (path === "/api/admin/keys" && method === "POST")
    return json(await createUploadKey(env, await bodyJson(request)), 201);
  const keyMatch = path.match(/^\/api\/admin\/keys\/([a-z0-9-]+)$/);
  if (keyMatch && method === "DELETE") {
    if (keyMatch[1] === "legacy")
      await env.DB.prepare(
        "UPDATE household SET upload_hash=NULL WHERE id=1",
      ).run();
    else
      await env.DB.prepare("UPDATE upload_keys SET active=0 WHERE id=?")
        .bind(keyMatch[1])
        .run();
    return json({ ok: true });
  }
  if (path === "/api/admin/instruments" && method === "GET")
    return json({ instruments: await listInstruments(env) });
  if (path === "/api/admin/instruments" && method === "POST")
    return json(await createInstrument(env, await bodyJson(request)), 201);
  const instrumentMatch = path.match(
    /^\/api\/admin\/instruments\/([a-z0-9-]{36})$/,
  );
  if (instrumentMatch && method === "PATCH")
    return json(
      await updateInstrument(env, instrumentMatch[1], await bodyJson(request)),
    );
  if (path === "/api/admin/annotations" && method === "POST")
    return json(await annotateOrders(env, await bodyJson(request, 40000)));
  if (path === "/api/admin/legacy" && method === "POST") {
    const b = await bodyJson(request);
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE household SET legacy_viewer_enabled=? WHERE id=1",
      ).bind(b.enabled === true ? 1 : 0),
      env.DB.prepare(
        "DELETE FROM sessions WHERE role='viewer' AND user_id IS NULL",
      ),
    ]);
    return json({ ok: true });
  }
  // Original routes retain only the original account's permissions.
  if (path === "/api/admin/key" && method === "POST") {
    const key = randomToken();
    await env.DB.prepare("UPDATE household SET upload_hash=? WHERE id=1")
      .bind(await hash(key))
      .run();
    return json({ key });
  }
  if (path === "/api/admin/password" && method === "POST") {
    const b = await bodyJson(request);
    assertPassword(b.password, 8);
    const row = await requireHousehold(env);
    if (await passwordMatches(b.password, row.owner_password))
      throw new HttpError(400, "Mật khẩu xem phải khác mật khẩu quản trị.");
    await env.DB.batch([
      env.DB.prepare("UPDATE household SET viewer_password=? WHERE id=1").bind(
        await passwordRecord(b.password),
      ),
      env.DB.prepare(
        "DELETE FROM sessions WHERE role='viewer' AND user_id IS NULL",
      ),
    ]);
    return json({ ok: true });
  }
  if (path === "/api/admin/snapshot" && method === "DELETE") {
    const old = await requireHousehold(env);
    if (old.source_account && (await getAccount(env, old.source_account)))
      await clearAccount(env, old.source_account, ctx);
    else
      await env.DB.prepare(
        "UPDATE household SET revision=revision+1 WHERE id=1",
      ).run();
    await env.DB.prepare(
      "UPDATE household SET source_account=NULL,current_key=NULL,content_hash=NULL,synced_at=NULL,uploaded_at=NULL WHERE id=1",
    ).run();
    return json({ ok: true });
  }
  throw new HttpError(404, "Không tìm thấy chức năng.");
}
const app = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url),
      path = url.pathname;
    let cors = {};
    try {
      if (path === "/api/upload" || path === "/api/upload/status") {
        cors = uploadCors(request, env);
        if (request.method === "OPTIONS")
          return new Response(null, {
            status: 204,
            headers: { ...SECURITY_HEADERS, ...cors },
          });
        if (path.endsWith("/status") && request.method === "GET")
          return json(await uploadStatus(request, env), 200, cors);
        if (path === "/api/upload" && request.method === "POST")
          return await uploadSnapshot(request, env, ctx, cors);
        throw new HttpError(405, "Phương thức không hỗ trợ.");
      }
      if (path === "/api/health" && request.method === "GET")
        return json({
          ok: true,
          initialized: Boolean(await household(env)),
          protocol: 3,
        });
      if (path === "/api/setup" && request.method === "POST")
        return await setup(request, env);
      if (path === "/api/login" && request.method === "POST")
        return await login(request, env);
      if (path === "/api/logout" && request.method === "POST") {
        assertOrigin(request, env);
        const s = await sessionFor(request, env);
        await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?")
          .bind(s.tokenHash)
          .run();
        return json({ ok: true }, 200, { "Set-Cookie": EXPIRE_COOKIE });
      }
      if (path === "/api/me" && request.method === "GET") {
        const s = await sessionFor(request, env);
        return json({
          role: s.role,
          name: s.name,
          username: s.username,
          legacy: s.legacy,
        });
      }
      if (path === "/api/accounts" && request.method === "GET") {
        const s = await sessionFor(request, env);
        return json({
          accounts: (await visibleAccounts(env, s)).map(publicAccount),
        });
      }
      if (
        (path === "/api/report" || path === "/api/export.csv") &&
        request.method === "GET"
      ) {
        const s = await sessionFor(request, env),
          result = await reportFor(env, s, parseSelected(url));
        if (path === "/api/export.csv") {
          const rows = filterOrders(result.orders, reportFilters(url));
          return new Response(makeCsv(rows), {
            headers: {
              ...SECURITY_HEADERS,
              "Content-Type": "text/csv; charset=utf-8",
              "Content-Disposition": 'attachment; filename="shopee-family.csv"',
            },
          });
        }
        return json(result);
      }
      if (path === "/api/snapshot" && request.method === "GET")
        return json(await legacySnapshot(env, await sessionFor(request, env)));
      if (path.startsWith("/api/admin"))
        return await admin(request, env, ctx, path);
      if (path.startsWith("/api/"))
        throw new HttpError(404, "Không tìm thấy API.");
      if (!["GET", "HEAD"].includes(request.method))
        throw new HttpError(405, "Phương thức không hỗ trợ.");
      if (path === "/") {
        if (url.searchParams.get("role") === "owner")
          return staticResponse("/login.html");
        try {
          await sessionFor(request, env);
          return staticResponse("/dashboard.html");
        } catch (e) {
          if (e.status === 401) return staticResponse("/login.html");
          throw e;
        }
      }
      if (path === "/manage") {
        try {
          await sessionFor(request, env, "owner");
          return staticResponse("/manage.html");
        } catch (e) {
          if ([401, 403].includes(e.status)) return redirect("/?role=owner");
          throw e;
        }
      }
      if (path === "/setup") return staticResponse("/setup.html");
      if (
        [
          "/dashboard.html",
          "/manage.html",
          "/login.html",
          "/setup.html",
        ].includes(path)
      )
        throw new HttpError(404, "Không tìm thấy trang.");
      if (path === "/favicon.ico")
        return new Response(null, { status: 204, headers: SECURITY_HEADERS });
      return staticResponse(path);
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500)
        console.error("request_failure", {
          path,
          type: error?.name || "Error",
        });
      return json(
        {
          error:
            status === 500
              ? "Dịch vụ chưa sẵn sàng. Vui lòng thử lại sau."
              : error.message,
        },
        status,
        cors,
      );
    }
  },
};

// Pages uses an explicit session bearer, avoiding third-party cookies on phones.
// Every existing account/role/revision check still runs inside the original router.
export default {
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    if (
      !path.startsWith("/api/") ||
      path === "/api/upload" ||
      path === "/api/upload/status"
    )
      return app.fetch(request, env, ctx);
    const origin = request.headers.get("Origin");
    const headers = fromPages(request)
      ? {
          "Access-Control-Allow-Origin": PAGES_ORIGIN,
          "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
          "Access-Control-Allow-Headers": "Authorization, Content-Type",
          "Access-Control-Max-Age": "600",
          Vary: "Origin",
        }
      : {};
    if (request.method === "OPTIONS")
      return new Response(null, {
        status: fromPages(request) ? 204 : 403,
        headers: { ...SECURITY_HEADERS, ...headers },
      });
    if (
      origin &&
      !fromPages(request) &&
      origin !== new URL(request.url).origin &&
      origin !== env.SITE_ORIGIN
    )
      return json({ error: "Nguồn yêu cầu không hợp lệ." }, 403);
    const response = await app.fetch(request, env, ctx);
    if (!fromPages(request)) return response;
    const out = new Response(response.body, response);
    for (const [key, value] of Object.entries(headers))
      out.headers.set(key, value);
    out.headers.delete("Set-Cookie");
    return out;
  },
};
