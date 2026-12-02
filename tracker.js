const API = "./api/quote-records";
const savedView = (() => {
  try { return localStorage.getItem("tracker-view") || "jobs"; } catch { return "jobs"; }
})();
const state = { records: [], search: "", sort: "newest", jobStatusFilter:"", jobPaymentFilter:"", view: savedView, layout: "board", selected: null, invoiceRecordId:"", drawerStage: "quoted", drawerImportedInvoice:null, drawerChecklist:[], invoiceFilter: "all", invoiceSearch:"", invoiceFY: "", invoiceQuarter: "", profitFY: "", accountingFY: "", paymentsFY: "", reportsFY: "", gstBasis: "cash", expandedGroups: new Set(), customBoards: [], boardOrder: [], hiddenBoards: [], boardSettings: null };
let syncRequest = null;
let invoiceEditDirty = false;
let invoiceDraftStored = false;
const invoiceDraftKey = id => `ehs-invoice-unsaved:${id}`;
function readInvoiceDraft(id) { try { return JSON.parse(sessionStorage.getItem(invoiceDraftKey(id)) || 'null'); } catch { return null; } }
function clearInvoiceDraft(id) { try { sessionStorage.removeItem(invoiceDraftKey(id)); } catch {} }
function rememberInvoiceDraft() {
  const form = document.querySelector('#invoice-workspace-form');
  if (!form || !state.invoiceRecordId || !form.closest('.is-editing')) return;
  invoiceEditDirty = true;
  const fields = {};
  for (const name of ['client','address','date','termsDays','dueDate','note']) fields[name] = form.elements[name]?.value ?? '';
  const lines = [...form.querySelectorAll('#invoice-workspace-lines tr')].map(row => ({description:row.querySelector('[data-line-description]')?.value ?? '',quantity:row.querySelector('[data-line-quantity]')?.value ?? '',unitPrice:row.querySelector('[data-line-price]')?.value ?? ''}));
  try { sessionStorage.setItem(invoiceDraftKey(state.invoiceRecordId), JSON.stringify({fields,lines})); sessionStorage.setItem('ehs-open-invoice',state.invoiceRecordId); invoiceDraftStored = true; } catch { invoiceDraftStored = false; }
}
try { if (savedView === 'invoice-detail') state.invoiceRecordId = sessionStorage.getItem('ehs-open-invoice') || ''; } catch {}
// Contact updates happen in the background after a job or email is saved.
// Keep them in order so quick edits cannot overwrite each other.
let clientContactSync = Promise.resolve();
const $ = (selector) => document.querySelector(selector);
const INTERNAL_EMAIL_COPY = "easternhomeservice@gmail.com";
const currency = (value) => new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD" }).format(Number(value) || 0);
const displayDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? new Date(`${value}T00:00:00`).toLocaleDateString("en-AU", { day:"numeric", month:"short", year:"numeric" }) : "—";
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[character]);
const usableAddress = (value) => { const address = String(value || "").trim(); return address && address !== "-" ? address : ""; };
function addressControls(address, compact = false, labelled = false) {
  const value = usableAddress(address); const disabled = value ? "" : " disabled"; const encoded = escapeHtml(value);
  const labels = labelled ? `<span class="address-action-label">Copy address</span>` : "";
  const directionLabel = labelled ? `<span class="address-action-label">Directions</span>` : "";
  return `<span class="address-actions${compact ? " compact" : ""}${labelled ? " labelled" : ""}" data-address-actions><button class="address-action" type="button" draggable="false" data-copy-address="${encoded}"${disabled} aria-label="Copy address" title="Copy address"><i class="fa-regular fa-copy" aria-hidden="true"></i>${labels}</button><button class="address-action" type="button" draggable="false" data-open-address-map="${encoded}"${disabled} aria-label="Get directions in Google Maps" title="Get directions"><i class="fa-solid fa-diamond-turn-right" aria-hidden="true"></i>${directionLabel}</button></span>`;
}
function showAddressCopyMessage(message, failed = false) { let toast = $("#address-copy-toast"); if (!toast) { toast = document.createElement("div"); toast.id = "address-copy-toast"; toast.className = "address-copy-toast"; toast.setAttribute("role", "status"); toast.setAttribute("aria-live", "polite"); document.body.append(toast); } toast.textContent = message; toast.classList.toggle("copy-error", failed); toast.classList.add("show"); window.clearTimeout(showAddressCopyMessage.timeout); showAddressCopyMessage.timeout = window.setTimeout(() => toast.classList.remove("show"), 2500); }
async function copyAddress(value) {
  const address = usableAddress(value);
  if (!address) return;
  try {
    if (!navigator.clipboard?.writeText) throw new Error("Clipboard API unavailable");
    await navigator.clipboard.writeText(address);
  } catch (_) {
    const input = document.createElement("textarea");
    input.value = address; input.setAttribute("readonly", ""); input.style.cssText = "position:fixed;opacity:0";
    document.body.append(input); input.select();
    let copied = false;
    try { copied = document.execCommand("copy"); } catch (_) { /* Report failure below. */ }
    input.remove();
    if (!copied) { showAddressCopyMessage("Could not copy address. Please copy it manually.", true); return; }
  }
  showAddressCopyMessage("Address copied");
}
function openAddressMap(value) { const address = usableAddress(value); if (address) window.open(`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}`, "_blank", "noopener"); }
function addressValueForControl(control) { const inputId = control.dataset.copyAddressInput || control.dataset.openAddressMapInput; return inputId ? $("#" + CSS.escape(inputId))?.value : (control.dataset.copyAddress || control.dataset.openAddressMap || ""); }
document.addEventListener("click", (event) => {
  const control = event.target.closest("[data-copy-address], [data-open-address-map], [data-copy-address-input], [data-open-address-map-input]");
  if (!control || control.disabled) return;
  event.preventDefault(); event.stopPropagation();
  const address = addressValueForControl(control);
  if (control.hasAttribute("data-copy-address") || control.hasAttribute("data-copy-address-input")) void copyAddress(address);
  else openAddressMap(address);
}, true);
document.addEventListener("dragstart", (event) => { if (event.target.closest("[data-address-actions]")) event.preventDefault(); }, true);
document.addEventListener("input", (event) => {
  if (event.target.id !== "job-address") return;
  const disabled = !usableAddress(event.target.value);
  document.querySelectorAll("[data-copy-address-input='job-address'], [data-open-address-map-input='job-address']").forEach((button) => { button.disabled = disabled; });
});
const validIsoDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ""));
const dateFromIso = (value) => validIsoDate(value) ? new Date(`${value}T00:00:00`) : null;
const dateToIso = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const invoiceDueDate = (record) => {
  const invoice = record.job.invoice || {};
  if (validIsoDate(invoice.dueDate)) return invoice.dueDate;
  const invoiceDate = dateFromIso(record.job.invoiceDate);
  if (!invoiceDate) return "";
  // Older Tracker entries did not retain Odoo's due date. Their normal terms
  // were 30 days; newer imports use the exact Odoo due date above.
  invoiceDate.setDate(invoiceDate.getDate() + (Number(invoice.termsDays) || 30));
  return dateToIso(invoiceDate);
};
const invoiceOverdue = (record) => {
  if (record.job.payment === "paid") return { late:false, dueDate:invoiceDueDate(record), days:0 };
  const dueDate = invoiceDueDate(record);
  const due = dateFromIso(dueDate);
  if (!due) return { late:false, dueDate:"", days:0 };
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.floor((today - due) / 86400000);
  return { late:days > 0, dueDate, days:Math.max(0, days) };
};
const savedClientName = (value) => /^brw$/i.test(String(value || "").trim()) ? "BRW Group" : String(value || "").trim();
// Historic imports used "-" as a placeholder. It must never replace a real
// client name when an invoice is opened, printed or saved.
const meaningfulClientName = (value) => { const name = savedClientName(value); return name === "-" ? "" : name; };
const invoiceClientName = (record) => meaningfulClientName(record?.job?.invoice?.client) || meaningfulClientName(record?.customerName) || "";
const invoiceActivityEntries = (record) => {
  const entries = [...(record?.job?.activity || []), ...(record?.job?.invoice?.activity || [])].filter((entry) => entry && entry.message);
  // Older invoices were created before the timeline existed. Their saved
  // record date is still a trustworthy first activity, so show it once.
  if (record?.submittedAt && !entries.some((entry) => /job created/i.test(entry.message))) entries.push({ at:record.submittedAt, type:"created", message:"Job created." });
  return entries;
};
const normalise = (record) => {
  const job = record.job && typeof record.job === "object" ? record.job : {};
  const payments = Array.isArray(job.payments) ? job.payments.filter((payment) => payment && Number(payment.amount) > 0).map((payment) => ({ id:String(payment.id || crypto.randomUUID()), date:validIsoDate(payment.date) ? payment.date : "", amount:Math.max(0, Number(payment.amount) || 0), method:String(payment.method || "Bank transfer"), reference:String(payment.reference || ""), note:String(payment.note || "") })) : [];
  return { ...record, job: { number: job.number || record.quoteNumber || "", detail: job.detail || job.description || "", detailRich: EHRich.clean(job.detailRich), quote: Number(job.quote ?? String(record.totalQuote || "").replace(/[^0-9.-]/g, "")) || 0, markup: Number(job.markup) || 0, markupStatus: job.markupStatus || (Number(job.markup) > 0 ? "included" : "not-recorded"), status: job.status || record.jobStage || "quoted", payment: job.payment === "pending" ? "unpaid" : (job.payment || "unpaid"), paymentDate: job.paymentDate || "", paymentAmount:Math.max(0, Number(job.paymentAmount) || 0), payments, referral: job.referral || "pending", invoiceNumber: job.invoiceNumber || "", invoiceDate: job.invoiceDate || "", scheduledDate: job.scheduledDate || "", email: job.email || "", emailCc: job.emailCc || "", emailBcc: job.emailBcc || "", invoice: job.invoice && typeof job.invoice === "object" ? job.invoice : {}, activity: Array.isArray(job.activity) ? job.activity : [], checklist: Array.isArray(job.checklist) ? job.checklist : [], comments: Array.isArray(job.comments) ? job.comments : [], archived: job.archived === true, groupKey: job.groupKey || "", boardOrder: Number.isFinite(Number(job.boardOrder)) ? Number(job.boardOrder) : null } };
};
async function request(path = "", options = {}) { const response = await fetch(`${API}${path}`, { headers: { "Content-Type":"application/json", ...(options.headers || {}) }, ...options }); if (!response.ok) throw new Error(await response.text()); return response.status === 204 ? null : response.json(); }
async function loadRecords() { if (syncRequest) return syncRequest; $("#sync-state").innerHTML = "<span></span> Syncing shared data"; syncRequest = (async () => { try { const raw = await request(); state.boardSettings = raw.find((record) => record.recordType === "tracker-board-settings") || null; await importApprovedAccountingEntries(); state.customBoards = Array.isArray(state.boardSettings?.job?.boards) ? state.boardSettings.job.boards.filter((board) => board?.id && board?.label) : []; state.boardOrder = Array.isArray(state.boardSettings?.job?.boardOrder) ? state.boardSettings.job.boardOrder : []; state.hiddenBoards = Array.isArray(state.boardSettings?.job?.hiddenBoards) ? state.boardSettings.job.hiddenBoards : []; state.customBoards.forEach((board) => { boardLabels[board.id] = board.label; }); state.records = raw.filter((record) => record.recordType !== "tracker-board-settings").map(normalise); $("#sync-state").innerHTML = "<span></span> Shared data is up to date"; renderActiveView(); } catch (error) { $("#sync-state").innerHTML = "<span></span> Offline — unable to sync"; renderActiveView(); console.warn(error); } finally { syncRequest = null; } })(); return syncRequest; }
function activeRecords() { return state.records.filter((record) => !record.job.archived); }
// A saved invoice number can be prepared before a job is finished. Only jobs
// moved to the Invoiced lane belong in the invoice and accounting registers.
function invoicedRecords(records = activeRecords()) { return records.filter((record) => record.job.status === "invoiced" && record.job.invoice?.status !== "draft" && /\d/.test(String(record.job.invoiceNumber || ""))); }
function draftInvoiceRecords(records = activeRecords()) { return records.filter((record) => record.job.invoice?.status === "draft"); }
function invoiceTotal(record) { return Math.max(0, Number(record?.job?.quote || record?.job?.invoice?.total) || 0); }
function paymentsForRecord(record) {
  const payments = Array.isArray(record?.job?.payments) ? record.job.payments.filter((payment) => Number(payment.amount) > 0) : [];
  if (payments.length) return payments;
  const legacyAmount = Math.max(0, Number(record?.job?.paymentAmount) || (record?.job?.payment === "paid" ? invoiceTotal(record) : 0));
  return legacyAmount ? [{ id:"legacy", date:record?.job?.paymentDate || record?.job?.invoiceDate || "", amount:legacyAmount, method:"Legacy payment", reference:"", note:"" }] : [];
}
function paymentTotals(record) { const total = invoiceTotal(record); const paid = Math.min(total, paymentsForRecord(record).reduce((sum, payment) => sum + Number(payment.amount || 0), 0)); return { total, paid, balance:Math.max(0, total - paid) }; }
function filtered() { const term = state.search.trim().toLowerCase(); const items = activeRecords().filter((record) => { const j = record.job; const matchesTerm = !term || [j.number,record.customerName,record.address,j.detail,j.invoiceNumber].some((value) => String(value || "").toLowerCase().includes(term)); const matchesStatus = !state.jobStatusFilter || j.status === state.jobStatusFilter; const matchesPayment = !state.jobPaymentFilter || j.payment === state.jobPaymentFilter; return matchesTerm && matchesStatus && matchesPayment; }); return items.sort((a,b) => state.sort === "address" ? String(a.address).localeCompare(String(b.address)) : state.sort === "quote-high" ? b.job.quote-a.job.quote : state.sort === "status" ? a.job.status.localeCompare(b.job.status) : new Date(b.submittedAt)-new Date(a.submittedAt)); }
function boardRecords(records = filtered()) { return records.filter((record) => !(record.job.status === "invoiced" && record.job.payment === "paid")); }
function tag(value) { const label = value === "not-applicable" ? "Not applicable" : value.charAt(0).toUpperCase() + value.slice(1); return `<span class="tag ${escapeHtml(value)}">${escapeHtml(label)}</span>`; }
function paymentButton(record) { const value = record.job.payment || "unpaid"; const overdue = invoiceOverdue(record); const label = value === "paid" ? "Paid" : value === "deposit-paid" ? "Deposit paid" : value === "partially-paid" ? "Part paid" : overdue.late ? `Late · ${overdue.days}d` : "Unpaid"; return `<button class="tag payment-toggle ${value === "partially-paid" || value === "deposit-paid" ? value : overdue.late ? "late" : value}" type="button" data-payment-toggle="${escapeHtml(record.id)}" aria-label="Change payment status for ${escapeHtml(record.address)}">${label}</button>`; }
function markupAmountExGst(job) { const total = Number(job.quote) || 0; const percentage = Number(job.markup) || 0; const subtotal = total / 1.1; return percentage > 0 ? subtotal - (subtotal / (1 + percentage / 100)) : 0; }
function markupTag(job) { return job.markupStatus === "included" ? `<span class="markup-badge included">Markup included · ${Number(job.markup).toFixed(1)}% · ${currency(markupAmountExGst(job))} ex. GST</span>` : `<span class="markup-badge not-recorded">No markup recorded</span>`; }
function invoiceEmailActions(record, pending) {
  if (pending) return "—";
  const email = record.job.invoice?.email || {};
  const hasPdf = Boolean(record.job.invoice?.sourceDocument?.path);
  const canGeneratePdf = Boolean(record.job.invoiceNumber && Number(record.job.quote || record.job.invoice?.total) > 0);
  const history = email.sentAt ? `<small class="invoice-email-history">Sent ${escapeHtml(new Date(email.sentAt).toLocaleDateString("en-AU", { day:"numeric", month:"short", year:"numeric" }))}</small>` : email.status === "failed" ? '<small class="invoice-email-history">Last attempt failed</small>' : "";
  const unavailable = hasPdf || canGeneratePdf ? "" : " disabled title=\"Save the invoice details before emailing it.\"";
  const view = `<button class="quiet-button" type="button" data-view-invoice="${escapeHtml(record.id)}">View invoice</button>`;
  const reminder = record.job.payment === "paid" ? "" : `<button class="quiet-button" type="button" data-invoice-reminder="${escapeHtml(record.id)}"${unavailable}>Send reminder</button>`;
  const activity = invoiceActivityEntries(record);
  const activityButton = `<button class="quiet-button" type="button" data-invoice-activity="${escapeHtml(record.id)}">Activity${activity.length ? ` (${activity.length})` : ""}</button>`;
  return `<div class="invoice-email-actions">${view}<button class="quiet-button" type="button" data-invoice-email="${escapeHtml(record.id)}"${unavailable}>Send invoice</button>${reminder}${activityButton}${history}</div>`;
}
function renderJobs() { const items = filtered(); const boardItems = boardRecords(items); $("#jobs-body").innerHTML = items.map((record) => { const j = record.job; return `<tr data-id="${escapeHtml(record.id)}"><td>${escapeHtml(j.number)}</td><td class="address"><span class="address-value">${escapeHtml(record.address)}</span>${addressControls(record.address, true)}</td><td class="detail">${escapeHtml(j.detail || "—")}</td><td class="money">${currency(j.quote)}</td><td>${markupTag(j)}</td><td>${tag(j.status)}</td><td>${tag(j.payment)}</td><td>${tag(j.referral)}</td><td>${escapeHtml(j.invoiceNumber || "—")}</td><td>${escapeHtml(j.invoiceDate || "—")}</td></tr>`; }).join(""); $("#jobs-empty").style.display = items.length ? "none" : "block"; $("#result-count").textContent = `${boardItems.length} job${boardItems.length === 1 ? "" : "s"}`; $("#quote-total").textContent = currency(boardItems.filter((record) => record.job.status === "quoted").reduce((sum, record) => sum + record.job.quote, 0)); $("#markup-total").textContent = currency(items.filter((record) => record.job.payment === "paid").reduce((sum, record) => sum + markupAmountExGst(record.job), 0)); $("#invoice-total").textContent = currency(boardItems.filter((record) => record.job.status === "invoiced").reduce((sum, record) => sum + record.job.quote, 0)); }
const baseBoardStages = ["quoted", "confirmed", "scheduled", "completed", "invoiced", "follow_up"];
const boardLabels = { quoted:"Quotes", confirmed:"Confirmed", scheduled:"Scheduled", completed:"Completed", invoiced:"Invoiced", follow_up:"Follow up" };
const boardStages = () => {
  const available = [...baseBoardStages.filter((stage) => !state.hiddenBoards.includes(stage)), ...state.customBoards.map((board) => board.id)];
  const ordered = state.boardOrder.filter((stage) => available.includes(stage));
  return [...ordered, ...available.filter((stage) => !ordered.includes(stage))];
};
const cardDate = (value) => {
  if (!value) return "";
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("en-AU", { day:"numeric", month:"short" }).format(date);
};
function boardOrder(record) { return Number.isFinite(record.job.boardOrder) ? record.job.boardOrder : -new Date(record.submittedAt).getTime(); }
function stageJobs(records, stage, exceptId = "") { return records.filter((record) => record.job.status === stage && record.id !== exceptId).sort((a, b) => boardOrder(a) - boardOrder(b)); }
function laneDropTarget(zone, clientY, movingId = "", movingGroupKey = "") {
  const cards = [...zone.querySelectorAll(":scope > .board-card[data-job-id], :scope > .board-group-card[data-group-key]")]
    .filter((card) => card.dataset.jobId !== movingId && card.dataset.groupKey !== movingGroupKey);
  const target = cards.find((card) => clientY < card.getBoundingClientRect().top + card.getBoundingClientRect().height / 2) || cards.at(-1);
  if (!target) return { stage: zone.dataset.stage, jobId:"", groupKey:"", after:true };
  const bounds = target.getBoundingClientRect();
  return { stage: zone.dataset.stage, jobId: target.dataset.jobId || "", groupKey: target.dataset.groupKey || "", after: clientY >= bounds.top + bounds.height / 2 };
}
function addressGroupKey(address) {
  return String(address || "").toLowerCase()
    .replace(/^\s*(for|lot)\s+/, "")
    .replace(/\bstreet\b/g, "st").replace(/\broad\b/g, "rd").replace(/\bboulevard\b/g, "bvd").replace(/\bavenue\b/g, "ave").replace(/\bplace\b/g, "pl").replace(/\bdrive\b/g, "dr")
    .replace(/\bvic\b/g, "").replace(/\baustralia\b/g, "").replace(/[^a-z0-9]/g, "");
}
const groupScope = (stage, key) => `${stage}::${key}`;
function renderCard(record, { hideDate = false } = {}) {
  const job = record.job || {};
  const client = savedClientName(record.customerName || "");
  const initials = client.split(/\s+/).filter(Boolean).map((part) => part[0]).join("").slice(0, 2).toUpperCase() || "EH";
  const date = job.scheduledDate && !hideDate ? `<span class="board-card-date">Due ${escapeHtml(cardDate(job.scheduledDate))}</span>` : "";
  const payment = job.payment === "paid" ? `<span class="board-card-payment paid">Paid</span>` : job.payment === "partially-paid" ? `<span class="board-card-payment partial">Part paid</span>` : "";
  return `<article class="board-card" draggable="true" data-job-id="${escapeHtml(record.id)}"><div class="board-card-content"><div class="board-card-title"><span class="board-drag-grip" aria-hidden="true">⠿</span><strong title="${escapeHtml(record.address || "")}">${escapeHtml(record.address && record.address !== "-" ? record.address : "Address not added")}</strong><button class="board-card-edit" type="button" aria-label="Open job">•••</button></div><div class="board-card-meta"><span class="board-card-avatar">${escapeHtml(initials)}</span><span>${escapeHtml(client || "Client not added")}</span></div>${job.detail ? `<p class="board-card-detail" title="${escapeHtml(job.detail)}">${escapeHtml(job.detail)}</p>` : ""}<div class="board-card-footer">${date || `<span class="board-card-date muted">No date</span>`}<strong>${currency(job.quote)}</strong>${addressControls(record.address, false, true)}</div><div class="board-card-labels">${payment}${markupTag(job)}</div></div></article>`;
}
function renderGroupedCards(jobs, stage) {
  const groups = new Map();
  jobs.forEach((record) => {
    const key = record.job.groupKey;
    if (!key) return;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  });
  const groupedIds = new Set([...groups.values()].filter((items) => items.length > 1).flat().map((record) => record.id));
  const cards = [];
  jobs.forEach((record) => {
    if (!groupedIds.has(record.id)) {
      cards.push(renderCard(record));
      return;
    }
    const key = record.job.groupKey;
    const items = groups.get(key);
    if (items[0].id !== record.id) return;
    const expanded = state.expandedGroups.has(groupScope(stage, key));
    const total = items.reduce((sum, item) => sum + item.job.quote, 0);
    const totalMarkup = items.reduce((sum, item) => sum + markupAmountExGst(item.job), 0);
    cards.push(`<article class="board-group-card" draggable="true" data-group-key="${escapeHtml(key)}" data-group-stage="${escapeHtml(stage)}"><div class="board-card-top"><span>⠿ &nbsp;${escapeHtml(record.address)}</span>${addressControls(record.address, true)}<span class="group-count">${items.length} cards</span></div><div class="board-card-content"><div class="board-card-bottom"><span>Total</span><strong>${currency(total)}</strong></div>${totalMarkup > 0 ? `<div class="board-card-bottom"><span>Markup (ex. GST)</span><strong>${currency(totalMarkup)}</strong></div>` : ""}<small>Drag to move all cards · Right-click to ${expanded ? "collapse, ungroup or move" : "expand, ungroup or move"}</small></div></article>`);
    if (expanded) cards.push(`<div class="board-group-children">${items.map((item) => renderCard(item, { hideDate:true })).join("")}</div>`);
  });
  return cards.join("");
}
function renderBoard() {
  const scrollPositions = new Map([...document.querySelectorAll(".board-dropzone")].map((zone) => [zone.dataset.stage, zone.scrollTop]));
  const records = boardRecords();
  const stages = boardStages();
  $("#job-board").style.setProperty("--board-count", stages.length);
  $("#job-board").innerHTML = stages.map((stage) => {
    const jobs = stageJobs(records, stage);
    const cards = jobs.length ? renderGroupedCards(jobs, stage) : `<div class="board-empty">Drop card here</div>`;
    const controls = `<div class="board-actions"><button type="button" title="Delete board" aria-label="Delete ${escapeHtml(boardLabels[stage])} board" data-board-action="delete" data-board-id="${escapeHtml(stage)}">×</button></div>`;
    return `<section class="board-column board-${stage}"><header class="board-head"><div class="board-title-row custom-board-title" draggable="true" data-board-drag-id="${escapeHtml(stage)}" title="Drag to move this board"><span class="board-drag-grip" aria-hidden="true">⠿</span><strong>${escapeHtml(boardLabels[stage])} <span>${jobs.length}</span></strong>${controls}</div><button class="lane-add" type="button" data-new-job-stage="${stage}">＋ Add job</button></header><div class="board-dropzone" data-stage="${stage}">${cards}</div><button class="lane-add lane-add-bottom" type="button" data-new-job-stage="${stage}">＋ Add job</button></section>`;
  }).join("");
  document.querySelectorAll(".board-dropzone").forEach((zone) => { zone.scrollTop = scrollPositions.get(zone.dataset.stage) || 0; });
}
function renderBoardTargets() { $("#card-menu-stages").innerHTML = boardStages().map((stage) => `<button type="button" data-card-menu-stage="${escapeHtml(stage)}">${escapeHtml(boardLabels[stage])}</button>`).join(""); }
async function addBoard() {
  const label = window.prompt("Board name", "New board");
  if (!label?.trim()) return;
  const name = label.trim().slice(0, 40);
  const id = `custom-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "board"}-${Date.now().toString(36)}`;
  const boards = [...state.customBoards, { id, label:name }];
  const isNew = !state.boardSettings;
  const boardOrder = [...boardStages(), id];
  const settings = state.boardSettings ? { ...state.boardSettings, job:{ ...state.boardSettings.job, boards, boardOrder } } : { id:crypto.randomUUID(), recordType:"tracker-board-settings", sector:"Tracker settings", submittedAt:new Date().toISOString(), customerName:"-", phone:"-", address:"-", quoteNumber:"-", totalQuote:"$0.00", subtotalExGst:"$0.00", gstTotal:"$0.00", blindItems:[], curtainItems:[], job:{ boards, boardOrder, hiddenBoards:[] } };
  state.customBoards = boards;
  state.boardOrder = boardOrder;
  state.boardSettings = settings;
  boardLabels[id] = name;
  render();
  try {
    state.boardSettings = await request(isNew ? "" : `?id=${encodeURIComponent(settings.id)}`, { method: isNew ? "POST" : "PATCH", body:JSON.stringify(settings) });
  } catch (error) {
    state.customBoards = state.customBoards.filter((board) => board.id !== id);
    state.boardOrder = state.boardOrder.filter((stage) => stage !== id);
    delete boardLabels[id];
    render();
    window.alert("The new board could not be saved. Please try again.");
    console.warn(error);
  }
}
async function saveBoardLayout({ boards = state.customBoards, boardOrder = state.boardOrder, hiddenBoards = state.hiddenBoards } = {}) {
  const previous = { boards:state.customBoards, boardOrder:state.boardOrder, hiddenBoards:state.hiddenBoards };
  const settings = { ...state.boardSettings, job:{ ...state.boardSettings.job, boards, boardOrder, hiddenBoards } };
  state.customBoards = boards;
  state.boardOrder = boardOrder;
  state.hiddenBoards = hiddenBoards;
  state.boardSettings = settings;
  render();
  try {
    state.boardSettings = await request(`?id=${encodeURIComponent(settings.id)}`, { method:"PATCH", body:JSON.stringify(settings) });
  } catch (error) {
    state.customBoards = previous.boards;
    state.boardOrder = previous.boardOrder;
    state.hiddenBoards = previous.hiddenBoards;
    state.boardSettings = { ...settings, job:{ ...settings.job, boards:previous.boards, boardOrder:previous.boardOrder, hiddenBoards:previous.hiddenBoards } };
    render();
    window.alert("The board change could not be saved. Please try again.");
    console.warn(error);
  }
}
async function reorderBoard(id, targetId) {
  const current = boardStages();
  const index = current.indexOf(id);
  const targetIndex = current.indexOf(targetId);
  if (index < 0 || targetIndex < 0 || index === targetIndex) return;
  const [board] = current.splice(index, 1);
  current.splice(index < targetIndex ? targetIndex - 1 : targetIndex, 0, board);
  await saveBoardLayout({ boardOrder:current });
}
async function deleteBoard(id) {
  const stages = boardStages();
  if (stages.length <= 1) { window.alert("Keep at least one board in the tracker."); return; }
  if (!stages.includes(id)) return;
  const label = boardLabels[id] || "this";
  const cards = state.records.filter((record) => record.job.status === id);
  const fallback = stages.find((stage) => stage !== id);
  const message = cards.length
    ? `Delete “${label}”? Its ${cards.length} card${cards.length === 1 ? "" : "s"} will be moved safely to ${boardLabels[fallback]}.`
    : `Delete the empty “${label}” board?`;
  if (!window.confirm(message)) return;
  const previousRecords = state.records;
  const previousLayout = { boards:state.customBoards, boardOrder:state.boardOrder, hiddenBoards:state.hiddenBoards };
  const moved = cards.map((record, index) => normalise({ ...record, jobStage:fallback, job:{ ...record.job, status:fallback, groupKey:"", boardOrder:-Date.now() - index } }));
  const isCustom = state.customBoards.some((item) => item.id === id);
  const boards = isCustom ? state.customBoards.filter((item) => item.id !== id) : state.customBoards;
  const boardOrder = state.boardOrder.filter((stage) => stage !== id);
  const hiddenBoards = isCustom ? state.hiddenBoards : [...state.hiddenBoards, id];
  const settings = { ...state.boardSettings, job:{ ...state.boardSettings.job, boards, boardOrder, hiddenBoards } };
  state.records = state.records.map((record) => moved.find((item) => item.id === record.id) || record);
  state.customBoards = boards;
  state.boardOrder = boardOrder;
  state.hiddenBoards = hiddenBoards;
  state.boardSettings = settings;
  if (isCustom) delete boardLabels[id];
  render();
  try {
    await Promise.all([
      ...moved.map((record) => request(`?id=${encodeURIComponent(record.id)}`, { method:"PATCH", body:JSON.stringify(record) })),
      request(`?id=${encodeURIComponent(settings.id)}`, { method:"PATCH", body:JSON.stringify(settings) })
    ]);
  } catch (error) {
    state.records = previousRecords;
    state.customBoards = previousLayout.boards;
    state.boardOrder = previousLayout.boardOrder;
    state.hiddenBoards = previousLayout.hiddenBoards;
    state.boardSettings = { ...settings, job:{ ...settings.job, boards:previousLayout.boards, boardOrder:previousLayout.boardOrder, hiddenBoards:previousLayout.hiddenBoards } };
    if (isCustom) boardLabels[id] = label;
    render();
    window.alert("The board could not be deleted. Please try again.");
    console.warn(error);
  }
}
function renderCalendar() { const scheduled = activeRecords().filter((record) => record.job.scheduledDate).sort((a,b) => String(a.job.scheduledDate).localeCompare(String(b.job.scheduledDate))); $("#calendar-grid").innerHTML = scheduled.length ? scheduled.map((record) => `<article class="calendar-item"><div class="address-line"><strong>${escapeHtml(record.job.number)} · ${escapeHtml(record.address)}</strong>${addressControls(record.address, true)}</div><span>${escapeHtml(record.job.scheduledDate)} · ${escapeHtml(record.job.detail || "Job scheduled")}</span></article>`).join("") : `<div class="empty" style="display:block">Add a scheduled date to a job to see it here.</div>`; }
function renderToday() {
  const records = activeRecords(), invoices = invoicedRecords(records), today = dateToIso(new Date());
  const nextWeek = new Date(); nextWeek.setDate(nextWeek.getDate() + 7); const until = dateToIso(nextWeek);
  const scheduled = records.filter(r => ["confirmed", "scheduled"].includes(r.job.status) && r.job.scheduledDate);
  const upcoming = scheduled.filter(r => r.job.scheduledDate >= today && r.job.scheduledDate <= until).sort((a,b) => a.job.scheduledDate.localeCompare(b.job.scheduledDate));
  const past = scheduled.filter(r => r.job.scheduledDate < today);
  const unscheduled = records.filter(r => ["confirmed", "scheduled"].includes(r.job.status) && !r.job.scheduledDate);
  const unpaid = invoices.filter(r => r.job.payment !== "paid");
  const overdue = unpaid.filter(r => invoiceOverdue(r).late);
  const pending = records.filter(r => r.job.status === "completed" && !/\d/.test(String(r.job.invoiceNumber || "")));
  const referral = invoices.filter(r => r.job.payment === "paid" && ["pending", "unpaid"].includes(r.job.referral) && markupAmountExGst(r.job) > 0);
  const sum = (items, fn) => items.reduce((total, item) => total + fn(item), 0);
  const count = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;
  $("#overview-date").textContent = new Intl.DateTimeFormat("en-AU", { dateStyle:"full", timeZone:"Australia/Melbourne" }).format(new Date());
  const metrics = [
    ["Outstanding payments",sum(unpaid,r => Number(r.job.quote) || 0),`${count(unpaid.length,"unpaid invoice")} · Inc. GST`,"amber","fa-wallet","unpaid"],
    ["Overdue payments",sum(overdue,r => Number(r.job.quote) || 0),`${count(overdue.length,"overdue invoice")} · Inc. GST`,"red","fa-clock","late"],
    ["Referral due for payment",sum(referral,r => markupAmountExGst(r.job)*1.1),`${count(referral.length,"invoice")} · Inc. GST`,"amber","fa-users","unpaid-referral"],
    ["Ready to invoice",sum(pending,r => Number(r.job.quote) || 0),`${count(pending.length,"job")} awaiting invoicing · Inc. GST`,"blue","fa-file-lines","pending"]
  ];
  $("#overview-metrics").innerHTML = metrics.map(([label,value,detail,color,icon,route]) => `<button type="button" class="overview-metric" data-overview-route="invoice:${route}"><span class="overview-metric-head"><span>${label}</span><i class="fa-solid ${icon} ${color}" aria-hidden="true"></i></span><strong class="${color}">${currency(value)}</strong><small>${detail}</small></button>`).join("");
  const tasks = [["Overdue invoices",`${currency(sum(overdue,r => Number(r.job.quote) || 0))} outstanding`,overdue.length,"red","fa-circle-exclamation","Review","invoice:late"],["Jobs requiring scheduling","Confirm appointment dates",unscheduled.length,"amber","fa-calendar","Schedule",unscheduled.length ? `job:${unscheduled[0].id}` : "calendar"],["Completed jobs to invoice","Prepare and send invoices",pending.length,"blue","fa-file-lines","Invoice","invoice:pending"],["Past scheduled appointments","Verify completion or reschedule",past.length,"red","fa-clock","Review",past.length ? `job:${past[0].id}` : "calendar"]];
  $("#overview-tasks").innerHTML = tasks.map(([label,detail,n,color,icon,action,route]) => `<div class="overview-task"><span class="overview-task-icon ${color}"><i class="fa-solid ${icon}"></i></span><div><strong>${label}</strong><p>${detail}</p></div><b class="${color}">${n}</b><button type="button" class="quiet-button" data-overview-route="${route}" aria-label="${action}: ${label}">${action}</button></div>`).join("");
  $("#overview-appointments").innerHTML = upcoming.length ? upcoming.map(r => `<div class="overview-appointment"><div><strong>${escapeHtml(r.address || "Address not added")}</strong><p>${escapeHtml(displayDate(r.job.scheduledDate))} · ${escapeHtml(savedClientName(r.customerName) || "Client not added")}</p></div><button type="button" class="quiet-button" data-today-open="${escapeHtml(r.id)}">Open</button></div>`).join("") : `<div class="overview-empty"><i class="fa-regular fa-calendar"></i><strong>No upcoming appointments shown</strong><p>Schedule confirmed jobs to plan your working week.</p></div>`;
  $("#overview-quick").innerHTML = [["fa-circle-plus","New job","new-job"],["fa-file-lines","Create invoice","create-invoice"],["fa-wallet","Record payment","payments"],["fa-receipt","Add expense","expense"]].map(([icon,label,route]) => `<button type="button" data-overview-route="${route}"><i class="fa-solid ${icon}"></i>${label}</button>`).join("");
}
function clientContacts() { return state.boardSettings?.job?.clientContacts && typeof state.boardSettings.job.clientContacts === "object" ? state.boardSettings.job.clientContacts : {}; }
function clientEmails(name) { const value = clientContacts()[savedClientName(name)]; return [...new Set((Array.isArray(value) ? value : [value]).map((email) => String(email || "").trim().toLowerCase()).filter(Boolean))]; }
function clientEmail(name) { return clientEmails(name)[0] || ""; }
function clientEmailRoles() { return state.boardSettings?.job?.clientEmailRoles && typeof state.boardSettings.job.clientEmailRoles === "object" ? state.boardSettings.job.clientEmailRoles : {}; }
function clientEmailRole(name, email) { const role = clientEmailRoles()?.[savedClientName(name)]?.[String(email || "").trim().toLowerCase()]; return ["to", "cc", "bcc"].includes(role) ? role : "to"; }
function clientEmailRecipients(name) { const recipients = { to:[], cc:[], bcc:[] }; clientEmails(name).forEach((email) => recipients[clientEmailRole(name, email)].push(email)); if (!recipients.to.length && clientEmails(name)[0]) recipients.to.push(clientEmails(name)[0]); return recipients; }
async function persistClientContacts(contacts, roles = clientEmailRoles()) {
  const isNew = !state.boardSettings;
  const settings = state.boardSettings ? { ...state.boardSettings, job:{ ...state.boardSettings.job, clientContacts:contacts, clientEmailRoles:roles } } : { id:crypto.randomUUID(), recordType:"tracker-board-settings", sector:"Tracker settings", submittedAt:new Date().toISOString(), customerName:"-", phone:"", address:"-", quoteNumber:"-", totalQuote:"$0.00", subtotalExGst:"$0.00", gstTotal:"$0.00", blindItems:[], curtainItems:[], job:{ boards:[], boardOrder:[], hiddenBoards:[], clientContacts:contacts, clientEmailRoles:roles } };
  state.boardSettings = await request(isNew ? "" : `?id=${encodeURIComponent(settings.id)}`, { method:isNew ? "POST" : "PATCH", body:JSON.stringify(settings) });
  renderClients();
  renderEmailSettings();
}
async function saveClientEmail(name, email, append = false) {
  const client = savedClientName(name);
  const value = String(email || "").trim();
  if (!client) { window.alert("Enter a client name."); return false; }
  if (value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) { window.alert("Enter a valid client email address."); return false; }
  const contacts = { ...clientContacts() };
  const existing = clientEmails(client);
  if (value) contacts[client] = [value.toLowerCase(), ...existing.filter((item) => item.toLowerCase() !== value.toLowerCase())]; else delete contacts[client];
  try {
    await persistClientContacts(contacts);
    return true;
  } catch (error) { window.alert("The client email could not be saved. Please try again."); console.warn(error); return false; }
}
async function deleteClientEmail(name, email) {
  const client = savedClientName(name);
  const contacts = { ...clientContacts() };
  const roles = { ...clientEmailRoles(), [client]:{ ...(clientEmailRoles()[client] || {}) } };
  const remaining = clientEmails(client).filter((item) => item.toLowerCase() !== String(email || "").trim().toLowerCase());
  if (remaining.length) contacts[client] = remaining; else delete contacts[client];
  delete roles[client][String(email || "").trim().toLowerCase()]; if (!remaining.length) delete roles[client];
  try {
    await persistClientContacts(contacts, roles);
    return true;
  } catch (error) { window.alert("The client email could not be deleted. Please try again."); console.warn(error); return false; }
}
async function updateClientEmail(name, previousEmail, nextEmail) {
  const client = savedClientName(name);
  const previous = String(previousEmail || "").trim().toLowerCase();
  const next = String(nextEmail || "").trim().toLowerCase();
  if (!next || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next)) { window.alert("Enter a valid client email address."); return false; }
  if (previous === next) return true;
  const contacts = { ...clientContacts() };
  const roles = { ...clientEmailRoles(), [client]:{ ...(clientEmailRoles()[client] || {}) } };
  const emails = clientEmails(client).map((email) => email.toLowerCase() === previous ? next : email);
  contacts[client] = [...new Set(emails)];
  if (previous && previous !== next) { roles[client][next] = roles[client][previous] || "to"; delete roles[client][previous]; }
  try {
    await persistClientContacts(contacts, roles);
    return true;
  } catch (error) { window.alert("The client email could not be updated. Please try again."); console.warn(error); return false; }
}
async function renameClient(oldName, newName) {
  const oldClient = savedClientName(oldName);
  const client = savedClientName(newName);
  if (!client) { window.alert("Enter a client name."); return false; }
  if (oldClient === client) return true;
  const contacts = { ...clientContacts() };
  const roles = { ...clientEmailRoles(), [client]:{ ...(clientEmailRoles()[client] || {}), ...(clientEmailRoles()[oldClient] || {}) } };
  const mergedEmails = [...new Set([...clientEmails(oldClient), ...clientEmails(client)])];
  delete contacts[oldClient];
  delete roles[oldClient];
  if (mergedEmails.length) contacts[client] = mergedEmails;
  const related = state.records.filter((record) => savedClientName(record.customerName) === oldClient);
  try {
    await persistClientContacts(contacts, roles);
    const savedRecords = await Promise.all(related.map(async (record) => {
      const invoice = record.job?.invoice || {};
      const updated = normalise({ ...record, customerName:client, job:{ ...record.job, invoice:{ ...invoice, client: savedClientName(invoice.client) === oldClient ? client : invoice.client } } });
      return normalise(await request("?id=" + encodeURIComponent(updated.id), { method:"PATCH", body:JSON.stringify(updated) }));
    }));
    const byId = new Map(savedRecords.map((record) => [record.id, record]));
    state.records = state.records.map((record) => byId.get(record.id) || record);
    render();
    return true;
  } catch (error) { window.alert("The client name could not be updated. Please try again."); console.warn(error); return false; }
}
function saveClientEmails(name, emails) {
  const client = savedClientName(name);
  const uniqueEmails = [...new Set((emails || []).map((email) => String(email || "").trim().toLowerCase()).filter(Boolean))];
  if (!client || !uniqueEmails.length) return Promise.resolve(false);
  clientContactSync = clientContactSync.catch(() => {}).then(async () => {
    const contacts = { ...clientContacts() };
    contacts[client] = [...new Set([...uniqueEmails, ...clientEmails(client)])];
    await persistClientContacts(contacts);
    return true;
  });
  return clientContactSync;
}
async function saveClientEmailRole(name, email, role) {
  const client = savedClientName(name); const address = String(email || "").trim().toLowerCase();
  if (!client || !address) return false;
  const roles = { ...clientEmailRoles(), [client]:{ ...(clientEmailRoles()[client] || {}), [address]:["to", "cc", "bcc"].includes(role) ? role : "to" } };
  try { await persistClientContacts({ ...clientContacts() }, roles); return true; } catch (error) { window.alert("The email role could not be saved. Please try again."); console.warn(error); return false; }
}
let selectedClient = "";
function renderClients() {
  const clients = [...new Map(activeRecords().filter(r => r.customerName && r.customerName !== "-").map(r => [savedClientName(r.customerName), r])).entries()].sort((a,b) => a[0].localeCompare(b[0]));
  if (!clients.some(([name]) => name === selectedClient)) selectedClient = clients[0]?.[0] || "";
  const term = ($("#client-search")?.value || "").trim().toLowerCase(), filter = $("#client-filter")?.value || "all";
  const hasTo = name => clientEmails(name).some(email => clientEmailRole(name,email) === "to");
  const visible = clients.filter(([name]) => (name + " " + clientEmails(name).join(" ")).toLowerCase().includes(term) && (filter !== "missing" || !hasTo(name)));
  const contacts = clients.reduce((n,[name]) => n + clientEmails(name).length,0), missing = clients.filter(([name]) => !hasTo(name)).length;
  $("#client-summary").innerHTML = [["Total clients",clients.length,"Client records","blue"],["Billing contacts",contacts,"Saved email recipients","green"],["Missing billing email",missing,"Requires attention","amber"]].map(([label,n,sub,color]) => `<div class="component-card client-metric"><span>${label}</span><strong class="${color}">${n}</strong><small>${sub}</small></div>`).join("");
  const directory = visible.map(([name]) => `<button type="button" class="client-directory-row${name === selectedClient ? " active" : ""}" data-client-select="${escapeHtml(name)}"><span class="client-avatar">${escapeHtml(name.split(/\s+/).slice(0,2).map(x=>x[0]).join("").toUpperCase())}</span><span class="client-directory-name"><strong>${escapeHtml(name)}</strong><small>${clientEmails(name).length} saved billing contacts</small></span><span class="client-status ${hasTo(name) ? "configured" : "missing"}">${hasTo(name) ? "Configured" : "Missing email"}</span></button>`).join("") || '<p class="client-no-results">No matching clients.</p>';
  const name = selectedClient, emails = clientEmails(name);
  const rows = emails.map(email => `<div class="client-email-row"><input type="email" data-saved-client-email data-email-original="${escapeHtml(email)}" value="${escapeHtml(email)}" autocomplete="email"><select data-client-email-role aria-label="Email role">${["to","cc","bcc"].map(role => `<option value="${role}"${clientEmailRole(name,email) === role ? " selected" : ""}>${role.toUpperCase()}</option>`).join("")}</select><button class="quiet-button" type="button" data-update-client-email="${escapeHtml(name)}">Save</button><button class="quiet-button danger" type="button" data-remove-client-email="${escapeHtml(name)}" data-email-original="${escapeHtml(email)}">Remove</button></div>`).join("") || '<p class="client-email-empty">No saved email addresses.</p>';
  const profile = name ? `<article class="component-card client-profile" data-client-card="${escapeHtml(name)}"><h3>${escapeHtml(name)}</h3><small>Client profile · Billing contacts</small><div class="client-name-row"><input type="text" data-client-name value="${escapeHtml(name)}" aria-label="Client name"><button class="quiet-button" type="button" data-rename-client="${escapeHtml(name)}">Save name</button></div>${rows}<div class="client-email-row client-email-add"><input type="email" data-new-client-email placeholder="New billing email" autocomplete="email"><select data-new-client-email-role aria-label="New email role"><option value="to">To</option><option value="cc">CC</option><option value="bcc">BCC</option></select><button class="primary-button" type="button" data-add-client-email="${escapeHtml(name)}">Add email</button></div><div class="client-history"><button type="button" class="quiet-button" data-client-history="jobs">View jobs</button><button type="button" class="quiet-button" data-client-history="invoices">View invoices</button></div></article>` : '<div class="component-card">Clients will appear when jobs are saved.</div>';
  $("#client-list").innerHTML = `<div class="client-directory component-card">${directory}</div>${profile}`;
}
function renderEmailSettings() {
  const list = $("#saved-email-list");
  if (!list) return;
  const entries = Object.entries(clientContacts()).flatMap(([client, emails]) => (Array.isArray(emails) ? emails : [emails]).map((email) => [savedClientName(client), String(email || "").trim().toLowerCase()])).filter(([, email]) => email).sort(([leftClient, leftEmail], [rightClient, rightEmail]) => leftClient.localeCompare(rightClient) || leftEmail.localeCompare(rightEmail));
  list.innerHTML = entries.length ? entries.map(([client, email]) => `<div class="saved-email-row"><div><strong>${escapeHtml(client)}</strong><span>${escapeHtml(email)}</span></div><button class="saved-email-remove" type="button" data-delete-client-email="${escapeHtml(client)}" data-delete-email="${escapeHtml(email)}">Delete</button></div>`).join("") : `<div class="saved-email-empty">No saved email contacts yet.</div>`;
}
function renderTasks() { const active = activeRecords().filter((record) => !["completed"].includes(record.job.status)); $("#task-list").innerHTML = active.map((record) => `<article class="task-item"><strong>${escapeHtml(record.job.number)} · ${escapeHtml(record.address)}</strong><span>${escapeHtml(record.job.detail || "No job detail added")}</span><div class="task-meta"><em>${escapeHtml(record.job.status === "quoted" ? "Follow up quote" : record.job.status === "confirmed" ? "Schedule the job" : "Complete scheduled work")}</em><b>Quote ${currency(record.job.quote)}</b></div></article>`).join("") || `<div class="empty" style="display:block">No active tasks.</div>`; }
function renderReports() { const all = activeRecords(); const paid = all.filter((record) => record.job.payment === "paid"); $("#report-grid").innerHTML = `<article class="report-card"><span>Total quotations</span><strong>${currency(all.reduce((sum, r) => sum + r.job.quote, 0))}</strong></article><article class="report-card"><span>Paid jobs</span><strong>${paid.length}</strong></article><article class="report-card"><span>Completed jobs</span><strong>${all.filter((r) => r.job.status === "completed").length}</strong></article>`; }
function renderClientPortal() {
  const client = "BRW Group";
  const clientInvoices = invoicedRecords().filter((record) => record.customerName === client);
  const invoices = clientInvoices.filter((record) => record.job.payment !== "paid");
  const paidInvoices = clientInvoices.filter((record) => record.job.payment === "paid");
  const lateInvoices = invoices.filter((record) => invoiceOverdue(record).late);
  const referralPayable = (record) => markupAmountExGst(record.job) * 1.1;
  const confirmations = Array.isArray(state.boardSettings?.job?.clientPaymentConfirmations) ? state.boardSettings.job.clientPaymentConfirmations.filter((entry) => entry?.clientName === client) : [];
  const confirmationByInvoice = new Map(confirmations.map((entry) => [String(entry.invoiceNumber || ""), entry]));
  const orderedInvoices = [...invoices].sort((left, right) => Number(confirmationByInvoice.has(String(left.job.invoiceNumber || ""))) - Number(confirmationByInvoice.has(String(right.job.invoiceNumber || ""))));
  const clientReported = invoices.filter((record) => confirmationByInvoice.has(String(record.job.invoiceNumber || "")));
  const total = invoices.reduce((sum, record) => sum + Number(record.job.quote || 0), 0);
  const lateTotal = lateInvoices.reduce((sum, record) => sum + Number(record.job.quote || 0), 0);
  const pendingReferralInvoices = clientInvoices.filter((record) => record.job.referral === "pending" && referralPayable(record) > 0);
  const paidReferralInvoices = clientInvoices.filter((record) => record.job.referral === "paid" && referralPayable(record) > 0);
  const unpaidReferral = pendingReferralInvoices.reduce((sum, record) => sum + referralPayable(record), 0);
  const unpaidReferralCount = pendingReferralInvoices.length;
  const paidReferral = paidReferralInvoices.reduce((sum, record) => sum + referralPayable(record), 0);
  const paidReferralCount = paidReferralInvoices.length;
  $("#client-portal-summary").innerHTML = `<article><span>Total invoice payment due</span><strong>${currency(total)}</strong><small>${invoices.length} unpaid invoice${invoices.length === 1 ? "" : "s"} · Including GST</small></article><article class="late-total"><span>Late unpaid invoices</span><strong>${lateInvoices.length}</strong><small>${currency(lateTotal)} including GST</small></article><article class="referral-total"><span>Unpaid referral payable</span><strong>${currency(unpaidReferral)}</strong><small>${unpaidReferralCount} pending referral${unpaidReferralCount === 1 ? "" : "s"} · Including GST</small></article><article class="paid-referral-total"><span>Paid referral payable</span><strong>${currency(paidReferral)}</strong><small>${paidReferralCount} paid referral${paidReferralCount === 1 ? "" : "s"} · Including GST</small></article>`;
  $("#client-portal-meta").textContent = `${client} · ${invoices.length} unpaid invoice${invoices.length === 1 ? "" : "s"} · ${lateInvoices.length} late · ${paidInvoices.length} paid invoice${paidInvoices.length === 1 ? "" : "s"} · ${clientReported.length} client payment report${clientReported.length === 1 ? "" : "s"}`;
  $("#client-portal-body").innerHTML = orderedInvoices.map((record) => { const overdue = invoiceOverdue(record); const confirmation = confirmationByInvoice.get(String(record.job.invoiceNumber || "")); const reported = confirmation?.paidDate ? `<div class="client-portal-reported"><strong>Client reported paid</strong><small>${escapeHtml(displayDate(confirmation.paidDate))}${confirmation.note ? `<br>${escapeHtml(confirmation.note)}` : ""}</small></div>` : `<span class="client-portal-unpaid">No client payment report</span>`; const status = overdue.late ? `<span class="client-portal-late">Late · ${overdue.days} day${overdue.days === 1 ? "" : "s"}</span>` : `<span class="client-portal-unpaid">Unpaid</span>`; return `<tr class="${overdue.late ? "client-portal-late-row" : ""}"><td>${escapeHtml(record.job.invoiceNumber || "—")}</td><td>${escapeHtml(client)}</td><td class="client-portal-address">${escapeHtml(record.address || "—")}</td><td>${escapeHtml(displayDate(record.job.invoiceDate))}</td><td>${overdue.dueDate ? escapeHtml(displayDate(overdue.dueDate)) : "—"}</td><td>${status}</td><td class="money">${currency(record.job.quote)}</td><td class="money">${Number(record.job.markup) > 0 ? `${Number(record.job.markup).toFixed(1)}%` : "—"}</td><td class="money">${referralPayable(record) ? currency(referralPayable(record)) : "—"}</td><td>${reported}</td></tr><tr class="client-portal-detail-row ${overdue.late ? "client-portal-late-row" : ""}"><td colspan="10"><details><summary>View invoice details</summary><p>${escapeHtml(record.job.detail || "No additional invoice details.")}</p></details></td></tr>`; }).join("") || `<tr><td colspan="10">No unpaid BRW Group invoices.</td></tr>`;
}
function financialYearFor(value) { const date = /^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? new Date(`${value}T00:00:00`) : null; if (!date || Number.isNaN(date.getTime())) return ""; const year = date.getFullYear() - (date.getMonth() < 6 ? 1 : 0); return `FY ${year}–${String(year + 1).slice(-2)}`; }
function currentFinancialYear() { const now = new Date(); const year = now.getFullYear() - (now.getMonth() < 6 ? 1 : 0); return `FY ${year}–${String(year + 1).slice(-2)}`; }
function profitExpenses() { return Array.isArray(state.boardSettings?.job?.profitExpenses) ? state.boardSettings.job.profitExpenses.filter((expense) => expense && Number(expense.amount) > 0) : []; }
function accountingEntries() { return Array.isArray(state.boardSettings?.job?.accountingEntries) ? state.boardSettings.job.accountingEntries.filter((entry) => entry && Number(entry.amount) > 0) : []; }
const approvedAccountingEntries = [{ id:"bank-ebay-payouts-2026-q1", importKey:"csvdata-1-ebay-payouts-2026-q1", date:"2026-08-12", type:"other-income", category:"eBay payouts", description:"6 eBay Commerce payouts, 10 Jul–12 Aug 2026", bankAmount:265.33, amount:241.21, taxTreatment:"estimated-gst-inclusive", source:"CSVData (1).csv" },{ id:"bank-supplier-refunds-2026-q1", importKey:"csvdata-1-supplier-refunds-2026-q1", date:"2026-08-24", type:"supplier-refund", category:"Supplier refunds & returns", description:"22 supplier returns/refunds, 14 Jul–24 Aug 2026", bankAmount:1556.41, amount:1414.92, taxTreatment:"estimated-gst-inclusive", source:"CSVData (1).csv" },{ id:"bank-linkscorp-installation-2026-q1", importKey:"manual-linkscorp-installation-2026-q1", date:"2026-09-08", type:"other-income", category:"LINKSCORP", description:"LINKSCORP installation", bankAmount:1000, amount:909.09, taxTreatment:"gst-inclusive", source:"Manual income entry" },{ id:"bank-brw-possible-inv-25204-2026-q1", importKey:"manual-brw-possible-inv-25204-2026-q1", date:"2026-09-08", type:"other-income", category:"BRW Group", description:"BRW Group receipt — possible INV-25204; not matched to invoice yet", bankAmount:660, amount:600, taxTreatment:"gst-inclusive", source:"Manual income entry" }];
async function importApprovedAccountingEntries() { if (!state.boardSettings) return; const existing = accountingEntries(); const missing = approvedAccountingEntries.filter((entry) => !existing.some((item) => item.importKey === entry.importKey)); if (!missing.length) return; const settings = { ...state.boardSettings, job:{ ...state.boardSettings.job, accountingEntries:[...existing, ...missing] } }; state.boardSettings = await request(`?id=${encodeURIComponent(settings.id)}`, { method:"PATCH", body:JSON.stringify(settings) }); }
function profitInvoiceDate(record) { return record.job.paymentDate || record.job.invoiceDate || ""; }
function profitQuarterFor(value) { const date = /^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? new Date(`${value}T00:00:00`) : null; if (!date || Number.isNaN(date.getTime())) return 0; return Math.floor(((date.getMonth() + 6) % 12) / 3) + 1; }
function renderQuarterSummary(invoices, expenses, entries = []) { const body = $("#quarter-body"); if (!body) return; body.innerHTML = [1,2,3,4].map((quarter) => { const quarterInvoices = invoices.filter((record) => profitQuarterFor(profitInvoiceDate(record)) === quarter); const quarterExpenses = expenses.filter((expense) => profitQuarterFor(expense.date) === quarter); const quarterEntries = entries.filter((entry) => profitQuarterFor(entry.date) === quarter); const income = quarterInvoices.reduce((sum, record) => sum + Number(record.job.quote || 0) / 1.1, 0) + quarterEntries.filter((entry) => entry.type === "other-income").reduce((sum, entry) => sum + Number(entry.amount || 0), 0); const referral = quarterInvoices.reduce((sum, record) => sum + markupAmountExGst(record.job), 0); const totalExpenses = quarterExpenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0) - quarterEntries.filter((entry) => entry.type === "supplier-refund").reduce((sum, entry) => sum + Number(entry.amount || 0), 0); const profit = income - referral - totalExpenses; return `<tr><td><strong>Q${quarter}</strong></td><td class="money">${currency(income)}</td><td class="money">${currency(referral)}</td><td class="money">${currency(totalExpenses)}</td><td class="money"><strong>${currency(profit)}</strong></td></tr>`; }).join(""); }
function renderProfit() { const select = $("#profit-fy"); if (!select) return; const paidInvoices = invoicedRecords().filter((record) => record.job.payment === "paid"); const expenses = profitExpenses(); const entries = accountingEntries(); const years = [...new Set([currentFinancialYear(), ...paidInvoices.map(profitInvoiceDate).map(financialYearFor), ...expenses.map((expense) => financialYearFor(expense.date)), ...entries.map((entry) => financialYearFor(entry.date))].filter(Boolean))].sort().reverse(); if (!years.includes(state.profitFY)) state.profitFY = years.includes(currentFinancialYear()) ? currentFinancialYear() : years[0]; select.innerHTML = years.map((year) => `<option value="${escapeHtml(year)}"${year === state.profitFY ? " selected" : ""}>${escapeHtml(year)}</option>`).join(""); const inFY = (value) => financialYearFor(value) === state.profitFY; const invoices = paidInvoices.filter((record) => inFY(profitInvoiceDate(record))); const fyExpenses = expenses.filter((expense) => inFY(expense.date)); const fyEntries = entries.filter((entry) => inFY(entry.date)); const otherIncome = fyEntries.filter((entry) => entry.type === "other-income").reduce((sum, entry) => sum + Number(entry.amount || 0), 0); const supplierRefunds = fyEntries.filter((entry) => entry.type === "supplier-refund").reduce((sum, entry) => sum + Number(entry.amount || 0), 0); const income = invoices.reduce((sum, record) => sum + Number(record.job.quote || 0) / 1.1, 0) + otherIncome; const referral = invoices.reduce((sum, record) => markupAmountExGst(record.job) + sum, 0); const totalExpenses = fyExpenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0) - supplierRefunds; const profit = income - referral - totalExpenses; const metrics = [["income","Paid income",income,`${invoices.length} paid invoice${invoices.length === 1 ? "" : "s"}${otherIncome ? " + other income" : ""}`],["referral","Referral payable",referral,`${invoices.filter((record) => markupAmountExGst(record.job) > 0).length} invoice${invoices.filter((record) => markupAmountExGst(record.job) > 0).length === 1 ? "" : "s"}`],["expense","Expenses",totalExpenses,`${fyExpenses.length} expense${fyExpenses.length === 1 ? "" : "s"}${supplierRefunds ? " after refunds" : ""}`],["profit","Net profit",profit,"Before GST"]]; $("#profit-metrics").innerHTML = metrics.map(([style,label,amount,note]) => `<article class="profit-metric ${style}"><span>${label} (ex. GST)</span><strong>${currency(amount)}</strong><small>${escapeHtml(note)}</small></article>`).join(""); const max = Math.max(income, referral, totalExpenses, Math.abs(profit), 1); $("#profit-bars").innerHTML = metrics.map(([style,label,amount]) => `<div class="profit-bar-row"><span>${escapeHtml(label)}</span><div class="profit-bar"><i class="${style}" style="width:${Math.min(100, Math.abs(amount) / max * 100)}%"></i></div><strong>${currency(amount)}</strong></div>`).join(""); renderQuarterSummary(invoices, fyExpenses, fyEntries); const body = $("#expense-body"); body.innerHTML = fyExpenses.sort((a,b) => String(b.date).localeCompare(String(a.date))).map((expense) => `<tr><td>${escapeHtml(expense.date)}</td><td>${escapeHtml(expense.category)}</td><td>${escapeHtml(expense.description || "—")}</td><td class="money">${expense.bankAmount ? currency(expense.bankAmount) : "—"}</td><td class="money">${currency(expense.amount)}</td><td class="expense-actions"><button class="expense-delete" type="button" data-delete-expense="${escapeHtml(expense.id)}">Delete</button></td></tr>`).join(""); $("#expense-empty").style.display = fyExpenses.length ? "none" : "block"; }
function renderAccounting() { const select = $("#accounting-fy"); if (!select) return; const records = invoicedRecords(); const paid = records.filter((record) => record.job.payment === "paid"); const unpaid = records.filter((record) => record.job.payment !== "paid"); const expenses = profitExpenses(); const entries = accountingEntries(); const years = [...new Set([currentFinancialYear(), ...records.flatMap((record) => paymentsForRecord(record).map((payment) => financialYearFor(payment.date))), ...unpaid.map((record) => financialYearFor(record.job.invoiceDate)), ...expenses.map((expense) => financialYearFor(expense.date), ...entries.map((entry) => financialYearFor(entry.date)))].filter(Boolean))].sort().reverse(); if (!years.includes(state.accountingFY)) state.accountingFY = years.includes(currentFinancialYear()) ? currentFinancialYear() : years[0]; select.innerHTML = years.map((year) => `<option value="${escapeHtml(year)}"${year === state.accountingFY ? " selected" : ""}>${escapeHtml(year)}</option>`).join(""); const inFY = (value) => financialYearFor(value) === state.accountingFY; const paidInvoices = paid.filter((record) => inFY(profitInvoiceDate(record))); const paymentReceipts = records.flatMap((record) => paymentsForRecord(record).filter((payment) => inFY(payment.date))); const unpaidInvoices = unpaid.filter((record) => inFY(record.job.invoiceDate)); const fyExpenses = expenses.filter((expense) => inFY(expense.date)); const fyEntries = entries.filter((entry) => inFY(entry.date)); const otherIncome = fyEntries.filter((entry) => entry.type === "other-income").reduce((sum, entry) => sum + Number(entry.amount || 0), 0); const supplierRefunds = fyEntries.filter((entry) => entry.type === "supplier-refund").reduce((sum, entry) => sum + Number(entry.amount || 0), 0); const income = paymentReceipts.reduce((sum, payment) => sum + Number(payment.amount || 0) / 1.1, 0) + otherIncome; const referral = paidInvoices.reduce((sum, record) => sum + markupAmountExGst(record.job), 0); const totalExpenses = fyExpenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0) - supplierRefunds; const netProfit = income - referral - totalExpenses; const paidTotal = paymentReceipts.reduce((sum, payment) => sum + Number(payment.amount || 0), 0); const unpaidTotal = unpaidInvoices.reduce((sum, record) => sum + paymentTotals(record).balance, 0); const fyStart = state.accountingFY.match(/FY (\d{4})/)?.[1]; $("#accounting-period").textContent = fyStart ? `1 Jul ${fyStart} – 30 Jun ${Number(fyStart) + 1}` : state.accountingFY; $("#accounting-cash-rows").innerHTML = [["income","Paid invoice income",income-otherIncome],["income","Other income",otherIncome],["referral","Referral payable",-referral],["expense","Operating expenses",-totalExpenses],["income","Supplier refunds",supplierRefunds],["result","Net operating result",netProfit]].map(([style,label,amount]) => `<div class="accounting-cash-row ${style}"><span>${label} <small>(ex. GST)</small></span><strong>${amount < 0 ? "−" : ""}${currency(Math.abs(amount))}</strong></div>`).join(""); const today = new Date(); today.setHours(0,0,0,0); const buckets = { current:0, days31:0, days61:0, days90:0 }; const ageInDays = (value) => { const date = /^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? new Date(`${value}T00:00:00`) : null; return date && !Number.isNaN(date.getTime()) ? Math.max(0, Math.floor((today - date) / 86400000)) : 0; }; unpaidInvoices.forEach((record) => { const age = ageInDays(record.job.invoiceDate); const amount = paymentTotals(record).balance; if (age <= 30) buckets.current += amount; else if (age <= 60) buckets.days31 += amount; else if (age <= 90) buckets.days61 += amount; else buckets.days90 += amount; }); const collected = paidTotal + unpaidTotal ? paidTotal / (paidTotal + unpaidTotal) * 100 : 0; const receivables = [["Current<br>(0–30 days)",buckets.current,""],["31–60 days",buckets.days31,""],["61–90 days",buckets.days61,""],["90+ days",buckets.days90,"overdue"],["Total outstanding",unpaidTotal,""],["Collected",collected,"paid",true]]; $("#accounting-receivable-grid").innerHTML = receivables.map(([label,value,style,isPercent]) => `<div class="accounting-receivable-cell ${style}"><span>${label}</span><strong>${isPercent ? `${value.toFixed(1)}%` : currency(value)}</strong></div>`).join(""); const categories = new Map(); fyExpenses.forEach((expense) => { const name = expense.category || "Uncategorised"; const current = categories.get(name) || { count:0, bank:0, amount:0 }; current.count += 1; current.bank += Number(expense.bankAmount ?? expense.amount ?? 0); current.amount += Number(expense.amount || 0); categories.set(name,current); }); const categoryRows = [...categories.entries()].sort((a,b) => b[1].amount - a[1].amount); $("#accounting-category-body").innerHTML = categoryRows.map(([name, totals]) => `<tr><td>${escapeHtml(name)}</td><td>${totals.count}</td><td class="money">${currency(totals.bank)}</td><td class="money"><strong>${currency(totals.amount)}</strong></td></tr>`).join(""); $("#accounting-category-empty").style.display = categoryRows.length ? "none" : "block"; $("#accounting-entry-body").innerHTML = fyEntries.sort((a,b) => String(b.date).localeCompare(String(a.date))).map((entry) => `<tr><td>${escapeHtml(entry.date)}</td><td>${escapeHtml(entry.type === "other-income" ? "Other income" : "Supplier refund")}</td><td>${escapeHtml(entry.description)}</td><td class="money">${currency(entry.bankAmount)}</td><td class="money"><strong>${currency(entry.amount)}</strong></td></tr>`).join(""); $("#accounting-entry-empty").style.display = fyEntries.length ? "none" : "block"; $("#accounting-unpaid-body").innerHTML = unpaidInvoices.sort((a,b) => String(b.job.invoiceDate).localeCompare(String(a.job.invoiceDate))).map((record) => { const age = ageInDays(record.job.invoiceDate); return `<tr><td>${escapeHtml(record.job.invoiceNumber || record.job.number || "—")}</td><td class="address">${escapeHtml(record.address || "—")}</td><td>${escapeHtml(record.job.invoiceDate || "—")}</td><td>${age} day${age === 1 ? "" : "s"}</td><td class="money"><strong>${currency(record.job.quote)}</strong></td></tr>`; }).join(""); $("#accounting-unpaid-empty").style.display = unpaidInvoices.length ? "none" : "block"; }
function renderAccountingTax() {
  const host = $("#view-accounting");
  if (!host) return;
  let panel = $("#accounting-tax-panel");
  if (!panel) {
    panel = document.createElement("section");
    panel.id = "accounting-tax-panel";
    panel.className = "accounting-panel accounting-tax-panel";
    panel.innerHTML = '<div class="accounting-panel-head"><div><h3>GST / BAS estimate</h3><span>Review before you lodge</span></div><label style="font-size:12px;font-weight:700">GST basis <select id="accounting-gst-basis"><option value="cash">Cash — payments received</option><option value="accrual">Accrual — invoices issued</option></select></label></div><div class="accounting-receivable-grid" id="accounting-tax-grid"></div><div class="table-scroll"><table><thead><tr><th>Quarter</th><th>G1 sales<br>(inc. GST)</th><th>1A GST on sales</th><th>1B GST credits</th><th>Estimated net GST</th></tr></thead><tbody id="accounting-bas-body"></tbody></table></div><p class="accounting-tax-note" id="accounting-tax-note"></p>';
    host.querySelector(".accounting-overview").insertAdjacentElement("afterend", panel);
    $("#accounting-gst-basis").addEventListener("change", (event) => { state.gstBasis = event.target.value; renderAccountingTax(); });
  }
  const inFY = (value) => financialYearFor(value) === state.accountingFY;
  $("#accounting-gst-basis").value = state.gstBasis;
  const sales = state.gstBasis === "cash"
    ? invoicedRecords().flatMap((record) => paymentsForRecord(record).map((payment) => ({ date:payment.date, amount:Number(payment.amount || 0) }))).filter((sale) => inFY(sale.date))
    : invoicedRecords().filter((record) => inFY(record.job.invoiceDate)).map((record) => ({ date:record.job.invoiceDate, amount:invoiceTotal(record) }));
  const purchases = profitExpenses().filter((expense) => inFY(expense.date)).map((expense) => ({ date:expense.date, bank:Number(expense.bankAmount ?? expense.amount ?? 0), accounting:Number(expense.amount || 0) }));
  const outputGst = sales.reduce((sum, sale) => sum + sale.amount - sale.amount / 1.1, 0);
  const inputGst = purchases.reduce((sum, expense) => sum + Math.max(0, expense.bank - expense.accounting), 0);
  const netGst = outputGst - inputGst;
  $("#accounting-tax-grid").innerHTML = [["Sales / receipts included", sales.reduce((sum, sale) => sum + sale.amount, 0), ""], ["GST credits on expenses", inputGst, "credit"], [netGst >= 0 ? "Estimated net GST payable" : "Estimated GST credit", Math.abs(netGst), netGst < 0 ? "credit" : ""]].map(([label, amount, style]) => `<div class="accounting-receivable-cell"><span>${label}</span><strong class="${style}">${currency(amount)}</strong></div>`).join("");
  $("#accounting-bas-body").innerHTML = [1,2,3,4].map((quarter) => { const qSales = sales.filter((sale) => profitQuarterFor(sale.date) === quarter); const qPurchases = purchases.filter((expense) => profitQuarterFor(expense.date) === quarter); const g1 = qSales.reduce((sum, sale) => sum + sale.amount, 0); const oneA = qSales.reduce((sum, sale) => sum + sale.amount - sale.amount / 1.1, 0); const oneB = qPurchases.reduce((sum, expense) => sum + Math.max(0, expense.bank - expense.accounting), 0); const net = oneA - oneB; return `<tr><td><strong>Q${quarter}</strong></td><td class="money">${currency(g1)}</td><td class="money">${currency(oneA)}</td><td class="money">${currency(oneB)}</td><td class="money"><strong class="${net < 0 ? "credit" : ""}">${net < 0 ? "Credit " : "Payable "}${currency(Math.abs(net))}</strong></td></tr>`; }).join("");
  $("#accounting-tax-note").textContent = `${state.gstBasis === "cash" ? "Cash basis uses invoice payments received; accrual basis uses invoices issued." : "Accrual basis uses invoices issued; cash basis uses payments received."} This is an estimate only: confirm GST treatment, tax invoices, adjustments and BAS labels with your bookkeeper or tax agent before lodging.`;
}
const baseRenderAccounting = renderAccounting;
renderAccounting = function() { baseRenderAccounting(); renderAccountingTax(); };
async function saveProfitExpenses(expenses) { const isNew = !state.boardSettings; const previous = state.boardSettings; const settings = state.boardSettings ? { ...state.boardSettings, job:{ ...state.boardSettings.job, profitExpenses:expenses } } : { id:crypto.randomUUID(), recordType:"tracker-board-settings", sector:"Tracker settings", submittedAt:new Date().toISOString(), customerName:"-", phone:"", address:"-", quoteNumber:"-", totalQuote:"$0.00", subtotalExGst:"$0.00", gstTotal:"$0.00", blindItems:[], curtainItems:[], job:{ boards:[], boardOrder:[], hiddenBoards:[], profitExpenses:expenses } }; state.boardSettings = settings; renderProfit(); renderAccounting(); try { state.boardSettings = await request(isNew ? "" : `?id=${encodeURIComponent(settings.id)}`, { method:isNew ? "POST" : "PATCH", body:JSON.stringify(settings) }); renderAccounting(); } catch (error) { state.boardSettings = previous; renderProfit(); renderAccounting(); window.alert("The expense could not be saved. Please try again."); console.warn(error); } }
function openExpenseModal() { $("#expense-date").value = new Date().toISOString().slice(0,10); $("#expense-category").value = ""; $("#expense-description").value = ""; $("#expense-amount").value = ""; $("#expense-modal").classList.add("open"); $("#expense-category").focus(); }
function closeExpenseModal() { $("#expense-modal").classList.remove("open"); }
async function addExpense(event) { event.preventDefault(); const amount = Number($("#expense-amount").value); if (!(amount > 0)) return; const expense = { id:crypto.randomUUID(), date:$("#expense-date").value, category:$("#expense-category").value.trim(), description:$("#expense-description").value.trim(), amount }; closeExpenseModal(); await saveProfitExpenses([...profitExpenses(), expense]); }
async function deleteExpense(id) { const expense = profitExpenses().find((item) => item.id === id); if (!expense || !window.confirm(`Delete the ${currency(expense.amount)} expense?`)) return; await saveProfitExpenses(profitExpenses().filter((item) => item.id !== id)); }
function csvCells(line) { const cells = []; let value = ""; let quoted = false; for (let index = 0; index < line.length; index += 1) { const character = line[index]; if (character === '"') { if (quoted && line[index + 1] === '"') { value += '"'; index += 1; } else quoted = !quoted; } else if (character === "," && !quoted) { cells.push(value.trim()); value = ""; } else value += character; } cells.push(value.trim()); return cells; }
function bankDate(value) { const text = String(value || "").trim(); if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text; const match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); return match ? `${match[3]}-${match[2].padStart(2,"0")}-${match[1].padStart(2,"0")}` : ""; }
function bankImportKey(row) { const input = `${row.date}|${row.bankAmount}|${row.description}`; let hash = 2166136261; for (let index = 0; index < input.length; index += 1) { hash ^= input.charCodeAt(index); hash = Math.imul(hash, 16777619); } return `bank-csv-${(hash >>> 0).toString(36)}`; }
function isSelfTransfer(description) { return /\btransfer\s+(?:to|from)\s+xx\d{3,}\b/i.test(String(description || "")); }
function parseBankCsv(text) {
  return String(text || "").replace(/^\uFEFF/, "").split(/\r?\n/).map(csvCells).map((cells) => ({ date:bankDate(cells[0]), bankAmount:Number(String(cells[1] || "").replace(/[$,\s]/g,"")), description:cells.slice(2).join(",").trim() })).filter((row) => row.date && Number.isFinite(row.bankAmount) && row.bankAmount !== 0 && row.description).map((row) => ({ ...row, importKey:bankImportKey(row), selfTransfer:isSelfTransfer(row.description) }));
}
function bankImportExists(importKey) { return [...profitExpenses(), ...accountingEntries()].some((item) => item.importKey === importKey); }
let bankImportRows = [];
function closeBankImport() { bankImportRows = []; $("#bank-import-file").value = ""; $("#bank-import-review").hidden = true; $("#bank-import-status").textContent = ""; $("#bank-import-modal").classList.remove("open"); }
function renderBankImportReview() {
  const eligible = bankImportRows.filter((row) => !row.selfTransfer && !row.exists);
  const excluded = bankImportRows.filter((row) => row.selfTransfer);
  const duplicates = bankImportRows.filter((row) => row.exists);
  $("#bank-import-summary").innerHTML = `<strong>${bankImportRows.length} transactions found.</strong> ${eligible.length} can be imported, ${excluded.length} suspected self transfer${excluded.length === 1 ? "" : "s"} will be excluded, and ${duplicates.length} already imported transaction${duplicates.length === 1 ? "" : "s"} will be skipped.`;
  $("#bank-self-transfer-confirm").hidden = excluded.length === 0;
  $("#bank-self-transfer-copy").textContent = `${excluded.length} transaction${excluded.length === 1 ? " looks" : "s look"} like a transfer to or from a masked CommBank account. Confirm that they are self transfers. They will not be added to Tracker.`;
  $("#bank-self-transfer-ack").checked = false;
  $("#bank-import-rows").innerHTML = bankImportRows.map((row, index) => {
    const skipped = row.selfTransfer || row.exists;
    const type = row.selfTransfer ? "Self transfer · excluded" : row.exists ? "Already imported · skipped" : row.bankAmount > 0 ? "Other income" : "Expense";
    return `<tr class="${skipped ? "bank-import-skipped" : ""}"><td><input type="checkbox" data-bank-row="${index}" ${skipped ? "disabled" : "checked"} aria-label="Include bank transaction"></td><td>${escapeHtml(displayDate(row.date))}</td><td>${escapeHtml(type)}</td><td class="money">${row.bankAmount < 0 ? "−" : ""}${currency(Math.abs(row.bankAmount))}</td><td>${escapeHtml(row.description)}</td></tr>`;
  }).join("");
  updateBankImportSave();
  $("#bank-import-review").hidden = false;
}
function updateBankImportSave() { const eligibleSelected = [...document.querySelectorAll("[data-bank-row]:checked")].length; const selfTransfers = bankImportRows.filter((row) => row.selfTransfer).length; const confirmed = !selfTransfers || $("#bank-self-transfer-ack").checked; $("#bank-import-save").disabled = !eligibleSelected || !confirmed; $("#bank-import-save").textContent = eligibleSelected ? `Import ${eligibleSelected} selected transaction${eligibleSelected === 1 ? "" : "s"}` : "Import selected transactions"; }
async function saveBankImport() {
  const selected = [...document.querySelectorAll("[data-bank-row]:checked")].map((input) => bankImportRows[Number(input.dataset.bankRow)]).filter(Boolean);
  if (!selected.length) return;
  const expenses = [...profitExpenses()]; const entries = [...accountingEntries()];
  selected.forEach((row) => {
    const base = { id:crypto.randomUUID(), importKey:row.importKey, date:row.date, category:row.bankAmount < 0 ? "Bank expense" : "Bank receipt", description:row.description, bankAmount:Math.abs(row.bankAmount), amount:Number((Math.abs(row.bankAmount) / 1.1).toFixed(2)), taxTreatment:"estimated-gst-inclusive", source:"Bank CSV" };
    if (row.bankAmount < 0) expenses.push(base); else entries.push({ ...base, type:"other-income" });
  });
  const previous = state.boardSettings;
  const settings = { ...state.boardSettings, job:{ ...state.boardSettings.job, profitExpenses:expenses, accountingEntries:entries } };
  $("#bank-import-save").disabled = true; $("#bank-import-status").textContent = "Importing transactions…";
  try { state.boardSettings = await request(`?id=${encodeURIComponent(settings.id)}`, { method:"PATCH", body:JSON.stringify(settings) }); closeBankImport(); renderProfit(); renderAccounting(); }
  catch (error) { state.boardSettings = previous; $("#bank-import-status").textContent = "The transactions could not be imported. Please try again."; $("#bank-import-save").disabled = false; console.warn(error); }
}
function renderArchive() { const records = state.records.filter((record) => record.job.archived); $("#archive-body").innerHTML = records.map((record) => `<tr><td>${escapeHtml(record.job.number || "—")}</td><td class="address">${escapeHtml(record.address || "—")}</td><td class="detail">${escapeHtml(record.job.detail || "—")}</td><td>${tag(record.job.status)}</td><td class="money">${currency(record.job.quote)}</td><td><div class="archive-actions"><button class="quiet-button archive-restore" type="button" data-restore-card="${escapeHtml(record.id)}">Restore</button><button class="danger-button" type="button" data-delete-card="${escapeHtml(record.id)}">Permanently delete</button></div></td></tr>`).join("") || `<tr><td colspan="6" class="archive-empty">No archived cards.</td></tr>`; }
function render() { renderJobs(); renderBoard(); renderBoardTargets(); renderToday(); renderCalendar(); renderClients(); renderQuotes(); renderInvoiceWorkspace(); renderClientPortal(); renderPayments(); renderReportsWorkspace(); renderArchive(); renderProfit(); renderAccounting(); renderEmailSettings(); }
// Cloud refreshes occur regularly. Only rebuild the visible workspace instead
// of regenerating every board, report and invoice table in the background.
function renderActiveView() {
  if (state.view === "jobs") { renderJobs(); renderBoard(); renderBoardTargets(); return; }
  if (state.view === "today") return renderToday();
  if (state.view === "calendar") return renderCalendar();
  if (state.view === "clients") return renderClients();
  if (state.view === "invoices") return renderQuotes();
  if (state.view === "drafts") return renderDraftInvoices();
  if (state.view === "invoice-detail") return renderInvoiceWorkspace();
  if (state.view === "client-portal") return renderClientPortal();
  if (state.view === "payments") return renderPayments();
  if (state.view === "reports") return renderReportsWorkspace();
  if (state.view === "archive") return renderArchive();
  if (state.view === "profit") return renderProfit();
  if (state.view === "accounting") return renderAccounting();
  if (state.view === "settings") return renderEmailSettings();
  renderJobs(); renderBoard(); renderBoardTargets();
}

function workspaceLines(record) {
  const invoice = record?.job?.invoice || {};
  const saved = Array.isArray(invoice.lineItems) ? invoice.lineItems.filter((line) => line && typeof line === "object") : [];
  if (saved.length) return saved.map((line) => ({ description:String(line.description || ""), detailRich:EHRich.clean(line.detailRich), quantity:Math.max(0, Number(line.quantity) || 0), unitPrice:Math.max(0, Number(line.unitPrice) || 0) }));
  return [{ description:invoice.status === "draft" && invoice.description === "" ? "" : invoice.description || record?.job?.detail || "", quantity:Number(invoice.quantity) || 1, unitPrice:Number(invoice.unitPrice) || Math.max(0, Number(record?.job?.quote) || 0) / 1.1 }];
}
function workspaceActivity(record) {
  return invoiceActivityEntries(record).sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0));
}
function renderInvoiceWorkspace() {
  const root = $("#invoice-workspace"); if (!root) return;
  if (invoiceEditDirty && root.querySelector('#invoice-workspace-form') && root.dataset.editId === state.invoiceRecordId) return;
  const record = state.records.find((item) => item.id === state.invoiceRecordId);
  if (!record) { root.innerHTML = `<div class="invoice-workspace"><section class="invoice-workspace-main"><h2>Invoice not found</h2><p>The invoice may have been removed. Return to the invoice register and choose another one.</p><button class="invoice-workspace-back" type="button" data-invoice-back>← Invoices</button></section></div>`; return; }
  const originalInvoice = record.job.invoice || {}; const recovery = originalInvoice.status === 'draft' ? readInvoiceDraft(record.id) : null;
  const invoice = recovery ? { ...originalInvoice, ...recovery.fields } : originalInvoice;
  const lines = recovery && Array.isArray(recovery.lines) ? recovery.lines.map(line => ({description:String(line.description ?? ''),quantity:Number(line.quantity)||0,unitPrice:Number(line.unitPrice)||0})) : workspaceLines(record); const subtotal = lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0); const gst = subtotal * .1; const total = subtotal + gst; const payments = paymentTotals(record); const status = originalInvoice.status === "draft" ? "Draft" : payments.balance <= .01 && total > 0 ? "Paid" : payments.paid > .01 ? "Partially paid" : "Posted";
  const activity = workspaceActivity(record);
  const number = record.job.invoiceNumber || "Draft";
  const lineRows = lines.map((line, index) => `<tr data-workspace-line="${index}"><td class="drag-handle" aria-hidden="true">⠿</td><td class="line-number">${index + 1}</td><td><textarea data-line-description>${escapeHtml(line.description)}</textarea></td><td><input data-line-quantity type="number" min="0" step="0.01" value="${escapeHtml(line.quantity)}"></td><td><input data-line-price type="number" min="0" step="0.01" value="${escapeHtml(line.unitPrice.toFixed(2))}"></td><td><select aria-label="GST rate"><option>10% GST</option></select></td><td class="amount" data-line-amount>${currency(line.quantity * line.unitPrice)}</td><td><button class="invoice-workspace-action line-menu" type="button" data-remove-workspace-line="${index}" aria-label="Remove line">⋮</button></td></tr>`).join("");
  const activityRows = activity.length ? activity.map((entry, index) => {
    const date = new Date(entry.at || Date.now()).toLocaleString("en-AU", { dateStyle:"medium", timeStyle:"short" });
    const icon = /payment|paid/i.test(entry.message) ? "●" : /email|sent/i.test(entry.message) ? "✉" : "▣";
    return `<li><span class="activity-avatar">${icon}</span><div><time>${escapeHtml(date)}</time><b>${escapeHtml(entry.message)}</b>${index === 0 ? `<small>Invoice ${escapeHtml(number)}</small>` : ""}</div><button type="button" aria-label="More activity options">⋮</button></li>`;
  }).join("") : `<p class="invoice-activity-empty">No invoice activity recorded yet.</p>`;
  root.innerHTML = `<div class="invoice-workspace invoice-odoo-shell">
    <header class="invoice-global-nav"><a class="invoice-brand-lockup" href="./index.html"><span class="invoice-home-icon">⌂</span><strong>Eastern<br>Home Service</strong></a><nav><span>Discuss</span><span>Calendar</span><span>Jobs</span><span>Clients</span><span class="active">Invoicing</span><span>Accounting</span><span>Products</span><span>Reporting</span><span>Configuration</span></nav><div class="invoice-global-tools"><label>⌕ <input type="search" placeholder="Search..."></label><span>⚙</span><span>◌</span><b>JD</b><span>John Dela Cruz⌄</span></div></header>
    <div class="invoice-app-layout"><aside class="invoice-module-nav"><h2>Accounting</h2><button>▦ Dashboard</button><button>♟ Customers</button><button class="active">▤ Invoices</button><button>▱ Credit Notes</button><button>▣ Payments</button><button>◫ Follow-up</button><button>▰ Products</button><button>▥ Reports</button><button>⚙ Configuration</button></aside>
      <section class="invoice-canvas"><header class="invoice-workspace-top"><button class="invoice-workspace-new" type="button" data-invoice-create>New</button><div class="invoice-workspace-crumb"><span>Invoices</span><i>/</i><strong>${escapeHtml(number)}</strong><button class="invoice-workspace-back" type="button" data-invoice-back>← Invoices</button></div><div class="invoice-workspace-spacer"></div><span class="invoice-workspace-pager">1 / 1</span><span class="invoice-pager-buttons">‹　›</span></header>
        <div class="invoice-actionbar">${status === "Draft" ? `<button class="invoice-workspace-action primary" type="button" data-invoice-confirm>Confirm</button>` : ""}<button class="invoice-workspace-action primary" type="button" data-invoice-send>Send</button><button class="invoice-workspace-action print" type="button" data-invoice-print>Print / Save PDF</button><button class="invoice-workspace-action pay" type="button" data-invoice-pay>Pay</button><button class="invoice-workspace-action" type="button" data-invoice-preview>Preview</button>${status !== "Draft" ? `<button class="invoice-workspace-action danger" type="button" data-invoice-reset>Reset to Draft</button>` : ""}<button class="invoice-workspace-action more" type="button">More⌄</button></div>
        <div class="invoice-workspace-layout"><main class="invoice-workspace-main${status === "Draft" ? " is-editing" : ""}"><div class="invoice-detail-heading"><div><p>Customer Invoice</p><h2>INV/${escapeHtml(number)}</h2></div><div class="invoice-status"><span class="${status === "Draft" ? "active" : ""}">Draft</span><span class="${status !== "Draft" ? "active" : ""}">${escapeHtml(status)}</span></div></div><form id="invoice-workspace-form"><div class="invoice-detail-grid"><div><label>Customer<input name="client" value="${escapeHtml(invoice.client || record.customerName || "")}"></label><label>Invoice address<textarea name="address">${escapeHtml(invoice.address || record.address || "")}</textarea></label><label>Invoice date<input name="date" type="date" value="${escapeHtml(invoice.date || record.job.invoiceDate || "")}"></label><label>Payment terms (days)<input name="termsDays" type="number" min="0" max="365" value="${escapeHtml(String(Number(invoice.termsDays) || 30))}"></label></div><div class="detail-meta"><label>Invoice Number<input value="INV/${escapeHtml(number)}" readonly></label><label>Currency<select><option>AUD · Australian Dollar</option></select></label><label>Due date<input name="dueDate" type="date" value="${escapeHtml(invoice.dueDate || invoiceDueDate(record) || "")}"></label></div></div><div class="invoice-tabs"><span class="active">Invoice Lines</span><span>Other Info</span></div><div class="invoice-line-scroll"><table class="invoice-inline-lines"><thead><tr><th></th><th>#</th><th>Product / Description</th><th>Quantity</th><th>Unit Price</th><th>Taxes</th><th>Amount</th><th></th></tr></thead><tbody id="invoice-workspace-lines">${lineRows}</tbody></table></div><div class="invoice-line-tools"><button type="button" data-add-workspace-line>Add a line</button><button type="button">Add a section</button><button type="button">Add a note</button></div><div class="invoice-bottom"><div class="invoice-note-block"><label>Terms and Conditions<textarea name="note">${escapeHtml(invoice.note || "Price includes labour and material costs. Not including rubbish disposal unless mentioned.")}</textarea></label><label class="bank-label">Bank Details<p class="invoice-bank-copy">Eastern Group VIC\nSWIFT: CTBAAU2S\nBank Name: Commonwealth Bank\nBSB: 063 109\nAccount Number: 13349243 (AUD ONLY)\nPlease include the invoice number in your transfer reference.</p></label></div><div class="invoice-totals"><div class="invoice-total-row"><span>Untaxed Amount</span><strong id="workspace-subtotal">${currency(subtotal)}</strong></div><div class="invoice-total-row"><span>GST 10%</span><strong id="workspace-gst">${currency(gst)}</strong></div><div class="invoice-total-row grand"><span>Total</span><strong id="workspace-total">${currency(total)}</strong></div><div class="invoice-total-row deposit"><span>Deposit Received</span><strong>${currency(payments.paid)}</strong></div><div class="invoice-total-row grand balance"><span>Balance Due</span><strong>${currency(Math.max(0, total - payments.paid))}</strong></div></div></div><div class="invoice-save-row"><span class="invoice-save-message" id="workspace-save-message"></span><button type="button" data-invoice-back>Cancel</button><button class="save" type="submit">Save draft</button></div></form></main><aside class="invoice-activity-rail"><div class="invoice-activity-head"><strong>Activity</strong><span>Logbook</span><span>Documents</span></div><div class="activity-composer"><input placeholder="Log a note..."><button type="button">Post</button></div><ol class="invoice-activity-list">${activityRows}</ol></aside></div></section></div></div>`;
  const workspaceClient = root.querySelector('input[name="client"]');
  if (workspaceClient && !meaningfulClientName(workspaceClient.value)) workspaceClient.value = invoiceClientName(record);
  root.dataset.editId = record.id;
  if (recovery) {
    const restoredForm = root.querySelector('#invoice-workspace-form');
    for (const [name,value] of Object.entries(recovery.fields || {})) if (restoredForm.elements[name]) restoredForm.elements[name].value = value;
    root.querySelectorAll('#invoice-workspace-lines tr').forEach((row,index) => {
      const line = recovery.lines[index]; if (!line) return;
      row.querySelector('[data-line-quantity]').value = line.quantity;
      row.querySelector('[data-line-price]').value = line.unitPrice;
    });
    invoiceEditDirty = true;
    invoiceDraftStored = true;
    const message = root.querySelector('#workspace-save-message'); if (message) message.textContent = 'Unsaved changes restored in this tab. Select Save draft to save them.';
  }
  requestAnimationFrame(() => root.querySelectorAll("textarea").forEach((field) => {
    field.style.height = "auto";
    field.style.height = field.scrollHeight + "px";
  }));
  const receivedRow = root.querySelector(".invoice-total-row.deposit");
  if (receivedRow) {
    if (payments.paid <= .01) receivedRow.remove();
    else receivedRow.querySelector("span").textContent = "Payment received";
  }
  if (payments.paid > .01) {
    const latestPaymentDate = paymentsForRecord(record).map((payment) => payment.date).filter(validIsoDate).sort().at(-1) || record.job.paymentDate || "";
    const dueDate = root.querySelector('input[name="dueDate"]');
    if (dueDate && latestPaymentDate) {
      const paymentDateLabel = document.createElement("label");
      paymentDateLabel.textContent = "Payment date";
      const paymentDate = document.createElement("input");
      paymentDate.type = "date";
      paymentDate.value = latestPaymentDate;
      paymentDate.readOnly = true;
      paymentDateLabel.append(paymentDate);
      dueDate.closest("label").after(paymentDateLabel);
    }
  }
}
function openInvoiceWorkspace(id) { if (state.invoiceRecordId !== id) invoiceEditDirty = false; state.invoiceRecordId = id; try { sessionStorage.setItem('ehs-open-invoice',id); } catch {} setView("invoice-detail"); renderInvoiceWorkspace(); }
function workspaceLinesFromDom() { return [...document.querySelectorAll("#invoice-workspace-lines tr")].map((row) => ({ description:row.querySelector("[data-line-description]")?.value.trim() || "", quantity:Math.max(0, Number(row.querySelector("[data-line-quantity]")?.value) || 0), unitPrice:Math.max(0, Number(row.querySelector("[data-line-price]")?.value) || 0) })).filter((line) => line.description || line.unitPrice); }
function updateWorkspaceTotals() { const lines = workspaceLinesFromDom(); const subtotal = lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0); document.querySelectorAll("#invoice-workspace-lines tr").forEach((row) => { const quantity = Number(row.querySelector("[data-line-quantity]")?.value) || 0; const price = Number(row.querySelector("[data-line-price]")?.value) || 0; const cell = row.querySelector("[data-line-amount]"); if (cell) cell.textContent = currency(quantity * price); }); if ($("#workspace-subtotal")) $("#workspace-subtotal").textContent = currency(subtotal); if ($("#workspace-gst")) $("#workspace-gst").textContent = currency(subtotal * .1); if ($("#workspace-total")) $("#workspace-total").textContent = currency(subtotal * 1.1); const record = state.records.find(item => item.id === state.invoiceRecordId); const paid = record ? paymentsForRecord(record).reduce((sum,payment) => sum + Number(payment.amount || 0),0) : 0; const balance = document.querySelector("#invoice-workspace .invoice-total-row.balance strong"); if (balance) balance.textContent = currency(Math.max(0, subtotal * 1.1 - paid)); }
window.trackerPrintInvoiceDirect = (record) => {
  if (!record) return;
  const invoice = record.job?.invoice || {};
  const lines = workspaceLines(record);
  const subtotal = lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0);
  const total = subtotal * 1.1;
  const number = String(record.job?.invoiceNumber || invoice.number || "invoice").replace(/[^a-z0-9._-]+/gi, "-") || "invoice";
  const rows = lines.filter((line) => line.description || line.unitPrice).map((line) => `<tr><td>${escapeHtml(line.description || "—").replace(/\r?\n/g, "<br>")}</td><td>${line.quantity || ""}</td><td>${currency(line.unitPrice)}</td><td>10% GST</td><td>${currency(line.quantity * line.unitPrice)}</td></tr>`).join("") || `<tr><td>—</td><td></td><td></td><td></td><td></td></tr>`;
  const printWindow = window.open("", "_blank");
  if (!printWindow) { window.alert("Your browser blocked the PDF window. Allow pop-ups for this tracker, then try Print / Save PDF again."); return; }
  printWindow.document.title = number;
  printWindow.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(number)}</title><style>@page{size:A4;margin:15mm}body{margin:0;color:#172b42;font:12px Arial,sans-serif}.head{display:flex;justify-content:space-between;border-bottom:2px solid #174d7a;padding-bottom:15px}.brand{color:#0c4173;font-size:18px;font-weight:bold}.brand small{display:block;margin-top:5px;color:#5e7184;font-size:11px;font-weight:normal}.title{margin:24px 0 18px;color:#0c4173;font-size:25px}.details{display:grid;grid-template-columns:1fr 1fr;gap:30px;margin-bottom:24px}.dates{display:flex;gap:28px}.dates span{display:block;color:#61778d;font-size:10px;font-weight:bold;text-transform:uppercase}.dates b{display:block;margin-top:5px}table{width:100%;border-collapse:collapse}th{padding:9px 7px;background:#d9e5e1;text-align:left}td{padding:10px 7px;vertical-align:top;border-bottom:1px solid #ccd7df;line-height:1.45}th:not(:first-child),td:not(:first-child){text-align:right}.terms{margin:14px 0;color:#4c6174}.bottom{display:grid;grid-template-columns:1fr 260px;gap:40px;margin-top:42px}.note{white-space:pre-line;line-height:1.5}.totals>div{display:flex;justify-content:space-between;padding:7px 0}.totals .grand{border-top:2px solid #174d7a;color:#0c4173;font-size:16px;font-weight:bold}.footer{margin-top:55px;color:#53697e;font-size:10px;text-align:right}</style></head><body><header class="head"><div class="brand">EASTERN HOME SERVICE<small>Melbourne VIC Australia<br>ABN: 67651973711</small></div><strong>TAX INVOICE<br>${escapeHtml(record.job?.invoiceNumber || invoice.number || "Draft")}</strong></header><h1 class="title">Tax Invoice ${escapeHtml(record.job?.invoiceNumber || invoice.number || "Draft")}</h1><section class="details"><div><strong>${escapeHtml(invoice.client || record.customerName || "Client")}</strong><br>${escapeHtml(invoice.address || record.address || "Billing address")}</div><div class="dates"><div><span>Invoice date</span><b>${escapeHtml(dateForInvoice(invoice.date || record.job?.invoiceDate || ""))}</b></div><div><span>Due date</span><b>${escapeHtml(dateForInvoice(invoice.dueDate || invoiceDueDate(record) || ""))}</b></div></div></section><table><thead><tr><th>Description</th><th>Quantity</th><th>Unit price</th><th>Taxes</th><th>Amount</th></tr></thead><tbody>${rows}</tbody></table><p class="terms">Payment terms: ${escapeHtml(String(invoice.termsDays || 30))} Days</p><section class="bottom"><div class="note"><strong>Note</strong><br>${escapeHtml(invoice.note || "Price includes labour and material costs. Not including rubbish disposal unless mentioned.")}<br><br><strong>Bank details</strong><br>Eastern Group VIC<br>Commonwealth Bank · BSB 063 109<br>Account 13349243 (AUD ONLY)<br>Please include the invoice number in your transfer reference.</div><div class="totals"><div><span>Untaxed amount</span><strong>${currency(subtotal)}</strong></div><div><span>GST 10%</span><strong>${currency(subtotal * .1)}</strong></div><div class="grand"><span>Total</span><strong>${currency(total)}</strong></div></div></section><footer class="footer">Your Home Maintenance and Service Solution</footer></body></html>`);
  printWindow.document.close();
  printWindow.onload = () => { printWindow.focus(); printWindow.print(); printWindow.onafterprint = () => printWindow.close(); };
};
async function placeJob(id, status, index) {
  const record = state.records.find((item) => item.id === id);
  if (!record) return;
  const jobs = stageJobs(state.records, status, id);
  const before = jobs[index - 1];
  const after = jobs[index];
  const order = before && after ? (boardOrder(before) + boardOrder(after)) / 2 : before ? boardOrder(before) + 1 : after ? boardOrder(after) - 1 : -Date.now();
  const matchingAddressCards = record.job.status !== status
    ? jobs.filter((item) => addressGroupKey(item.address) === addressGroupKey(record.address))
    : [];
  const shouldGroup = matchingAddressCards.length > 0 && window.confirm(`There ${matchingAddressCards.length === 1 ? "is" : "are"} ${matchingAddressCards.length} card${matchingAddressCards.length === 1 ? "" : "s"} for this address in ${boardLabels[status]}. Group this job with ${matchingAddressCards.length === 1 ? "it" : "them"}?\n\nChoose Cancel to keep it as an individual card.`);
  const groupKey = shouldGroup ? addressGroupKey(record.address) : (status === record.job.status ? record.job.groupKey || "" : "");
  const relatedUpdates = shouldGroup ? matchingAddressCards.filter((item) => item.job.groupKey !== groupKey).map((item) => normalise({ ...item, job:{ ...item.job, groupKey } })) : [];
  const previous = state.records.filter((item) => item.id === id || relatedUpdates.some((updatedItem) => updatedItem.id === item.id));
  const moved = record.job.status !== status;
  const activity = moved ? [...(record.job.activity || []), { at:new Date().toISOString(), type:"board", message:`Moved from ${boardLabels[record.job.status] || record.job.status} to ${boardLabels[status] || status}.` }] : (record.job.activity || []);
  const updated = normalise({ ...record, jobStage: status, job: { ...record.job, status, groupKey, boardOrder: order, activity } });
  state.records = state.records.map((item) => item.id === id ? updated : relatedUpdates.find((related) => related.id === item.id) || item);
  render();
  try {
    const saved = normalise(await request(`?id=${encodeURIComponent(id)}`, { method:"PATCH", body:JSON.stringify(updated) }));
    const groupedSaves = await Promise.all(relatedUpdates.map(async (related) => normalise(await request(`?id=${encodeURIComponent(related.id)}`, { method:"PATCH", body:JSON.stringify(related) }))));
    state.records = state.records.map((item) => item.id === id ? saved : groupedSaves.find((grouped) => grouped.id === item.id) || item);
    render();
  } catch (error) {
    state.records = state.records.map((item) => previous.find((previousItem) => previousItem.id === item.id) || item);
    render();
    window.alert("The job could not be moved in the shared tracker. Please try again.");
    console.warn(error);
  }
}
async function placeGroup(groupKey, sourceStage, status, index) {
  const group = stageJobs(state.records, sourceStage).filter((record) => record.job.groupKey === groupKey);
  if (group.length < 2) return;
  const groupIds = new Set(group.map((record) => record.id));
  const jobs = stageJobs(state.records, status).filter((record) => !groupIds.has(record.id));
  const before = jobs[index - 1];
  const after = jobs[index];
  const startOrder = before && after ? (boardOrder(before) + boardOrder(after)) / 2 : before ? boardOrder(before) + 1 : after ? boardOrder(after) - 1 : -Date.now();
  const updated = group.map((record, position) => normalise({
    ...record,
    jobStage: status,
    job: { ...record.job, status, groupKey, boardOrder: startOrder + position / 1000 }
  }));
  const updatedIds = new Set(updated.map((record) => record.id));
  const previous = state.records.filter((record) => updatedIds.has(record.id));
  state.records = state.records.map((record) => updated.find((item) => item.id === record.id) || record);
  if (status !== sourceStage) state.expandedGroups.delete(groupScope(sourceStage, groupKey));
  render();
  try {
    const saved = await Promise.all(updated.map(async (record) => normalise(await request(`?id=${encodeURIComponent(record.id)}`, { method:"PATCH", body:JSON.stringify(record) }))));
    state.records = state.records.map((record) => saved.find((item) => item.id === record.id) || record);
    render();
  } catch (error) {
    state.records = state.records.map((record) => previous.find((item) => item.id === record.id) || record);
    render();
    window.alert("The grouped cards could not be moved in the shared tracker. Please try again.");
    console.warn(error);
  }
}
async function ungroupCards(groupKey, stage) {
  const group = stageJobs(state.records, stage).filter((record) => record.job.groupKey === groupKey);
  if (group.length < 2) return;
  const updated = group.map((record) => normalise({ ...record, job:{ ...record.job, groupKey:"" } }));
  const updatedIds = new Set(updated.map((record) => record.id));
  const previous = state.records.filter((record) => updatedIds.has(record.id));
  state.records = state.records.map((record) => updated.find((item) => item.id === record.id) || record);
  state.expandedGroups.delete(groupScope(stage, groupKey));
  render();
  try {
    const saved = await Promise.all(updated.map(async (record) => normalise(await request(`?id=${encodeURIComponent(record.id)}`, { method:"PATCH", body:JSON.stringify(record) }))));
    state.records = state.records.map((record) => saved.find((item) => item.id === record.id) || record);
    render();
  } catch (error) {
    state.records = state.records.map((record) => previous.find((item) => item.id === record.id) || record);
    render();
    window.alert("The cards could not be ungrouped in the shared tracker. Please try again.");
    console.warn(error);
  }
}
async function archiveJob(id) {
  const record = state.records.find((item) => item.id === id);
  if (!record) return;
  const previous = record;
  const updated = normalise({ ...record, job: { ...record.job, archived: true } });
  state.records = state.records.map((item) => item.id === id ? updated : item);
  render();
  try {
    const saved = normalise(await request(`?id=${encodeURIComponent(id)}`, { method:"PATCH", body:JSON.stringify(updated) }));
    state.records = state.records.map((item) => item.id === id ? saved : item);
    render();
  } catch (error) {
    state.records = state.records.map((item) => item.id === id ? previous : item);
    render();
    window.alert("The card could not be archived. Please try again.");
    console.warn(error);
  }
}
async function restoreJob(id) {
  const record = state.records.find((item) => item.id === id);
  if (!record) return;
  const previous = record;
  const updated = normalise({ ...record, job: { ...record.job, archived: false } });
  state.records = state.records.map((item) => item.id === id ? updated : item);
  render();
  try {
    const saved = normalise(await request(`?id=${encodeURIComponent(id)}`, { method:"PATCH", body:JSON.stringify(updated) }));
    state.records = state.records.map((item) => item.id === id ? saved : item);
    render();
  } catch (error) {
    state.records = state.records.map((item) => item.id === id ? previous : item);
    render();
    window.alert("The card could not be restored. Please try again.");
    console.warn(error);
  }
}
async function permanentlyDeleteArchivedJob(id) {
  const record = state.records.find((item) => item.id === id);
  if (!record || !record.job.archived) return;
  const name = record.job.number || record.address || "this card";
  if (!window.confirm(`Permanently delete ${name}? This cannot be undone.`)) return;
  try {
    await request(`?id=${encodeURIComponent(id)}`, { method:"DELETE" });
    state.records = state.records.filter((item) => item.id !== id);
    render();
  } catch (error) {
    window.alert("The card could not be permanently deleted. Please try again.");
    console.warn(error);
  }
}
async function copyJob(id) {
  const original = state.records.find((item) => item.id === id);
  if (!original) return;
  const stage = original.job.status;
  const jobs = stageJobs(state.records, stage);
  const position = jobs.findIndex((item) => item.id === id);
  const next = jobs[position + 1];
  const order = next ? (boardOrder(original) + boardOrder(next)) / 2 : boardOrder(original) + 1;
  const number = original.job.number ? `${original.job.number} copy` : "Copy of job";
  const copied = normalise({ ...original, id:crypto.randomUUID(), submittedAt:new Date().toISOString(), quoteNumber:number, job:{ ...original.job, number, archived:false, boardOrder:order } });
  try {
    const saved = normalise(await request("", { method:"POST", body:JSON.stringify(copied) }));
    state.records = [saved, ...state.records];
    render();
  } catch (error) {
    window.alert("The card could not be copied. Please try again.");
    console.warn(error);
  }
}
async function setPayment(id, payment, paymentDate = "") {
  const record = state.records.find((item) => item.id === id);
  if (!record) return;
  const previous = record;
  const updated = normalise({ ...record, job: { ...record.job, payment, paymentDate, paymentAmount:payment === "paid" ? Number(record.job.quote) || 0 : record.job.paymentAmount } });
  state.records = state.records.map((item) => item.id === id ? updated : item);
  render();
  try {
    const saved = normalise(await request(`?id=${encodeURIComponent(id)}`, { method:"PATCH", body:JSON.stringify(updated) }));
    state.records = state.records.map((item) => item.id === id ? saved : item);
    render();
  } catch (error) {
    state.records = state.records.map((item) => item.id === id ? previous : item);
    render();
    window.alert("The payment status could not be changed. Please try again.");
    console.warn(error);
  }
}
async function recordInvoicePayment(id, values) {
  const record = state.records.find((item) => item.id === id);
  if (!record) return;
  const totals = paymentTotals(record);
  const amount = Math.max(0, Number(values.amount) || 0);
  if (!amount || amount > totals.balance + 0.01) { window.alert(`Enter an amount up to ${currency(totals.balance)}.`); return; }
  const previous = record;
  const existing = paymentsForRecord(record).map((payment) => ({ ...payment, id:payment.id === "legacy" ? crypto.randomUUID() : payment.id }));
  const payments = [...existing, { id:crypto.randomUUID(), date:values.date, amount, method:values.method || "Bank transfer", reference:values.reference || "", note:values.note || "" }];
  const paid = payments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
  const total = invoiceTotal(record);
  const paymentDate = payments.map((payment) => payment.date).filter(validIsoDate).sort().at(-1) || record.job.paymentDate || "";
  const status = paid >= total - 0.01 ? "paid" : "partially-paid";
  const activity = [...(record.job.activity || []), { at:new Date().toISOString(), type:"payment", message:`Payment recorded: ${currency(amount)} via ${values.method || "Bank transfer"}${values.reference ? ` · ${values.reference}` : ""}.` }];
  const updated = normalise({ ...record, job:{ ...record.job, payments, payment:status, paymentAmount:Math.min(total, paid), paymentDate, activity } });
  state.records = state.records.map((item) => item.id === id ? updated : item); render();
  try {
    const saved = normalise(await request(`?id=${encodeURIComponent(id)}`, { method:"PATCH", body:JSON.stringify(updated) }));
    state.records = state.records.map((item) => item.id === id ? saved : item); render();
  } catch (error) {
    state.records = state.records.map((item) => item.id === id ? previous : item); render();
    window.alert("The payment could not be saved. Please try again."); console.warn(error);
  }
}
function closePaymentDateModal() { $("#payment-date-modal").classList.remove("open"); state.paymentRecordId = null; }
function openPaymentDateModal(id) { const record = state.records.find((item) => item.id === id); if (!record) return; state.paymentRecordId = id; $("#payment-date").value = record.job.paymentDate || ""; $("#payment-date-modal").classList.add("open"); $("#payment-date").focus(); }
function togglePayment(id) { const record = state.records.find((item) => item.id === id); if (!record) return; if (record.job.payment === "paid") { setPayment(id, "unpaid", record.job.paymentDate || ""); return; } openPaymentDateModal(id); }
function closeCardMenu() { const menu = $("#card-menu"); if (menu) menu.classList.remove("open"); state.menuJobId = null; state.menuGroupKey = null; state.menuGroupStage = null; }
function openCardMenu(event, id) {
  const menu = $("#card-menu");
  state.menuJobId = id;
  $("#group-menu-toggle").hidden = true;
  $("#group-menu-ungroup").hidden = true;
  menu.classList.add("open");
  menu.style.visibility = "hidden";
  menu.style.left = "0px";
  menu.style.top = "0px";
  const bounds = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(event.clientX, window.innerWidth - bounds.width - 8)}px`;
  menu.style.top = `${Math.min(event.clientY, window.innerHeight - bounds.height - 8)}px`;
  menu.style.visibility = "";
}
function openGroupMenu(event, key, stage) {
  const menu = $("#card-menu");
  state.menuJobId = null;
  state.menuGroupKey = key;
  state.menuGroupStage = stage;
  $("#group-menu-toggle").hidden = false;
  $("#group-menu-ungroup").hidden = false;
  $("#group-menu-toggle").textContent = state.expandedGroups.has(groupScope(stage, key)) ? "▴ Collapse group" : "▾ Expand group";
  menu.classList.add("open");
  menu.style.visibility = "hidden";
  menu.style.left = "0px";
  menu.style.top = "0px";
  const bounds = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(event.clientX, window.innerWidth - bounds.width - 8)}px`;
  menu.style.top = `${Math.min(event.clientY, window.innerHeight - bounds.height - 8)}px`;
  menu.style.visibility = "";
}
function updatePaymentBalance() { const total = Math.max(0, Number($("#job-total")?.value) || 0); const received = Math.max(0, Number($("#job-payment-amount")?.value) || 0); if ($("#job-payment-balance")) $("#job-payment-balance").value = Math.max(0, total - received).toFixed(2); }
function updateTaxAmounts() { const quotation = Math.max(0, Number($("#job-quote").value) || 0); const gst = quotation * 0.1; const total = quotation + gst; $("#job-total").value = total.toFixed(2); updatePaymentBalance(); return { quotation, gst, total }; }
function updateMarkupAmount() { const { quotation } = updateTaxAmounts(); const percentage = Number($("#job-markup").value) || 0; const amount = percentage > 0 ? quotation - (quotation / (1 + percentage / 100)) : 0; $("#job-markup-amount").value = amount.toFixed(2); }
function updateMarkupPercentage() { const { quotation } = updateTaxAmounts(); const amount = Math.max(0, Number($("#job-markup-amount").value) || 0); const percentage = quotation > amount && amount > 0 ? (amount / (quotation - amount)) * 100 : 0; $("#job-markup").value = percentage.toFixed(1); }
function savedJobValues(getValue) {
  return [...new Set(state.records.map(getValue).map((value) => String(value || "").trim()).filter((value) => value && value !== "-"))]
    .sort((a, b) => a.localeCompare(b));
}
function setJobDatalist(id, values) {
  const list = $(`#${id}`);
  if (list) list.innerHTML = values.map((value) => `<option value="${escapeHtml(value)}"></option>`).join("");
}
function populateJobClientOptions(selected = "") {
  $("#job-client").value = savedClientName(selected);
}
function populateJobEmailOptions(selectedClient = "") {
  const saved = new Map();
  const add = (client, value) => {
    const emails = String(value || "").match(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g) || [];
    emails.forEach((email) => {
      const address = email.trim().toLowerCase();
      if (address && !saved.has(address)) saved.set(address, savedClientName(client) || "Saved client");
    });
  };
  Object.keys(clientContacts()).forEach((client) => clientEmails(client).forEach((email) => add(client, email)));
  state.records.forEach((record) => {
    const client = record.customerName;
    add(client, record.email);
    add(client, record.job?.email);
    add(client, record.job?.emailCc);
    add(client, record.job?.emailBcc);
  });
  return [...saved.entries()];
}
function selectSavedClient() {
  const client = $("#job-client").value.trim();
  if (!client) return;
  populateJobEmailOptions(client);
  const recipients = clientEmailRecipients(client);
  $("#job-email").value = recipients.to[0] || "";
  $("#job-email-cc").value = recipients.cc.join(", ");
  $("#job-email-bcc").value = recipients.bcc.join(", ");
}
function jobSuggestionEntries(kind) {
  if (kind === "client") return savedJobValues((record) => savedClientName(record.customerName)).map((value) => ({ value, label:value, detail:clientEmails(value).join(", ") || "Saved client" }));
  if (kind === "address") return savedJobValues((record) => record.address).map((value) => ({ value, label:value, detail:"Saved job address" }));
  if (kind === "phone") return savedJobValues((record) => record.phone).map((value) => ({ value, label:value, detail:"Saved contact number" }));
  if (kind === "detail") return savedJobValues((record) => record.job?.detail).map((value) => ({ value, label:value.split(/\r?\n/)[0], detail:value }));
  const emails = new Map();
  const addEmail = (client, source) => (String(source || "").match(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g) || []).forEach((email) => {
    const value = email.trim().toLowerCase();
    if (value && !emails.has(value)) emails.set(value, savedClientName(client) || "Saved client");
  });
  Object.keys(clientContacts()).forEach((client) => clientEmails(client).forEach((email) => addEmail(client, email)));
  state.records.forEach((record) => { addEmail(record.customerName, record.email); addEmail(record.customerName, record.job?.email); addEmail(record.customerName, record.job?.emailCc); addEmail(record.customerName, record.job?.emailBcc); });
  return [...emails.entries()].map(([value, client]) => ({ value, label:client, detail:value }));
}
function renderJobSuggestions(fieldId, kind) {
  const field = $(`#${fieldId}`);
  const suggestions = $(`#${fieldId}-suggestions`);
  const rawTerm = field.value.split(/[;,\n]/).at(-1).trim().toLowerCase();
  const entries = jobSuggestionEntries(kind).filter((entry) => !rawTerm || `${entry.label} ${entry.detail} ${entry.value}`.toLowerCase().includes(rawTerm)).slice(0, 8);
  suggestions.innerHTML = entries.length ? entries.map((entry) => `<button class="job-suggestion" type="button" role="option" data-job-suggestion="${escapeHtml(entry.value)}" data-job-suggestion-field="${escapeHtml(fieldId)}"><span class="job-suggestion-icon">⌕</span><span><strong>${escapeHtml(entry.label)}</strong><small>${escapeHtml(entry.detail)}</small></span></button>`).join("") : `<div class="job-suggestion-empty">${rawTerm ? "No saved matches. Keep typing to add a new value." : "No saved values yet. Type a new value to save it with this job."}</div>`;
  suggestions.hidden = false;
  field.setAttribute("aria-expanded", String(entries.length > 0));
}
function selectJobSuggestion(fieldId, value) {
  const field = $(`#${fieldId}`);
  if (fieldId === "job-detail-search") { field.value = value; $("#job-detail").value = value; }
  else if (["job-email-cc", "job-email-bcc"].includes(fieldId)) {
    const existing = String(field.value || "").match(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g) || [];
    if (!existing.some((email) => email.toLowerCase() === value.toLowerCase())) existing.push(value);
    field.value = existing.join(", ");
  } else field.value = value;
  $(`#${fieldId}-suggestions`).hidden = true;
  field.setAttribute("aria-expanded", "false");
  if (fieldId === "job-client") selectSavedClient();
  field.focus();
}
function wireJobSuggestions(fieldId, kind) {
  const field = $(`#${fieldId}`);
  const suggestions = $(`#${fieldId}-suggestions`);
  field.addEventListener("focus", () => renderJobSuggestions(fieldId, kind));
  field.addEventListener("input", () => renderJobSuggestions(fieldId, kind));
  field.addEventListener("keydown", (event) => { if (event.key === "Escape") { suggestions.hidden = true; field.setAttribute("aria-expanded", "false"); } });
  field.addEventListener("blur", () => window.setTimeout(() => { suggestions.hidden = true; field.setAttribute("aria-expanded", "false"); }, 150));
  suggestions.addEventListener("click", (event) => { const option = event.target.closest("[data-job-suggestion]"); if (option) selectJobSuggestion(fieldId, option.dataset.jobSuggestion); });
}
function ensureJobInvoiceDropzone() {
  if ($("#job-invoice-dropzone")) return;
  const zone = document.createElement("div");
  zone.className = "job-invoice-dropzone";
  zone.id = "job-invoice-dropzone";
  zone.tabIndex = 0;
  zone.setAttribute("role", "button");
  zone.setAttribute("aria-label", "Choose an Odoo invoice PDF to match this job");
  zone.innerHTML = `<input type="file" accept="application/pdf,.pdf" hidden><div><strong>Drop Odoo invoice PDF here to match this job</strong><small>The job will be moved to Invoiced only after you save.</small><p aria-live="polite"></p></div>`;
  $("#job-detail").closest(".job-detail-field, label").insertAdjacentElement("afterend", zone);
  const fileInput = zone.querySelector("input");
  const message = zone.querySelector("p");
  const setMessage = (text, type = "") => { message.textContent = text; message.className = type; };
  const importForJob = async (file) => {
    if (!state.selected) return;
    if (!file || (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name))) { setMessage("Choose an Odoo PDF invoice.", "error"); return; }
    if (file.size > 6 * 1024 * 1024) { setMessage("This PDF is larger than 6 MB.", "error"); return; }
    setMessage("Reading and matching invoice…");
    try {
      const response = await fetch("./api/invoice-imports", { method:"POST", headers:{ "Content-Type":"application/pdf", "x-tracker-job-id":state.selected.id }, body:file });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to read this invoice.");
      const selectedMatch = (data.relatedJobs || []).find((match) => match.id === state.selected.id);
      if (!selectedMatch) throw new Error("This invoice address does not match the job currently open. Open the matching job first.");
      if (data.duplicate && data.duplicateRecord?.id !== state.selected.id) throw new Error(`Invoice ${data.fields?.invoiceNumber || "number"} is already used by ${data.duplicateRecord?.jobNumber || "another job"}.`);
      const imported = data.fields || {};
      state.drawerImportedInvoice = { sourceDocument:data.sourceDocument, fields:imported };
      $("#job-address").value = imported.address || $("#job-address").value;
      $("#job-detail").value = imported.description || $("#job-detail").value;
      $("#job-quote").value = Number(imported.subtotal || 0).toFixed(2);
      $("#job-invoice").value = imported.invoiceNumber || "";
      $("#job-invoice-date").value = imported.invoiceDate || "";
      state.drawerStage = "invoiced";
      updateTaxAmounts();
      updateMarkupAmount();
      setMessage(`Matched ${selectedMatch.match.toLowerCase()}. Details filled — Save changes to move this job to Invoiced.`, "success");
    } catch (error) { setMessage(error.message || "Unable to match this invoice.", "error"); }
  };
  zone.addEventListener("click", (event) => { if (event.target !== fileInput) fileInput.click(); });
  zone.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); fileInput.click(); } });
  fileInput.addEventListener("change", () => importForJob(fileInput.files[0]));
  ["dragenter", "dragover"].forEach((eventName) => zone.addEventListener(eventName, (event) => { event.preventDefault(); zone.classList.add("dragging"); }));
  ["dragleave", "drop"].forEach((eventName) => zone.addEventListener(eventName, (event) => { event.preventDefault(); zone.classList.remove("dragging"); }));
  zone.addEventListener("drop", (event) => importForJob(event.dataTransfer.files[0]));
}
function openDrawer(record = null, defaultStage = "quoted") { ensureJobInvoiceDropzone(); $("#job-invoice-dropzone").hidden = !record; state.selected = record; state.drawerImportedInvoice = null; const j = record?.job || {}; const selectedClient = record?.customerName && record.customerName !== "-" ? record.customerName : ""; const recipients = clientEmailRecipients(selectedClient); state.drawerStage = j.status || defaultStage; $("#drawer-title").textContent = record ? j.number || "Edit job" : "New job"; $("#record-id").value = record?.id || ""; $("#job-number").value = j.number || `J-${String(Date.now()).slice(-5)}`; populateJobClientOptions(selectedClient); populateJobEmailOptions(selectedClient); $("#job-address").value = record?.address && record.address !== "-" ? record.address : ""; document.querySelectorAll("[data-copy-address-input='job-address'], [data-open-address-map-input='job-address']").forEach((button) => { button.disabled = !usableAddress($("#job-address").value); }); $("#job-detail").value = j.detail || ""; window.EHJobEditor?.load(record); $("#job-phone").value = record?.phone && record.phone !== "-" ? record.phone : ""; $("#job-email").value = j.email || recipients.to[0] || record?.email || ""; $("#job-email-cc").value = j.emailCc || recipients.cc.join(", "); $("#job-email-bcc").value = j.emailBcc || recipients.bcc.join(", "); $("#job-quote").value = j.quote ? (Number(j.quote) / 1.1).toFixed(2) : ""; $("#job-payment").value = ["unpaid", "deposit-paid", "partially-paid", "paid"].includes(j.payment) ? j.payment : "unpaid"; $("#job-payment-amount").value = Number(j.paymentAmount ?? (j.payment === "paid" ? j.quote : 0)).toFixed(2); $("#job-payment-date").value = j.paymentDate || ""; updateTaxAmounts(); $("#job-markup").value = j.markup ?? 50; updateMarkupAmount(); $("#job-referral").value = j.referral || "pending"; $("#job-invoice").value = j.invoiceNumber || ""; $("#job-invoice-date").value = j.invoiceDate || ""; $("#job-scheduled-date").value = j.scheduledDate || ""; renderDrawerWorkflow(record); window.EHWorkspace?.refresh(); const message = $("#job-invoice-dropzone p"); if (message) { message.textContent = ""; message.className = ""; } document.body.classList.add("drawer-open"); $("#drawer").classList.add("open"); $("#drawer").setAttribute("aria-hidden", "false"); }
function closeDrawer() { state.drawerImportedInvoice = null; document.body.classList.remove("drawer-open", "drawer-collapsed"); $("#drawer").classList.remove("open", "collapsed"); $("#drawer").setAttribute("aria-hidden", "true"); $("#drawer-collapse").setAttribute("aria-expanded", "true"); $("#drawer-collapse").setAttribute("aria-label", "Collapse job editor"); $("#drawer-collapse").textContent = "›"; }

// Board layout preferences are local to this browser and never change job records.
document.addEventListener("DOMContentLoaded", () => {
  const board = $("#job-board"), drawer = $("#drawer"), handle = $("#drawer-resize"), collapse = $("#drawer-collapse");
  const read = (key) => { try { return localStorage.getItem(key); } catch (_) { return null; } };
  const save = (key, value) => { try { localStorage.setItem(key, String(value)); } catch (_) {} };
  const setDensity = (value) => {
    const mode = ["detailed", "compact", "mini"].includes(value) ? value : "compact";
    board.dataset.density = mode;
    document.querySelectorAll("[data-board-density]").forEach((button) => { const active = button.dataset.boardDensity === mode; button.classList.toggle("active", active); button.setAttribute("aria-pressed", String(active)); });
    save("tracker-board-density", mode);
  };
  document.querySelectorAll("[data-board-density]").forEach((button) => button.addEventListener("click", () => setDensity(button.dataset.boardDensity)));
  setDensity(read("tracker-board-density"));
  const setWidth = (width, persist = false) => {
    const max = Math.max(320, Math.min(900, window.innerWidth * .7));
    const clamped = Math.min(max, Math.max(320, Number(width) || window.innerWidth * .35));
    document.documentElement.style.setProperty("--job-drawer-width", `${clamped}px`);
    handle.setAttribute("aria-valuenow", String(Math.round(clamped)));
    if (persist) save("tracker-drawer-width", Math.round(clamped));
  };
  setWidth(read("tracker-drawer-width"));
  window.addEventListener("resize", () => setWidth(read("tracker-drawer-width")));
  handle.addEventListener("pointerdown", (event) => { if (window.innerWidth <= 700) return; event.preventDefault(); handle.setPointerCapture(event.pointerId); document.body.classList.add("drawer-resizing"); });
  handle.addEventListener("pointermove", (event) => { if (handle.hasPointerCapture(event.pointerId)) setWidth(window.innerWidth - event.clientX); });
  handle.addEventListener("pointerup", (event) => { if (!handle.hasPointerCapture(event.pointerId)) return; handle.releasePointerCapture(event.pointerId); document.body.classList.remove("drawer-resizing"); setWidth(window.innerWidth - event.clientX, true); });
  handle.addEventListener("pointercancel", () => document.body.classList.remove("drawer-resizing"));
  handle.addEventListener("keydown", (event) => { if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return; event.preventDefault(); setWidth(drawer.getBoundingClientRect().width + (event.key === "ArrowLeft" ? 24 : -24), true); });
  collapse.addEventListener("click", () => { const collapsed = drawer.classList.toggle("collapsed"); document.body.classList.toggle("drawer-collapsed", collapsed); collapse.textContent = collapsed ? "‹" : "›"; collapse.setAttribute("aria-expanded", String(!collapsed)); collapse.setAttribute("aria-label", collapsed ? "Expand job editor" : "Collapse job editor"); });
  const updateArrows = () => { $("#board-scroll-left").disabled = board.scrollLeft <= 1; $("#board-scroll-right").disabled = board.scrollLeft + board.clientWidth >= board.scrollWidth - 1; };
  // Measure the board's actual position, including wrapped toolbars and the
  // editor, so its lane scrollbars remain within the available viewport.
  let heightFrame = 0;
  const updateBoardHeight = () => {
    cancelAnimationFrame(heightFrame);
    heightFrame = requestAnimationFrame(() => {
      if (!board.getClientRects().length) return;
      const nav = document.querySelector(".mobile-nav");
      const navHeight = nav && getComputedStyle(nav).display !== "none" ? nav.getBoundingClientRect().height : 0;
      const available = window.innerHeight - board.getBoundingClientRect().top - navHeight - 8;
      board.style.setProperty("--board-viewport-height", `${Math.max(220, Math.floor(available))}px`);
    });
  };
  window.addEventListener("resize", updateBoardHeight);
  new ResizeObserver(updateBoardHeight).observe($("#view-jobs .toolbar"));
  new ResizeObserver(updateBoardHeight).observe($("#board-layout"));
  document.querySelectorAll("[data-layout], [data-view], [data-board-density]").forEach((button) => button.addEventListener("click", updateBoardHeight));
  updateBoardHeight();
  board.addEventListener("scroll", updateArrows, { passive:true });
  new ResizeObserver(updateArrows).observe(board);
  new MutationObserver(updateArrows).observe(board, { childList:true, attributes:true, attributeFilter:["data-density"] });
  $("#board-scroll-left").addEventListener("click", () => board.scrollBy({ left:-board.clientWidth * .75, behavior:"smooth" }));
  $("#board-scroll-right").addEventListener("click", () => board.scrollBy({ left:board.clientWidth * .75, behavior:"smooth" }));
  board.addEventListener("wheel", (event) => { if (event.shiftKey && event.deltaY) { event.preventDefault(); board.scrollLeft += event.deltaY; } }, { passive:false });
  let pan = null;
  board.addEventListener("pointerdown", (event) => { if (event.pointerType !== "mouse" || event.button !== 0 || event.target.closest(".board-card,.board-group-card,button,.custom-board-title")) return; pan = { x:event.clientX, left:board.scrollLeft, id:event.pointerId }; board.setPointerCapture(event.pointerId); });
  board.addEventListener("pointermove", (event) => { if (pan && event.pointerId === pan.id) board.scrollLeft = pan.left - (event.clientX - pan.x); });
  board.addEventListener("pointerup", () => { pan = null; });
  board.addEventListener("pointercancel", () => { pan = null; });
  board.addEventListener("dragover", (event) => { if (!state.draggingId && !state.draggingGroupKey) return; const rect = board.getBoundingClientRect(); if (event.clientX < rect.left + 60) board.scrollLeft -= 16; else if (event.clientX > rect.right - 60) board.scrollLeft += 16; });
  updateArrows();
});
function quickChecklist(record) { return record.job.checklist.length ? record.job.checklist : ["Attend site and assess", "Complete maintenance work", "Capture site photos", "Confirm work with client", "Prepare for invoicing"].map((label, index) => ({ id:`default-${index}`, label, done:false })); }
function renderDrawerWorkflow(record) {
  state.drawerChecklist = record ? quickChecklist(record).map((item) => ({ ...item })) : [];
  $("#job-note").value = "";
  renderDrawerChecklist();
  const activity = record ? [...(record.job.activity || [])].slice(-4).reverse() : [];
  $("#job-record-activity").innerHTML = activity.length ? activity.map((entry) => `<p><b>${escapeHtml(entry.message)}</b><span>${escapeHtml(displayDate(String(entry.at || "").slice(0,10)))}</span></p>`).join("") : `<p class="job-record-empty">New job — the activity record begins when you save.</p>`;
}
function renderDrawerChecklist() {
  const list = $("#job-checklist-editor"); const progress = $("#job-checklist-progress"); if (!list || !progress) return;
  const done = state.drawerChecklist.filter((item) => item.done).length;
  progress.textContent = `${done} of ${state.drawerChecklist.length} completed`;
  list.innerHTML = state.drawerChecklist.length ? state.drawerChecklist.map((item) => `<label><input type="checkbox" data-drawer-check="${escapeHtml(item.id)}" ${item.done ? "checked" : ""}><span>${escapeHtml(item.label)}</span><button type="button" data-drawer-check-remove="${escapeHtml(item.id)}" aria-label="Remove checklist step">×</button></label>`).join("") : `<p class="job-record-empty">Add the work steps you want the team to complete.</p>`;
}
function renderQuickPanel(record, tab = "details") {
  const panel = $("#job-quick-panel"); if (!panel || !record) return;
  const job = record.job; const checklist = quickChecklist(record); const done = checklist.filter((item) => item.done).length;
  const tabs = ["details", "checklist", "comments", "activity"].map((item) => `<button type="button" data-quick-tab="${item}" class="${tab === item ? "active" : ""}">${item[0].toUpperCase() + item.slice(1)}</button>`).join("");
  const activity = [...(job.activity || [])].slice(-5).reverse();
  const content = tab === "checklist" ? `<section class="quick-section"><div class="quick-progress"><b>Work checklist</b><span>${done} of ${checklist.length} (${checklist.length ? Math.round(done / checklist.length * 100) : 0}%)</span></div><div class="quick-progress-track"><i style="width:${checklist.length ? done / checklist.length * 100 : 0}%"></i></div>${checklist.map((item) => `<label class="quick-check"><input type="checkbox" data-quick-check="${escapeHtml(item.id)}" ${item.done ? "checked" : ""}><span>${escapeHtml(item.label)}</span></label>`).join("")}</section>` : tab === "comments" ? `<section class="quick-section quick-comments">${(job.comments || []).slice(-4).reverse().map((comment) => `<p><b>${escapeHtml(comment.author || "Eastern Home Service")}</b><span>${escapeHtml(comment.text)}</span></p>`).join("") || "<p class=\"quick-empty\">No comments yet.</p>"}<form id="quick-comment-form"><input id="quick-comment-input" maxlength="500" placeholder="Add a comment…"><button type="submit">Send</button></form></section>` : tab === "activity" ? `<section class="quick-section quick-activity">${activity.map((item) => `<p><b>${escapeHtml(item.message)}</b><span>${escapeHtml(displayDate(String(item.at || "").slice(0, 10)))}</span></p>`).join("") || "<p class=\"quick-empty\">No activity yet.</p>"}</section>` : `<section class="quick-section"><div class="quick-info"><span>Property</span><b>${escapeHtml(record.address || "Address not added")}</b></div><div class="quick-info"><span>Client</span><b>${escapeHtml(savedClientName(record.customerName) || "Client not added")}</b></div><div class="quick-contact"><a href="tel:${escapeHtml(record.phone || job.phone || "")}">Call</a><a href="mailto:${escapeHtml(record.email || job.email || "")}">Email</a></div><div class="quick-amount"><span>Amount</span><b>${currency(job.quote)}</b>${markupTag(job)}</div></section>`;
  panel.dataset.recordId = record.id; panel.dataset.tab = tab;
  panel.innerHTML = `<header><div><span>Job</span><h2>${escapeHtml(record.address || "Job details")}</h2></div><button type="button" data-close-quick aria-label="Close">×</button></header><nav>${tabs}</nav>${content}<footer><button type="button" data-quick-edit>Open full edit</button></footer>`;
  panel.classList.add("open"); panel.setAttribute("aria-hidden", "false");
}
function closeQuickPanel() { const panel = $("#job-quick-panel"); if (!panel) return; panel.classList.remove("open"); panel.setAttribute("aria-hidden", "true"); }
async function saveQuickJob(record, job) { const updated = normalise({ ...record, job }); state.records = state.records.map((item) => item.id === record.id ? updated : item); render(); try { const saved = normalise(await request(`?id=${encodeURIComponent(record.id)}`, { method:"PATCH", body:JSON.stringify(updated) })); state.records = state.records.map((item) => item.id === record.id ? saved : item); renderQuickPanel(saved, $("#job-quick-panel").dataset.tab || "details"); } catch (error) { state.records = state.records.map((item) => item.id === record.id ? record : item); render(); window.alert("The job update could not be saved. Please try again."); } }
function formRecord() {
  const base = state.selected ? { ...state.selected } : { id:crypto.randomUUID(), recordType:"general", sector:"General", submittedAt:new Date().toISOString(), phone:"", email:"", blindItems:[], curtainItems:[] };
  const imported = state.drawerImportedInvoice;
  const importedFields = imported?.fields || {};
  const tax = updateTaxAmounts();
  const quote = imported ? Number(importedFields.total || tax.total) : tax.total;
  const subtotal = imported ? Number(importedFields.subtotal || tax.quotation) : tax.quotation;
  const gst = imported ? Number(importedFields.gst || tax.gst) : tax.gst;
  const status = state.drawerStage || state.selected?.job?.status || "quoted";
  const markup = Number($("#job-markup").value) || 0;
  const client = $("#job-client").value.trim() || "-";
  const address = $("#job-address").value.trim();
  const detail = $("#job-detail").value.trim();
  const phone = $("#job-phone").value.trim();
  const email = $("#job-email").value.trim();
  const emailCc = $("#job-email-cc").value.trim();
  const emailBcc = $("#job-email-bcc").value.trim();
  const paymentAmount = Math.max(0, Number($("#job-payment-amount").value) || 0);
  const invoiceNumber = $("#job-invoice").value.trim();
  const invoice = imported ? {
    ...(state.selected?.job?.invoice || {}),
    number:invoiceNumber,
    date:$("#job-invoice-date").value,
    dueDate:importedFields.dueDate || "",
    termsDays:Number(importedFields.termsDays) || 0,
    client,
    address,
    description:detail,
    lineItems:Array.isArray(importedFields.lineItems) ? importedFields.lineItems : [],
    quantity:Number(importedFields.quantity) || 1,
    unitPrice:Number(importedFields.unitPrice) || subtotal,
    subtotal,
    gst,
    total:quote,
    referralPercentage:markup,
    referralAmount:markup > 0 ? Number((subtotal - subtotal / (1 + markup / 100)).toFixed(2)) : 0,
    note:String(importedFields.note || "").trim(),
    status:"issued",
    sourceDocument:imported.sourceDocument
  } : (state.selected?.job?.invoice || {});
  const checklist = state.drawerChecklist.map((item) => ({ id:item.id, label:item.label, done:Boolean(item.done) }));
  const note = $("#job-note")?.value.trim() || "";
  const previousChecklist = JSON.stringify(state.selected?.job?.checklist || []);
  const activity = [...(state.selected?.job?.activity || [])];
  const comments = [...(state.selected?.job?.comments || [])];
  if (!state.selected) activity.push({ at:new Date().toISOString(), type:"created", message:"Job created." });
  if (previousChecklist !== JSON.stringify(checklist)) activity.push({ at:new Date().toISOString(), type:"checklist", message:"Work checklist updated." });
  if (note) { comments.push({ at:new Date().toISOString(), author:"Eastern Home Service", text:note }); activity.push({ at:new Date().toISOString(), type:"note", message:`Note added: ${note}` }); }
  return { ...base, customerName:client, phone, address, quoteNumber:$("#job-number").value.trim(), totalQuote:currency(quote), subtotalExGst:currency(subtotal), gstTotal:currency(gst), jobStage:status, job:{ number:$("#job-number").value.trim(), detail, detailRich:window.EHJobEditor?.get() || [], quote, markup, markupStatus:markup > 0 ? "included" : "not-recorded", status, payment:$("#job-payment").value, paymentAmount, paymentDate:$("#job-payment-date").value, payments:state.selected?.job?.payments || [], referral:$("#job-referral").value, invoiceNumber, invoiceDate:$("#job-invoice-date").value, scheduledDate:$("#job-scheduled-date").value, email, emailCc, emailBcc, invoice, checklist, comments, activity, archived:state.selected?.job?.archived === true, groupKey:state.selected?.job?.groupKey || "", boardOrder:status === "invoiced" && imported ? -Date.now() : state.selected?.job?.boardOrder ?? undefined } };
}
async function saveJob(event) { event.preventDefault(); const record = formRecord(); try { const saved = normalise(await request(state.selected ? `?id=${encodeURIComponent(record.id)}` : "", { method: state.selected ? "PATCH" : "POST", body: JSON.stringify(record) })); state.records = state.selected ? state.records.map((item) => item.id === saved.id ? saved : item) : [saved, ...state.records]; const recipients = [record.job.email, ...String(record.job.emailCc || "").split(/[;,\n]+/), ...String(record.job.emailBcc || "").split(/[;,\n]+/)].filter((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim()) && String(email).trim().toLowerCase() !== INTERNAL_EMAIL_COPY); closeDrawer(); renderActiveView(); if (record.customerName !== "-" && recipients.length) void saveClientEmails(record.customerName, recipients).catch((error) => console.warn("Job saved, but client contacts could not be updated.", error)); } catch (error) { window.alert("Unable to save this job to the shared tracker. Check the cloud connection and try again."); console.warn(error); } }
function renderQuotes() {
  const records = activeRecords();
  const quotesBody = $("#quotes-body");
  if (quotesBody) quotesBody.innerHTML = records.map((record) => `<tr data-id="${escapeHtml(record.id)}"><td>${escapeHtml(record.job.number)}</td><td>${escapeHtml(record.address)}</td><td>${escapeHtml(record.job.detail || "—")}</td><td>${currency(record.job.quote)}</td><td>${tag(record.job.status)}</td></tr>`).join("") || `<tr><td colspan="5">No saved quotes yet.</td></tr>`;
  // Keep archived cards out of the invoice register as well as the board.
  // The register is based on real invoice numbers; it is independent from the
  // operational board lane and retains paid invoices as history.
  const invoices = invoicedRecords(records).sort((a, b) => Number(a.job.payment === "paid") - Number(b.job.payment === "paid"));
  const pendingForInvoice = records.filter((record) => record.job.status === "completed" && !/\d/.test(String(record.job.invoiceNumber || "")));
  const invoiceDates = [...invoices, ...pendingForInvoice].map((record) => financialYearFor(record.job.invoiceDate)).filter(Boolean);
  const financialYears = [...new Set(invoiceDates)].sort().reverse();
  if (state.invoiceFY && !financialYears.includes(state.invoiceFY)) state.invoiceFY = "";
  $("#invoice-fy").innerHTML = `<option value="">All financial years</option>${financialYears.map((year) => `<option value="${escapeHtml(year)}"${state.invoiceFY === year ? " selected" : ""}>${escapeHtml(year)}</option>`).join("")}`;
  const matchesPeriod = (record) => (!state.invoiceFY || financialYearFor(record.job.invoiceDate) === state.invoiceFY) && (!state.invoiceQuarter || profitQuarterFor(record.job.invoiceDate) === Number(state.invoiceQuarter));
  const periodInvoices = invoices.filter(matchesPeriod);
  const periodPendingForInvoice = pendingForInvoice.filter(matchesPeriod);
  const unpaid = periodInvoices.filter((record) => record.job.payment !== "paid");
  const paid = periodInvoices.filter((record) => record.job.payment === "paid");
  const late = unpaid.filter((record) => invoiceOverdue(record).late);
  const unpaidTotal = unpaid.reduce((sum, record) => sum + record.job.quote, 0);
  const paidTotal = paid.reduce((sum, record) => sum + record.job.quote, 0);
  const lateTotal = late.reduce((sum, record) => sum + record.job.quote, 0);
  const pendingTotal = periodPendingForInvoice.reduce((sum, record) => sum + record.job.quote, 0);
  const referralPayable = (record) => markupAmountExGst(record.job) * 1.1;
  const referralInvoices = periodInvoices.filter((record) => referralPayable(record) > 0);
  const paidReferrals = referralInvoices.filter((record) => record.job.referral === "paid");
  const pendingReferrals = referralInvoices.filter((record) => record.job.payment === "paid" && ["pending", "unpaid"].includes(record.job.referral));
  const paidReferralTotal = paidReferrals.reduce((sum, record) => sum + referralPayable(record), 0);
  const paidReferralCount = paidReferrals.length;
  const unpaidReferralTotal = pendingReferrals.reduce((sum, record) => sum + referralPayable(record), 0);
  const unpaidReferralCount = pendingReferrals.length;
  const total = periodInvoices.length || 1;
  const invoiceKey = (value) => String(value || "").match(/\d+/g)?.join("") || "";
  const invoiceCounts = new Map();
  invoices.forEach((record) => { const key = invoiceKey(record.job.invoiceNumber); if (key) invoiceCounts.set(key, (invoiceCounts.get(key) || 0) + 1); });
  const reviewIssue = (record) => { const key = invoiceKey(record.job.invoiceNumber); return !key ? "Missing invoice number" : invoiceCounts.get(key) > 1 ? "Duplicate invoice number" : ""; };
  const orderedInvoices = [...periodInvoices].sort((a, b) => Number(invoiceOverdue(b).late) - Number(invoiceOverdue(a).late) || Number(Boolean(reviewIssue(b))) - Number(Boolean(reviewIssue(a))) || Number(a.job.payment === "paid") - Number(b.job.payment === "paid"));
  // Scheduled and Confirmed jobs are managed on their own boards, not in invoice review.
  const needsBoardReview = [];
  $("#invoice-review-list").innerHTML = needsBoardReview.length ? `<article class="invoice-review-notice"><span>⚠</span><div><strong>${needsBoardReview.length} unpaid invoice${needsBoardReview.length === 1 ? " is" : "s are"} not on the Invoiced board</strong>${needsBoardReview.map((record) => `${escapeHtml(record.job.invoiceNumber)} · ${escapeHtml(record.address)} · ${escapeHtml(boardLabels[record.job.status] || record.job.status)}`).join("<br>")}</div></article>` : "";
  const metric = (filter, style, title, count, amount, icon, noun = "job", secondary = "") => `<button type="button" class="invoice-metric ${style}${state.invoiceFilter === filter ? " active" : ""}" data-invoice-filter="${filter}" aria-pressed="${state.invoiceFilter === filter}"><span class="metric-label">${title}<i class="${icon}" aria-hidden="true"></i></span><strong>${currency(amount)}</strong><small>${count} ${noun}${count === 1 ? "" : "s"} · Inc. GST</small>${secondary ? `<small class="referral-paid-secondary">${secondary}</small>` : ""}</button>`;
  $("#invoice-summary").innerHTML = `${metric("unpaid", "unpaid", "Outstanding invoices", unpaid.length, unpaidTotal,"fa-regular fa-clock")}${metric("late", "late", "Overdue invoices", late.length, lateTotal,"fa-regular fa-clock","invoice")}${metric("paid", "paid", "Paid invoices", paid.length, paidTotal,"fa-solid fa-check")}${metric("pending", "pending", "Pending invoicing", periodPendingForInvoice.length, pendingTotal,"fa-regular fa-file-lines")}${metric("unpaid-referral", "unpaid", "Referral due for payment", unpaidReferralCount, unpaidReferralTotal,"fa-solid fa-arrow-trend-up","invoice", `Paid referral ${currency(paidReferralTotal)} · ${paidReferralCount} invoice${paidReferralCount === 1 ? "" : "s"}`)}`;
  // Give unusually long amounts more room without changing their values.
  const longSummary = [unpaidTotal, lateTotal, paidTotal, pendingTotal, unpaidReferralTotal, paidReferralTotal].some((value) => currency(value).length > 15);
  const longRows = periodInvoices.some((record) => currency(record.job.quote).length > 15 || currency(referralPayable(record)).length > 15);
  $("#view-invoices").classList.toggle("has-long-summary", longSummary);
  $("#view-invoices").classList.toggle("has-long-amounts", longRows);
  $("#invoice-overview").innerHTML = `<div class="invoice-overview-heading"><strong>Invoice payment overview</strong><strong>${(paid.length / total * 100).toFixed(1)}% paid by count</strong></div><div class="invoice-payment-bar"><span class="paid" style="width:${paid.length / total * 100}%"></span><span class="other" style="width:${(unpaid.length-late.length) / total * 100}%"></span><span class="late" style="width:${late.length / total * 100}%"></span></div><div class="invoice-bar-legend"><span><i class="paid"></i>Paid · ${paid.length}</span><span><i class="other"></i>Other unpaid · ${unpaid.length-late.length}</span><span><i class="late"></i>Overdue · ${late.length}</span></div>`;
  document.querySelectorAll('[data-invoice-tab]').forEach((button) => { const active = button.dataset.invoiceTab === state.invoiceFilter; button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active)); });
  const invoiceFilterItems = state.invoiceFilter === "pending" ? periodPendingForInvoice : state.invoiceFilter === "late" ? late : state.invoiceFilter === "unpaid" ? unpaid : state.invoiceFilter === "paid" ? paid : state.invoiceFilter === "unpaid-referral" ? pendingReferrals : state.invoiceFilter === "paid-referral" ? paidReferrals : orderedInvoices;
  const searchTerm = state.invoiceSearch.trim().toLowerCase();
  const age = $("#invoice-age").value;
  const filteredInvoices = invoiceFilterItems.filter((record) => { const overdue = invoiceOverdue(record); const matchesSearch = !searchTerm || [record.job.invoiceNumber, record.customerName, record.address, record.job.detail, record.job.invoice?.description].some((value) => String(value || "").toLowerCase().includes(searchTerm)); const ranges = {7:[1,7],14:[8,14],30:[15,30],60:[31,60],older:[61,Infinity]}; const range = ranges[age]; const matchesAge = !age || (age === 'current' ? record.job.payment !== 'paid' && !!overdue.dueDate && !overdue.late : overdue.late && range && overdue.days >= range[0] && overdue.days <= range[1]); return matchesSearch && matchesAge; });
  const filterLabel = { pending:"Pending for invoice", late:"Late unpaid invoices", unpaid:"Unpaid invoices", paid:"Paid invoices", "unpaid-referral":"Referral due for payment", "paid-referral":"Paid referral payable" }[state.invoiceFilter];
  const periodLabel = [state.invoiceFY, state.invoiceQuarter ? `Q${state.invoiceQuarter}` : ""].filter(Boolean).join(" · ");
  $("#invoice-filter-note").innerHTML = periodLabel || filterLabel ? `Showing <strong>${escapeHtml(periodLabel || "All financial years")}</strong>${filterLabel ? ` · <strong>${escapeHtml(filterLabel)}</strong>` : ""} · <button type="button" data-invoice-filter="all">Clear filters</button>` : "";
  $("#invoices-body").innerHTML = filteredInvoices.map((record) => { const pending = record.job.status === 'completed'; const overdue = invoiceOverdue(record); const issue = pending ? '' : reviewIssue(record); const sourceId = record.job.invoice?.sourceDocument?.importId; const link = sourceId ? `<a class="invoice-sub" href="./api/invoice-documents/${encodeURIComponent(sourceId)}" target="_blank" rel="noopener" data-source-document>▤ Imported</a>` : ''; const id = escapeHtml(record.id); const address = escapeHtml(record.address || '—'); const paymentDate = record.job.payment === 'paid' && record.job.paymentDate ? `<span class="invoice-sub">Paid ${escapeHtml(displayDate(record.job.paymentDate))}</span>` : ''; return `<tr data-id="${id}"><td><button class="invoice-row-link" type="button" data-open-invoice="${id}">${escapeHtml(pending ? 'Pending' : record.job.invoiceNumber || '—')}</button>${link}${issue ? `<span class="invoice-review-badge">${escapeHtml(issue)}</span>` : ''}</td><td><b>${escapeHtml(record.customerName || '—')}</b><span class="invoice-sub invoice-property" title="${address}">${address}</span></td><td>${displayDate(record.job.invoiceDate)}</td><td>${overdue.dueDate ? displayDate(overdue.dueDate) : '—'}</td><td>${pending ? tag('pending') : paymentButton(record)}${paymentDate}</td><td class="money"><b>${currency(record.job.quote)}</b></td><td class="money">${referralPayable(record) > 0 ? currency(referralPayable(record)) : '—'}</td><td><button type="button" class="invoice-menu-trigger" data-invoice-menu="${id}" aria-label="Actions for invoice ${escapeHtml(record.job.invoiceNumber || 'pending')}">•••</button></td></tr>`; }).join('') || `<tr><td colspan="8">No matching invoices.</td></tr>`;
  $("#invoice-list-note").textContent = `Showing ${filteredInvoices.length} of ${periodInvoices.length + (state.invoiceFilter === 'pending' ? periodPendingForInvoice.length : 0)} invoices`;
}
function renderDraftInvoices() {
  const body = $("#drafts-body");
  if (!body) return;
  const drafts = draftInvoiceRecords().sort((a, b) => String(b.job.invoice?.date || b.job.invoiceDate || "").localeCompare(String(a.job.invoice?.date || a.job.invoiceDate || "")));
  body.innerHTML = drafts.map((record) => {
    const invoice = record.job.invoice || {};
    const lines = workspaceLines(record);
    const total = lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0) * 1.1;
    return `<tr><td><button class="invoice-row-link" type="button" data-open-draft-invoice="${escapeHtml(record.id)}">${escapeHtml(record.job.invoiceNumber || invoice.number || "Draft")}</button></td><td>${escapeHtml(invoice.client || record.customerName || "—")}</td><td>${escapeHtml(invoice.address || record.address || "—")}</td><td>${displayDate(invoice.date || record.job.invoiceDate)}</td><td class="money">${currency(total)}</td><td><span class="tag draft">Draft</span></td></tr>`;
  }).join("") || `<tr><td colspan="6">No draft invoices. Use Reset to Draft on an invoice when you need to edit it.</td></tr>`;
}
document.addEventListener('DOMContentLoaded', () => {
  $('#invoice-age').addEventListener('change', renderQuotes);
  $('#invoice-tabs').addEventListener('click', (event) => { const button = event.target.closest('[data-invoice-tab]'); if (!button) return; state.invoiceFilter = button.dataset.invoiceTab; renderQuotes(); });
  const menu = $('#invoice-quick-menu');
  $('#invoices-body').addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-invoice-menu]');
    if (!trigger) return;
    event.preventDefault(); event.stopPropagation();
    const record = state.records.find((item) => item.id === trigger.dataset.invoiceMenu);
    if (!record) return;
    menu.innerHTML = [['view','View invoice'],['print','Print / Save PDF'],['send','Send invoice'],['reminder','Send reminder'],['copy','Copy address'],['pay','Record payment']].map(([action,label]) => `<button type="button" data-quick-action="${action}">${label}</button>`).join('');
    menu.dataset.id = record.id; menu.hidden = false;
    const rect = trigger.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(innerWidth - 188, rect.right - 180))}px`;
    menu.style.top = `${Math.max(8, Math.min(innerHeight - menu.offsetHeight - 8, rect.bottom + 4))}px`;
  });
  menu.addEventListener('click', (event) => { const button = event.target.closest('[data-quick-action]'); if (!button) return; const record = state.records.find((item) => item.id === menu.dataset.id); menu.hidden = true; if (!record) return; const action = button.dataset.quickAction; if (action === 'view') openInvoiceWorkspace(record.id); else if (action === 'print') window.trackerPrintInvoiceDirect?.(record); else if (action === 'send' || action === 'reminder') window.trackerOpenInvoiceEmail?.(record, action === 'send' ? 'invoice' : 'reminder'); else if (action === 'copy') void copyAddress(record.address); else if (action === 'pay') window.trackerOpenPayment?.(record.id); });
  document.addEventListener('click', (event) => { if (!event.target.closest('#invoice-quick-menu, [data-invoice-menu]')) menu.hidden = true; });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') menu.hidden = true; });
});
function paymentStatusFromTotals(totals) { return totals.paid >= totals.total && totals.total > 0 ? "paid" : totals.paid > 0 ? "partially-paid" : "unpaid"; }
function financialYearsForPayments(records = invoicedRecords()) { return [...new Set([currentFinancialYear(), ...records.flatMap((record) => paymentsForRecord(record).map((payment) => financialYearFor(payment.date))), ...records.map((record) => financialYearFor(record.job.invoiceDate))].filter(Boolean))].sort().reverse(); }
function renderPayments() {
  const select = $("#payments-fy"); if (!select) return;
  const records = invoicedRecords(); const years = financialYearsForPayments(records);
  if (!years.includes(state.paymentsFY)) state.paymentsFY = years.includes(currentFinancialYear()) ? currentFinancialYear() : years[0];
  select.innerHTML = years.map((year) => `<option value="${escapeHtml(year)}"${year === state.paymentsFY ? " selected" : ""}>${escapeHtml(year)}</option>`).join("");
  const inFY = (date) => financialYearFor(date) === state.paymentsFY;
  const ledger = records.flatMap((record) => paymentsForRecord(record).filter((payment) => inFY(payment.date)).map((payment) => ({ record, payment }))).sort((a,b) => String(b.payment.date).localeCompare(String(a.payment.date)));
  const received = ledger.reduce((sum, item) => sum + Number(item.payment.amount || 0), 0);
  const outstanding = records.filter((record) => financialYearFor(record.job.invoiceDate) === state.paymentsFY).reduce((sum, record) => sum + paymentTotals(record).balance, 0);
  $("#payments-summary").innerHTML = `<article class="profit-metric income"><span>Payments received</span><strong>${currency(received)}</strong><small>${escapeHtml(state.paymentsFY)} · Inc. GST</small></article><article class="profit-metric expense"><span>Outstanding balance</span><strong>${currency(outstanding)}</strong><small>Selected financial year · Inc. GST</small></article><article class="profit-metric profit"><span>Transactions</span><strong>${ledger.length}</strong><small>Recorded receipts · ${escapeHtml(state.paymentsFY)}</small></article>`;
  const methods = [...new Set(ledger.map(({payment}) => payment.method || "Legacy payment"))].sort();
  const method = $("#payments-method").value; $("#payments-method").innerHTML = `<option value="">All methods</option>${methods.map(m => `<option value="${escapeHtml(m)}"${m===method ? " selected" : ""}>${escapeHtml(m)}</option>`).join("")}`;
  const term = $("#payments-search").value.trim().toLowerCase(), quarter = $("#payments-quarter").value;
  const filteredLedger = ledger.filter(({record,payment}) => (!term || [record.job.invoiceNumber,record.customerName,payment.reference,payment.method].some(v => String(v||"").toLowerCase().includes(term))) && (!method || (payment.method || "Legacy payment") === method) && (!quarter || profitQuarterFor(payment.date) === Number(quarter)));
  state.filteredPaymentLedger = filteredLedger;
  $("#payments-body").innerHTML = filteredLedger.map(({ record, payment }) => `<tr><td><strong>${escapeHtml(record.job.invoiceNumber || "—")}</strong><small>${escapeHtml(displayDate(payment.date))}</small></td><td><strong>${escapeHtml(record.customerName || "—")}</strong></td><td><strong>${escapeHtml(payment.method || "Legacy payment")}</strong><small>${escapeHtml(payment.reference || "—")}</small></td><td class="money"><strong>${currency(payment.amount)}</strong></td><td><button class="quiet-button" type="button" data-payment-view="${escapeHtml(record.id)}">View</button></td></tr>`).join("") || `<tr><td colspan="5">No payments match these filters.</td></tr>`;
  $("#payments-count").textContent = `Showing ${filteredLedger.length} of ${ledger.length} receipts`;

  const open = records.filter((record) => financialYearFor(record.job.invoiceDate) === state.paymentsFY && paymentTotals(record).balance > 0).sort((a,b) => String(a.job.invoiceDate).localeCompare(String(b.job.invoiceDate)));
  $("#payments-open-body").innerHTML = open.map((record) => { const totals = paymentTotals(record); return `<tr><td><strong>${escapeHtml(record.job.invoiceNumber || "—")}</strong></td><td>${escapeHtml(record.customerName || "—")}</td><td>${escapeHtml(displayDate(record.job.invoiceDate))}</td><td class="money">${currency(totals.total)}</td><td class="money">${currency(totals.paid)}</td><td class="money"><strong>${currency(totals.balance)}</strong></td><td><button class="quiet-button" type="button" data-record-payment="${escapeHtml(record.id)}">Record payment</button></td></tr>`; }).join("") || `<tr><td colspan="7">No outstanding invoices for this financial year.</td></tr>`;
}
function renderReportsWorkspace() {
  const select = $("#reports-fy"); if (!select) return;
  const records = invoicedRecords(); const years = financialYearsForPayments(records);
  if (!years.includes(state.reportsFY)) state.reportsFY = years.includes(currentFinancialYear()) ? currentFinancialYear() : years[0];
  select.innerHTML = years.map((year) => `<option value="${escapeHtml(year)}"${year === state.reportsFY ? " selected" : ""}>${escapeHtml(year)}</option>`).join("");
  const inFY = (date) => financialYearFor(date) === state.reportsFY;
  const fyInvoices = records.filter((record) => inFY(record.job.invoiceDate));
  const fyPayments = records.flatMap((record) => paymentsForRecord(record).filter((payment) => inFY(payment.date)));
  const received = fyPayments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
  const billed = fyInvoices.reduce((sum, record) => sum + invoiceTotal(record), 0);
  const owing = fyInvoices.reduce((sum, record) => sum + paymentTotals(record).balance, 0);
  const expenses = profitExpenses().filter((expense) => inFY(expense.date)).reduce((sum, expense) => sum + Number(expense.bankAmount ?? expense.amount ?? 0), 0);
  $("#reports-metrics").innerHTML = [["income","Invoice value billed",billed,"Including GST"],["income","Cash received",received,"Payments recorded"],["expense","Expenses paid",expenses,"From expense records"],["profit","Cash movement",received-expenses,"Before referral payments"]].map(([style,label,value,note]) => `<article class="profit-metric ${style}"><span>${label}</span><strong>${currency(value)}</strong><small>${escapeHtml(note)}</small></article>`).join("");
  const quarters = [1,2,3,4].map(q => { const inQuarter = date => inFY(date) && profitQuarterFor(date) === q; const billed = records.filter(r=>inQuarter(r.job.invoiceDate)).reduce((n,r)=>n+invoiceTotal(r),0); const received = records.flatMap(r=>paymentsForRecord(r).filter(p=>inQuarter(p.date))).reduce((n,p)=>n+Number(p.amount||0),0); const expense = profitExpenses().filter(e=>inQuarter(e.date)).reduce((n,e)=>n+Number(e.bankAmount??e.amount??0),0); return {q,billed,received,expense}; });
  const maxChart = Math.max(1,...quarters.flatMap(q=>[q.received,q.expense])); const maxMovement = Math.max(1,...quarters.map(q=>Math.abs(q.received-q.expense)));
  $("#reports-chart").innerHTML = quarters.map(q => `<div class="report-chart-group"><div><span style="height:${q.received/maxChart*100}%" title="Cash received ${currency(q.received)}"></span><span style="height:${q.expense/maxChart*100}%" title="Expenses paid ${currency(q.expense)}"></span></div><small>Q${q.q}</small></div>`).join("");
  $("#reports-movement").innerHTML = quarters.map(q => {const value=q.received-q.expense;return `<div class="report-movement-row"><small>Q${q.q}</small><strong class="${value<0 ? "negative" : "positive"}">${currency(value)}</strong><span class="${value<0 ? "negative" : "positive"}" style="width:${Math.abs(value)/maxMovement*100}%"></span></div>`}).join("");
  const yearStart = Number(String(state.reportsFY).match(/\d{4}/)?.[0]); const now = new Date();
  const isFuture = q => yearStart && new Date(yearStart,6+(q.q-1)*3,1) > now && !q.billed && !q.received && !q.expense;
  $("#reports-body").innerHTML = quarters.map(q => isFuture(q) ? `<tr><td><strong>Q${q.q}</strong></td><td colspan="4">Future quarter</td></tr>` : `<tr><td><strong>Q${q.q}</strong></td><td class="money">${currency(q.billed)}</td><td class="money">${currency(q.received)}</td><td class="money">${currency(q.expense)}</td><td class="money"><strong>${currency(q.received-q.expense)}</strong></td></tr>`).join("");
}
function ensureFinancialWorkspace() {
  if ($("#view-payments")) return;
  document.querySelector(".side-nav").insertAdjacentHTML("beforeend", '<button class="nav-link" data-view="payments">Payments</button><button class="nav-link" data-view="reports">Reports</button>');
  $("#view-accounting").insertAdjacentHTML("beforebegin", '<section class="view" id="view-payments"><div class="section-head"><h2>Payments</h2><p>Record deposits, part payments and final payments against an invoice.</p></div><div class="profit-toolbar"><label>Financial year<select id="payments-fy" aria-label="Payments financial year"></select></label><button type="button" class="primary-button" id="payments-record">＋ Record payment</button></div><div class="profit-metrics" id="payments-summary"></div><section class="accounting-ledger"><div class="accounting-panel-head"><div><h3>Payment register</h3><span>Every receipt is retained against its invoice.</span></div><button type="button" class="quiet-button" id="payments-export">Export CSV</button></div><div class="payments-filters"><input id="payments-search" type="search" placeholder="Search invoice, client or reference"><select id="payments-method" aria-label="Payment method"><option value="">All methods</option></select><select id="payments-quarter" aria-label="Payment quarter"><option value="">All quarters</option><option value="1">Q1 · Jul–Sep</option><option value="2">Q2 · Oct–Dec</option><option value="3">Q3 · Jan–Mar</option><option value="4">Q4 · Apr–Jun</option></select></div><div class="table-scroll"><table><thead><tr><th>Date / Invoice</th><th>Client</th><th>Method / Reference</th><th>Amount (inc. GST)</th><th>Action</th></tr></thead><tbody id="payments-body"></tbody></table></div><p id="payments-count"></p></section><section class="accounting-ledger"><div class="accounting-panel-head"><div><h3>Outstanding invoices</h3><span>Record a deposit or payment when money is received.</span></div></div><div class="table-scroll"><table><thead><tr><th>Invoice</th><th>Client</th><th>Invoice date</th><th>Total</th><th>Received</th><th>Balance</th><th></th></tr></thead><tbody id="payments-open-body"></tbody></table></div></section></section><section class="view" id="view-reports"><div class="section-head"><h2>Reports</h2><p>Cash, billing and expense summary by financial year.</p></div><div class="profit-toolbar"><label>Financial year<select id="reports-fy" aria-label="Reports financial year"></select></label></div><button type="button" class="quiet-button" id="reports-export">Export report</button><div class="report-tabs"><button type="button" class="active" data-report-tab="cash">Cash flow</button><button type="button" data-report-tab="profit">Profit analysis</button><button type="button" data-report-tab="gst" disabled title="A verified GST summary is not available">GST summary (unavailable)</button></div><div class="profit-metrics" id="reports-metrics"></div><div class="report-visuals"><section class="accounting-ledger report-card"><h3>Quarterly financial performance</h3><p>Cash received versus expenses paid</p><div id="reports-chart" class="report-chart"></div><small>● Cash received　 ● Expenses paid</small></section><section class="accounting-ledger report-card"><h3>Net cash movement</h3><p>Cash received less recorded expenses</p><div id="reports-movement"></div><p>Cash movement is not accounting profit. Referral payments are excluded.</p></section></div><section class="accounting-ledger"><div class="accounting-panel-head"><div><h3>Quarterly cash report</h3><span>Operational report only — review your tax position before BAS lodgment.</span></div></div><div class="table-scroll"><table><thead><tr><th>Quarter</th><th>Invoices billed<br>(inc. GST)</th><th>Cash received<br>(inc. GST)</th><th>Expenses paid<br>(inc. GST)</th><th>Cash movement</th></tr></thead><tbody id="reports-body"></tbody></table></div></section></section><div class="invoice-builder-modal" id="payment-entry-modal" role="dialog" aria-modal="true" aria-labelledby="payment-entry-title"><div class="payment-date-dialog"><h3 id="payment-entry-title">Record payment</h3><p id="payment-entry-copy"></p><form id="payment-entry-form"><label>Payment date<input id="payment-entry-date" type="date" required></label><label>Amount received (inc. GST)<input id="payment-entry-amount" type="number" min="0.01" step="0.01" required></label><label>Payment method<select id="payment-entry-method"><option>Bank transfer</option><option>Card</option><option>Cash</option><option>Cheque</option><option>Other</option></select></label><label>Reference<input id="payment-entry-reference" maxlength="100" placeholder="Optional bank reference"></label><label>Note<textarea id="payment-entry-note" rows="2" maxlength="300" placeholder="Optional note"></textarea></label><div class="payment-date-actions"><button class="quiet-button" type="button" id="payment-entry-cancel">Cancel</button><button class="primary-button" type="submit">Save payment</button></div></form></div></div>');
}
function setView(view) { const labels = { today:["Business Overview",""],jobs:["Job Board","All work in one shared job register."],calendar:["Calendar","Scheduled jobs from the shared register."],clients:["Clients","Manage client relationships and billing contacts."],invoices:["Invoices","Confirmed invoices from the shared register."],drafts:["Draft invoices","Draft invoices are editable and stay separate until you confirm them."],"invoice-detail":["Invoice","Edit draft invoices, then confirm, send, print, pay and review the full invoice history."],"client-portal":["Client portal","BRW Group read-only invoice view and referral summary."],payments:["Payments","Track customer receipts and payment history."],reports:["Financial Reports","Business billing, receipts and cash movement."],accounting:["Accounting","Income, expenses and outstanding invoices by financial year."],profit:["Profit Summary","Paid income, referral payable and operating expenses by financial year."],archive:["Archive","Archived cards are kept here until you restore them."],settings:["Settings","Shared tracker settings."] }; if (!labels[view]) view = "jobs"; if (view === "invoice-detail" && !state.invoiceRecordId) view = "invoices"; state.view = view; document.body.classList.toggle("overview-mode", view === "today"); document.body.classList.toggle("invoice-detail-mode", view === "invoice-detail"); try { localStorage.setItem("tracker-view", view); } catch {} document.querySelectorAll(".nav-link[data-view]").forEach((button) => button.classList.toggle("active", button.dataset.view === view)); document.querySelectorAll(".view").forEach((section) => section.classList.toggle("active", section.id === `view-${view}`)); $("#page-title").textContent = labels[view][0]; $("#page-description").textContent = labels[view][1]; $("#add-job").style.display = view === "jobs" ? "inline-block" : "none"; if (view === "today") renderToday(); if (view === "invoices") renderQuotes(); if (view === "drafts") renderDraftInvoices(); if (view === "invoice-detail") renderInvoiceWorkspace(); if (view === "client-portal") renderClientPortal(); if (view === "payments") renderPayments(); if (view === "reports") renderReportsWorkspace(); if (view === "archive") renderArchive(); if (view === "profit") renderProfit(); if (view === "accounting") renderAccounting(); if (view === "settings") renderEmailSettings(); }
ensureFinancialWorkspace();
document.addEventListener("DOMContentLoaded", () => {
  ["payments-search","payments-method","payments-quarter"].forEach(id => $("#"+id).addEventListener(id === "payments-search" ? "input" : "change", renderPayments));
  $("#payments-body").addEventListener("click", event => { const button=event.target.closest("[data-payment-view]"); if(button) openInvoiceWorkspace(button.dataset.paymentView); });
  $("#payments-record").addEventListener("click", () => $("#payments-open-body").scrollIntoView({behavior:"smooth",block:"start"}));
  $("#reports-export").addEventListener("click", () => window.print());
  document.querySelector("#view-reports .report-tabs").addEventListener("click", event => { const button=event.target.closest("[data-report-tab]"); if(!button) return; if(button.dataset.reportTab === "profit") return setView("profit"); });
  $("#payments-export").addEventListener("click", () => { const rows=[["Date","Invoice","Client","Method","Reference","Amount"],...(state.filteredPaymentLedger||[]).map(({record,payment}) => [payment.date,record.job.invoiceNumber,record.customerName,payment.method,payment.reference,Number(payment.amount).toFixed(2)])]; const csv=rows.map(row=>row.map(value=>`"${String(value||"").replace(/^[=+@\-\t\r]/, "'$&").replace(/"/g,'""')}"`).join(",")).join("\r\n"); const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"})); const a=document.createElement("a"); a.href=url;a.download="payments.csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000); });

  let paymentRecordId = null;
  const modal = $("#payment-entry-modal");
  const paymentForm = $("#payment-entry-form");
  const firstPaymentField = paymentForm?.querySelector("label");
  if (paymentForm && firstPaymentField && !$("#payment-entry-journal")) {
    const journalLabel = document.createElement("label");
    journalLabel.textContent = "Journal";
    const journal = document.createElement("select");
    journal.id = "payment-entry-journal";
    journal.innerHTML = "<option>Bank</option>";
    journalLabel.append(journal);
    paymentForm.insertBefore(journalLabel, firstPaymentField);
  }
  const referenceLabel = $("#payment-entry-reference")?.closest("label");
  if (referenceLabel?.firstChild) referenceLabel.firstChild.textContent = "Memo";
  const cancelPayment = $("#payment-entry-cancel");
  const createPayment = $("#payment-entry-form button[type='submit']");
  if (cancelPayment) cancelPayment.textContent = "Discard";
  if (createPayment) createPayment.textContent = "Create payment";
  const close = () => { modal.classList.remove("open"); paymentRecordId = null; };
  const open = (id) => { const record = state.records.find((item) => item.id === id); if (!record) return; const totals = paymentTotals(record); paymentRecordId = id; $("#payment-entry-title").textContent = `Record payment · ${record.job.invoiceNumber || record.job.number}`; $("#payment-entry-copy").textContent = `${record.customerName || "Client"} · ${currency(totals.balance)} remaining.`; $("#payment-entry-date").value = new Date().toISOString().slice(0,10); $("#payment-entry-amount").value = totals.balance.toFixed(2); $("#payment-entry-method").value = "Bank transfer"; $("#payment-entry-reference").value = ""; $("#payment-entry-note").value = ""; modal.classList.add("open"); $("#payment-entry-amount").focus(); };
  window.trackerOpenPayment = open;
  $("#payments-fy").addEventListener("change", (event) => { state.paymentsFY = event.target.value; renderPayments(); });
  $("#reports-fy").addEventListener("change", (event) => { state.reportsFY = event.target.value; renderReportsWorkspace(); });
  $("#payments-open-body").addEventListener("click", (event) => { const button = event.target.closest("[data-record-payment]"); if (button) open(button.dataset.recordPayment); });
  $("#payment-entry-cancel").addEventListener("click", close);
  $("#payment-entry-form").addEventListener("submit", async (event) => { event.preventDefault(); if (!paymentRecordId) return; const id = paymentRecordId; const values = { date:$("#payment-entry-date").value, amount:$("#payment-entry-amount").value, method:$("#payment-entry-method").value, reference:$("#payment-entry-reference").value.trim(), note:$("#payment-entry-note").value.trim() }; await recordInvoicePayment(id, values); close(); });
});
document.addEventListener("DOMContentLoaded", () => { $("#invoice-search").addEventListener("input", (event) => { state.invoiceSearch = event.target.value; renderQuotes(); }); });
document.addEventListener("DOMContentLoaded", () => { $("#job-payment-amount").addEventListener("input", updatePaymentBalance); });
document.addEventListener("DOMContentLoaded", () => {
  $("#job-client").addEventListener("change", selectSavedClient);
  wireJobSuggestions("job-client", "client");
  wireJobSuggestions("job-address", "address");
  wireJobSuggestions("job-detail-search", "detail");
  wireJobSuggestions("job-phone", "phone");
  wireJobSuggestions("job-email", "email");
  wireJobSuggestions("job-email-cc", "email");
  wireJobSuggestions("job-email-bcc", "email");
});
document.addEventListener("DOMContentLoaded", () => { $("#search").addEventListener("input", (e) => { state.search = e.target.value; render(); }); $("#sort").addEventListener("change", (e) => { state.sort=e.target.value; render(); }); $("#jobs-body").addEventListener("click", (e) => { const row=e.target.closest("tr[data-id]"); if(row) openDrawer(state.records.find((record)=>record.id===row.dataset.id)); }); $("#invoices-body").addEventListener("click", (e) => { const control = e.target.closest("[data-payment-toggle]"); if (control) togglePayment(control.dataset.paymentToggle); }); $("#invoice-summary").addEventListener("click", (e) => { const control = e.target.closest("[data-invoice-filter]"); if (!control) return; state.invoiceFilter = state.invoiceFilter === control.dataset.invoiceFilter ? "all" : control.dataset.invoiceFilter; renderQuotes(); }); $("#invoice-filter-note").addEventListener("click", (e) => { if (e.target.closest("[data-invoice-filter='all']")) { state.invoiceFilter = "all"; state.invoiceFY = ""; state.invoiceQuarter = ""; renderQuotes(); } }); $("#invoice-fy").addEventListener("change", (e) => { state.invoiceFY = e.target.value; renderQuotes(); }); $("#invoice-quarter").addEventListener("change", (e) => { state.invoiceQuarter = e.target.value; renderQuotes(); }); $("#archive-body").addEventListener("click", (e) => { const deleteControl = e.target.closest("[data-delete-card]"); const restoreControl = e.target.closest("[data-restore-card]"); if (deleteControl) permanentlyDeleteArchivedJob(deleteControl.dataset.deleteCard); else if (restoreControl) restoreJob(restoreControl.dataset.restoreCard); }); $("#payment-date-cancel").addEventListener("click",closePaymentDateModal); $("#payment-date-skip").addEventListener("click",()=>{ const id = state.paymentRecordId; closePaymentDateModal(); if (id) setPayment(id,"paid",""); }); $("#payment-date-save").addEventListener("click",()=>{ const id = state.paymentRecordId; const date = $("#payment-date").value; closePaymentDateModal(); if (id) setPayment(id,"paid",date); }); $("#add-job").addEventListener("click",()=>openDrawer()); $("#close-drawer").addEventListener("click",closeDrawer); $("#cancel-edit").addEventListener("click",closeDrawer); $("#job-form").addEventListener("submit",saveJob); $("#job-quote").addEventListener("input", updateMarkupAmount); $("#job-markup").addEventListener("input", updateMarkupAmount); $("#job-markup-amount").addEventListener("input", updateMarkupPercentage); $("#refresh-button").addEventListener("click",loadRecords); $("#sidebar-toggle").addEventListener("click", () => { const open = document.body.classList.toggle("sidebar-open"); $("#sidebar-toggle").setAttribute("aria-expanded", String(open)); $("#sidebar-toggle").setAttribute("aria-label", open ? "Hide sidebar" : "Show sidebar"); $("#sidebar-toggle").textContent = open ? "‹" : "›"; }); document.querySelectorAll(".nav-link[data-view]").forEach((button)=>button.addEventListener("click",()=>{ setView(button.dataset.view); loadRecords(); })); document.addEventListener("visibilitychange", () => { if (!document.hidden) loadRecords(); }); setView(state.view); loadRecords(); window.setInterval(loadRecords, 30000); });
document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll("[data-layout]").forEach((button) => button.addEventListener("click", () => {
    state.layout = button.dataset.layout;
    document.querySelectorAll("[data-layout]").forEach((item) => item.classList.toggle("active", item === button));
    $("#table-layout").classList.toggle("active", state.layout === "table");
    $("#board-layout").classList.toggle("active", state.layout === "board");
  }));
  $("#job-board").addEventListener("dragstart", (event) => {
    state.dropTarget = null;
    const group = event.target.closest(".board-group-card[data-group-key]");
    if (group) {
      state.draggingGroupKey = group.dataset.groupKey;
      state.draggingGroupStage = group.dataset.groupStage;
      group.classList.add("dragging");
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("application/x-tracker-group", group.dataset.groupKey);
      return;
    }
    const card = event.target.closest("[data-job-id]");
    if (!card) return;
    state.draggingId = card.dataset.jobId;
    card.classList.add("dragging");
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", card.dataset.jobId);
  });
  $("#job-board").addEventListener("dragend", () => {
    state.draggingId = null;
    state.draggingGroupKey = null;
    state.draggingGroupStage = null;
    state.dropTarget = null;
    document.querySelectorAll(".dragging,.drag-over,.drop-before,.drop-after").forEach((element) => element.classList.remove("dragging", "drag-over", "drop-before", "drop-after"));
  });
  $("#job-board").addEventListener("dragover", (event) => {
    const zone = event.target.closest("[data-stage]");
    if (!zone) return;
    event.preventDefault();
    zone.classList.add("drag-over");
    document.querySelectorAll(".drop-before,.drop-after").forEach((element) => element.classList.remove("drop-before", "drop-after"));
    state.dropTarget = laneDropTarget(zone, event.clientY, state.draggingId, state.draggingGroupKey);
    const target = state.dropTarget.jobId
      ? zone.querySelector(`:scope > .board-card[data-job-id="${CSS.escape(state.dropTarget.jobId)}"]`)
      : state.dropTarget.groupKey
        ? zone.querySelector(`:scope > .board-group-card[data-group-key="${CSS.escape(state.dropTarget.groupKey)}"]`)
        : null;
    if (target) {
      target.classList.add(state.dropTarget.after ? "drop-after" : "drop-before");
    }
  });
  $("#job-board").addEventListener("dragleave", (event) => {
    const zone = event.target.closest("[data-stage]");
    if (zone && !zone.contains(event.relatedTarget)) zone.classList.remove("drag-over");
  });
  $("#job-board").addEventListener("drop", (event) => {
    const zone = event.target.closest("[data-stage]");
    if (!zone) return;
    event.preventDefault();
    zone.classList.remove("drag-over");
    const groupKey = event.dataTransfer.getData("application/x-tracker-group") || state.draggingGroupKey;
    const id = event.dataTransfer.getData("text/plain") || state.draggingId;
    const dropTarget = laneDropTarget(zone, event.clientY, id, groupKey);
    if (groupKey) {
      const sourceStage = state.draggingGroupStage || "invoiced";
      const movingIds = new Set(stageJobs(state.records, sourceStage).filter((record) => record.job.groupKey === groupKey).map((record) => record.id));
      const jobs = stageJobs(state.records, zone.dataset.stage).filter((record) => !movingIds.has(record.id));
      let index = jobs.length;
      if (dropTarget.jobId) {
        const targetIndex = jobs.findIndex((record) => record.id === dropTarget.jobId);
        index = targetIndex + (dropTarget.after ? 1 : 0);
      } else if (dropTarget.groupKey) {
        const targetGroup = stageJobs(state.records, zone.dataset.stage).filter((record) => record.job.groupKey === dropTarget.groupKey && !movingIds.has(record.id));
        const targetIndex = jobs.findIndex((record) => record.id === targetGroup[0]?.id);
        index = targetIndex + (dropTarget.after ? targetGroup.length : 0);
      }
      if (sourceStage === zone.dataset.stage && !dropTarget.jobId && !dropTarget.groupKey) return;
      placeGroup(groupKey, sourceStage, zone.dataset.stage, Math.max(0, index));
      return;
    }
    if (!id) return;
    const jobs = stageJobs(state.records, zone.dataset.stage, id);
    let index = jobs.length;
    if (dropTarget.jobId && dropTarget.jobId !== id) {
      const targetIndex = jobs.findIndex((record) => record.id === dropTarget.jobId);
      index = targetIndex + (dropTarget.after ? 1 : 0);
    } else if (dropTarget.groupKey) {
      const targetGroup = jobs.filter((record) => record.job.groupKey === dropTarget.groupKey);
      const targetIndex = jobs.findIndex((record) => record.id === targetGroup[0]?.id);
      index = targetIndex + (dropTarget.after ? targetGroup.length : 0);
    }
    placeJob(id, zone.dataset.stage, Math.max(0, index));
  });
  $("#job-board").addEventListener("contextmenu", (event) => {
    const group = event.target.closest(".board-group-card[data-group-key]");
    if (group) {
      event.preventDefault();
      openGroupMenu(event, group.dataset.groupKey, group.dataset.groupStage);
      return;
    }
    const card = event.target.closest(".board-card[data-job-id]");
    if (!card) return;
    event.preventDefault();
    openCardMenu(event, card.dataset.jobId);
  });
  $("#card-menu").addEventListener("click", (event) => {
    const id = state.menuJobId;
    const groupKey = state.menuGroupKey;
    const groupStage = state.menuGroupStage;
    const action = event.target.closest("[data-card-menu-action]");
    const stage = event.target.closest("[data-card-menu-stage]");
    if (action?.dataset.cardMenuAction === "toggle-group" && groupKey) {
      const scope = groupScope(groupStage, groupKey);
      state.expandedGroups.has(scope) ? state.expandedGroups.delete(scope) : state.expandedGroups.add(scope);
      render();
    }
    if (action?.dataset.cardMenuAction === "ungroup" && groupKey && groupStage) ungroupCards(groupKey, groupStage);
    if (id && action?.dataset.cardMenuAction === "edit") openDrawer(state.records.find((record) => record.id === id));
    if (id && action?.dataset.cardMenuAction === "copy") copyJob(id);
    if (id && action?.dataset.cardMenuAction === "archive") archiveJob(id);
    if (id && stage) placeJob(id, stage.dataset.cardMenuStage, stageJobs(state.records, stage.dataset.cardMenuStage, id).length);
    closeCardMenu();
  });
  document.addEventListener("pointerdown", (event) => { if (!event.target.closest("#card-menu")) closeCardMenu(); });
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeCardMenu(); });
  $("#job-board").addEventListener("click", (event) => { const add = event.target.closest("[data-new-job-stage]"); if (add) { openDrawer(null, add.dataset.newJobStage); return; } const card = event.target.closest(".board-card[data-job-id]"); if (card) openDrawer(state.records.find((record) => record.id === card.dataset.jobId)); });
});

document.addEventListener("click", (event) => {
  const panel = $("#job-quick-panel");
  if (!panel?.classList.contains("open")) return;
  if (event.target.closest("[data-close-quick]")) { closeQuickPanel(); return; }
  const tab = event.target.closest("[data-quick-tab]");
  if (tab) { const record = state.records.find((item) => item.id === panel.dataset.recordId); if (record) renderQuickPanel(record, tab.dataset.quickTab); return; }
  if (event.target.closest("[data-quick-edit]")) { const record = state.records.find((item) => item.id === panel.dataset.recordId); closeQuickPanel(); if (record) openDrawer(record); }
});
document.addEventListener("change", (event) => {
  const input = event.target.closest("[data-quick-check]"); const panel = $("#job-quick-panel");
  if (!input || !panel) return;
  const record = state.records.find((item) => item.id === panel.dataset.recordId); if (!record) return;
  const checklist = quickChecklist(record).map((item) => item.id === input.dataset.quickCheck ? { ...item, done:input.checked } : item);
  saveQuickJob(record, { ...record.job, checklist, activity:[...(record.job.activity || []), { at:new Date().toISOString(), type:"checklist", message:`${input.checked ? "Completed" : "Reopened"}: ${checklist.find((item) => item.id === input.dataset.quickCheck)?.label || "checklist item"}.` }] });
});
document.addEventListener("submit", (event) => {
  if (event.target.id !== "quick-comment-form") return;
  event.preventDefault(); const panel = $("#job-quick-panel"); const input = $("#quick-comment-input"); const record = state.records.find((item) => item.id === panel?.dataset.recordId); const text = input?.value.trim();
  if (!record || !text) return;
  const comment = { id:crypto.randomUUID(), author:"Eastern Home Service", text, at:new Date().toISOString() };
  saveQuickJob(record, { ...record.job, comments:[...(record.job.comments || []), comment], activity:[...(record.job.activity || []), { at:comment.at, type:"comment", message:"Added a job comment." }] });
});

document.addEventListener("DOMContentLoaded", () => {
  const modal = $("#invoice-import-modal");
  const fileInput = $("#invoice-import-file");
  const dropzone = $("#invoice-import-dropzone");
  const review = $("#invoice-import-review");
  const status = $("#invoice-import-status");
  const warning = $("#invoice-import-warning");
  const save = $("#invoice-import-save");
  const relatedJobsPanel = document.createElement("section");
  relatedJobsPanel.className = "invoice-import-matches";
  relatedJobsPanel.hidden = true;
  warning.insertAdjacentElement("afterend", relatedJobsPanel);
  let sourceDocument = null;
  let hasDuplicate = false;
  let extractionWarnings = [];
  let importedLineItems = [];

  const fields = ["client", "address", "number", "date", "due-date", "terms", "description", "quantity", "unit-price", "subtotal", "gst", "total", "referral-percent", "referral-amount", "note"];
  const field = (name) => $(`#import-${name}`);
  const setStatus = (message, type = "") => { status.textContent = message; status.className = `invoice-import-status ${type}`; };
  const renderRelatedJobs = (matches = []) => {
    relatedJobsPanel.hidden = !matches.length;
    relatedJobsPanel.innerHTML = matches.length ? `<h4>Possible matching Tracker jobs</h4><p>Check these before saving. This import will still create a new invoice record.</p>${matches.map((match) => `<div class="invoice-import-match"><strong>${escapeHtml(match.match)} · ${escapeHtml(match.jobNumber)}</strong><span>${escapeHtml(match.address)}</span><small>${escapeHtml(match.client)} · ${escapeHtml(match.status)} · ${currency(match.amount)}</small></div>`).join("")}` : "";
  };
  const populateClientOptions = (selected = "") => {
    const clients = [...new Set(state.records.map((record) => savedClientName(record.customerName)).filter((name) => name && name !== "-"))].sort((a, b) => a.localeCompare(b));
    const clientField = field("client");
    clientField.innerHTML = `<option value="">Select a saved client</option>${clients.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join("")}`;
    clientField.value = clients.includes(savedClientName(selected)) ? savedClientName(selected) : "";
  };
  const resetImport = () => {
    sourceDocument = null; hasDuplicate = false; extractionWarnings = []; importedLineItems = []; fileInput.value = ""; review.reset(); review.hidden = true; save.disabled = true; warning.textContent = ""; $("#invoice-import-file-name").textContent = ""; $("#import-line-items").hidden = true; $("#import-line-items-body").innerHTML = ""; renderRelatedJobs(); setStatus("");
  };
  const close = () => { modal.classList.remove("open"); resetImport(); };
  const open = () => { resetImport(); populateClientOptions(); modal.classList.add("open"); };
  const numeric = (name) => Math.max(0, Number(field(name).value) || 0);
  const updateReferralAmount = () => {
    const subtotal = numeric("subtotal");
    const percentage = numeric("referral-percent");
    const amount = percentage > 0 ? subtotal - subtotal / (1 + percentage / 100) : 0;
    field("referral-amount").value = amount.toFixed(2);
  };
  const updateReferralPercentage = () => {
    const subtotal = numeric("subtotal");
    const amount = numeric("referral-amount");
    const percentage = subtotal > amount && amount > 0 ? amount / (subtotal - amount) * 100 : 0;
    field("referral-percent").value = percentage.toFixed(1);
  };
  const refreshReviewWarning = () => {
    const subtotal = numeric("subtotal"); const gst = numeric("gst"); const total = numeric("total");
    const warnings = extractionWarnings.filter((item) => !(item === "Enter the client name before saving." && field("client").value.trim()));
    if (subtotal + gst && Math.abs(subtotal + gst - total) > 0.01) warnings.push("Subtotal + GST must equal the total before saving.");
    warning.innerHTML = warnings.map((item) => escapeHtml(item)).join("<br>");
    save.disabled = hasDuplicate || !sourceDocument;
  };
  const populate = (data, filename) => {
    const values = data.fields || {};
    populateClientOptions(values.client || "");
    field("address").value = values.address || "";
    field("number").value = values.invoiceNumber || "";
    field("date").value = values.invoiceDate || "";
    field("due-date").value = values.dueDate || "";
    field("terms").value = Number.isFinite(Number(values.termsDays)) ? values.termsDays : 30;
    field("description").value = values.description || "";
    field("quantity").value = values.quantity || 1;
    field("unit-price").value = Number(values.unitPrice || 0).toFixed(2);
    field("subtotal").value = Number(values.subtotal || 0).toFixed(2);
    field("gst").value = Number(values.gst || 0).toFixed(2);
    field("total").value = Number(values.total || 0).toFixed(2);
    field("referral-percent").value = Number(values.referralPercentage || 0).toFixed(1);
    updateReferralAmount();
    field("note").value = values.note || "";
    importedLineItems = Array.isArray(values.lineItems) ? values.lineItems : [];
    $("#import-line-items-body").innerHTML = importedLineItems.map((item) => `<tr><td>${escapeHtml(item.description || "—")}</td><td>${Number(item.quantity || 0).toFixed(2)}</td><td>${currency(item.unitPrice || 0)}</td><td>${currency(item.amount || 0)}</td></tr>`).join("");
    $("#import-line-items").hidden = !importedLineItems.length;
    renderRelatedJobs(Array.isArray(data.relatedJobs) ? data.relatedJobs : []);
    sourceDocument = data.sourceDocument;
    hasDuplicate = Boolean(data.duplicate);
    extractionWarnings = values.warnings || [];
    $("#invoice-import-file-name").textContent = `Original PDF stored: ${filename}`;
    review.hidden = false;
    refreshReviewWarning();
    setStatus(data.duplicate ? "Duplicate invoice number found. Review the number; saving is blocked." : "Invoice text extracted. Review the fields before saving.", data.duplicate ? "error" : "success");
  };
  const importFile = async (file) => {
    if (!file) return;
    if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) { setStatus("Please choose an Odoo PDF invoice.", "error"); return; }
    if (file.size > 6 * 1024 * 1024) { setStatus("This PDF is larger than 6 MB.", "error"); return; }
    resetImport();
    setStatus("Reading Odoo invoice…");
    try {
      const response = await fetch("./api/invoice-imports", { method:"POST", headers:{ "Content-Type":"application/pdf" }, body:file });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to read this invoice.");
      populate(data, file.name);
    } catch (error) { setStatus(error.message || "Unable to read this invoice.", "error"); }
  };
  $("#invoice-import-open").addEventListener("click", open);
  $("#invoice-import-close").addEventListener("click", close);
  $("#invoice-import-cancel").addEventListener("click", close);
  dropzone.addEventListener("click", () => fileInput.click());
  dropzone.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); fileInput.click(); } });
  fileInput.addEventListener("change", () => importFile(fileInput.files[0]));
  ["dragenter", "dragover"].forEach((eventName) => dropzone.addEventListener(eventName, (event) => { event.preventDefault(); dropzone.classList.add("dragging"); }));
  ["dragleave", "drop"].forEach((eventName) => dropzone.addEventListener(eventName, (event) => { event.preventDefault(); dropzone.classList.remove("dragging"); }));
  dropzone.addEventListener("drop", (event) => importFile(event.dataTransfer.files[0]));
  fields.forEach((name) => field(name).addEventListener("input", refreshReviewWarning));
  field("referral-percent").addEventListener("input", updateReferralAmount);
  field("referral-amount").addEventListener("input", updateReferralPercentage);
  field("subtotal").addEventListener("input", updateReferralAmount);
  review.addEventListener("submit", (event) => event.preventDefault());
  save.addEventListener("click", async () => {
    if (!review.reportValidity() || !sourceDocument || hasDuplicate) return;
    const subtotal = numeric("subtotal"); const gst = numeric("gst"); const total = numeric("total");
    if (Math.abs(subtotal + gst - total) > 0.01) { refreshReviewWarning(); return; }
    const payload = { sourceDocument, fields:{ invoiceNumber:field("number").value.trim(), client:field("client").value.trim(), address:field("address").value.trim(), invoiceDate:field("date").value, dueDate:field("due-date").value, termsDays:numeric("terms"), description:field("description").value.trim(), lineItems:importedLineItems, quantity:Number(field("quantity").value), unitPrice:numeric("unit-price"), subtotal, gst, total, referralPercentage:numeric("referral-percent"), referralAmount:numeric("referral-amount"), note:field("note").value.trim() } };
    save.disabled = true; setStatus("Creating tracker invoice…");
    try {
      const response = await fetch(`./api/invoice-imports/${encodeURIComponent(sourceDocument.importId)}/commit`, { method:"POST", headers:{ "Content-Type":"application/json" }, body:JSON.stringify(payload) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to create the tracker invoice.");
      setStatus("Tracker invoice created.", "success");
      await loadRecords(); setView("invoices"); window.setTimeout(close, 500);
    } catch (error) { setStatus(error.message || "Unable to create the tracker invoice.", "error"); save.disabled = false; }
  });
});
document.addEventListener("DOMContentLoaded", () => {
  $("#profit-fy").addEventListener("change", (event) => { state.profitFY = event.target.value; renderProfit(); });
  $("#accounting-fy").addEventListener("change", (event) => { state.accountingFY = event.target.value; renderAccounting(); });
  $("#add-expense").addEventListener("click", openExpenseModal);
  $("#accounting-add-expense").addEventListener("click", openExpenseModal);
  const bankModal = $("#bank-import-modal");
  const bankFile = $("#bank-import-file");
  const readBankFile = (file) => {
    if (!file) return;
    if (!/\.csv$/i.test(file.name) && file.type !== "text/csv") { $("#bank-import-status").textContent = "Choose a CSV file."; return; }
    const reader = new FileReader();
    reader.onerror = () => { $("#bank-import-status").textContent = "The CSV could not be read."; };
    reader.onload = () => {
      bankImportRows = parseBankCsv(reader.result).map((row) => ({ ...row, exists:bankImportExists(row.importKey) }));
      if (!bankImportRows.length) { $("#bank-import-status").textContent = "No usable date, amount and description rows were found."; return; }
      renderBankImportReview();
      $("#bank-import-status").textContent = "Review the transactions before importing.";
    };
    reader.readAsText(file);
  };
  $("#accounting-import-bank").addEventListener("click", () => { bankModal.classList.add("open"); $("#bank-import-status").textContent = "Choose a CSV exported from your bank."; });
  $("#bank-import-close").addEventListener("click", closeBankImport);
  $("#bank-import-cancel").addEventListener("click", closeBankImport);
  $("#bank-import-dropzone").addEventListener("click", () => bankFile.click());
  $("#bank-import-dropzone").addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); bankFile.click(); } });
  $("#bank-import-dropzone").addEventListener("dragover", (event) => event.preventDefault());
  $("#bank-import-dropzone").addEventListener("drop", (event) => { event.preventDefault(); readBankFile(event.dataTransfer.files[0]); });
  bankFile.addEventListener("change", () => readBankFile(bankFile.files[0]));
  $("#bank-self-transfer-ack").addEventListener("change", updateBankImportSave);
  $("#bank-import-rows").addEventListener("change", (event) => { if (event.target.matches("[data-bank-row]")) updateBankImportSave(); });
  $("#bank-import-save").addEventListener("click", saveBankImport);
  $("#expense-cancel").addEventListener("click", closeExpenseModal);
  $("#expense-form").addEventListener("submit", addExpense);
  $("#expense-body").addEventListener("click", (event) => { const button = event.target.closest("[data-delete-expense]"); if (button) deleteExpense(button.dataset.deleteExpense); });

  // A click on the payment badge still opens the job detail drawer. Invoice numbers
  // have their own workspace click handler further below.
  $("#invoices-body").addEventListener("click", (event) => {
    if (event.target.closest("[data-payment-toggle], [data-source-document], [data-view-invoice], [data-invoice-email], [data-invoice-reminder], [data-invoice-activity], [data-open-invoice], [data-invoice-menu]")) return;
    const row = event.target.closest("tr[data-id]");
    if (row) openDrawer(state.records.find((record) => record.id === row.dataset.id));
  });
});

document.addEventListener("DOMContentLoaded", () => {
  const modal = $("#invoice-email-modal");
  const form = $("#invoice-email-form");
  const status = $("#invoice-email-status");
  const send = $("#invoice-email-send");
  let activeRecord = null;
  let activeKind = "invoice";
  const setStatus = (text = "", type = "") => { status.textContent = text; status.className = `invoice-email-status ${type}`.trim(); };
  const close = () => { modal.classList.remove("open"); activeRecord = null; setStatus(); };
  const invoiceNumber = (record) => record?.job?.invoiceNumber || record?.job?.invoice?.number || "invoice";
  const savedEmailOptions = () => Object.keys(clientContacts()).flatMap((client) => clientEmails(client).map((email) => [client, email])).sort(([a],[b]) => a.localeCompare(b));
  const renderEmailSuggestions = (fieldId, search = "") => {
    const term = String(search || "").split(/[;,\n]/).at(-1).trim().toLowerCase();
    const options = savedEmailOptions().filter(([client, email]) => !term || `${client} ${email}`.toLowerCase().includes(term)).slice(0, 8);
    const suggestions = $(`#${fieldId}-suggestions`);
    suggestions.innerHTML = options.length ? options.map(([client, email]) => `<button class="invoice-email-suggestion" type="button" role="option" data-email-suggestion="${escapeHtml(email)}" data-recipient-field="${escapeHtml(fieldId)}"><span class="invoice-email-avatar">${escapeHtml(client.charAt(0).toUpperCase() || "C")}</span><span><strong>${escapeHtml(client)}</strong><small>${escapeHtml(email)}</small></span></button>`).join("") : `<div class="invoice-email-suggestion-empty">${term ? "No saved email matches this search. Enter a full email address and leave this field to save it for this client." : "No client emails saved yet. Enter a full email address and leave this field to save it for this client."}</div>`;
    suggestions.hidden = false;
    $(`#${fieldId}`).setAttribute("aria-expanded", String(options.length > 0));
  };
  const emailFromSearch = (value) => String(value || "").match(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/)?.[0] || "";
  const emailsFromValue = (value) => String(value || "").match(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g) || [];
  const readPhotos = () => {
    const files = [...$("#invoice-email-photos").files];
    if (files.length > 8 || files.reduce((sum, file) => sum + file.size, 0) > 3 * 1024 * 1024) throw new Error("Choose up to 8 JPG, PNG or WebP photos, 3 MB total.");
    if (files.some((file) => !["image/jpeg","image/png","image/webp"].includes(file.type))) throw new Error("Evidence photos must be JPG, PNG or WebP.");
    return Promise.all(files.map((file) => new Promise((resolve, reject) => { const reader = new FileReader(); reader.onerror = () => reject(new Error(`Unable to read ${file.name}.`)); reader.onload = () => resolve({ filename:file.name, content:String(reader.result).split(",")[1], type:file.type }); reader.readAsDataURL(file); })));
  };
  const paymentSummary = (record) => {
    const totals = paymentTotals(record);
    return { ...totals, isPartPaid:totals.paid > 0 && totals.paid < totals.total };
  };
  const open = (record, kind) => {
    if (!record) return;
    activeRecord = record;
    activeKind = kind === "reminder" ? "reminder" : "invoice";
    const number = invoiceNumber(record);
    const dueDate = invoiceDueDate(record);
    const address = String(record.job.invoice?.address || record.address || "").replace(/\s+/g, " ").trim();
    const addressSuffix = address ? ` — ${address}` : "";
    const payment = paymentSummary(record);
    const amount = currency(payment.balance);
    const prior = record.job.invoice?.email || {};
    $("#invoice-email-title").textContent = activeKind === "reminder" ? "Send payment reminder" : "Send invoice email";
    const pdfCopy = record.job.invoice?.sourceDocument?.path ? "The stored Odoo PDF will be attached." : "A PDF will be generated from this Tracker invoice and attached.";
    $("#invoice-email-copy").textContent = payment.isPartPaid ? `Invoice ${number}. ${currency(payment.paid)} received; ${amount} remains. ${pdfCopy}` : activeKind === "reminder" ? `Invoice ${number} is unpaid. ${pdfCopy}` : `Invoice ${number}. ${pdfCopy}`;
    $("#invoice-email-to").value = Array.isArray(prior.recipient) ? prior.recipient.join(", ") : (record.job.email || clientEmail(record.customerName) || record.email || "");
    const priorCc = Array.isArray(prior.cc) ? prior.cc : emailsFromValue(record.job.emailCc);
    $("#invoice-email-cc").value = [...new Set([...priorCc, INTERNAL_EMAIL_COPY])].join(", ");
    $("#invoice-email-bcc").value = Array.isArray(prior.bcc) ? prior.bcc.join(", ") : (record.job.emailBcc || "");
    $("#invoice-email-subject").value = activeKind === "reminder" ? `Reminder: invoice ${number}${addressSuffix} payment due` : `Invoice ${number}${addressSuffix} from Eastern Home Service`;
    $("#invoice-email-message").value = activeKind === "reminder"
      ? payment.isPartPaid
        ? `Hello,\n\nThank you for the ${currency(payment.paid)} payment received for invoice ${number}. The remaining balance is ${amount}${dueDate ? `, due ${displayDate(dueDate)}` : ""}. Please arrange payment of the remaining balance at your earliest convenience.\n\nThe invoice PDF is attached. If the balance has already been paid, please reply with the payment date or reference.\n\nKind regards,\nEastern Home Service`
        : `Hello,\n\nThis is a friendly reminder that invoice ${number} for ${amount} is due${dueDate ? ` (${displayDate(dueDate)})` : ""}. Please arrange payment at your earliest convenience.\n\nThe invoice PDF is attached. If payment has already been made, please reply with the payment date or reference.\n\nKind regards,\nEastern Home Service`
      : payment.isPartPaid
        ? `Hello,\n\nThank you for the ${currency(payment.paid)} payment received toward invoice ${number}. Please find the attached invoice showing the remaining balance of ${amount}${dueDate ? `, due ${displayDate(dueDate)}` : ""}.\n\nThank you for your business. Please contact us if you have any questions.\n\nKind regards,\nEastern Home Service`
        : `Hello,\n\nPlease find attached invoice ${number} for ${currency(payment.total)}${dueDate ? `, due ${displayDate(dueDate)}` : ""}.\n\nThank you for your business. Please contact us if you have any questions.\n\nKind regards,\nEastern Home Service`;
    $("#invoice-email-photos").value = "";
    $("#invoice-email-photo-summary").textContent = "The original Odoo invoice PDF is attached. You may also attach selected evidence photos.";
    setStatus();
    send.disabled = false;
    modal.classList.add("open");
    $("#invoice-email-to").focus();
  };
  // The invoice workspace uses the same established email composer.
  window.trackerOpenInvoiceEmail = open;
  $("#invoices-body").addEventListener("click", (event) => {
    const activity = event.target.closest("[data-invoice-activity]");
    if (activity) { openInvoiceActivity(state.records.find((record) => record.id === activity.dataset.invoiceActivity)); return; }
    const reminder = event.target.closest("[data-invoice-reminder]");
    const invoice = event.target.closest("[data-invoice-email]");
    const id = reminder?.dataset.invoiceReminder || invoice?.dataset.invoiceEmail;
    if (!id) return;
    event.preventDefault();
    event.stopPropagation();
    open(state.records.find((record) => record.id === id), reminder ? "reminder" : "invoice");
  });
  $("#job-send-invoice-email").addEventListener("click", () => {
    const record = state.selected;
    if (!record?.job?.invoiceNumber || invoiceTotal(record) <= 0) {
      window.alert("Save the job with its invoice number and amount first, then you can send the invoice email.");
      return;
    }
    open(record, "invoice");
  });
  $("#invoice-email-close").addEventListener("click", close);
  $("#invoice-email-cancel").addEventListener("click", close);
  ["invoice-email-to", "invoice-email-cc", "invoice-email-bcc"].forEach((fieldId) => {
    const field = $(`#${fieldId}`);
    field.addEventListener("focus", (event) => renderEmailSuggestions(fieldId, event.target.value));
    field.addEventListener("input", (event) => renderEmailSuggestions(fieldId, event.target.value));
    field.addEventListener("keydown", (event) => { if (event.key === "Escape") { $(`#${fieldId}-suggestions`).hidden = true; event.target.setAttribute("aria-expanded", "false"); } });
    field.addEventListener("change", (event) => { if (activeRecord) void saveClientEmails(activeRecord.customerName, emailsFromValue(event.target.value).filter((email) => email.toLowerCase() !== INTERNAL_EMAIL_COPY)); });
    field.addEventListener("blur", () => window.setTimeout(() => { $(`#${fieldId}-suggestions`).hidden = true; field.setAttribute("aria-expanded", "false"); }, 150));
    $(`#${fieldId}-suggestions`).addEventListener("click", (event) => { const option = event.target.closest("[data-email-suggestion]"); if (!option) return; const email = option.dataset.emailSuggestion; if (fieldId === "invoice-email-to") field.value = email; else { const values = emailsFromValue(field.value); if (!values.some((value) => value.toLowerCase() === email.toLowerCase())) values.push(email); field.value = values.join(", "); } $(`#${fieldId}-suggestions`).hidden = true; field.setAttribute("aria-expanded", "false"); field.focus(); });
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!activeRecord || !form.reportValidity()) return;
    send.disabled = true;
    setStatus("Sending invoice email…");
    try {
      const photos = readPhotos();
      const response = await fetch("./api/send-invoice-email", {
        method:"POST",
        headers:{ "Content-Type":"application/json" },
        body:JSON.stringify({
          recordId:activeRecord.id,
          kind:activeKind,
          to:$("#invoice-email-to").value.trim(),
          cc:$("#invoice-email-cc").value.trim(),
          bcc:$("#invoice-email-bcc").value.trim(),
          subject:$("#invoice-email-subject").value.trim(),
          message:$("#invoice-email-message").value.trim(), photos:await photos
        })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Unable to send the invoice email.");
      const email = data.record?.email || {};
      state.records = state.records.map((record) => record.id === activeRecord.id
        ? normalise({ ...record, job:{ ...record.job, invoice:{ ...record.job.invoice, email, activity:data.record?.activity || record.job.invoice?.activity || [] } } })
        : record);
      activeRecord = state.records.find((record) => record.id === activeRecord.id) || activeRecord;
      renderQuotes();
      const sentRecipients = ["#invoice-email-to", "#invoice-email-cc", "#invoice-email-bcc"].flatMap((selector) => emailsFromValue($(selector).value)).filter((email) => email.toLowerCase() !== INTERNAL_EMAIL_COPY);
      if (sentRecipients.length) void saveClientEmails(activeRecord.customerName, sentRecipients).catch((saveError) => console.warn("Invoice email was sent but the saved client email could not be updated.", saveError));
      setStatus("Email sent, recorded in the tracker, and saved for this client.", "success");
      window.setTimeout(close, 900);
    } catch (error) {
      setStatus(error.message || "Unable to send the invoice email.", "error");
      send.disabled = false;
    }
  });
});

function openInvoiceActivity(record) {
  if (!record) return;
  const entries = invoiceActivityEntries(record)
    .sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0));
  $("#invoice-activity-copy").textContent = `${record.job.invoiceNumber || "Invoice"} · ${record.address || "Address not recorded"}`;
  $("#invoice-activity-list").innerHTML = entries.map((entry) => `<li><time>${escapeHtml(new Date(entry.at).toLocaleString("en-AU", { dateStyle:"medium", timeStyle:"short" }))}</time>${escapeHtml(entry.message)}</li>`).join("");
  $("#invoice-activity-empty").hidden = entries.length > 0;
  $("#invoice-activity-modal").classList.add("open");
}
function closeInvoiceActivity() { $("#invoice-activity-modal").classList.remove("open"); }
$("#invoice-activity-close").addEventListener("click", closeInvoiceActivity);
$("#invoice-activity-done").addEventListener("click", closeInvoiceActivity);

document.addEventListener("DOMContentLoaded", () => {
  const savedEmailForm = $("#saved-email-form");
  const savedEmailStatus = $("#saved-email-status");
  savedEmailForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!savedEmailForm.reportValidity()) return;
    savedEmailStatus.textContent = "Saving email…";
    savedEmailStatus.className = "saved-email-status";
    const client = $("#saved-email-client").value; const email = $("#saved-email-address").value;
    const saved = await saveClientEmail(client, email);
    if (saved) await saveClientEmailRole(client, email, $("#saved-email-role")?.value);
    if (!saved) { savedEmailStatus.textContent = "Email was not saved. Please check the details and try again."; savedEmailStatus.className = "saved-email-status error"; return; }
    savedEmailForm.reset();
    savedEmailStatus.textContent = "Saved email contact.";
    savedEmailStatus.className = "saved-email-status success";
  });
  $("#saved-email-list").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-delete-client-email]");
    if (!button) return;
    const client = button.dataset.deleteClientEmail;
    const email = button.dataset.deleteEmail;
    if (!window.confirm(`Delete ${email} for ${client}?`)) return;
    savedEmailStatus.textContent = "Deleting email…";
    savedEmailStatus.className = "saved-email-status";
    const deleted = await deleteClientEmail(client, email);
    savedEmailStatus.textContent = deleted ? "Deleted email contact." : "Email could not be deleted. Please try again.";
    savedEmailStatus.className = `saved-email-status ${deleted ? "success" : "error"}`;
  });
  $("#client-search").addEventListener("input", renderClients);
  $("#client-filter").addEventListener("change", renderClients);
  $("#client-list").addEventListener("click", async (event) => {
    const select = event.target.closest("[data-client-select]");
    if (select) { selectedClient = select.dataset.clientSelect; renderClients(); return; }
    const history = event.target.closest("[data-client-history]");
    if (history) { if (history.dataset.clientHistory === "jobs") { state.search = selectedClient; $("#search").value = selectedClient; state.jobStatusFilter = ""; $("#job-status-filter").value = ""; setView("jobs"); renderActiveView(); } else { state.invoiceSearch = selectedClient; $("#invoice-search").value = selectedClient; state.invoiceFilter = "all"; state.invoiceFY = ""; state.invoiceQuarter = ""; $("#invoice-age").value = ""; setView("invoices"); } return; }
    const card = event.target.closest("[data-client-card]");
    if (!card) return;
    const rename = event.target.closest("[data-rename-client]");
    if (rename) { await renameClient(rename.dataset.renameClient, card.querySelector("[data-client-name]")?.value); return; }
    const update = event.target.closest("[data-update-client-email]");
    if (update) {
      const row = update.closest(".client-email-row");
      const original = row?.querySelector("[data-email-original]")?.dataset.emailOriginal;
      const email = row?.querySelector("[data-saved-client-email]")?.value;
      const saved = await updateClientEmail(update.dataset.updateClientEmail, original, email);
      if (saved) await saveClientEmailRole(update.dataset.updateClientEmail, email, row?.querySelector("[data-client-email-role]")?.value);
      return;
    }
    const remove = event.target.closest("[data-remove-client-email]");
    if (remove) { await deleteClientEmail(remove.dataset.removeClientEmail, remove.dataset.emailOriginal); return; }
    const add = event.target.closest("[data-add-client-email]");
    if (add) { const email = card.querySelector("[data-new-client-email]")?.value; const saved = await saveClientEmail(add.dataset.addClientEmail, email); if (saved) await saveClientEmailRole(add.dataset.addClientEmail, email, card.querySelector("[data-new-client-email-role]")?.value); }
  });
  const invoiceModal = $("#invoice-builder-modal");
  const previewModal = document.createElement("div");
  previewModal.className = "invoice-builder-modal";
  previewModal.id = "invoice-preview-modal";
  previewModal.setAttribute("role", "dialog");
  previewModal.setAttribute("aria-modal", "true");
  previewModal.setAttribute("aria-labelledby", "invoice-preview-title");
  previewModal.innerHTML = `<div class="invoice-builder-dialog invoice-preview-dialog"><div class="invoice-builder-head"><div><h2 id="invoice-preview-title">Invoice preview</h2><p>Review the A4 invoice before printing or saving.</p></div><button class="icon-button" type="button" id="invoice-preview-close" aria-label="Close invoice preview">×</button></div><div class="invoice-preview-body" id="invoice-preview-paper-slot"></div><div class="invoice-builder-actions"><button class="quiet-button" type="button" id="invoice-preview-done">Back to editing</button><button class="primary-button" type="button" id="invoice-preview-print">Print / Save PDF</button></div></div>`;
  document.body.append(previewModal);
  $("#invoice-preview-paper-slot").append($("#invoice-paper"));
  const previewButton = document.createElement("button");
  previewButton.className = "quiet-button";
  previewButton.type = "button";
  previewButton.id = "invoice-preview-open";
  previewButton.textContent = "Preview invoice";
  $("#invoice-print").before(previewButton);
  const invoiceFields = ["#invoice-client", "#invoice-address", "#invoice-number", "#invoice-date", "#invoice-due-date", "#invoice-terms", "#invoice-description", "#invoice-quantity", "#invoice-unit-price", "#invoice-deposit", "#invoice-note"];
  const dateForInvoice = (value) => value ? new Date(`${value}T00:00:00`).toLocaleDateString("en-AU") : "—";
  const dueDateFor = (date, days) => { if (!date) return ""; const value = new Date(`${date}T00:00:00`); value.setDate(value.getDate() + Math.max(0, Number(days) || 0)); return value.toISOString().slice(0,10); };
  let draftInvoiceLines = [];
  const legacyDescription = $("#invoice-description").closest("label");
  const legacyPricing = $("#invoice-quantity").closest(".two-col");
  legacyDescription.hidden = true;
  legacyPricing.hidden = true;
  $("#invoice-client").setAttribute("list", "invoice-client-options");
  $("#invoice-client").setAttribute("placeholder", "Search or enter client name");
  $("#invoice-client").previousSibling.textContent = "Customer";
  const clientOptions = document.createElement("datalist");
  clientOptions.id = "invoice-client-options";
  $("#invoice-client").after(clientOptions);
  const lineEditor = document.createElement("section");
  lineEditor.className = "invoice-editor-lines";
  lineEditor.innerHTML = `<div class="invoice-editor-lines-head"><strong>Invoice lines</strong><button class="quiet-button" type="button" id="invoice-add-line">+ Add a line</button></div><div class="invoice-editor-line-table"><table><thead><tr><th>Description</th><th>Qty</th><th>Unit price</th><th>GST</th><th>Amount</th><th></th></tr></thead><tbody id="invoice-editor-lines-body"></tbody></table></div>`;
  legacyDescription.before(lineEditor);
  const defaultInvoiceLine = (line = {}) => ({ description:String(line.description || ""), detailRich:EHRich.clean(line.detailRich), quantity:Math.max(0, Number(line.quantity) || 0), unitPrice:Math.max(0, Number(line.unitPrice) || 0) });
  const invoiceLineAmount = (line) => line.quantity * line.unitPrice;
  const isInvoiceLineReady = (line) => Boolean(String(line.description || "").trim());
  const invoiceLineHasPrice = (line) => Number(line.quantity) > 0 && Number(line.unitPrice) > 0;
  const readInvoiceLines = () => [...document.querySelectorAll("#invoice-editor-lines-body tr")].map((row,index) => { const description=row.querySelector("[data-line-description]").value; return defaultInvoiceLine({ description, detailRich:draftInvoiceLines[index]?.description === description ? draftInvoiceLines[index].detailRich : [], quantity:row.querySelector("[data-line-quantity]").value, unitPrice:row.querySelector("[data-line-price]").value }); });
  const renderInvoiceLineEditor = () => {
    $("#invoice-editor-lines-body").innerHTML = draftInvoiceLines.map((line, index) => `<tr data-invoice-line="${index}"><td><textarea data-line-description rows="2" aria-label="Line ${index + 1} description">${escapeHtml(line.description)}</textarea></td><td><input data-line-quantity type="number" min="0" step="0.01" value="${line.quantity || ""}" aria-label="Line ${index + 1} quantity"></td><td><input data-line-price type="number" min="0" step="0.01" value="${line.unitPrice || ""}" aria-label="Line ${index + 1} unit price"></td><td>${invoiceLineHasPrice(line) ? "10% GST" : ""}</td><td>${invoiceLineHasPrice(line) ? currency(invoiceLineAmount(line)) : ""}</td><td><button class="icon-button" type="button" data-remove-invoice-line="${index}" aria-label="Remove line ${index + 1}">×</button></td></tr>`).join("");
  };
  const syncLegacyInvoiceFields = (lines) => { const subtotal = lines.reduce((sum, line) => sum + invoiceLineAmount(line), 0); $("#invoice-description").value = lines.map((line) => line.description).filter(Boolean).join("\n"); $("#invoice-quantity").value = "1"; $("#invoice-unit-price").value = subtotal.toFixed(2); return subtotal; };
  $("#invoice-add-line").addEventListener("click", () => { draftInvoiceLines.push(defaultInvoiceLine()); renderInvoiceLineEditor(); renderInvoicePreview(); });
  $("#invoice-editor-lines-body").addEventListener("input", (event) => { draftInvoiceLines = readInvoiceLines(); const row = event.target.closest("tr"); const index = Number(row?.dataset.invoiceLine); const line = draftInvoiceLines[index] || defaultInvoiceLine(); if (row && Number.isInteger(index)) { row.children[3].textContent = invoiceLineHasPrice(line) ? "10% GST" : ""; row.children[4].textContent = invoiceLineHasPrice(line) ? currency(invoiceLineAmount(line)) : ""; } renderInvoicePreview(); });
  $("#invoice-editor-lines-body").addEventListener("click", (event) => {
    const button = event.target.closest("[data-remove-invoice-line]");
    if (!button || draftInvoiceLines.length <= 1) return;
    draftInvoiceLines.splice(Number(button.dataset.removeInvoiceLine), 1);
    renderInvoiceLineEditor();
    renderInvoicePreview();
  });
  const splitInvoiceDescription = (text, maxLength = 260) => {
    const chunks = [];
    String(text || "—").split(/\r?\n+/).forEach((paragraph) => {
      const words = paragraph.trim().split(/\s+/).filter(Boolean);
      let chunk = "";
      words.forEach((word) => {
        const next = chunk ? `${chunk} ${word}` : word;
        if (chunk && next.length > maxLength) { chunks.push(chunk); chunk = word; } else chunk = next;
      });
      if (chunk) chunks.push(chunk);
    });
    return chunks.length ? chunks : ["—"];
  };
  function renderPrintInvoicePages(descriptionChunks, quantity, unitPrice, subtotal, gst, total) {
    const measureDescriptionHeight = (text) => {
      const probe = document.createElement("div");
      probe.style.cssText = "position:fixed;left:-10000px;top:0;width:95.7mm;font:12px Arial,sans-serif;font-weight:400;line-height:1.4;visibility:hidden;pointer-events:none;";
      probe.textContent = text;
      document.body.appendChild(probe);
      const height = Math.ceil(probe.getBoundingClientRect().height) + 14;
      probe.remove();
      return Math.max(20, height);
    };
    // These are measured pixel heights for the printed description column,
    // not character counts. This keeps paragraphs inside their printed page.
    // Match the real usable height of the fixed A4 grids. The overflow pass
    // below remains the final safeguard for unusual fonts or long words.
    const firstPageCapacity = 570;
    const finalPageCapacity = 120;
    const middlePageCapacity = 770;
    const pages = [];
    const remaining = descriptionChunks.map((text) => ({ text, height:measureDescriptionHeight(text) }));
    const remainingHeight = () => remaining.reduce((sum, chunk) => sum + chunk.height, 0);
    const takeForPage = (capacity) => {
      const chunks = [];
      let used = 0;
      while (remaining.length && (!chunks.length || used + remaining[0].height <= capacity)) {
        const chunk = remaining.shift();
        chunks.push(chunk);
        used += chunk.height;
      }
      return chunks.map((chunk) => chunk.text);
    };
    if (remainingHeight() <= 300) pages.push({ chunks:takeForPage(firstPageCapacity), final:true });
    else {
      pages.push({ chunks:takeForPage(firstPageCapacity), final:false });
      while (remainingHeight() > finalPageCapacity) {
        const capacity = Math.min(middlePageCapacity, Math.max(1, remainingHeight() - finalPageCapacity));
        pages.push({ chunks:takeForPage(capacity), final:false });
      }
      pages.push({ chunks:takeForPage(finalPageCapacity), final:true });
    }
    const client = escapeHtml($("#invoice-client").value || "Client");
    const address = escapeHtml($("#invoice-address").value || "Billing address");
    const number = escapeHtml($("#invoice-number").value || "Draft");
    const date = escapeHtml(dateForInvoice($("#invoice-date").value));
    const dueDate = escapeHtml(dateForInvoice($("#invoice-due-date").value));
    const terms = escapeHtml(`${$("#invoice-terms").value || 0} Days`);
    const note = escapeHtml($("#invoice-note").value || "");
    const renderPages = () => {
      $("#invoice-print-pages").innerHTML = pages.map((page, pageIndex) => {
      const isFirstPage = pageIndex === 0;
      const description = page.chunks.map(escapeHtml).join("<br><br>");
      const columns = `<colgroup><col style="width:55%"><col style="width:13%"><col style="width:11%"><col style="width:10%"><col style="width:11%"></colgroup>`;
      const rows = `<tr class="invoice-print-content-row"><td>${description}</td><td>${isFirstPage ? quantity.toFixed(quantity % 1 ? 2 : 0) : ""}</td><td>${isFirstPage ? currency(unitPrice) : ""}</td><td>${isFirstPage ? "10% GST" : ""}</td><td>${isFirstPage ? currency(subtotal) : ""}</td></tr>`;
      const ending = page.final ? `<div class="invoice-payment-terms">Payment terms: ${terms}</div><div class="invoice-totals"><div><span>Untaxed Amount</span><strong>${currency(subtotal)}</strong></div><div><span>GST 10%</span><strong>${currency(gst)}</strong></div><div class="grand"><span>Total</span><strong>${currency(total)}</strong></div></div><footer class="invoice-footer"><p><strong>Payment Communication: ${number}</strong></p><p><strong>Note:</strong><br>${note}</p><p><strong>Bank Detail</strong><br>SWIFT: CTBAAU2S<br>Bank Name: Commonwealth Bank<br>Account Name: Eastern Group VIC<br>BSB: 063 109<br>Account Number: 13349243 (AUD ONLY)<br>Bank Address: 28 Main Street, Box Hill, VIC 3128<br>"Please mark \"AUD only\" on bank instruction."</p></footer>` : "";
      const pageHeader = isFirstPage ? `<header class="invoice-paper-header"><div class="invoice-company">Melbourne VIC Australia<br><strong>ABN: 67651973711</strong></div><div class="invoice-brand"><img src="./assets/eastern-home-service-logo-clean.png" alt="Eastern Home Services"></div></header><h2 class="invoice-title">Tax Invoice ${number}</h2><div class="invoice-customer"><strong>${client}</strong><br>${address}</div><div class="invoice-meta"><div><span>Invoice Date</span><strong>${date}</strong></div><div><span>Due Date</span><strong>${dueDate}</strong></div></div>` : `<header class="invoice-paper-header"><div class="invoice-company">Melbourne VIC Australia<br><strong>ABN: 67651973711</strong></div><div class="invoice-brand"><img src="./assets/eastern-home-service-logo-clean.png" alt="Eastern Home Services"></div></header>`;
      const table = isFirstPage ? `<table class="invoice-lines invoice-print-grid">${columns}<thead><tr><th>Description</th><th>Quantity</th><th>Unit Price</th><th>Taxes</th><th>Amount</th></tr></thead><tbody>${rows}</tbody></table>` : `<table class="invoice-lines invoice-print-grid invoice-continuation-lines">${columns}<tbody>${rows}</tbody></table>`;
      return `<article class="invoice-paper invoice-print-page${isFirstPage ? "" : " invoice-print-continuation"}${page.final ? " invoice-print-final" : ""}">${pageHeader}${table}${ending}<div class="invoice-page-footer"><strong>Your Home Maintenance and Service Solution</strong><br><small>Page ${pageIndex + 1} / ${pages.length}</small></div></article>`;
      }).join("");
    };
    for (let attempt = 0; attempt < descriptionChunks.length * 3; attempt += 1) {
      renderPages();
      const printPages = [...document.querySelectorAll("#invoice-print-pages .invoice-print-page")];
      const overflowIndex = printPages.findIndex((element, index) => pages[index].chunks.length && element.scrollHeight > element.clientHeight + 1);
      if (overflowIndex === -1) break;
      const overflowingPage = pages[overflowIndex];
      if (overflowingPage.final) {
        // Keep the description visible even when the payment summary needs its
        // own page. A final page must never silently lose its last detail.
        if (overflowingPage.chunks.length === 1) {
          overflowingPage.final = false;
          pages.push({ chunks:[], final:true });
          continue;
        }
        const movedChunk = overflowingPage.chunks.shift();
        if (!movedChunk) break;
        pages.splice(overflowIndex, 0, { chunks:[movedChunk], final:false });
      } else {
        const movedChunk = overflowingPage.chunks.pop();
        if (!movedChunk) break;
        if (pages[overflowIndex + 1]) pages[overflowIndex + 1].chunks.unshift(movedChunk);
        else { overflowingPage.final = true; pages.push({ chunks:[movedChunk], final:true }); }
      }
    }
    // Do not repack content from later pages into earlier pages here. That
    // optimisation made the page count unpredictable and could make a final
    // page appear to lose its detail. Pages are now filled in reading order
    // and only split when a real rendered A4 page overflows.
    renderPages();
  }
  const closeInvoicePreview = () => previewModal.classList.remove("open");
  const closeInvoiceBuilder = () => { closeInvoicePreview(); invoiceModal.classList.remove("open"); };
  const invoiceDescriptionMarkup = (description, blocks) => { const safe=EHRich.clean(blocks); return safe.length && EHRich.text(safe) === description ? EHRich.html(safe) : escapeHtml(description || "—").replace(/\r?\n/g, "<br>"); };
  function renderProfessionalPrintInvoice(lines, subtotal, gst, total, deposit, balance) {
    const client = escapeHtml($("#invoice-client").value || "Client");
    const address = escapeHtml($("#invoice-address").value || "Billing address");
    const number = escapeHtml($("#invoice-number").value || "Draft");
    const date = escapeHtml(dateForInvoice($("#invoice-date").value));
    const dueDate = escapeHtml(dateForInvoice($("#invoice-due-date").value));
    const terms = escapeHtml(`${$("#invoice-terms").value || 0} Days`);
    const note = escapeHtml($("#invoice-note").value || "");
    const rows = lines.filter(isInvoiceLineReady).map((line) => `<tr><td>${invoiceDescriptionMarkup(line.description,line.detailRich)}</td><td>${invoiceLineHasPrice(line) ? line.quantity.toFixed(line.quantity % 1 ? 2 : 0) : ""}</td><td>${invoiceLineHasPrice(line) ? currency(line.unitPrice) : ""}</td><td>${invoiceLineHasPrice(line) ? "10% GST" : ""}</td><td>${invoiceLineHasPrice(line) ? currency(invoiceLineAmount(line)) : ""}</td></tr>`).join("");
    $("#invoice-print-pages").innerHTML = `<article class="invoice-paper invoice-print-page invoice-print-final"><header class="invoice-paper-header"><div class="invoice-company">Melbourne VIC Australia<br><strong>ABN: 67651973711</strong></div><div class="invoice-brand"><img src="./assets/eastern-home-service-logo-clean.png" alt="Eastern Home Services"></div></header><h2 class="invoice-title">Tax Invoice ${number}</h2><div class="invoice-customer"><strong>${client}</strong><br>${address}</div><div class="invoice-meta"><div><span>Invoice Date</span><strong>${date}</strong></div><div><span>Due Date</span><strong>${dueDate}</strong></div></div><table class="invoice-lines invoice-print-grid"><thead><tr><th>Description</th><th>Quantity</th><th>Unit Price</th><th>Taxes</th><th>Amount</th></tr></thead><tbody>${rows}</tbody></table><div class="invoice-payment-terms">Payment terms: ${terms}</div><div class="invoice-totals"><div><span>Untaxed Amount</span><strong>${currency(subtotal)}</strong></div><div><span>GST 10%</span><strong>${currency(gst)}</strong></div><div><span>Total</span><strong>${currency(total)}</strong></div><div><span>Deposit received</span><strong>${currency(deposit)}</strong></div><div class="grand"><span>Balance due</span><strong>${currency(balance)}</strong></div></div><footer class="invoice-footer"><p><strong>Payment Communication: ${number}</strong></p><p><strong>Note:</strong><br>${note}</p><p><strong>Bank Detail</strong><br>SWIFT: CTBAAU2S<br>Bank Name: Commonwealth Bank<br>Account Name: Eastern Group VIC<br>BSB: 063 109<br>Account Number: 13349243 (AUD ONLY)<br>Bank Address: 28 Main Street, Box Hill, VIC 3128<br>"Please mark \"AUD only\" on bank instruction."</p></footer><div class="invoice-page-footer"><strong>Your Home Maintenance and Service Solution</strong><br><small>Page 1 / 1</small></div></article>`;
  }
  function renderInvoicePreview() {
    const lines = readInvoiceLines().filter(isInvoiceLineReady);
    const subtotal = syncLegacyInvoiceFields(lines);
    const gst = subtotal * .1;
    const total = subtotal + gst;
    const deposit = Math.min(total, Math.max(0, Number($("#invoice-deposit").value) || 0));
    const balance = Math.max(0, total - deposit);
    $("#invoice-preview-number").textContent = $("#invoice-number").value || "Draft";
    $("#invoice-preview-client").textContent = $("#invoice-client").value || "Client";
    $("#invoice-preview-address").textContent = $("#invoice-address").value || "Billing address";
    $("#invoice-preview-date").textContent = dateForInvoice($("#invoice-date").value);
    $("#invoice-preview-due-date").textContent = dateForInvoice($("#invoice-due-date").value);
    $("#invoice-preview-terms-copy").textContent = `${$("#invoice-terms").value || 0} Days`;
    const descriptionChunks = lines.map((line) => `${line.description || "—"} — Qty ${line.quantity || 0} × ${currency(line.unitPrice)} = ${currency(invoiceLineAmount(line))}`);
    $("#invoice-lines-body").innerHTML = lines.map((line) => `<tr><td>${invoiceDescriptionMarkup(line.description,line.detailRich)}</td><td>${invoiceLineHasPrice(line) ? line.quantity.toFixed(line.quantity % 1 ? 2 : 0) : ""}</td><td>${invoiceLineHasPrice(line) ? currency(line.unitPrice) : ""}</td><td>${invoiceLineHasPrice(line) ? "10% GST" : ""}</td><td>${invoiceLineHasPrice(line) ? currency(invoiceLineAmount(line)) : ""}</td></tr>`).join("") || `<tr><td>—</td><td></td><td></td><td></td><td></td></tr>`;
    $("#invoice-preview-subtotal").textContent = currency(subtotal);
    $("#invoice-preview-gst").textContent = currency(gst);
    $("#invoice-preview-total").textContent = currency(total);
    $("#invoice-preview-deposit").textContent = currency(deposit);
    $("#invoice-preview-balance").textContent = currency(balance);
    $("#invoice-preview-reference").textContent = $("#invoice-number").value || "—";
    $("#invoice-preview-note").textContent = $("#invoice-note").value || "";
    renderProfessionalPrintInvoice(lines, subtotal, gst, total, deposit, balance);
  }
  const nextInvoiceNumber = () => {
    const existingNumbers = state.records.flatMap((record) => [record.job?.invoiceNumber, record.job?.invoice?.number]);
    const highest = existingNumbers.reduce((currentHighest, value) => {
      const match = String(value || "").match(/(\d+)(?!.*\d)/);
      return match ? Math.max(currentHighest, Number(match[1])) : currentHighest;
    }, 999);
    return String(highest + 1);
  };
  const invoiceNumberIsUsed = (number, recordId) => {
    const key = String(number || "").replace(/[^a-z0-9]/gi, "").toLowerCase();
    return key && state.records.some((record) => record.id !== recordId && [record.job?.invoiceNumber, record.job?.invoice?.number].some((value) => String(value || "").replace(/[^a-z0-9]/gi, "").toLowerCase() === key));
  };
  function openInvoiceBuilder() {
    if (!state.selected) { window.alert("Save the job first, then create its invoice."); return; }
    const job = state.selected.job || {};
    const invoice = job.invoice || {};
    const isExistingInvoice = Boolean(invoice.number);
    const today = new Date().toISOString().slice(0,10);
    const date = isExistingInvoice ? (invoice.date || job.invoiceDate || today) : today;
    const terms = Number(invoice.termsDays) >= 0 ? invoice.termsDays : 30;
    $("#invoice-client").value = invoiceClientName(state.selected);
    $("#invoice-address").value = invoice.address || state.selected.address || "";
    $("#invoice-number").value = invoice.number || job.invoiceNumber || nextInvoiceNumber();
    $("#invoice-date").value = date;
    $("#invoice-terms").value = terms;
    $("#invoice-due-date").value = isExistingInvoice && invoice.dueDate ? invoice.dueDate : dueDateFor(date, terms);
    // Carry the deposit already entered in Job details into a new invoice.
    // Once an invoice has its own saved value, keep using that value on edits.
    const savedDeposit = Math.max(0, Number(invoice.depositAmount) || Number(job.paymentAmount) || 0);
    $("#invoice-deposit").value = savedDeposit.toFixed(2);
    draftInvoiceLines = Array.isArray(invoice.lineItems) && invoice.lineItems.length ? invoice.lineItems.map(defaultInvoiceLine) : [defaultInvoiceLine({ description:invoice.description || job.detail || "", quantity:invoice.quantity || 1, unitPrice:Number.isFinite(Number(invoice.unitPrice)) ? invoice.unitPrice : (Number(job.quote || 0) / 1.1) })];
    clientOptions.innerHTML = [...new Set(state.records.map((record) => savedClientName(record.customerName)).filter(Boolean))].sort((a, b) => a.localeCompare(b)).map((name) => `<option value="${escapeHtml(name)}"></option>`).join("");
    renderInvoiceLineEditor();
    const legacyDefaultNote = "Price including labour and materials cost. Not including rubbish disposal unless mentioned.";
    const standardInvoiceNote = "Price includes labour and material costs. Not including rubbish disposal unless mentioned.";
    $("#invoice-note").value = invoice.note === legacyDefaultNote ? standardInvoiceNote : (invoice.note || standardInvoiceNote);
    $("#invoice-builder-title").textContent = isExistingInvoice ? "View / edit tax invoice" : "Create tax invoice";
    $("#invoice-builder-title").nextElementSibling.textContent = isExistingInvoice ? "Update the invoice details, then save your changes to the shared tracker." : "Review the details, then save the invoice to the shared tracker.";
    $("#invoice-save").textContent = isExistingInvoice ? "Save changes" : "Save invoice";
    renderInvoicePreview();
    invoiceModal.classList.add("open");
  }
  window.trackerOpenInvoiceBuilder = (record) => { if (!record) return; state.selected = record; openInvoiceBuilder(); };
  window.trackerOpenInvoicePreview = (record) => {
    if (!record) return;
    state.selected = record;
    openInvoiceBuilder();
    invoiceModal.classList.remove("open");
    renderInvoicePreview();
    previewModal.classList.add("open");
  };
  window.trackerPrintInvoiceDirect = (record) => {
    if (!record) return;
    state.selected = record;
    openInvoiceBuilder();
    invoiceModal.classList.remove("open");
    renderInvoicePreview();
    window.addEventListener("afterprint", closeInvoiceBuilder, { once:true });
    printInvoicePdf();
  };
  invoiceFields.forEach((selector) => $(selector).addEventListener("input", renderInvoicePreview));
  $("#invoice-client").addEventListener("change", () => { const match = state.records.find((record) => savedClientName(record.customerName).toLowerCase() === $("#invoice-client").value.trim().toLowerCase()); if (match && !$("#invoice-address").value.trim()) $("#invoice-address").value = match.address || ""; renderInvoicePreview(); });
  const refreshDueDate = () => { $("#invoice-due-date").value = dueDateFor($("#invoice-date").value, $("#invoice-terms").value); renderInvoicePreview(); };
  $("#invoice-date").addEventListener("change", refreshDueDate);
  $("#invoice-terms").addEventListener("input", refreshDueDate);
  $("#invoice-terms").addEventListener("change", refreshDueDate);
  $("#invoice-builder-close").addEventListener("click", closeInvoiceBuilder);
  $("#invoice-builder-cancel").addEventListener("click", closeInvoiceBuilder);
  const printInvoicePdf = () => {
    const rawNumber = $("#invoice-number").value.trim() || state.selected?.job?.invoiceNumber || "invoice";
    const filename = rawNumber.replace(/[^a-z0-9._-]+/gi, "-") || "invoice";
    const originalTitle = document.title;
    const restoreTitle = () => { document.title = originalTitle; };
    document.title = filename;
    window.addEventListener("afterprint", restoreTitle, { once:true });
    window.print();
  };
  $("#invoice-preview-open").addEventListener("click", () => { renderInvoicePreview(); previewModal.classList.add("open"); });
  $("#invoice-preview-close").addEventListener("click", closeInvoicePreview);
  $("#invoice-preview-done").addEventListener("click", closeInvoicePreview);
  $("#invoice-preview-print").addEventListener("click", printInvoicePdf);
  $("#job-create-invoice").addEventListener("click", async () => {
    let record = state.selected;
    if (!record) { window.alert("Save the job first, then create its invoice."); return; }
    const currentRich = EHRich.clean(window.EHJobEditor?.get());
    const storedRich = EHRich.clean(record.job.detailRich);
    const baseline = storedRich.length ? storedRich : EHRich.clean(EHRich.fromText(record.job.detail));
    if (JSON.stringify(currentRich) !== JSON.stringify(baseline) || $("#job-detail").value.trim() !== String(record.job.detail || "").trim()) {
      if (!$("#job-form").reportValidity()) return;
      try { const updatedJob = formRecord(); record = normalise(await request("?id=" + encodeURIComponent(record.id), { method:"PATCH", body:JSON.stringify(updatedJob) })); state.records = state.records.map(item => item.id === record.id ? record : item); state.selected = record; }
      catch (error) { window.alert("Unable to save the job report. The invoice was not created."); console.warn(error); return; }
    }
    if (record.job.invoice?.status === "draft" || record.job.invoiceNumber) {
      closeDrawer();
      openInvoiceWorkspace(record.id);
      return;
    }
    const today = new Date().toISOString().slice(0,10);
    const termsDays = 30;
    const subtotal = Math.max(0, Number(record.job.quote || 0) / 1.1);
    const number = nextInvoiceNumber();
    const invoice = {
      number,
      date:today,
      dueDate:dueDateFor(today, termsDays),
      termsDays,
      client:meaningfulClientName(record.customerName),
      address:record.address || "",
      description:"",
      lineItems:[{ ...defaultInvoiceLine({ description:"", quantity:1, unitPrice:subtotal }), detailRich:[] }],
      quantity:1,
      unitPrice:subtotal,
      total:Number(record.job.quote || 0),
      note:"Price includes labour and material costs. Not including rubbish disposal unless mentioned.",
      status:"draft"
    };
    const updated = normalise({ ...record, job:{ ...record.job, invoiceNumber:number, invoiceDate:today, invoice, activity:[...(record.job.activity || []), { at:new Date().toISOString(), type:"invoice", message:"Draft invoice created." }] } });
    try {
      const saved = normalise(await request("?id=" + encodeURIComponent(updated.id), { method:"PATCH", body:JSON.stringify(updated) }));
      state.records = state.records.map((item) => item.id === saved.id ? saved : item);
      state.selected = saved;
      closeDrawer();
      openInvoiceWorkspace(saved.id);
    } catch (error) { window.alert("Unable to create the invoice draft. Please try again."); console.warn(error); }
  });
  $("#invoices-body").addEventListener("click", (event) => {
    const button = event.target.closest("[data-view-invoice]");
    if (!button) return;
    const record = state.records.find((item) => item.id === button.dataset.viewInvoice);
    if (!record) return;
    state.selected = record;
    openInvoiceBuilder();
  });
  $("#invoice-print").addEventListener("click", printInvoicePdf);
  $("#invoice-save").addEventListener("click", async () => {
    if (!state.selected || !$("#invoice-builder-form").reportValidity()) return;
    const invoiceNumber = $("#invoice-number").value.trim();
    if (invoiceNumberIsUsed(invoiceNumber, state.selected.id)) { window.alert(`Invoice number ${invoiceNumber} is already used. Please choose a different number.`); return; }
    const lineItems = readInvoiceLines().filter(isInvoiceLineReady);
    if (!lineItems.length) { window.alert("Add at least one invoice line with a description."); return; }
    const subtotal = lineItems.reduce((sum, line) => sum + invoiceLineAmount(line), 0);
    const total = subtotal * 1.1;
    const depositAmount = Math.min(total, Math.max(0, Number($("#invoice-deposit").value) || 0));
    const balanceDue = Math.max(0, total - depositAmount);
    const invoice = { number:invoiceNumber, date:$("#invoice-date").value, dueDate:$("#invoice-due-date").value, termsDays:Number($("#invoice-terms").value), client:$("#invoice-client").value.trim(), address:$("#invoice-address").value.trim(), description:lineItems.map((line) => line.description).join("\n"), lineItems, quantity:1, unitPrice:subtotal, depositAmount, balanceDue, note:$("#invoice-note").value.trim(), status:"issued" };
    const priorPayments = Array.isArray(state.selected.job.payments) ? state.selected.job.payments.filter((payment) => payment?.id !== "invoice-deposit") : [];
    const payments = depositAmount > 0 ? [...priorPayments, { id:"invoice-deposit", date:invoice.date, amount:depositAmount, method:"Deposit", reference:"", note:"Deposit recorded when invoice was created." }] : priorPayments;
    const received = Math.min(total, payments.reduce((sum, payment) => sum + Math.max(0, Number(payment.amount) || 0), 0));
    const payment = received >= total - 0.01 && total > 0 ? "paid" : received > 0 ? "partially-paid" : "unpaid";
    const record = { ...state.selected, customerName:invoice.client || state.selected.customerName, address:invoice.address || state.selected.address, totalQuote:currency(total), subtotalExGst:currency(subtotal), gstTotal:currency(subtotal * .1), jobStage:"invoiced", job:{ ...state.selected.job, detail:state.selected.job.detail, quote:total, status:"invoiced", boardOrder:-Date.now(), payment, paymentAmount:received, paymentDate:received > 0 ? invoice.date : state.selected.job.paymentDate, payments, invoiceNumber:invoice.number, invoiceDate:invoice.date, invoice } };
    try {
      const saved = normalise(await request(`?id=${encodeURIComponent(record.id)}`, { method:"PATCH", body:JSON.stringify(record) }));
      state.records = state.records.map((item) => item.id === saved.id ? saved : item);
      state.selected = saved;
      $("#job-invoice").value = invoice.number;
      $("#job-invoice-date").value = invoice.date;
      $("#job-quote").value = subtotal.toFixed(2);
      updateMarkupAmount();
      closeInvoiceBuilder(); closeDrawer(); setView("invoices"); render();
    } catch (error) { window.alert("Unable to save this invoice to the shared tracker. Check the cloud connection and try again."); console.warn(error); }
  });
});

document.addEventListener("DOMContentLoaded", () => {
  const workspace = $("#invoice-workspace");
  workspace.addEventListener("click", async (event) => {
    const back = event.target.closest("[data-invoice-back]");
    if (back) { if (invoiceEditDirty && !window.confirm('Discard unsaved invoice changes?')) return; if (invoiceEditDirty) clearInvoiceDraft(state.invoiceRecordId); invoiceEditDirty = false; setView("invoices"); return; }
    if (event.target.closest("[data-invoice-create]")) { openDrawer(); return; }
    const record = state.records.find((item) => item.id === state.invoiceRecordId);
    if (!record) return;
    if (event.target.closest("[data-invoice-confirm]")) {
      const form = workspace.querySelector("#invoice-workspace-form");
      if (form) { form.dataset.confirm = "true"; form.requestSubmit(); }
      return;
    }
    if (event.target.closest("[data-invoice-send]")) { window.trackerOpenInvoiceEmail?.(record, "invoice"); return; }
    if (event.target.closest("[data-invoice-pay]")) { window.trackerOpenPayment?.(record.id); return; }
    if (event.target.closest("[data-invoice-print]")) { window.trackerPrintInvoiceDirect?.(record); return; }
    if (event.target.closest("[data-invoice-preview]")) { window.trackerOpenInvoicePreview?.(record); return; }
    if (event.target.closest("[data-add-workspace-line]")) {
      const body = $("#invoice-workspace-lines");
      const index = body.children.length;
      body.insertAdjacentHTML("beforeend", `<tr data-workspace-line="${index}"><td class="drag-handle" aria-hidden="true">⠿</td><td class="line-number">${index + 1}</td><td><textarea data-line-description></textarea></td><td><input data-line-quantity type="number" min="0" step="0.01" value="1"></td><td><input data-line-price type="number" min="0" step="0.01" value="0.00"></td><td><select aria-label="GST rate"><option>10% GST</option></select></td><td class="amount" data-line-amount>${currency(0)}</td><td><button class="invoice-workspace-action line-menu" type="button" data-remove-workspace-line="${index}" aria-label="Remove line">⋮</button></td></tr>`);
      rememberInvoiceDraft();
      body.lastElementChild.querySelector("textarea").focus();
      return;
    }
    const remove = event.target.closest("[data-remove-workspace-line]");
    if (remove) { remove.closest("tr")?.remove(); workspace.querySelectorAll('#invoice-workspace-lines tr').forEach((row,index)=>{row.dataset.workspaceLine=index;row.querySelector('.line-number').textContent=index+1;}); updateWorkspaceTotals(); rememberInvoiceDraft(); return; }
    if (event.target.closest("[data-invoice-reset]")) {
      const updated = normalise({ ...record, job:{ ...record.job, invoice:{ ...record.job.invoice, status:"draft" }, activity:[...(record.job.activity || []), { at:new Date().toISOString(), type:"invoice", message:"Invoice reset to draft." }] } });
      try { const saved = normalise(await request(`?id=${encodeURIComponent(record.id)}`, { method:"PATCH", body:JSON.stringify(updated) })); state.records = state.records.map((item) => item.id === saved.id ? saved : item); renderInvoiceWorkspace(); }
      catch (error) { window.alert("Unable to reset this invoice to draft. Please try again."); console.warn(error); }
    }
  });
  workspace.addEventListener("input", (event) => { if (event.target.closest("#invoice-workspace-lines")) updateWorkspaceTotals(); if (event.target.closest('#invoice-workspace-form')) rememberInvoiceDraft(); });
  workspace.addEventListener('change', event => { if (event.target.closest('#invoice-workspace-form')) rememberInvoiceDraft(); });
  window.addEventListener('beforeunload', event => { if (invoiceEditDirty && !invoiceDraftStored) { event.preventDefault(); event.returnValue = ''; } });
  workspace.addEventListener("submit", async (event) => {
    if (event.target.id !== "invoice-workspace-form") return;
    event.preventDefault();
    const record = state.records.find((item) => item.id === state.invoiceRecordId); if (!record) return;
    const confirm = event.target.dataset.confirm === "true";
    delete event.target.dataset.confirm;
    const form = new FormData(event.target); const lines = workspaceLinesFromDom(); const priorLines = workspaceLines(record); lines.forEach((line,index) => { if (priorLines[index]?.description === line.description) line.detailRich = EHRich.clean(priorLines[index].detailRich); });
    if (!lines.length || !lines.some((line) => line.description)) { window.alert("Add at least one invoice line with a description."); return; }
    const subtotal = lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0); const total = subtotal * 1.1; const oldInvoice = record.job.invoice || {};
    const invoice = { ...oldInvoice, number:record.job.invoiceNumber || oldInvoice.number || "", client:String(form.get("client") || "").trim(), address:String(form.get("address") || "").trim(), date:String(form.get("date") || ""), dueDate:String(form.get("dueDate") || ""), termsDays:Number(form.get("termsDays")) || 30, note:String(form.get("note") || "").trim(), lineItems:lines, description:lines.map((line) => line.description).join("\n"), quantity:1, unitPrice:subtotal, total, status:confirm ? "issued" : oldInvoice.status === "draft" ? "draft" : "issued" };
    const activity = [...(record.job.activity || []), { at:new Date().toISOString(), type:"invoice", message:confirm ? "Draft invoice confirmed and posted." : "Draft invoice updated." }];
    const updated = normalise({ ...record, customerName:invoice.client || record.customerName, address:invoice.address || record.address, totalQuote:currency(total), subtotalExGst:currency(subtotal), gstTotal:currency(subtotal * .1), job:{ ...record.job, status:confirm ? "invoiced" : record.job.status, quote:total, detail:record.job.detail, invoiceNumber:invoice.number || record.job.invoiceNumber, invoiceDate:invoice.date || record.job.invoiceDate, invoice, activity } });
    const message = $("#workspace-save-message"); if (message) message.textContent = confirm ? "Confirming…" : "Saving…";
    event.target.inert = true;
    try { const saved = normalise(await request(`?id=${encodeURIComponent(record.id)}`, { method:"PATCH", body:JSON.stringify(updated) })); state.records = state.records.map((item) => item.id === saved.id ? saved : item); state.invoiceRecordId = saved.id; clearInvoiceDraft(record.id); invoiceEditDirty = false; render(); if ($("#workspace-save-message")) $("#workspace-save-message").textContent = confirm ? "Confirmed and posted to invoices." : "Draft saved."; }
    catch (error) { if (message) message.textContent = "Could not save. Your changes are still in this tab; please try again."; console.warn(error); }
    finally { event.target.inert = false; }
  });
  $("#invoices-body").addEventListener("click", (event) => { const button = event.target.closest("[data-open-invoice]"); if (button) { event.preventDefault(); event.stopPropagation(); openInvoiceWorkspace(button.dataset.openInvoice); } });
  $("#drafts-body").addEventListener("click", (event) => { const button = event.target.closest("[data-open-draft-invoice]"); if (button) { event.preventDefault(); event.stopPropagation(); openInvoiceWorkspace(button.dataset.openDraftInvoice); } });
});

document.addEventListener("DOMContentLoaded", () => {
  $("#job-status-filter")?.addEventListener("change", (event) => { state.jobStatusFilter = event.target.value; render(); });
  $("#job-payment-filter")?.addEventListener("change", (event) => { state.jobPaymentFilter = event.target.value; render(); });
  $("#job-checklist-editor")?.addEventListener("change", (event) => { const input = event.target.closest("[data-drawer-check]"); if (!input) return; state.drawerChecklist = state.drawerChecklist.map((item) => item.id === input.dataset.drawerCheck ? { ...item, done:input.checked } : item); renderDrawerChecklist(); });
  $("#job-checklist-editor")?.addEventListener("click", (event) => { const button = event.target.closest("[data-drawer-check-remove]"); if (!button) return; state.drawerChecklist = state.drawerChecklist.filter((item) => item.id !== button.dataset.drawerCheckRemove); renderDrawerChecklist(); });
  $("#job-checklist-add")?.addEventListener("click", () => { const input = $("#job-checklist-new"); const label = input.value.trim(); if (!label) return input.focus(); state.drawerChecklist.push({ id:crypto.randomUUID(), label, done:false }); input.value = ""; renderDrawerChecklist(); });
  $("#view-today")?.addEventListener("click", (event) => {
    const route = event.target.closest("[data-overview-route]")?.dataset.overviewRoute;
    if (route?.startsWith("invoice:")) { state.invoiceFilter = route.slice(8); state.invoiceFY = ""; state.invoiceQuarter = ""; state.invoiceSearch = ""; $("#invoice-search").value = ""; $("#invoice-age").value = ""; return setView("invoices"); }
    if (route?.startsWith("job:")) return openDrawer(state.records.find(record => record.id === route.slice(4)));
    if (route === "create-invoice") { state.search = ""; $("#search").value = ""; state.jobStatusFilter = "completed"; $("#job-status-filter").value = "completed"; state.jobPaymentFilter = ""; $("#job-payment-filter").value = ""; setView("jobs"); return renderActiveView(); }
    if (route === "new-job") return openDrawer();
    if (route === "expense") return openExpenseModal();
    if (route === "calendar" || route === "payments") return setView(route);
    const newJob = event.target.closest("[data-today-action='new-job']");
    const openJob = event.target.closest("[data-today-open]");
    const openInvoice = event.target.closest("[data-today-open-invoice]");
    const payment = event.target.closest("[data-today-pay]");
    if (newJob) return openDrawer();
    if (openJob) return openDrawer(state.records.find((record) => record.id === openJob.dataset.todayOpen));
    if (openInvoice) { state.invoiceRecordId = openInvoice.dataset.todayOpenInvoice; return setView("invoice-detail"); }
    if (payment && window.trackerOpenPayment) window.trackerOpenPayment(payment.dataset.todayPay);
  });
});
