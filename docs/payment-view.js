const element = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
export function fillPaymentGroups(
  container,
  summary,
  selected,
  hasSnapshot,
  formatMoney,
) {
  const open = new Set(
      [...container.querySelectorAll("details[open]")].map(
        (d) => d.dataset.method,
      ),
    ),
    fragment = document.createDocumentFragment();
  if (!hasSnapshot || !selected.length) {
    fragment.append(
      element(
        "p",
        "summary-empty",
        hasSnapshot
          ? "Chọn ít nhất một hình thức thanh toán."
          : "Thống kê xuất hiện sau khi có dữ liệu.",
      ),
    );
    container.replaceChildren(fragment);
    return;
  }
  for (const group of summary.groups.filter((g) => selected.includes(g.id))) {
    const details = element("details", "payment-group");
    details.dataset.method = group.id;
    details.dataset.empty = String(group.count === 0);
    details.open = open.has(group.id);
    const heading = element("summary");
    const row = element("div", "method-summary-row"),
      name = element("div", "name"),
      dot = element("span", "method-dot");
    dot.style.backgroundColor = group.color;
    dot.setAttribute("aria-hidden", "true");
    name.append(dot, element("span", "", group.label));
    const track = element("div", "bar-track"),
      bar = element("div", "bar");
    bar.style.backgroundColor = group.color;
    bar.style.width = `${summary.paid ? (group.paid / summary.paid) * 100 : 0}%`;
    track.append(bar);
    row.append(
      name,
      element("span", "count", `${group.count} đơn`),
      track,
      element(
        "span",
        "amount",
        group.count && !group.knownPaid ? "Chưa rõ" : formatMoney(group.paid),
      ),
    );
    heading.append(
      row,
      element(
        "span",
        "payment-expand-hint",
        `${group.instruments.length} thẻ / nguồn · Mở chi tiết`,
      ),
    );
    details.append(heading);
    const list = element("div", "instrument-rows");
    for (const source of group.instruments) {
      const line = element("div", "instrument-line"),
        label = element("div", "instrument-label");
      label.append(element("strong", "", source.label));
      if (source.accountLabel)
        label.append(element("small", "", source.accountLabel));
      label.append(
        element(
          "small",
          "source-badge",
          source.source === "manual"
            ? "Gán thủ công"
            : source.source === "api"
              ? "Thông tin Shopee"
              : "Chưa có thông tin chi tiết",
        ),
      );
      const amount = element("div", "instrument-amount");
      amount.append(
        element(
          "strong",
          "",
          source.count && !source.knownPaid
            ? "Chưa rõ"
            : formatMoney(source.paid),
        ),
        element("small", "", `${source.count} đơn`),
      );
      line.append(label, amount);
      list.append(line);
    }
    if (!group.instruments.length)
      list.append(element("p", "muted", "Không có đơn trong bộ lọc."));
    details.append(list);
    fragment.append(details);
  }
  container.replaceChildren(fragment);
}
