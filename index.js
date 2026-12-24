const KEY = linkCode("prt_edit");
let S, filter = null, editing = null, pickId = null, busy = false;
const live = () => S.projects.filter(p => !p.removed_at);
const MSG = { offline: "No connection. Check the internet and try again.", missing_contact: "Please check the contact details.",
  bad_pin: "The PIN must be 6 digits.",
  missing_project: "Please add the project name and event date.", not_connected: "Add the mobile number, phone number ID and access token first, then save." };
const say = e => MSG[e.message] || "That didn't save. Please try again.";

async function act(action, p, okText, undo) {
  busy = true;
  try { S = await api(KEY, action, p); render(); if (okText) toast(okText, undo); return true; }
  catch (e) { toast(say(e)); render(); return false; }
  finally { busy = false; }
}
let tt;
function toast(text, undo) {
  const t = $("#toast"), b = $("button", t);
  $("span", t).textContent = text; b.hidden = !undo; b.onclick = () => { t.hidden = true; undo(); };
  // a modal dialog sits above the page, so the message moves into it
  ($$("dialog[open]").pop() || document.body).append(t);
  t.hidden = false; clearTimeout(tt); tt = setTimeout(() => t.hidden = true, undo ? 8000 : 4000);
}

function late() {
  return live().flatMap(p => ["design", "cost"].map(item => ({ p, item, s: sub(p, item, S.today) }))).filter(x => x.s.kind === "late")
    .sort((a, b) => a.s.due < b.s.due ? -1 : 1);
}

function render() {
  const all = live(), t = S.today;
  $("#client").textContent = S.client;
  $("#date").textContent = fmt(t, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  $("#full").href = "tracker.html#k=" + S.view_key;

  const next = st => { const a = all.filter(p => p.status === st), u = a.find(p => p.event_date >= t) || a[0]; return u ? u.name + ", " + short(u.event_date) : ""; };
  $("#tiles").innerHTML = [["pitch", "Projects on pitch"], ["execution", "Projects in execution"], ["po_awaited", "POs awaited"], ["closed", "Projects closed"]]
    .map(([k, l]) => `<button class="tile" data-f="${k}" aria-pressed="${filter === k}"><b>${all.filter(p => p.status === k).length}</b><span>${l}</span><small>${k === "closed" ? "" : esc(next(k))}</small></button>`).join("");

  const subs = all.flatMap(p => ["design", "cost"].map(i => sub(p, i, t))), L = late();
  const n = (c, l, cls = "") => `<span class="${cls}"><b>${c}</b> ${l}</span>`;
  // the four nearest open submissions, latest-running first
  const open = all.flatMap(p => ["design", "cost"].map(i => ({ p, i, s: sub(p, i, t) }))).filter(x => x.s.n !== undefined).sort((a, b) => a.s.due < b.s.due ? -1 : 1).slice(0, 4);
  $("#next").innerHTML = "<h2>Next deadlines</h2>" + (open.length ? open.map(x => `<div class="nx ${x.s.kind}"><b>${short(x.s.due)}</b><span>${x.i === "design" ? "Design" : "Cost"}, ${esc(x.p.name)}</span><small>${x.s.text}</small></div>`).join("") : "<p>No design or cost submissions are open.</p>");
  $("#strip").innerHTML = (L.length ? n(L.length, "pending", "late") : "") + n(subs.filter(s => s.n > 0 && s.n <= 7).length, "due in the next 7 days")
    + n(subs.filter(s => s.kind === "sent").length, "sent to client")
    + n(all.filter(p => p.status === "invoice_due").length, "invoices to be raised") + n(all.filter(p => p.status === "invoice_raised").length, "invoices raised");
  $("#alert").hidden = !L.length;
  $("#alert span").textContent = L.length === 1 ? `${L[0].item === "design" ? "Design" : "Cost"} for ${L[0].p.name} is pending` : `${L.length} submissions are pending`;

  const gone = S.projects.filter(p => p.removed_at);
  const rows = filter === "gone" ? gone : filter ? all.filter(p => p.status === filter) : all;
  $("#listTitle").textContent = filter === "gone" ? "Removed projects" : filter ? STATUS[filter] : "All projects";
  $("#showAll").hidden = !filter;
  $("#showGone").hidden = !gone.length || filter === "gone"; $("#showGone").textContent = `Removed (${gone.length})`;
  $("#list").innerHTML = rows.length ? rows.map(row).join("") : filter
    ? `<div class="empty"><h3>Nothing here</h3><p>No projects with this status.</p></div>`
    : `<div class="empty"><h3>No projects yet</h3><p>Add the first brief and its deadlines will be tracked from here.</p><button class="btn main" id="add2">Add project</button></div>`;
  $("#foot").textContent = rows.length > 1 ? "Sorted by event date, earliest first." : "";
}

function cell(p, item, cls) {
  const s = sub(p, item, S.today), l = item === "design" ? "Design" : "Cost";
  const b = p.removed_at ? "" : s.kind === "sent" ? `<button class="link" data-a="pending" data-i="${item}">Undo</button>`
    : s.due ? `<button class="btn sm${s.kind === "late" ? " red" : ""}" data-a="sent" data-i="${item}">Mark sent</button>` : "";
  return `<div class="sbm ${cls} ${s.kind}"><span class="lab">${l}</span>${s.due ? `<b>${short(s.due)}</b>` : ""}<em>${s.text}</em>${b}</div>`;
}
// tells the user when a remark will be repeated in the daily WhatsApp
function nudge(p) {
  if (p.nudge === "daily") return "In the daily reminder";
  if (p.nudge !== "event") return "";
  const d = new Date(utc(p.event_date) - 3 * 864e5).toISOString().slice(0, 10);
  return d <= S.today ? "In the daily reminder" : "In the reminder from " + short(d);
}
function row(p) {
  const c = p.contact, over = !p.removed_at && p.event_date < S.today && (p.status === "pitch" || p.status === "execution");
  return `<article class="proj" data-id="${p.id}">
  <div class="day"><i>${fmt(p.event_date, { month: "short" })}</i><b>${fmt(p.event_date, { day: "numeric" })}</b><small>${fmt(p.event_date, { weekday: "short" })} ${p.event_date.slice(0, 4)}</small></div>
  <div class="info"><h3>${esc(p.name)}</h3><p class="who">${esc(c.full_name)}, ${esc(c.designation)}<br><a href="tel:${esc(c.mobile.replace(/[^\d+]/g, ""))}">${esc(c.mobile)}</a><br><a href="mailto:${esc(c.email)}">${esc(c.email)}</a></p></div>
  ${cell(p, "design", "d")}${cell(p, "cost", "c")}
  ${p.removed_at ? `<div class="st"><button class="btn sm" data-restore>Restore project</button></div><div class="rm"><span class="lab">Remarks</span>${esc(p.remarks)}</div>` : `
  <div class="st"><label class="lab" for="s${p.id}">Status</label><select id="s${p.id}">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}"${k === p.status ? " selected" : ""}>${v}</option>`).join("")}</select>${over ? `<span class="tip">Event date is over. Please update.</span>` : ""}</div>
  <div class="rm"><label class="lab" for="r${p.id}">Remarks</label><textarea id="r${p.id}" maxlength="4000" placeholder="Add a remark">${esc(p.remarks)}</textarea><span class="saved nudge" role="status">${nudge(p)}</span></div>
  <div class="more"><button aria-label="More options for ${esc(p.name)}" aria-expanded="false">⋮</button><div class="menu" hidden><button data-edit>Edit project</button><button class="del" data-remove>Remove, cancelled</button></div></div>`}
  </article>`;
}

const byId = el => S.projects.find(p => p.id === el.closest(".proj").dataset.id);
$("#list").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.id === "add2") return openForm();
  const p = byId(b);
  if (b.dataset.a) return answer(p, b.dataset.i, b.dataset.a);
  if ("restore" in b.dataset) { filter = null; return act("restore", { id: p.id }, p.name + " is back on the list"); }
  if ("edit" in b.dataset) return openForm(p);
  if ("remove" in b.dataset) {
    $("#confirmText").textContent = `${p.name} will leave the dashboard and reminders. You can bring it back from Removed.`;
    $("#confirmYes").onclick = async () => { $("#confirm").close(); await act("remove", { id: p.id }, p.name + " removed", () => act("restore", { id: p.id }, "Project restored")); };
    return $("#confirm").showModal();
  }
  const m = b.nextElementSibling, open = m.hidden; closeMenus(); m.hidden = !open; b.setAttribute("aria-expanded", open);
});
const closeMenus = () => $$(".menu").forEach(m => { m.hidden = true; m.previousElementSibling.setAttribute("aria-expanded", false); });
document.addEventListener("click", e => { if (!e.target.closest(".more")) closeMenus(); });
document.addEventListener("keydown", e => { if (e.key === "Escape") closeMenus(); });
$("#list").addEventListener("change", async e => {
  const p = byId(e.target);
  if (e.target.matches("select")) act("status", { id: p.id, status: e.target.value }, `${p.name}: ${STATUS[e.target.value]}`);
  if (e.target.matches("textarea")) {
    const note = e.target.nextElementSibling, remarks = e.target.value.trim(); note.className = "saved"; note.textContent = "Saving";
    try { S = await api(KEY, "remarks", { id: p.id, remarks }); note.textContent = "Saved"; setTimeout(() => { note.className = "saved nudge"; note.textContent = nudge(S.projects.find(x => x.id === p.id)); }, 2500); }
    catch (x) { note.textContent = ""; toast(say(x)); }   // the text stays in the box
  }
});
function answer(p, item, a) {
  const l = item === "design" ? "Design" : "Cost";
  return act("answer", { id: p.id, item, answer: a }, a === "sent" ? `${l} for ${p.name} marked as sent` : `${l} for ${p.name} is pending`);
}

$("#tiles").addEventListener("click", e => { const b = e.target.closest("[data-f]"); if (b) { filter = filter === b.dataset.f ? null : b.dataset.f; render(); } });
$("#showAll").onclick = () => { filter = null; render(); };
$("#showGone").onclick = () => { filter = "gone"; render(); };
$("#alert button").onclick = () => askNow(true);
$$("[data-close]").forEach(b => b.onclick = () => b.closest("dialog").close());

/* deadline prompt: opens by itself once a day per item until it is marked sent */
let askAll = false;
function askNow(all) {
  askAll = all;
  const L = late().filter(x => all || x.s.asked !== S.today);
  if (!L.length) return $("#ask").open && $("#ask").close();
  $("#asks").innerHTML = L.map(x => `<div class="ask" data-id="${x.p.id}" data-i="${x.item}"><p>${x.item === "design" ? "Design" : "Cost"} for ${esc(x.p.name)}</p><p>${x.s.n === 0 ? "Due today" : `Was due ${short(x.s.due)}, ${days(-x.s.n)} ago`}</p><div><button class="btn main sm" data-a="sent">Sent to client</button><button class="btn sm" data-a="pending">Pending</button></div></div>`).join("");
  if (!$("#ask").open) $("#ask").showModal();
}
$("#asks").addEventListener("click", async e => {
  const b = e.target.closest("button"); if (!b) return;
  const d = b.closest(".ask"), p = S.projects.find(x => x.id === d.dataset.id);
  $$("button", d).forEach(x => x.disabled = true);
  if (await answer(p, d.dataset.i, b.dataset.a)) { d.remove(); if (!$("#asks").children.length) $("#ask").close(); }
  else $$("button", d).forEach(x => x.disabled = false);
});

/* add / edit project */
const F = $("#form form"), CF = ["full_name", "designation", "mobile", "email"];
function drawContact(editFields) {
  const c = S.contacts.find(x => x.id === pickId);
  $("#picks").innerHTML = S.contacts.map(x => `<button type="button" class="pick" data-c="${x.id}" aria-pressed="${x.id === pickId}">${esc(x.full_name)}<small>${esc(x.designation)}</small></button>`).join("")
    + (S.contacts.length ? `<button type="button" class="pick" data-c="" aria-pressed="${!pickId}">New contact<small>Add another person</small></button>` : "");
  $("#contactFields").hidden = !!c && !editFields;
  $("#chosen").innerHTML = c && !editFields ? `<div class="chosen">${esc(c.mobile)}, ${esc(c.email)}<br><button type="button" class="link">Change these details</button></div>` : "";
  CF.forEach(k => F[k].value = c ? c[k] : "");
}
$("#picks").addEventListener("click", e => { const b = e.target.closest("button"); if (b) { pickId = b.dataset.c || null; clearErr(); drawContact(); if (!pickId) F.full_name.focus(); } });
$("#chosen").addEventListener("click", e => { if (e.target.matches("button")) drawContact(true); });
function clearErr() { $$(".bad", F).forEach(x => x.classList.remove("bad")); $$("label .err", F).forEach(x => x.remove()); $("#formErr").textContent = ""; }
function openForm(p) {
  editing = p || null; F.reset(); clearErr();
  pickId = p ? p.contact.id : S.contacts[0]?.id || null; drawContact();
  $("#formTitle").textContent = p ? "Edit project" : "Add project"; $("#formSave").textContent = p ? "Save changes" : "Add project"; $("#formSave").disabled = false;
  $("#fClient").value = S.client; $("#fStatusWrap").hidden = !!p;
  F.status.innerHTML = Object.entries(STATUS).map(([k, v]) => `<option value="${k}">${v}</option>`).join("");
  if (p) { ["name", "event_date", "design_date", "cost_date", "remarks"].forEach(k => F[k].value = p[k] || ""); F.no_design.checked = !p.design_date; F.no_cost.checked = !p.cost_date; }
  toggleDates(); $("#form").showModal(); $("#form").scrollTop = 0;
  (S.contacts.length ? F.elements.name : F.full_name).focus();
}
function toggleDates() { for (const i of ["design", "cost"]) { const d = F[i + "_date"], off = F["no_" + i].checked; d.disabled = off; if (off) d.value = ""; } }
$("#add").onclick = () => openForm();
F.no_design.onchange = F.no_cost.onchange = toggleDates;
$$("input[type=date]", F).forEach(i => i.addEventListener("click", () => { try { i.showPicker(); } catch {} }));
function mobile(v) { const d = v.replace(/\D/g, "").replace(/^0+/, ""); return d.length === 10 ? "+91 " + d : d.length === 12 && d.startsWith("91") ? "+91 " + d.slice(2) : d.length > 10 && d.length < 16 && v.trim().startsWith("+") ? "+" + d : null; }
F.addEventListener("submit", async e => {
  e.preventDefault(); clearErr();
  const v = k => F.elements[k].value.trim(), bad = [];
  const need = (k, ok, m) => { if (!ok) { const i = F.elements[k]; i.classList.add("bad"); i.insertAdjacentHTML("afterend", `<div class="err">${m}</div>`); bad.push(i); } };
  need("full_name", /\S+\s+\S+/.test(v("full_name")), "Enter first and last name");
  need("designation", v("designation"), "Enter the designation");
  need("mobile", mobile(v("mobile")), "Enter a 10 digit number");
  need("email", /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v("email")), "Enter a valid email ID");
  need("name", v("name"), "Enter the project name");
  need("event_date", v("event_date"), "Pick the event date");
  for (const [i, l] of [["design", "design"], ["cost", "cost"]]) if (!F["no_" + i].checked) {
    need(i + "_date", v(i + "_date"), `Pick the ${l} date, or tick Not required`);
    if (v(i + "_date") && v("event_date")) need(i + "_date", v(i + "_date") <= v("event_date"), "This is after the event date");
  }
  if (bad.length) { if ($("#contactFields").hidden && bad.some(b => CF.includes(b.name))) $("#contactFields").hidden = false; return bad[0].focus(); }
  const p = { id: editing?.id, name: v("name"), event_date: v("event_date"), design_date: v("design_date"), cost_date: v("cost_date"), remarks: v("remarks"),
    contact: { id: pickId, full_name: v("full_name"), designation: v("designation"), mobile: mobile(v("mobile")), email: v("email") } };
  if (!editing) p.status = v("status");
  $("#formSave").disabled = true;
  try { S = await api(KEY, "save", p); if (!editing) filter = null; $("#form").close(); render(); toast(p.name + (editing ? " updated" : " added")); askNow(false); }
  catch (x) { $("#formErr").textContent = say(x); $("#formSave").disabled = false; }
});

/* reminders */
const G = $("#settings form");
const ccRow = (x = {}) => `<div class="cc"><input aria-label="Name" placeholder="Name" value="${esc(x.name)}"><input aria-label="WhatsApp number" type="tel" placeholder="+91" value="${esc(x.mobile)}"><button type="button" class="link">Remove</button></div>`;
$("#ccAdd").onclick = () => { $("#ccs").insertAdjacentHTML("beforeend", ccRow()); $("#ccs .cc:last-child input").focus(); $("#ccAdd").hidden = $$(".cc").length >= 4; };
$("#ccs").addEventListener("click", e => { if (e.target.matches("button")) { e.target.parentNode.remove(); $("#ccAdd").hidden = false; } });
function drawSettings() {
  const s = S.settings;
  ["owner_name", "owner_mobile", "remind_at", "wa_phone_id", "wa_template", "wa_cc_template", "wa_lang"].forEach(k => G[k].value = s[k] || "");
  $("#ccs").innerHTML = s.cc.map(x => ccRow(x)).join(""); $("#ccAdd").hidden = s.cc.length >= 4;
  $("#testTo").innerHTML = [{ name: s.owner_name, mobile: s.owner_mobile }, ...s.cc].filter(x => x.mobile).map(x => `<option value="${esc(x.mobile)}">${esc(x.name)}</option>`).join("");
  $("#sends").innerHTML = s.sends.length ? "<h3>Last messages</h3>" + s.sends.map(x => `<p class="note">${esc(x.name)}, ${new Date(x.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}: ${esc(x.result)}</p>`).join("") : "";
  G.wa_token.value = ""; G.wa_token.placeholder = s.connected ? "Saved" : "";
  $("#waState").textContent = !s.connected ? "Automatic sending is off until WhatsApp Business is connected below." : !s.owner_mobile ? "Connected. Add the WhatsApp number to start." + (s.last_result ? " " + s.last_result + "." : "") : `On. Goes out every day at ${s.remind_at}.` + (s.last_result ? " " + s.last_result + "." : "");
  $("#preview").textContent = S.reminder; $("#setErr").textContent = "";
  $("#waSend").href = "https://wa.me/" + (s.owner_mobile || "").replace(/\D/g, "") + "?text=" + encodeURIComponent(S.reminder);
}
$("#openSettings").onclick = () => { drawSettings(); $("#waDetails").open = false; $("#settings").showModal(); };
G.addEventListener("submit", async e => {
  e.preventDefault(); const m = G.owner_mobile.value.trim();
  if (m && !mobile(m)) return $("#setErr").textContent = "Enter a 10 digit WhatsApp number.";
  const p = Object.fromEntries(new FormData(G)); p.owner_mobile = m && mobile(m);
  p.cc = $$(".cc").map(r => { const [n, t] = $$("input", r).map(i => i.value.trim()); return { name: n, mobile: t && mobile(t) }; }).filter(x => x.name || x.mobile);
  if (p.cc.some(x => !x.name || !x.mobile)) return $("#setErr").textContent = "Each person needs a name and a 10 digit number.";
  if (await act("settings", p, "Reminder settings saved")) drawSettings();
});
$("#waReg").onclick = async () => { if (await act("register", { pin: $("#waPin").value }, "Registration requested. Check the result here in 10 minutes.")) { $("#waPin").value = ""; drawSettings(); } };
$("#waTest").onclick = async () => { if (await act("test_reminder", { mobile: $("#testTo").value }, "Test message requested. Check the result here in 10 minutes.")) drawSettings(); };

/* start, then keep in step with the database */
async function load() {
  try { S = await api(KEY); }
  catch (e) {
    if (e.message === "bad_key") return askLink();
    if (!S) { gate("Can't reach the tracker", "Check the internet connection. This page will try again shortly."); setTimeout(() => location.reload(), 15000); }
    return;
  }
  if (S.role !== "edit") return location.replace("tracker.html#k=" + KEY);
  $("#app").hidden = false; render(); if (!$("dialog[open]")) askNow(false);
}
const typing = () => document.activeElement?.matches("textarea,select,input") || $("dialog[open]") || $(".menu:not([hidden])");
const refresh = () => { if (S && !busy && !document.hidden && !typing()) load(); };
setInterval(refresh, 30000); document.addEventListener("visibilitychange", refresh);
KEY ? load() : askLink();
