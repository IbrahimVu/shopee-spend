import { mobileOrderCard } from "./mobile.js";
import { METHODS, STATUS, methodLabel } from "./core/methods.js";
import { displayDate } from "./core/csv.js";
import { orderKey } from "./core/report.js";
import { fillPaymentGroups } from "./payment-view.js";
export const $ = (id) => document.getElementById(id);
const formatter = new Intl.NumberFormat("vi-VN", {
  style: "currency",
  currency: "VND",
  maximumFractionDigits: 0,
});
export const money = (value) =>
  value === null ? "Chưa rõ" : formatter.format(value);
export function node(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}
export function makeMethodFilters(selected) {
  const f = document.createDocumentFragment();
  for (const m of METHODS) {
    const label = node("label", "method-option"),
      input = node("input");
    input.type = "checkbox";
    input.name = "method";
    input.value = m.id;
    input.checked = selected.includes(m.id);
    input.setAttribute("aria-label", m.label);
    const dot = node("span", "method-dot");
    dot.style.backgroundColor = m.color;
    const count = node("span", "method-count", "0");
    count.dataset.count = m.id;
    label.append(input, dot, node("span", "method-name", m.label), count);
    f.append(label);
  }
  $("method-filters").replaceChildren(f);
}
export function renderGroups(summary, selected, hasData) {
  fillPaymentGroups($("method-summary"), summary, selected, hasData, money);
  $("group-count").textContent =
    `${summary.groups.filter((g) => g.count).length} hình thức có đơn`;
}
function link(order) {
  const a = node("a", "order-link", order.code);
  a.href = `https://shopee.vn/user/purchase/order/${order.id}`;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}
function select(order, options) {
  const label = node("label", "order-select"),
    input = node("input");
  input.type = "checkbox";
  input.dataset.orderKey = orderKey(order);
  input.checked = options.selected.has(orderKey(order));
  input.setAttribute(
    "aria-label",
    `Chọn ${order.code} của ${order.accountLabel}`,
  );
  input.addEventListener("change", () =>
    options.onSelect(order, input.checked),
  );
  label.append(input, node("span", "sr-only", "Chọn đơn"));
  return label;
}
export function renderTable(
  rows,
  options = { owner: false, selected: new Map(), onSelect: () => {} },
) {
  const table = document.createDocumentFragment(),
    cards = document.createDocumentFragment();
  for (const order of rows) {
    const tr = node("tr"),
      account = node("td", "account-cell");
    account.append(
      node("strong", "", order.accountLabel),
      node("small", "order-subtitle", order.accountId),
    );
    const title = node("td");
    if (options.owner) title.append(select(order, options));
    title.append(link(order), node("span", "order-subtitle", order.shop));
    const method = node("td", "method-cell");
    method.append(
      node("span", "", methodLabel(order.method)),
      node(
        "small",
        "order-subtitle",
        order.paymentDetail || "Chưa xác định thẻ / nguồn",
      ),
    );
    const status = node("td");
    status.append(
      node("span", "status-tag " + order.status, STATUS[order.status]),
    );
    tr.append(
      account,
      title,
      method,
      node("td", "date-cell", displayDate(order.createdAt) || "Chưa rõ"),
      node("td", "date-cell", displayDate(order.paidAt) || "Chưa rõ"),
      node("td", "numeric", money(order.paid)),
      node(
        "td",
        "numeric muted",
        order.refunded === null ? "Chưa rõ" : money(order.refunded),
      ),
      status,
    );
    table.append(tr);
    const card = mobileOrderCard(
      order,
      money,
      options.owner ? select(order, options) : null,
      true,
    );
    cards.append(card);
  }
  $("orders-body").replaceChildren(table);
  $("mobile-orders").replaceChildren(cards);
  $("mobile-orders").hidden = !rows.length;
}
export function renderMissing(rows, basis) {
  $("missing-dates").hidden = !rows.length;
  $("missing-title").textContent =
    `${rows.length} đơn thiếu ${basis === "paidAt" ? "ngày thanh toán" : "ngày đặt đơn"}`;
  const f = document.createDocumentFragment();
  for (const order of rows.slice(0, 20)) {
    const li = node("li");
    li.append(
      link(order),
      document.createTextNode(
        ` · ${order.accountLabel} · ${money(order.paid)}`,
      ),
    );
    f.append(li);
  }
  if (rows.length > 20)
    f.append(
      node(
        "li",
        "muted",
        `Còn ${rows.length - 20} đơn khác; xuất CSV để xem đầy đủ.`,
      ),
    );
  $("missing-list").replaceChildren(f);
}
