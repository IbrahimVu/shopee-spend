import { apiFetch, clearSession, pageUrl } from "./client.js";
import { initializeMobileDashboard } from "./mobile.js";
import { METHODS, fold, methodLabel } from "./core/methods.js";
import {
  filterOrders,
  sortOrders,
  normalizeOrderSort,
  summarize,
  vietnamDay,
  validateFilters,
  orderKey,
} from "./core/report.js";
import { instrumentKey } from "./core/instruments.js";
import { makeCsv, displayDate } from "./core/csv.js";
import {
  $,
  node,
  money,
  makeMethodFilters,
  renderGroups,
  renderTable,
  renderMissing,
} from "./render.js";
const ALL = METHODS.map((m) => m.id),
  DEFAULT = {
    basis: "createdAt",
    from: "",
    to: "",
    methods: [...ALL],
    status: "all",
    query: "",
    sort: "date-desc",
    instrument: "",
  },
  PAGE_SIZE = 20;
let me = null,
  accounts = [],
  records = [],
  filters = structuredClone(DEFAULT),
  selectedAccounts = [],
  allAccounts = true,
  loaded = false,
  page = 0,
  filtered = [],
  missing = [],
  skipped = 0,
  loadGeneration = 0,
  loading = false,
  instruments = [];
const selectedOrders = new Map();
let preferenceKey = "";
function show(text, error = false) {
  $("message").textContent = text;
  $("message").className = error ? "error" : "";
  $("message").hidden = !text;
}
async function api(path, options = {}) {
  const response = await apiFetch(path, options),
    body = await response.json();
  if (response.status === 401) {
    records = [];
    clearSession();
    location.replace(pageUrl("login"));
    throw new Error("Phiên đăng nhập đã hết hạn.");
  }
  if (!response.ok) {
    const e = new Error(body.error);
    e.status = response.status;
    throw e;
  }
  return body;
}
const send = (path, body) =>
  api(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
function controls() {
  return {
    basis: document.querySelector("input[name=basis]:checked").value,
    from: $("from").value,
    to: $("to").value,
    methods: [...document.querySelectorAll("input[name=method]:checked")].map(
      (i) => i.value,
    ),
    status: $("status").value,
    query: $("search").value,
    sort: $("order-sort").value,
    instrument: $("instrument-filter").value,
  };
}
function setControls() {
  document.querySelector(
    `input[name=basis][value="${filters.basis}"]`,
  ).checked = true;
  $("from").value = filters.from;
  $("to").value = filters.to;
  $("status").value = filters.status;
  $("search").value = filters.query;
  $("order-sort").value = normalizeOrderSort(filters.sort);
  for (const i of document.querySelectorAll("input[name=method]"))
    i.checked = filters.methods.includes(i.value);
}
function savePreferences() {
  if (preferenceKey)
    localStorage.setItem(
      preferenceKey,
      JSON.stringify({
        filters: { ...filters, query: "" },
        selectedAccounts,
        allAccounts,
      }),
    );
}
function update() {
  filters = controls();
  page = 0;
  selectedOrders.clear();
  try {
    validateFilters(filters);
    show("");
    render();
    savePreferences();
  } catch (e) {
    invalid(e);
  }
}
function invalid(error) {
  show(error.message, true);
  filtered = [];
  for (const id of ["total-paid", "total-orders", "total-refund"])
    $(id).textContent = "—";
  $("export-csv").disabled = true;
  $("table-wrap").hidden = true;
  $("pagination").hidden = true;
  $("mobile-orders").hidden = true;
  $("empty-state").hidden = false;
  $("empty-title").textContent = "Bộ lọc chưa hợp lệ";
  $("empty-description").textContent = error.message;
  $("table-count").textContent = "0";
  $("classification-tools").hidden = true;
  $("missing-dates").hidden = true;
  $("quality").hidden = true;
  selectedOrders.clear();
  renderGroups(summarize([]), [], loaded);
  renderTable([]);
}
function accountControls() {
  const fragment = document.createDocumentFragment();
  for (const account of accounts) {
    const label = node("label", "method-option account-option"),
      input = node("input");
    input.type = "checkbox";
    input.value = account.id;
    input.name = "account";
    input.checked = selectedAccounts.includes(account.id);
    const text = node("span", "account-option-label");
    text.append(
      node("strong", "", account.label),
      node("small", "", `${account.orderCount} đơn · ${account.id}`),
    );
    label.append(input, text);
    fragment.append(label);
  }
  if (!accounts.length)
    fragment.append(
      node(
        "p",
        "field-hint",
        "Chưa có tài khoản Shopee được cấp quyền. Liên hệ quản trị.",
      ),
    );
  $("account-filters").replaceChildren(fragment);
  $("account-scope-note").textContent =
    me?.role === "owner" || me?.role === "family"
      ? "Bạn có quyền xem toàn gia đình. Chọn tài khoản cần so sánh."
      : "Chỉ hiển thị các tài khoản bạn được cấp quyền.";
}
function instrumentOptions() {
  const previous = filters.instrument,
    values = new Map();
  for (const order of records) {
    const key = instrumentKey(order);
    if (!values.has(key))
      values.set(
        key,
        `${methodLabel(order.method)} · ${order.paymentDetail || "Chưa xác định"}${order.paymentInstrumentId ? "" : order.accountLabel ? " · " + order.accountLabel : ""}`,
      );
  }
  const all = node("option", "", "Tất cả thẻ / nguồn");
  all.value = "";
  $("instrument-filter").replaceChildren(all);
  for (const [key, name] of values) {
    const option = node("option", "", name);
    option.value = key;
    $("instrument-filter").append(option);
  }
  filters.instrument = values.has(previous) ? previous : "";
  $("instrument-filter").value = filters.instrument;
}
function selectionStatus() {
  for (const input of document.querySelectorAll("[data-order-key]"))
    input.checked = selectedOrders.has(input.dataset.orderKey);
  $("selected-orders-label").textContent =
    `${selectedOrders.size} đơn được chọn`;
  $("assign-payment").disabled = !selectedOrders.size;
}
function onSelect(order, checked) {
  if (checked) selectedOrders.set(orderKey(order), order);
  else selectedOrders.delete(orderKey(order));
  selectionStatus();
}
function paginate() {
  const max = Math.max(0, Math.ceil(filtered.length / PAGE_SIZE) - 1);
  page = Math.max(0, Math.min(max, page));
  const start = page * PAGE_SIZE;
  renderTable(filtered.slice(start, start + PAGE_SIZE), {
    owner: me?.role === "owner",
    selected: selectedOrders,
    onSelect,
  });
  $("page-label").textContent =
    `${filtered.length ? start + 1 : 0}–${Math.min(start + PAGE_SIZE, filtered.length)} / ${filtered.length} đơn`;
  $("previous-page").disabled = page === 0;
  $("next-page").disabled = page === max;
  selectionStatus();
}
function render() {
  try {
    const scoped = records.filter((o) =>
      selectedAccounts.includes(o.accountId),
    );
    filtered = sortOrders(filterOrders(scoped, filters), filters);
    const summary = summarize(filtered),
      context = filterOrders(scoped, { ...filters, methods: ALL });
    for (const count of document.querySelectorAll("[data-count]"))
      count.textContent = context.filter(
        (o) => o.method === count.dataset.count,
      ).length;
    const query = fold(filters.query).trim();
    missing = scoped.filter(
      (o) =>
        o[filters.basis] === null &&
        filters.methods.includes(o.method) &&
        (!filters.instrument || instrumentKey(o) === filters.instrument) &&
        (filters.status === "all" || o.status === filters.status) &&
        (!query ||
          fold(
            `${o.id} ${o.code} ${o.shop} ${o.title} ${o.accountLabel} ${o.paymentDetail}`,
          ).includes(query)),
    );
    $("selection-label").textContent =
      `${selectedAccounts.length} tài khoản · ${filters.methods.length} hình thức`;
    $("range-label").textContent =
      filters.from || filters.to
        ? `${filters.from || "Từ đầu"} đến ${filters.to || "Đến nay"}`
        : "Tất cả thời gian";
    $("total-paid").textContent = loading
      ? "—"
      : summary.count && !summary.knownPaid
        ? "Chưa rõ"
        : money(summary.paid);
    $("paid-note").textContent = summary.missingPaid
      ? `Chưa gồm ${summary.missingPaid} đơn thiếu số tiền`
      : `Từ ${summary.knownPaid} đơn có khoản đã trả`;
    $("total-orders").textContent = loading ? "—" : String(summary.count);
    $("order-note").textContent =
      (filters.basis === "paidAt"
        ? "Theo ngày thanh toán"
        : "Theo ngày đặt đơn") + " · Tách theo tài khoản";
    $("total-refund").textContent = loading
      ? "—"
      : summary.knownRefund
        ? money(summary.refunded)
        : "Chưa có";
    $("refund-note").textContent =
      `${summary.unknownRefund} đơn chưa rõ khoản hoàn`;
    $("table-count").textContent = String(filtered.length);
    $("export-csv").disabled = !filtered.length;
    renderGroups(summary, filters.methods, loaded);
    renderMissing(missing, filters.basis);
    const notes = [];
    if (summary.missingPaid)
      notes.push(
        `${summary.missingPaid} đơn thiếu tiền đã trả, chưa được cộng vào tổng.`,
      );
    if (missing.length)
      notes.push(
        `${missing.length} đơn thiếu loại ngày đang chọn; xem danh sách riêng bên dưới.`,
      );
    if (skipped)
      notes.push(`${skipped} mục checkout chưa có mã đơn, không được tính.`);
    if (
      filtered.some(
        (o) =>
          ["cancelled", "returned"].includes(o.status) && o.refunded === null,
      )
    )
      notes.push(
        "Có đơn hủy / trả hàng chưa rõ khoản hoàn. Tổng đã trả chưa trừ khoản hoàn chưa xác nhận.",
      );
    $("quality").replaceChildren(...notes.map((t) => node("p", "", t)));
    $("quality").hidden = !notes.length;
    $("table-wrap").hidden = !filtered.length;
    $("pagination").hidden = !filtered.length;
    $("empty-state").hidden = Boolean(filtered.length);
    $("classification-tools").hidden = me?.role !== "owner" || !filtered.length;
    $("empty-title").textContent = loading
      ? "Đang tải bản dữ liệu được cấp quyền…"
      : !selectedAccounts.length
        ? "Chưa chọn tài khoản Shopee"
        : !filters.methods.length
          ? "Chưa chọn hình thức thanh toán"
          : !records.length
            ? "Chưa có dữ liệu trong các tài khoản đã chọn"
            : "Không có đơn phù hợp";
    $("empty-description").textContent = !accounts.length
      ? "Quản trị cần cấp quyền hoặc cập nhật tài khoản từ tiện ích."
      : "Chọn tài khoản, khoảng ngày và hình thức trong bộ lọc. Dữ liệu được cập nhật thủ công từ tiện ích.";
    paginate();
  } catch (e) {
    invalid(e);
  }
}
async function load(refreshMetadata = true) {
  const generation = ++loadGeneration;
  loading = true;
  records = [];
  selectedOrders.clear();
  render();
  $("refresh-data").disabled = true;
  try {
    if (refreshMetadata) {
      const current = await api("/api/me");
      if (me && current.username !== me.username) {
        location.reload();
        return;
      }
      me = current;
      const data = await api("/api/accounts");
      if (generation !== loadGeneration) return;
      accounts = data.accounts;
      selectedAccounts = allAccounts
        ? accounts.map((a) => a.id)
        : selectedAccounts.filter((id) => accounts.some((a) => a.id === id));
      accountControls();
    }
    const data = await api(
      "/api/report?accountIds=" +
        encodeURIComponent(selectedAccounts.join(",")),
    );
    if (generation !== loadGeneration) return;
    records = data.orders;
    skipped = data.skipped;
    loaded = true;
    loading = false;
    instrumentOptions();
    const last = Math.max(0, ...data.accounts.map((a) => a.uploadedAt || 0));
    $("sync-title").textContent =
      `${data.accounts.length} tài khoản · ${records.length} đơn trong bản đã tải`;
    $("sync-meta").textContent = last
      ? `Website cập nhật gần nhất ${displayDate(last)} · Giờ Việt Nam`
      : "Chờ cập nhật từ tiện ích Windows.";
    page = 0;
    render();
    savePreferences();
  } catch (e) {
    if (generation === loadGeneration) {
      records = [];
      loading = false;
      render();
      show(e.message, true);
    }
  } finally {
    if (generation === loadGeneration) $("refresh-data").disabled = false;
  }
}
function changeAccounts() {
  selectedAccounts = [
    ...document.querySelectorAll("input[name=account]:checked"),
  ].map((i) => i.value);
  allAccounts =
    selectedAccounts.length === accounts.length && accounts.length > 0;
  savePreferences();
  load(false);
}
function download(rows, name) {
  const url = URL.createObjectURL(
      new Blob([makeCsv(rows)], { type: "text/csv;charset=utf-8" }),
    ),
    a = node("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
function range(value) {
  const today = vietnamDay(Date.now());
  let from = "",
    to = "";
  if (value === "month") {
    from = today.slice(0, 7) + "-01";
    to = today;
  }
  if (value === "lastmonth") {
    const d = new Date(today.slice(0, 7) + "-01T00:00:00Z");
    d.setUTCDate(0);
    to = d.toISOString().slice(0, 10);
    from = to.slice(0, 7) + "-01";
  }
  if (value === "30") {
    from = new Date(Date.parse(today) - 29 * 86400000)
      .toISOString()
      .slice(0, 10);
    to = today;
  }
  $("from").value = from;
  $("to").value = to;
  update();
}
async function openAssignment() {
  const rows = [...selectedOrders.values()],
    methods = [...new Set(rows.map((o) => o.method))];
  if (methods.length !== 1) {
    show("Chọn các đơn có cùng hình thức thanh toán để gán một nguồn.", true);
    return;
  }
  try {
    instruments = (await api("/api/admin/instruments")).instruments;
    const clear = node("option", "", "Bỏ nhãn thủ công, dùng thông tin Shopee");
    clear.value = "";
    $("assign-source").replaceChildren(clear);
    for (const source of instruments.filter(
      (i) => i.active && i.method === methods[0],
    )) {
      const o = node("option", "", source.name);
      o.value = source.id;
      $("assign-source").append(o);
    }
    $("assign-new").value = "";
    $("assign-description").textContent =
      `${rows.length} đơn · ${methodLabel(methods[0])} · có thể thuộc nhiều tài khoản`;
    $("assign-dialog").showModal();
  } catch (e) {
    show(e.message, true);
  }
}
async function applyAssignment(event) {
  event.preventDefault();
  const rows = [...selectedOrders.values()];
  if (!rows.length) return;
  $("save-assignment").disabled = true;
  try {
    let instrumentId = $("assign-source").value;
    const name = $("assign-new").value.trim();
    if (name)
      instrumentId = (
        await send("/api/admin/instruments", { method: rows[0].method, name })
      ).id;
    const byAccount = new Map();
    for (const o of rows) {
      if (!byAccount.has(o.accountId)) byAccount.set(o.accountId, []);
      byAccount.get(o.accountId).push(o.id);
    }
    for (const [accountId, ids] of byAccount)
      for (let i = 0; i < ids.length; i += 50)
        await send("/api/admin/annotations", {
          accountId,
          orderIds: ids.slice(i, i + 50),
          instrumentId: instrumentId || null,
        });
    $("assign-dialog").close();
    filters.instrument = "";
    $("instrument-filter").value = "";
    selectedOrders.clear();
    await load();
    show(`Đã phân loại ${rows.length} đơn.`);
  } catch (e) {
    show(e.message, true);
  } finally {
    $("save-assignment").disabled = false;
  }
}
function bind() {
  $("account-filters").addEventListener("change", changeAccounts);
  $("accounts-all").addEventListener("click", () => {
    for (const i of document.querySelectorAll("input[name=account]"))
      i.checked = true;
    changeAccounts();
  });
  $("accounts-none").addEventListener("click", () => {
    for (const i of document.querySelectorAll("input[name=account]"))
      i.checked = false;
    changeAccounts();
  });
  $("method-filters").addEventListener("change", update);
  for (const el of document.querySelectorAll(
    "input[name=basis],#from,#to,#status,#instrument-filter",
  ))
    el.addEventListener("change", update);
  $("search").addEventListener("input", update);
  $("order-sort").addEventListener("change", update);
  $("select-all").addEventListener("click", () => {
    for (const i of document.querySelectorAll("input[name=method]"))
      i.checked = true;
    update();
  });
  $("select-none").addEventListener("click", () => {
    for (const i of document.querySelectorAll("input[name=method]"))
      i.checked = false;
    update();
  });
  $("reset").addEventListener("click", () => {
    filters = structuredClone(DEFAULT);
    setControls();
    $("instrument-filter").value = "";
    allAccounts = true;
    selectedAccounts = accounts.map((a) => a.id);
    accountControls();
    load(false);
  });
  for (const b of document.querySelectorAll("[data-range]"))
    b.addEventListener("click", () => range(b.dataset.range));
  $("previous-page").addEventListener("click", () => {
    page--;
    paginate();
  });
  $("next-page").addEventListener("click", () => {
    page++;
    paginate();
  });
  $("export-csv").addEventListener("click", () =>
    download(filtered, `shopee-gia-dinh-${vietnamDay(Date.now())}.csv`),
  );
  $("export-missing").addEventListener("click", () =>
    download(missing, "shopee-thieu-ngay.csv"),
  );
  $("refresh-data").addEventListener("click", () => {
    show("");
    load();
  });
  $("help").addEventListener("click", () => $("help-dialog").showModal());
  $("close-help").addEventListener("click", () => $("help-dialog").close());
  $("logout").addEventListener("click", async () => {
    try {
      await api("/api/logout", { method: "POST" });
      records = [];
      clearSession();
      location.replace(pageUrl("login"));
    } catch (e) {
      show(e.message, true);
    }
  });
  $("select-page").addEventListener("click", () => {
    for (const o of filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE))
      selectedOrders.set(orderKey(o), o);
    selectionStatus();
  });
  $("clear-selected").addEventListener("click", () => {
    selectedOrders.clear();
    selectionStatus();
  });
  $("assign-payment").addEventListener("click", openAssignment);
  $("close-assign").addEventListener("click", () => $("assign-dialog").close());
  $("assign-form").addEventListener("submit", applyAssignment);
  initializeMobileDashboard();
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) location.reload();
  });
}
async function initialize() {
  me = await api("/api/me");
  preferenceKey = "shopee-family-v3-" + me.username;
  $("manage").hidden = me.role !== "owner";
  const badge = document.querySelector(".local-badge");
  if (badge)
    badge.textContent =
      me.name +
      " · " +
      (me.role === "owner"
        ? "Quản trị"
        : me.role === "family"
          ? "Xem gia đình"
          : "Tài khoản được giao");
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey) || "null");
    if (
      saved?.filters &&
      ["createdAt", "paidAt"].includes(saved.filters.basis) &&
      Array.isArray(saved.filters.methods) &&
      saved.filters.methods.every((m) => ALL.includes(m))
    ) {
      validateFilters(saved.filters);
      filters = { ...DEFAULT, ...saved.filters, query: "" };
      selectedAccounts = Array.isArray(saved.selectedAccounts)
        ? saved.selectedAccounts
        : [];
      allAccounts = saved.allAccounts !== false;
    }
  } catch {}
  makeMethodFilters(filters.methods);
  setControls();
  bind();
  await load();
}
initialize().catch((e) => show(e.message, true));
