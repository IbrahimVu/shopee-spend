import { API_ORIGIN } from "./api-config.js";
import { apiFetch, clearSession, pageUrl, siteUrl } from "./client.js";
import { METHODS, methodLabel } from "./core/methods.js";
const $ = (id) => document.getElementById(id),
  el = (tag, text, cls = "") => {
    const n = document.createElement(tag);
    if (text !== undefined) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };
let state = {
    accounts: [],
    users: [],
    keys: [],
    instruments: [],
    legacyViewerEnabled: false,
  },
  editingUser = null,
  editingInstrument = null;
function show(text, good = false) {
  $("message").textContent = text;
  $("message").className = "message" + (good ? " success" : "");
  $("message").hidden = false;
}
async function api(path, options = {}) {
  const r = await apiFetch(path, options),
    b = await r.json();
  if (r.status === 401) {
    clearSession();
    location.assign(pageUrl("login", true));
    throw new Error("Phiên đăng nhập hết hạn.");
  }
  if (!r.ok) throw new Error(b.error);
  return b;
}
const send = (path, body, method = "POST") =>
  api(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
const checked = (id) =>
  [...$(id).querySelectorAll("input:checked")].map((i) => i.value);
function picks(id, selected = []) {
  const fragment = document.createDocumentFragment();
  for (const a of state.accounts) {
    const label = el("label"),
      input = el("input");
    input.type = "checkbox";
    input.value = a.id;
    input.checked = selected.includes(a.id);
    label.append(
      input,
      el("span", a.label),
      el("small", a.active ? a.id : "Tạm khóa"),
    );
    fragment.append(label);
  }
  if (!state.accounts.length)
    fragment.append(
      el(
        "p",
        "Chưa có tài khoản. Quét và cập nhật bằng mã máy quét quản trị, hoặc thêm mã tài khoản phía trên.",
        "hint",
      ),
    );
  $(id).replaceChildren(fragment);
}
function button(text, action, secondary = true) {
  const b = el("button", text, secondary ? "secondary" : "");
  b.type = "button";
  b.addEventListener("click", async () => {
    b.disabled = true;
    try {
      await action();
    } catch (e) {
      show(e.message);
    } finally {
      b.disabled = false;
    }
  });
  return b;
}
function tags(ids) {
  const d = el("div", undefined, "scope-tags");
  for (const id of ids)
    d.append(el("span", state.accounts.find((a) => a.id === id)?.label || id));
  return d;
}
function render() {
  const userPick = checked("user-accounts"),
    keyPick = checked("key-accounts");
  picks("user-accounts", userPick);
  picks("key-accounts", keyPick);
  $("accounts-list").replaceChildren(
    ...state.accounts.map((a) => {
      const box = el("article", undefined, "admin-item");
      box.append(
        el("h3", a.label),
        el(
          "small",
          `Shopee ID ${a.id} · ${a.orderCount} đơn · Bản ${a.revision}`,
        ),
      );
      const input = el("input");
      input.type = "text";
      input.value = a.label;
      input.maxLength = 80;
      input.className = "label-input";
      input.setAttribute("aria-label", "Tên tài khoản " + a.id);
      const active = el("input");
      active.type = "checkbox";
      active.checked = a.active;
      const check = el("label", undefined, "check-line");
      check.append(active, el("span", "Đang hoạt động"));
      const actions = el("div", undefined, "row");
      actions.append(
        button("Lưu tên / trạng thái", async () => {
          await send(
            "/api/admin/accounts/" + a.id,
            { label: input.value, active: active.checked },
            "PATCH",
          );
          await refresh();
          show("Đã cập nhật tài khoản.", true);
        }),
        button("Xóa bản dữ liệu", async () => {
          if (
            !confirm(
              `Xóa dữ liệu của ${a.label} trên website? Các tài khoản khác vẫn được giữ.`,
            )
          )
            return;
          await api("/api/admin/accounts/" + a.id + "/snapshot", {
            method: "DELETE",
          });
          await refresh();
          show("Đã xóa bản của tài khoản được chọn.", true);
        }),
      );
      box.append(input, check, actions);
      return box;
    }),
  );
  $("users-list").replaceChildren(
    ...state.users.map((u) => {
      const box = el("article", undefined, "admin-item");
      box.append(
        el("h3", u.name),
        el(
          "small",
          `${u.username} · ${u.role === "family" ? "Xem toàn gia đình" : "Tài khoản được giao"} · ${u.active ? "Hoạt động" : "Đã khóa"}`,
        ),
      );
      box.append(
        u.role === "family"
          ? el("p", "Xem mọi tài khoản Shopee đang hoạt động.")
          : tags(u.accountIds),
      );
      const actions = el("div", undefined, "row");
      actions.append(
        button("Sửa quyền / mật khẩu", () => {
          editingUser = u.id;
          $("user-form-title").textContent = "Sửa " + u.name;
          $("user-login").value = u.username;
          $("user-login").readOnly = true;
          $("user-name").value = u.name;
          $("user-password").value = "";
          $("user-password").required = false;
          $("user-password").placeholder = "Bỏ trống để giữ mật khẩu";
          $("user-role").value = u.role;
          picks("user-accounts", u.accountIds);
          $("user-scope").hidden = u.role === "family";
          $("save-user").textContent = "Lưu thay đổi";
          $("cancel-user").hidden = false;
          $("user-form").scrollIntoView({ behavior: "smooth", block: "start" });
        }),
        button(u.active ? "Khóa đăng nhập" : "Mở lại", async () => {
          await send(
            "/api/admin/users/" + u.id,
            { active: !u.active },
            "PATCH",
          );
          await refresh();
          show("Đã đổi trạng thái người dùng.", true);
        }),
      );
      box.append(actions);
      return box;
    }),
  );
  $("instruments-list").replaceChildren(
    ...state.instruments.map((i) => {
      const box = el("article", undefined, "admin-item");
      box.append(
        el("h3", i.name),
        el(
          "small",
          methodLabel(i.method) + (i.active ? "" : " · Ngừng gán mới"),
        ),
      );
      const row = el("div", undefined, "row");
      row.append(
        button("Sửa tên", () => {
          editingInstrument = i.id;
          $("instrument-name").value = i.name;
          $("instrument-method").value = i.method;
          $("instrument-method").disabled = true;
          $("save-instrument").textContent = "Lưu tên nguồn";
          $("cancel-instrument").hidden = false;
          $("instrument-form").scrollIntoView({ behavior: "smooth" });
        }),
        button(i.active ? "Ngừng gán mới" : "Cho phép gán", async () => {
          await send(
            "/api/admin/instruments/" + i.id,
            { name: i.name, active: !i.active },
            "PATCH",
          );
          await refresh();
        }),
      );
      box.append(row);
      return box;
    }),
  );
  $("keys-list").replaceChildren(
    ...state.keys.map((k) => {
      const box = el("article", undefined, "admin-item");
      box.append(
        el("h3", k.label),
        el("small", k.active ? "Đang có hiệu lực" : "Đã thu hồi"),
        k.allAccounts
          ? el("p", "Quyền cập nhật và đăng ký mọi tài khoản.")
          : tags(k.accountIds),
      );
      if (k.active)
        box.append(
          button("Thu hồi mã", async () => {
            if (
              !confirm(
                "Thu hồi mã này? Tiện ích dùng mã này sẽ không cập nhật được cho đến khi cấu hình mã mới.",
              )
            )
              return;
            await api("/api/admin/keys/" + k.id, { method: "DELETE" });
            await refresh();
            show("Đã thu hồi mã.", true);
          }),
        );
      return box;
    }),
  );
  $("legacy-section").hidden = !state.legacyViewerEnabled;
  $("legacy-status").textContent =
    "Tên đăng nhập giadinh-cu với mật khẩu xem cũ chỉ có quyền xem tài khoản ban đầu, không xem các tài khoản mới.";
}
async function refresh() {
  const [a, u, k, i, s] = await Promise.all([
    api("/api/admin/accounts"),
    api("/api/admin/users"),
    api("/api/admin/keys"),
    api("/api/admin/instruments"),
    api("/api/admin"),
  ]);
  state = {
    accounts: a.accounts,
    users: u.users,
    keys: k.keys,
    instruments: i.instruments,
    ...s,
  };
  render();
}
function resetUser() {
  editingUser = null;
  $("user-form").reset();
  $("user-login").readOnly = false;
  $("user-password").required = true;
  $("user-password").placeholder = "";
  $("user-form-title").textContent = "Thêm người dùng";
  $("save-user").textContent = "Tạo người dùng";
  $("cancel-user").hidden = true;
  $("user-scope").hidden = false;
  picks("user-accounts", []);
}
function resetInstrument() {
  editingInstrument = null;
  $("instrument-form").reset();
  $("instrument-method").disabled = false;
  $("save-instrument").textContent = "Tạo nguồn";
  $("cancel-instrument").hidden = true;
}
for (const m of METHODS) {
  const option = el("option", m.label);
  option.value = m.id;
  $("instrument-method").append(option);
}
$("account-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await send("/api/admin/accounts", {
      id: $("account-id").value.trim(),
      label: $("account-label").value,
    });
    $("account-form").reset();
    await refresh();
    show(
      "Đã thêm tài khoản. Bạn có thể gán quyền xem và tạo mã cập nhật.",
      true,
    );
  } catch (err) {
    show(err.message);
  }
});
$("user-role").addEventListener(
  "change",
  () => ($("user-scope").hidden = $("user-role").value === "family"),
);
$("user-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("save-user").disabled = true;
  try {
    const body = {
      username: $("user-login").value,
      name: $("user-name").value,
      role: $("user-role").value,
      accountIds:
        $("user-role").value === "family" ? [] : checked("user-accounts"),
    };
    if ($("user-password").value) body.password = $("user-password").value;
    await send(
      "/api/admin/users" + (editingUser ? "/" + editingUser : ""),
      body,
      editingUser ? "PATCH" : "POST",
    );
    resetUser();
    await refresh();
    show("Đã lưu người dùng và quyền xem.", true);
  } catch (err) {
    show(err.message);
  } finally {
    $("save-user").disabled = false;
  }
});
$("cancel-user").addEventListener("click", resetUser);
$("instrument-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await send(
      "/api/admin/instruments" +
        (editingInstrument ? "/" + editingInstrument : ""),
      {
        method: $("instrument-method").value,
        name: $("instrument-name").value,
      },
      editingInstrument ? "PATCH" : "POST",
    );
    resetInstrument();
    await refresh();
    show("Đã lưu nguồn thanh toán. Gán nguồn cho các đơn trong báo cáo.", true);
  } catch (err) {
    show(err.message);
  }
});
$("cancel-instrument").addEventListener("click", resetInstrument);
$("key-all").addEventListener(
  "change",
  () => ($("key-scope").hidden = $("key-all").checked),
);
$("key-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("new-key").disabled = true;
  try {
    const r = await send("/api/admin/keys", {
      label: $("key-label").value,
      allAccounts: $("key-all").checked,
      accountIds: $("key-all").checked ? [] : checked("key-accounts"),
    });
    $("upload-key").value = r.key;
    $("upload-key").type = "password";
    $("key-result").hidden = false;
    await refresh();
    show("Đã tạo mã. Sao chép vào tiện ích trước khi rời trang.", true);
  } catch (err) {
    show(err.message);
  } finally {
    $("new-key").disabled = false;
  }
});
$("show-key").addEventListener("click", () => {
  $("upload-key").type =
    $("upload-key").type === "password" ? "text" : "password";
  $("show-key").textContent =
    $("upload-key").type === "password" ? "Hiện" : "Ẩn";
});
$("copy-key").addEventListener("click", () =>
  navigator.clipboard
    .writeText($("upload-key").value)
    .then(() => show("Đã sao chép mã cập nhật.", true))
    .catch(() => show("Hãy chọn và sao chép mã trực tiếp.")),
);
$("upload-origin").value = API_ORIGIN || location.origin;
$("copy-upload-origin").addEventListener("click", () =>
  navigator.clipboard
    .writeText($("upload-origin").value)
    .then(() => show("Đã sao chép link kết nối.", true))
    .catch(() => show("Hãy chọn link để sao chép.")),
);
$("family-url").textContent = siteUrl();
$("copy-url").addEventListener("click", () =>
  navigator.clipboard
    .writeText(siteUrl())
    .then(() => show("Đã sao chép link.", true))
    .catch(() => show("Hãy chọn link để sao chép.")),
);
$("disable-legacy").addEventListener("click", async () => {
  if (
    !confirm(
      "Tắt mật khẩu xem chung cũ? Các thành viên cần dùng tài khoản đăng nhập riêng.",
    )
  )
    return;
  try {
    await send("/api/admin/legacy", { enabled: false });
    await refresh();
    show("Đã tắt đăng nhập bằng mật khẩu chung cũ.", true);
  } catch (e) {
    show(e.message);
  }
});
$("refresh").addEventListener("click", () =>
  refresh().catch((e) => show(e.message)),
);
$("logout").addEventListener("click", async () => {
  try {
    await api("/api/logout", { method: "POST" });
    clearSession();
    location.replace(pageUrl("login"));
  } catch (e) {
    show(e.message);
  }
});
refresh().catch((e) => show(e.message));
