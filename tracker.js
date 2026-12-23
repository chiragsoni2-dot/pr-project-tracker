const KEY = linkCode("prt_view");
let S;
const D = 1; // marks a date column
const COLS = [
  ["Sr. No.", (p, i) => i + 1], ["Project", p => p.name], ["Client", () => S.client], ["Event Date", p => p.event_date, D],
  ["Status", p => p.removed_at ? "Cancelled" : STATUS[p.status]],
  ["Design Date", p => p.design_date, D], ["Design Status", p => plain(p, "design")], ["Cost Date", p => p.cost_date, D], ["Cost Status", p => plain(p, "cost")],
  ["Contact Person", p => p.contact.full_name], ["Designation", p => p.contact.designation], ["Mobile Number", p => p.contact.mobile], ["Email ID", p => p.contact.email],
  ["Remarks", p => p.remarks], ["Added On", p => istDay(p.created_at), D], ["Last Updated", p => istDay(p.updated_at), D]];
const plain = (p, i) => sub(p, i, S.today).text;
const kind = (p, h) => h === "Design Status" ? sub(p, "design", S.today).kind : h === "Cost Status" ? sub(p, "cost", S.today).kind : "";

function rows() {
  const q = $("#q").value.trim().toLowerCase(), st = $("#st").value;
  return S.projects.filter(p => ($("#gone").checked || !p.removed_at) && (!st || p.status === st && !p.removed_at)
    && (!q || [p.name, p.remarks, ...Object.values(p.contact)].join(" ").toLowerCase().includes(q)));
}
function render() {
  const R = rows();
  $("#title").textContent = "Full tracker";
  $("#n").textContent = R.length + (R.length === 1 ? " project" : " projects");
  $("#head").innerHTML = COLS.map(c => `<th scope="col">${c[0]}</th>`).join("");
  $("#body").innerHTML = R.map((p, i) => `<tr class="${p.removed_at ? "gone" : ""}">` + COLS.map(([h, f, d]) =>
    `<td class="${h === "Remarks" ? "rem" : kind(p, h)}">${esc(d ? long(f(p, i)) : f(p, i))}</td>`).join("") + "</tr>").join("")
    || `<tr><td colspan="${COLS.length}" style="position:static;max-width:none;font-weight:400;padding:40px;color:var(--ink2)">No projects to show.</td></tr>`;
}
async function load() {
  try { S = await api(KEY); }
  catch (e) { if (e.message === "bad_key") return gate(...BAD_LINK); if (!S) { gate("Can't reach the tracker", "Check the internet connection. This page will try again shortly."); setTimeout(() => location.reload(), 15000); } return; }
  $("#app").hidden = false;
  $("#upd").textContent = "Live. Refreshed at " + new Date().toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  render();
}
$("#st").innerHTML = `<option value="">All statuses</option>` + Object.entries(STATUS).map(([k, v]) => `<option value="${k}">${v}</option>`).join("");
$("#q").oninput = $("#st").onchange = $("#gone").onchange = render;
try { $("#back").hidden = !localStorage.getItem("prt_edit"); } catch {}

$("#xl").onclick = async e => {
  const b = e.target; b.disabled = true; b.textContent = "Preparing";
  try {
    if (!window.ExcelJS) await new Promise((ok, no) => { const s = document.createElement("script"); s.src = "exceljs.min.js"; s.onload = ok; s.onerror = no; document.head.append(s); });
    const R = rows(), wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("Project Tracker", { views: [{ state: "frozen", xSplit: 2, ySplit: 1, showGridLines: false }],
      pageSetup: { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "1:1" } });
    const line = { style: "thin", color: { argb: "FFD0D5E0" } }, border = { top: line, left: line, bottom: line, right: line };
    ws.addRow(COLS.map(c => c[0]));
    R.forEach((p, i) => ws.addRow(COLS.map(([h, f, d]) => { const v = f(p, i); return d ? (v ? utc(v) : null) : typeof v === "string" ? v.replace(/\s*\n\s*/g, " / ") : v; })));
    ws.eachRow((r, n) => { r.height = 20; COLS.forEach((c, i) => { const x = r.getCell(i + 1); x.border = border;
      x.font = { name: "Arial", size: 10 }; x.alignment = { vertical: "middle", horizontal: i ? "left" : "center" };
      if (n === 1) { x.font = { name: "Arial", size: 10, bold: true, color: { argb: "FF17130C" } }; x.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFC31F" } }; }
      else { if (c[2]) x.numFmt = "ddd, d mmm, yyyy"; if (kind(R[n - 2], c[0]) === "late") x.font = { name: "Arial", size: 10, bold: true, color: { argb: "FFC8102E" } }; } }); });
    COLS.forEach((c, i) => { let w = c[0].length; ws.getColumn(i + 1).eachCell((x, n) => { if (n > 1) w = Math.max(w, c[2] ? 16 : String(x.value ?? "").length); }); ws.getColumn(i + 1).width = Math.min(w * 1.1 + 3, 250); });
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: COLS.length } };
    const t = S.today, a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([await wb.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    a.download = `HVDX_PT_PR_Tracker_V1_${t.slice(8)}${t.slice(5, 7)}${t.slice(2, 4)}.xlsx`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    b.textContent = "Download Excel";
  } catch { b.textContent = "Try again"; }
  b.disabled = false;
};
setInterval(() => { if (S && !document.hidden) load(); }, 30000);
document.addEventListener("visibilitychange", () => { if (S && !document.hidden) load(); });
KEY ? load() : gate(...BAD_LINK);
