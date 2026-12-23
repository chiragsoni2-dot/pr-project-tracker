// Address and public key of the database. The public key opens nothing by itself:
// every request also needs the private code from the link.
const DB = "https://zxjwypwfrrgpmvdpmqgi.supabase.co", PUBLIC_KEY = "sb_publishable_QKvAUJDivLleuaUNqZgNVg_dBgSqIC0";

const STATUS = { pitch: "Pitch", execution: "In execution", po_awaited: "PO awaited",
  invoice_due: "Invoice to be raised", invoice_raised: "Invoice raised", closed: "Closed" };
const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");

// The code is read from the link once and remembered on this device
const codeIn = t => { try { t = decodeURIComponent(t); } catch {} return (t.match(/[0-9a-f]{32}/i) || [])[0]?.toLowerCase(); };
function linkCode(slot) {
  const m = codeIn(location.hash);
  try { if (m) localStorage.setItem(slot, m); return m || localStorage.getItem(slot); } catch { return m; }
}
async function api(k, action = "load", p = {}) {
  let r, j;
  try {
    r = await fetch(DB + "/rest/v1/rpc/tracker_api", { method: "POST",
      headers: { apikey: PUBLIC_KEY, "Content-Type": "application/json" }, body: JSON.stringify({ k, action, p }) });
    j = await r.json();
  } catch { throw Error("offline"); }
  if (!r.ok) throw Error(j.message || "failed");
  return j;
}
const utc = d => new Date(d.slice(0, 10) + "T00:00:00Z");
const fmt = (d, o) => d ? utc(d).toLocaleDateString("en-GB", { timeZone: "UTC", ...o }) : "";
const short = d => fmt(d, { day: "numeric", month: "short" });
const long = d => fmt(d, { day: "numeric", month: "short", year: "numeric" });
const istDay = ts => new Date(ts).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const gap = (a, b) => Math.round((utc(a) - utc(b)) / 864e5);
const days = n => n + (n === 1 ? " day" : " days");

// State of one submission (design or cost) on a project
function sub(p, item, today) {
  const due = p[item + "_date"], sent = p[item + "_sent_on"], live = !p.removed_at && (p.status === "pitch" || p.status === "execution");
  if (!due) return { kind: "none", text: "Not required" };
  if (sent) return { kind: "sent", due, sent, text: "Sent to client, " + short(sent) };
  const n = gap(due, today);
  if (!live) return { kind: "open", due, text: "Not marked sent" };
  if (n > 0) return { kind: "open", due, n, text: n === 1 ? "Due tomorrow" : "Due in " + days(n) };
  return { kind: "late", due, n, asked: p[item + "_asked_on"], text: n === 0 ? "Pending, due today" : "Pending, " + days(-n) + " late" };
}
function gate(title, text) {
  document.body.innerHTML = `<div class="gate"><h1>${esc(title)}</h1><p>${esc(text)}</p></div>`;
}
// Shown when the link arrived without its code: paste the full link here instead
function askLink() {
  document.body.innerHTML = `<div class="gate"><h1>Paste your full link</h1><p>The link you opened is missing its private code. Copy the whole link from the message you were sent and paste it here. No sign-in is needed.</p>
    <form><input aria-label="Full link" placeholder="https://" autocomplete="off" autocapitalize="off" spellcheck="false"><p class="err" role="alert"></p><button class="btn main">Open tracker</button></form></div>`;
  $("form").onsubmit = e => {
    e.preventDefault(); const c = codeIn($("input").value);
    if (!c) return $(".err").textContent = "That link is still missing its code. It should end with #k= and a long code.";
    history.replaceState(null, "", "#k=" + c); location.reload();
  };
}
