const status = document.getElementById("status");
const buttons = Array.from(document.querySelectorAll("button"));

async function runOnActiveTab(func, args) {
  status.textContent = "";
  status.classList.remove("error");
  buttons.forEach((button) => {
    button.disabled = true;
  });

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || tab.id === undefined) {
      throw new Error("No active tab is available.");
    }

    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func,
      args
    });
    return injection.result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    status.textContent = /showing error page|Cannot access (?:contents of|a chrome:\/\/)/i.test(message)
      ? "This page is a browser error or restricted page and can't be highlighted. Try a webpage that loads normally."
      : message || "Could not access this page.";
    status.classList.add("error");
    return null;
  } finally {
    buttons.forEach((button) => {
      button.disabled = false;
    });
  }
}

function applyHighlight(color) {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    return { count: 0 };
  }

  const selectedRange = selection.getRangeAt(0);
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const textNodes = [];

  while (walker.nextNode()) {
    const node = walker.currentNode;
    const parent = node.parentElement;
    if (
      parent &&
      !parent.closest("script, style, noscript, textarea, input, select, [contenteditable]:not([contenteditable='false'])") &&
      selectedRange.intersectsNode(node)
    ) {
      textNodes.push(node);
    }
  }

  let count = 0;
  textNodes.reverse().forEach((node) => {
    const start = node === selectedRange.startContainer ? selectedRange.startOffset : 0;
    const end = node === selectedRange.endContainer ? selectedRange.endOffset : node.length;
    if (start >= end) {
      return;
    }

    const existing = node.parentElement.closest("[data-text-marker-extension]");
    if (existing) {
      existing.dataset.textMarkerExtension = color;
      existing.style.setProperty("background-color", color === "green" ? "#c9f3a5" : "#ffc0d5", "important");
      count += 1;
      return;
    }

    const selectedText = start === 0 ? node : node.splitText(start);
    if (end - start < selectedText.length) {
      selectedText.splitText(end - start);
    }

    const marker = document.createElement("span");
    marker.dataset.textMarkerExtension = color;
    marker.style.setProperty("background-color", color === "green" ? "#c9f3a5" : "#ffc0d5", "important");
    marker.style.setProperty("color", "inherit", "important");
    marker.style.setProperty("border-radius", "2px");
    selectedText.parentNode.insertBefore(marker, selectedText);
    marker.appendChild(selectedText);
    count += 1;
  });

  selection.removeAllRanges();
  return { count };
}

function clearHighlights() {
  const markers = document.querySelectorAll("[data-text-marker-extension]");
  const count = markers.length;
  markers.forEach((marker) => {
    const parent = marker.parentNode;
    while (marker.firstChild) {
      parent.insertBefore(marker.firstChild, marker);
    }
    parent.removeChild(marker);
  });
  return { count };
}

document.getElementById("green").addEventListener("click", async () => {
  const result = await runOnActiveTab(applyHighlight, ["green"]);
  if (result && !status.classList.contains("error")) {
    status.textContent = result.count ? "Green highlight added." : "Select some text on the page first.";
  }
});

document.getElementById("pink").addEventListener("click", async () => {
  const result = await runOnActiveTab(applyHighlight, ["pink"]);
  if (result && !status.classList.contains("error")) {
    status.textContent = result.count ? "Pink highlight added." : "Select some text on the page first.";
  }
});

document.getElementById("clear").addEventListener("click", async () => {
  const result = await runOnActiveTab(clearHighlights);
  if (result && !status.classList.contains("error")) {
    status.textContent = result.count ? "Highlights cleared." : "There are no highlights on this page.";
  }
});
