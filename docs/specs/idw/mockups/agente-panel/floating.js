// Superficies flotantes de la maqueta. Tres piezas con la misma anatomia:
// tooltip (que hace y con que tecla), ficha (que es esto) y menu (que puedo elegir).
let menu, card, tip, tipTimer, cardTimer, lastTip = 0;
const kbd = (keys) => (keys ? `<span class="keys">${keys.split("+").map((k) => `<kbd>${k}</kbd>`).join("")}</span>` : "");

function place(node, anchor, align = "start", gap = 6) {
  const r = anchor.getBoundingClientRect(), w = node.offsetWidth, h = node.offsetHeight, vw = document.documentElement.clientWidth;
  let x = align === "end" ? r.right - w : align === "center" ? r.left + r.width / 2 - w / 2 : r.left, y = r.bottom + gap;
  if (align === "side") { x = r.right + gap + 4; y = r.top - 6; if (x + w > vw - 8) x = r.left - w - gap; }
  const above = align !== "side" && y + h > innerHeight - 8;
  if (above) y = r.top - h - gap;
  x = Math.max(8, Math.min(x, vw - w - 8));
  y = Math.max(8, Math.min(y, innerHeight - h - 8));
  node.style.left = x + "px";
  node.style.top = y + "px";
  node.dataset.side = above ? "above" : "below";
  node.style.transformOrigin = `${Math.round(r.left + r.width / 2 - x)}px ${above ? "100%" : "0"}`;
  node.style.setProperty("--arrow", `${Math.max(10, Math.min(w - 10, r.left + r.width / 2 - x))}px`);
}

function ib(html, label, run, attrs = "", cls = "", more = {}) {
  const b = el(`<button class="ib ${cls}" aria-label="${label}" ${attrs.replace("disabled", 'aria-disabled="true"')}>${html}</button>`);
  b.dataset.tip = label;
  if (more.keys) b.dataset.keys = more.keys;
  if (more.why && b.getAttribute("aria-disabled")) b.dataset.why = more.why;
  b.onclick = (e) => { e.stopPropagation(); hideTip(); if (!b.getAttribute("aria-disabled")) run?.(b); };
  return b;
}

/* Tooltip */
function hideTip() { clearTimeout(tipTimer); if (tip) { tip.remove(); tip = null; lastTip = Date.now(); } }
function showTip(anchor) {
  hideTip();
  const wait = Date.now() - lastTip < 500 ? 0 : 450;
  tipTimer = setTimeout(() => {
    if (!anchor.isConnected || anchor.getAttribute("aria-expanded") === "true" || (menu && !menu.contains(anchor))) return;
    const d = anchor.dataset;
    if (anchor.rich) { tip = el(`<div class="tip rich" role="tooltip">${anchor.rich}</div>`); document.body.append(tip); return place(tip, anchor, "center", 8); }
    tip = el(`<div class="tip" role="tooltip"><div><span>${d.tip}</span>${kbd(d.keys)}</div>${d.why ? `<p class="why-off">${d.why}</p>` : ""}</div>`);
    document.body.append(tip);
    place(tip, anchor, "center", 8);
  }, wait);
}

/* Ficha: aparece al detenerse y deja entrar el puntero */
function closeCard() { clearTimeout(cardTimer); card?.remove(); card = null; }
function hover(anchor, build, align = "start", delay = 420) {
  anchor.addEventListener("mouseenter", () => {
    clearTimeout(cardTimer);
    if (card?.owner === anchor || menu) return;
    cardTimer = setTimeout(() => openCard(anchor, build, align), delay);
  });
  anchor.addEventListener("mouseleave", leaveCard);
  anchor.addEventListener("focus", () => { if (anchor.matches(":focus-visible")) openCard(anchor, build, align); });
  anchor.addEventListener("blur", leaveCard);
}
function leaveCard() { clearTimeout(cardTimer); if (card && !card.pinned) cardTimer = setTimeout(closeCard, 180); }
function openCard(anchor, build, align, pinned = false) {
  closeCard(); hideTip();
  if (!anchor.isConnected) return;
  card = el('<div class="float card-pop" role="dialog"></div>');
  card.innerHTML = build();
  card.owner = anchor; card.pinned = pinned;
  card.onmouseenter = () => clearTimeout(cardTimer);
  card.onmouseleave = leaveCard;
  document.body.append(card);
  place(card, anchor, align);
}

/* Menu */
function closeMenu(focusBack) {
  if (!menu) return;
  const owner = menu.owner;
  menu.remove(); menu = null;
  owner?.setAttribute?.("aria-expanded", "false");
  if (focusBack) owner?.focus?.();
}
// spec: { head, meta, groups: [{ title, tiles, items: [{ icon, label, desc, keys, hint, current, preview, action, run }] }], foot }
function openMenu(anchor, spec, align = "start", point) {
  closeMenu(); closeCard(); hideTip();
  menu = el('<div class="float menu" role="menu"></div>');
  menu.owner = anchor;
  if (spec.head) menu.append(el(`<header><strong>${spec.head}</strong><span>${spec.meta || ""}</span></header>`));
  for (const group of spec.groups) {
    const box = el(`<div class="mgroup ${group.tiles ? "tiles" : ""} ${group.cls || ""}" role="group"></div>`);
    if (group.title) box.append(el(`<h5>${group.title}</h5>`));
    for (const it of group.items) {
      const b = el(`<button role="${"current" in it ? "menuitemradio" : "menuitem"}" ${"current" in it ? `aria-checked="${!!it.current}"` : ""}>${it.icon ? `<i class="mi">${it.icon}</i>` : ""}<span class="mt"><span>${it.label}</span>${it.desc ? `<small>${it.desc}</small>` : ""}${it.preview ? `<code>${it.preview}</code>` : ""}</span>${it.action ? `<em>${it.action}</em>` : ""}${it.hint ? `<small class="hint">${it.hint}</small>` : ""}${kbd(it.keys)}${it.current && !group.tiles ? icon("check") : ""}</button>`);
      if (it.off) { b.setAttribute("aria-disabled", "true"); b.setAttribute("aria-label", it.off); b.dataset.tip = it.off; }
      b.onclick = (e) => { e.stopPropagation(); if (it.off) return; closeMenu(); it.run?.(); };
      if (!it.side) { box.append(b); continue; }
      const row = el('<div class="mrow"></div>');
      const side = el(`<button role="menuitemcheckbox" class="side" aria-checked="${it.side.on}" aria-label="${it.side.label}" data-tip="${it.side.label}">${it.side.icon}</button>`);
      side.onclick = (e) => { e.stopPropagation(); hideTip(); it.side.run(); };
      row.append(b, side);
      box.append(row);
    }
    menu.append(box);
  }
  if (spec.foot) menu.append(el(`<footer>${spec.foot}</footer>`));
  document.body.append(menu);
  anchor.setAttribute?.("aria-expanded", "true");
  place(menu, point ? { getBoundingClientRect: () => new DOMRect(point.x, point.y, 0, 0) } : anchor, point ? "start" : align, point ? 2 : 6);
  (menu.querySelector('[aria-checked="true"]') || menu.querySelector("button"))?.focus({ preventScroll: true });
}

document.addEventListener("mouseover", (e) => { const a = e.target.closest?.("[data-tip]"); if (a && !a.contains(e.relatedTarget)) showTip(a); });
document.addEventListener("mouseout", (e) => { const a = e.target.closest?.("[data-tip]"); if (a && !a.contains(e.relatedTarget)) hideTip(); });
document.addEventListener("focusin", (e) => { if (e.target.matches("[data-tip]:focus-visible")) showTip(e.target); });
document.addEventListener("focusout", hideTip);
document.addEventListener("click", (e) => { const path = e.composedPath(); if (menu && !path.includes(menu)) closeMenu(); if (card && !path.includes(card)) closeCard(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { closeMenu(true); closeCard(); hideTip(); return; }
  if (!menu) return;
  const items = [...menu.querySelectorAll("button")], at = items.indexOf(document.activeElement);
  const to = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: -1 }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  items.at(to % items.length).focus();
});
