const status = document.getElementById("status");
const buttons = Array.from(document.querySelectorAll("button"));

// Everything that touches the page runs in this one self-contained function,
// because chrome.scripting injects a function without its surrounding scope.
function markerOps(op, payload) {
  const COLORS = { green: "#c9dcb4", pink: "#efcdce" };
  const SKIP = "script, style, noscript, textarea, input, select, [contenteditable]:not([contenteditable='false'])";
  const CONTEXT = 32;

  function textNodes() {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const list = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.parentElement && !node.parentElement.closest(SKIP)) list.push(node);
    }
    return list;
  }

  // The page's visible text as one string, with each text node's start offset.
  function pageText() {
    const nodes = textNodes();
    const starts = [];
    let text = "";
    nodes.forEach((n) => { starts.push(text.length); text += n.data; });
    return { nodes, starts, text };
  }

  function wrap(range, color) {
    const nodes = textNodes().filter((n) => range.intersectsNode(n));
    let count = 0;
    nodes.reverse().forEach((node) => {
      const start = node === range.startContainer ? range.startOffset : 0;
      const end = node === range.endContainer ? range.endOffset : node.length;
      if (start >= end || !node.data.slice(start, end).trim()) return; // blanks between blocks and table cells stay as they are
      const existing = node.parentElement.closest("[data-text-marker-extension]");
      if (existing) {
        existing.dataset.textMarkerExtension = color;
        existing.style.setProperty("background-color", COLORS[color], "important");
        count += 1;
        return;
      }
      const selectedText = start === 0 ? node : node.splitText(start);
      if (end - start < selectedText.length) selectedText.splitText(end - start);
      const marker = document.createElement("span");
      marker.dataset.textMarkerExtension = color;
      marker.style.setProperty("background-color", COLORS[color], "important");
      marker.style.setProperty("color", "#23281f", "important"); // readable on dark pages too
      marker.style.setProperty("border-radius", "2px");
      selectedText.parentNode.insertBefore(marker, selectedText);
      marker.appendChild(selectedText);
      count += 1;
    });
    return count;
  }

  function anchorFor(range, color) {
    const { nodes, starts, text } = pageText();
    const at = (container, offset) => {
      const i = nodes.indexOf(container);
      return i < 0 ? -1 : starts[i] + offset;
    };
    let from = at(range.startContainer, range.startOffset);
    let to = at(range.endContainer, range.endOffset);
    if (from < 0 || to < 0) {
      const inside = nodes.map((n, i) => [n, i]).filter(([n]) => range.intersectsNode(n));
      if (!inside.length) return null;
      const [first, fi] = inside[0];
      const [last, li] = inside[inside.length - 1];
      from = from < 0 ? starts[fi] + (first === range.startContainer ? range.startOffset : 0) : from;
      to = to < 0 ? starts[li] + (last === range.endContainer ? range.endOffset : last.length) : to;
    }
    const quote = text.slice(from, to);
    if (!quote.trim()) return null;
    return { color, quote, prefix: text.slice(Math.max(0, from - CONTEXT), from), suffix: text.slice(to, to + CONTEXT) };
  }

  function rangeFor(anchor) {
    const { nodes, starts, text } = pageText();
    let from = -1;
    const full = anchor.prefix + anchor.quote + anchor.suffix;
    const hit = text.indexOf(full);
    if (hit >= 0) from = hit + anchor.prefix.length;
    else from = text.indexOf(anchor.quote);
    if (from < 0) return null;
    const to = from + anchor.quote.length;
    const locate = (pos, isEnd) => {
      for (let i = 0; i < nodes.length; i += 1) {
        const s = starts[i], e = s + nodes[i].length;
        if (pos < e || (isEnd && pos === e)) return [nodes[i], pos - s];
      }
      return null;
    };
    const a = locate(from, false), b = locate(to, true);
    if (!a || !b) return null;
    const range = document.createRange();
    range.setStart(a[0], a[1]);
    range.setEnd(b[0], b[1]);
    return range;
  }

  if (op === "apply") {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return { count: 0 };
    const range = selection.getRangeAt(0);
    const anchor = anchorFor(range, payload);
    const count = wrap(range, payload);
    selection.removeAllRanges();
    return { count, anchor: count ? anchor : null };
  }
  if (op === "restore") {
    if (document.querySelector("[data-text-marker-extension]")) return { restored: 0 };
    let restored = 0;
    for (const anchor of payload || []) {
      const range = rangeFor(anchor);
      if (range && wrap(range, anchor.color)) restored += 1;
    }
    return { restored };
  }
  if (op === "clear") {
    const markers = document.querySelectorAll("[data-text-marker-extension]");
    markers.forEach((marker) => {
      const parent = marker.parentNode;
      while (marker.firstChild) parent.insertBefore(marker.firstChild, marker);
      parent.removeChild(marker);
      parent.normalize();
    });
    return { count: markers.length };
  }
  return null;
}

// Highlights are kept on this device only, per page address (without the #part).
const pageKey = (url) => { try { const u = new URL(url); u.hash = ""; return "page:" + u.href; } catch { return ""; } };
async function loadSaved(key) { return key ? (await chrome.storage.local.get(key))[key] || [] : []; }
async function setSaved(key, list) {
  if (!key) return;
  if (list.length) await chrome.storage.local.set({ [key]: list.slice(-200) });
  else await chrome.storage.local.remove(key);
}

async function runOnActiveTab(op, payload, quiet) {
  if (!quiet) { status.textContent = ""; status.classList.remove("error"); }
  buttons.forEach((button) => { button.disabled = true; });
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || tab.id === undefined) throw new Error("زبانهٔ فعالی پیدا نشد.");
    const [injection] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: markerOps, args: [op, payload ?? null] });
    return { tab, result: injection.result };
  } catch (error) {
    if (quiet) return null;
    const message = error instanceof Error ? error.message : String(error);
    status.textContent = /showing error page|Cannot access (?:contents of|a \w+:\/\/)|cannot be scripted/i.test(message)
      ? "این صفحه، صفحهٔ خطا یا صفحهٔ داخلی مرورگر است و نمی‌شود آن را هایلایت کرد. یک صفحهٔ وب معمولی را امتحان کنید."
      : message || "دسترسی به این صفحه ممکن نشد.";
    status.classList.add("error");
    return null;
  } finally {
    buttons.forEach((button) => { button.disabled = false; });
  }
}

async function highlight(color, done) {
  const out = await runOnActiveTab("apply", color);
  if (!out || status.classList.contains("error")) return;
  if (!out.result.count) { status.textContent = "اول متنی را در صفحه انتخاب کنید."; return; }
  const key = pageKey(out.tab.url);
  if (out.result.anchor) await setSaved(key, [...(await loadSaved(key)), out.result.anchor]);
  status.textContent = done;
}

document.getElementById("green").addEventListener("click", () => highlight("green", "هایلایت سبز اضافه و ذخیره شد."));
document.getElementById("pink").addEventListener("click", () => highlight("pink", "هایلایت صورتی اضافه و ذخیره شد."));

document.getElementById("clear").addEventListener("click", async () => {
  const out = await runOnActiveTab("clear");
  if (!out || status.classList.contains("error")) return;
  const key = pageKey(out.tab.url);
  const had = (await loadSaved(key)).length;
  await setSaved(key, []);
  status.textContent = out.result.count || had ? "هایلایت‌های این صفحه پاک شدند." : "این صفحه هایلایتی ندارد.";
});

// Opening the popup shows this page's saved highlights again.
(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const saved = tab ? await loadSaved(pageKey(tab.url)) : [];
  if (!saved.length) return;
  const out = await runOnActiveTab("restore", saved, true);
  if (out && out.result.restored) status.textContent = `${String(out.result.restored).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[d])} هایلایت ذخیره‌شده دوباره نشان داده شد.`;
})();
