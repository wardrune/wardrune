// Wardrune Fill: on a click (or Ctrl+Shift+L), ask the running Wardrune TUI for
// this tab's login over native messaging. The user approves in the terminal.
// No network, no storage, no logging, no listeners a page can reach.

const HOST = "com.wardrune.fill";
const BADGE = {
  "not-running": "OFF",
  locked: "LOCK",
  "no-match": "NONE",
  denied: "NO",
  busy: "BUSY",
  timeout: "TIME",
  form: "FORM",
  error: "ERR",
};

/** Same origin rule as src/fillMatch.ts: scheme, host without one leading www., port. */
function originOf(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    const host = parsed.hostname.replace(/^www\./, "");
    return `${parsed.protocol}//${host}${parsed.port ? `:${parsed.port}` : ""}`;
  } catch {
    return null;
  }
}

function badge(tabId, reason) {
  const text = reason ? (BADGE[reason] ?? "ERR") : "";
  chrome.action.setBadgeText({ tabId, text });
  chrome.action.setTitle({
    tabId,
    title: reason ? `Wardrune: ${reason}` : "Fill login from Wardrune",
  });
}

/** Runs in the page's top frame (isolated world). Fills only visible fields. */
function fillForm(username, password) {
  const visible = (el) =>
    !el.disabled &&
    !el.readOnly &&
    el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility !== "hidden";
  const focused = document.activeElement;
  const pw =
    focused instanceof HTMLInputElement && focused.type === "password" && visible(focused)
      ? focused
      : [...document.querySelectorAll('input[type="password"]')].find(visible);
  // ponytail: no password field (two-step logins) fills nothing; add username-only when asked.
  if (!pw) return false;
  const fields = [...(pw.form ?? document).querySelectorAll("input")].filter(visible);
  const user = fields
    .slice(0, fields.indexOf(pw))
    .reverse()
    .find((el) => ["text", "email", "tel", ""].includes(el.type));
  const set = (el, value) => {
    el.focus();
    el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  if (user) set(user, username);
  set(pw, password);
  return true;
}

chrome.action.onClicked.addListener(async (tab) => {
  const tabId = tab.id;
  const origin = originOf(tab.url ?? "");
  if (tabId === undefined) return;
  if (!origin) return badge(tabId, "no-match");
  chrome.action.setBadgeText({ tabId, text: "…" });

  let reply;
  try {
    reply = await chrome.runtime.sendNativeMessage(HOST, { v: 1, type: "fill", origin });
  } catch {
    reply = { ok: false, reason: "not-running" };
  }
  if (!reply?.ok) return badge(tabId, reply?.reason ?? "error");

  // The page may have navigated while the user decided; then drop the reply.
  const current = await chrome.tabs.get(tabId).catch(() => null);
  if (!current || originOf(current.url ?? "") !== origin) return badge(tabId, "no-match");

  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      func: fillForm,
      args: [reply.username, reply.password],
    });
    badge(tabId, result?.result ? null : "form");
  } catch {
    badge(tabId, "error");
  }
});
