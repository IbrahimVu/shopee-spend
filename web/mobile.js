import { STATUS, methodLabel } from "./core/methods.js";
import { displayDate } from "./core/csv.js";

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
const icons = {
  overview:
    '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  payments:
    '<rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="M3 10h18M7 15h4"/>',
  orders:
    '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2h6v2M9 10h6M9 14h6M9 18h3"/>',
  filters:
    '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3" fill="currentColor"/><circle cx="15" cy="17" r="3" fill="currentColor"/>',
  settings:
    '<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>',
};
function icon(name) {
  const span = el("span", "mobile-icon");
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
  return span;
}
// The same full financial fields are available in a compact, expandable row.
export function mobileOrderCard(
  order,
  formatMoney,
  selection = null,
  showAccount = false,
) {
  const card = el("article", "order-card compact-order"),
    details = el("details"),
    summary = el("summary"),
    title = el("div", "compact-order-title"),
    amount = el("div", "compact-order-amount");
  title.append(
    el(
      "strong",
      "",
      `${showAccount && order.accountLabel ? order.accountLabel + " · " : ""}${order.shop || order.code}`,
    ),
    el(
      "span",
      "compact-order-meta",
      `${methodLabel(order.method)} · ${order.paymentDetail || "Chưa rõ thẻ / nguồn"}`,
    ),
  );
  const basis =
    document.querySelector("input[name=basis]:checked")?.value || "createdAt";
  const shortDate =
    order[basis] === null
      ? "Chưa rõ ngày"
      : new Intl.DateTimeFormat("vi-VN", {
          timeZone: "Asia/Ho_Chi_Minh",
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
        }).format(order[basis]);
  amount.append(
    el("strong", "", formatMoney(order.paid)),
    el(
      "span",
      "compact-order-meta",
      `${basis === "paidAt" ? "Trả" : "Đặt"}: ${shortDate}`,
    ),
  );
  summary.append(title, amount);
  const body = el("div", "compact-order-detail"),
    link = el("a", "order-link", order.code);
  link.href = `https://shopee.vn/user/purchase/order/${order.id}`;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  body.append(
    link,
    el("span", `status-tag ${order.status}`, STATUS[order.status]),
  );
  if (order.title) body.append(el("p", "card-product", order.title));
  const fields = el("dl");
  const field = (name, value) =>
    fields.append(el("dt", "", name), el("dd", "", value));
  if (order.accountLabel) field("Tài khoản", order.accountLabel);
  field(
    "Thanh toán",
    `${methodLabel(order.method)} · ${order.paymentDetail || "Chưa xác định thẻ / nguồn"}`,
  );
  field("Ngày đặt", displayDate(order.createdAt) || "Chưa rõ");
  field("Ngày trả tiền", displayDate(order.paidAt) || "Chưa rõ");
  field(
    "Hoàn xác nhận",
    order.refunded === null ? "Chưa có thông tin" : formatMoney(order.refunded),
  );
  body.append(fields);
  details.append(summary, body);
  card.append(details);
  if (selection) {
    card.classList.add("selectable");
    card.append(selection);
  }
  return card;
}

export function initializeMobileDashboard() {
  const $ = (id) => document.getElementById(id);
  if ($("mobile-navigation")) return;
  const isExtension = Boolean($("local-account")),
    media = matchMedia("(max-width:900px)");
  document.body.dataset.mobileView = "overview";
  const heading = document.querySelector("h1"),
    desktopTitle = heading.textContent;
  const titles = {
    overview: desktopTitle,
    payments: "Phân tích thanh toán",
    orders: "Chi tiết đơn hàng",
  };
  const updateHeading = () => {
    heading.textContent = media.matches
      ? titles[document.body.dataset.mobileView]
      : desktopTitle;
  };
  heading.setAttribute("aria-live", "polite");
  const filterDialog = el("dialog", "mobile-sheet filter-dialog");
  filterDialog.id = "filter-dialog";
  filterDialog.setAttribute("aria-labelledby", "mobile-filter-title");
  filterDialog.innerHTML =
    '<div class="mobile-sheet-heading"><h2 id="mobile-filter-title">Bộ lọc báo cáo</h2><button id="close-filters" class="button secondary" type="button">Đóng</button></div><div id="filter-slot" class="mobile-sheet-body"></div><div class="mobile-sheet-footer"><button id="apply-filters" class="button primary" type="button">Xem kết quả</button></div>';
  const settings = el("dialog", "mobile-sheet mobile-settings");
  settings.id = "mobile-settings";
  settings.setAttribute("aria-labelledby", "mobile-settings-title");
  settings.innerHTML = `<div class="mobile-sheet-heading"><h2 id="mobile-settings-title">${isExtension ? "Tài khoản & đồng bộ" : "Tài khoản & tùy chọn"}</h2><button id="close-mobile-settings" class="button secondary" type="button">Đóng</button></div><div id="mobile-settings-content" class="mobile-sheet-body"></div>`;
  document.body.append(filterDialog, settings);
  const menu = el("button", "mobile-menu-button");
  menu.id = "mobile-menu";
  menu.type = "button";
  menu.setAttribute(
    "aria-label",
    isExtension ? "Tài khoản và đồng bộ" : "Tài khoản và tùy chọn",
  );
  menu.append(icon("settings"));
  document.querySelector(".topbar").append(menu);
  const tools = el("div", "mobile-report-tools");
  tools.innerHTML =
    '<button id="open-filters" class="mobile-context-button" type="button"><span id="mobile-scope-label"></span><span class="mobile-filter-label">Lọc</span></button><div class="mobile-quick-ranges" aria-label="Chọn nhanh khoảng thời gian"></div>';
  document.querySelector(".report").prepend(tools);
  const quick = tools.querySelector(".mobile-quick-ranges");
  for (const [range, text] of [
    ["all", "Tất cả"],
    ["month", "Tháng này"],
    ["lastmonth", "Tháng trước"],
    ["30", "30 ngày"],
  ]) {
    const b = el("button", "mobile-range", text);
    b.type = "button";
    b.dataset.quickRange = range;
    b.addEventListener("click", () =>
      document.querySelector(`.presets [data-range="${range}"]`).click(),
    );
    quick.append(b);
  }
  const nav = el("nav", "mobile-navigation");
  nav.id = "mobile-navigation";
  nav.setAttribute("aria-label", "Báo cáo chi tiêu");
  const buttons = [];
  for (const [view, label] of [
    ["overview", "Tổng quan"],
    ["payments", "Thanh toán"],
    ["orders", "Đơn hàng"],
    ["filters", "Bộ lọc"],
  ]) {
    const b = el("button", "mobile-nav-button");
    b.type = "button";
    b.dataset.mobileTarget = view;
    b.append(icon(view), el("span", "", label));
    b.addEventListener("click", () => {
      if (view === "filters") {
        filterDialog.showModal();
        return;
      }
      // Returning to a section restores its scroll position, avoiding another long scroll.
      positions[document.body.dataset.mobileView] = window.scrollY;
      document.body.dataset.mobileView = view;
      updateHeading();
      for (const button of buttons) {
        if (button.dataset.mobileTarget === view)
          button.setAttribute("aria-current", "page");
        else button.removeAttribute("aria-current");
      }
      window.scrollTo({ top: positions[view] || 0, behavior: "instant" });
    });
    buttons.push(b);
    nav.append(b);
  }
  const positions = {};
  buttons[0].setAttribute("aria-current", "page");
  document.body.append(nav);
  $("open-filters").addEventListener("click", () => filterDialog.showModal());
  $("close-filters").addEventListener("click", () => filterDialog.close());
  $("apply-filters").addEventListener("click", () => {
    filterDialog.close();
    window.scrollTo({ top: 0, behavior: "instant" });
  });
  menu.addEventListener("click", () => settings.showModal());
  $("close-mobile-settings").addEventListener("click", () => settings.close());
  // Move existing controls rather than duplicating them: values, permissions and listeners stay intact.
  const movable = [
    $("report-filters"),
    ...(isExtension ? [document.querySelector(".account-switcher")] : []),
    document.querySelector(".top-actions"),
    document.querySelector(".sync-card"),
  ];
  if (isExtension)
    movable.push(
      $("scan-cache-note"),
      $("auto-sync-panel"),
      $("website-connection"),
      document.querySelector("footer"),
    );
  const locations = movable.filter(Boolean).map((node) => {
    const marker = document.createComment("desktop control position");
    node.before(marker);
    return { node, marker };
  });
  const move = () => {
    updateHeading();
    if (!media.matches) {
      filterDialog.close();
      settings.close();
    }
    for (const { node, marker } of locations) {
      if (media.matches)
        (node === $("report-filters")
          ? $("filter-slot")
          : $("mobile-settings-content")
        ).append(node);
      else marker.after(node);
    }
  };
  move();
  media.addEventListener("change", move);
  const emptyToggle = el(
    "button",
    "mobile-empty-toggle",
    "Hiện hình thức chưa có đơn",
  );
  emptyToggle.type = "button";
  emptyToggle.setAttribute("aria-expanded", "false");
  emptyToggle.addEventListener("click", () => {
    const expanded = document
      .querySelector(".methods-panel")
      .classList.toggle("mobile-show-empty");
    emptyToggle.setAttribute("aria-expanded", String(expanded));
    emptyToggle.textContent = expanded
      ? "Ẩn hình thức chưa có đơn"
      : "Hiện hình thức chưa có đơn";
  });
  $("method-summary").after(emptyToggle);
  const status = el("p", "mobile-data-status");
  tools.before(status);
  const sync = () => {
    const account =
      $("local-account")?.selectedOptions[0]?.textContent ||
      $("selection-label").textContent;
    $("mobile-scope-label").textContent =
      `${account} · ${$("range-label").textContent}`;
    $("apply-filters").textContent =
      `Xem ${$("total-orders").textContent === "—" ? "" : $("total-orders").textContent + " đơn · "}${$("total-paid").textContent}`;
    status.textContent = $("sync-meta").textContent.match(
      /\d{2}:\d{2}[^·]*/,
    )?.[0]
      ? `Cập nhật ${$("sync-meta")
          .textContent.match(/\d{2}:\d{2}[^·]*/)[0]
          .trim()} · giờ Việt Nam`
      : $("sync-title").textContent;
    status.title = $("sync-meta").textContent;
    emptyToggle.hidden = !$("method-summary").querySelector(
      '[data-empty="true"]',
    );
    const from = $("from").value,
      to = $("to").value;
    const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
    const last = new Date(today.slice(0, 7) + "-01T00:00:00Z");
    last.setUTCDate(0);
    const lastTo = last.toISOString().slice(0, 10);
    const ranges = {
      all: ["", ""],
      month: [today.slice(0, 7) + "-01", today],
      lastmonth: [lastTo.slice(0, 7) + "-01", lastTo],
      30: [
        new Date(Date.parse(today) - 29 * 86400000).toISOString().slice(0, 10),
        today,
      ],
    };
    for (const button of quick.children)
      button.setAttribute(
        "aria-pressed",
        String(
          ranges[button.dataset.quickRange][0] === from &&
            ranges[button.dataset.quickRange][1] === to,
        ),
      );
  };
  const observer = new MutationObserver(sync);
  for (const id of [
    "selection-label",
    "range-label",
    "total-paid",
    "total-orders",
    "sync-title",
    "sync-meta",
    "local-account",
    "method-summary",
  ])
    if ($(id))
      observer.observe($(id), {
        childList: true,
        subtree: true,
        characterData: true,
      });
  sync();
}
