// Mock exams, past question sales and event tickets. All payments use the wallet;
// prices and stock are enforced by the database functions, never by this file.
let ctx;
const view = { loaded: '', loading: false, error: '', courses: [], exam: null, result: null, papers: [], owned: new Set(), paper: null, events: [], orders: [], mine: [], admin: null };
export const MARKET_ROUTES = ['/mock', '/past-questions', '/tickets', '/market-admin'];
export function initMarket(context) { ctx = context; }
export function resetMarket() { Object.assign(view, { loaded: '', loading: false, error: '', courses: [], exam: null, result: null, papers: [], owned: new Set(), paper: null, events: [], orders: [], mine: [], admin: null }); }

const esc = (v) => ctx.escapeHtml(v);
const letters = ['A', 'B', 'C', 'D'];
const db = () => { if (!ctx.client) throw new Error('Supabase is not configured.'); return ctx.client; };
async function run(query) { const { data, error } = await query; if (error) throw new Error(error.message); return data; }

async function load(route) {
  view.loading = true; view.error = '';
  try {
    const user = ctx.state.user;
    if (route === '/mock') view.courses = await run(db().rpc('mock_courses'));
    if (route === '/past-questions') {
      view.papers = await run(db().from('past_papers').select('id,exam,course,year,price').eq('active', true).order('course').order('year', { ascending: false }));
      view.owned = new Set(user ? (await run(db().from('paper_purchases').select('paper_id').eq('user_id', user.id))).map((r) => r.paper_id) : []);
    }
    if (route === '/tickets') {
      view.events = await run(db().from('events').select('*').eq('status', 'approved').gt('event_date', new Date().toISOString()).order('event_date'));
      view.orders = user ? await run(db().from('ticket_orders').select('code,quantity,amount,events(title,venue,event_date,pickup_address)').eq('buyer_id', user.id).order('created_at', { ascending: false })) : [];
      view.mine = user ? await run(db().from('events').select('title,status,sold,quantity').eq('seller_id', user.id).order('created_at', { ascending: false })) : [];
    }
    if (route === '/market-admin' && ctx.state.isAdmin) {
      view.admin = {
        events: await run(db().from('events').select('*,event_payouts(bank_name,account_number,account_name,paid_at),ticket_orders(amount)').neq('status', 'rejected').order('created_at', { ascending: false }))
      };
    }
  } catch (error) { view.error = error.message; }
  view.loading = false; view.loaded = route;
  ctx.render();
}

const shell = (title, subtitle, body) => `<section class="market-page"><div class="market-top"><button class="back-button" type="button" data-route="/" aria-label="Back">←</button><div><h1>${title}</h1><p class="service-subtitle">${subtitle}</p></div></div>${view.error ? `<div class="notice">${esc(view.error)}</div>` : ''}${body}</section>`;
const empty = (title, text) => `<div class="empty-state"><strong>${title}</strong>${text}</div>`;
const field = (name, label, attrs = '') => `<div class="field"><label for="m-${name}">${label}</label><input id="m-${name}" name="${name}" required ${attrs} /></div>`;
const examSelect = '<div class="field"><label for="m-exam">Exam</label><select id="m-exam" name="exam"><option>JAMB</option><option>WAEC</option></select></div>';

function mockPage() {
  if (view.result) {
    const r = view.result;
    const percent = Math.round((r.score / r.total) * 100);
    const weak = Object.entries(r.failed.reduce((all, q) => ({ ...all, [q.topic]: (all[q.topic] || 0) + 1 }), {})).sort((a, b) => b[1] - a[1]).slice(0, 3);
    return shell('Your result', `${esc(r.exam)} · ${esc(r.course)}`, `<div class="score-card"><strong>${r.score}/${r.total}</strong><span>${percent}%</span></div>${weak.length ? `<div class="notice"><strong>Level up:</strong> revise ${weak.map(([t, n]) => `${esc(t)} (${n} missed)`).join(', ')}, then take another mock.</div>` : '<div class="notice">Every answer correct. Well done.</div>'}${r.failed.map((q) => `<article class="market-card"><strong>${esc(q.question)}</strong><p class="wrong">Your answer: ${q.chosen === null || q.chosen === undefined ? 'Not answered' : esc(q.options[q.chosen])}</p><p class="right">Correct: ${esc(q.options[q.answer])}</p>${q.explanation ? `<p>${esc(q.explanation)}</p>` : ''}</article>`).join('')}<button class="button button-dark wide" type="button" data-market="mock-done">Done</button>`);
  }
  if (view.exam) {
    const e = view.exam;
    return shell(esc(e.course), `${esc(e.exam)} mock · ${e.questions.length} questions`, `<form id="m-mock-form" class="market-form">${e.questions.map((q, i) => `<fieldset class="market-card"><legend>Question ${i + 1}</legend><p>${esc(q.question)}</p>${q.options.map((o, j) => `<label class="option"><input type="radio" name="q${i}" value="${j}" ${e.chosen[i] === j ? 'checked' : ''} /> <span>${letters[j]}. ${esc(o)}</span></label>`).join('')}</fieldset>`).join('')}<button class="button button-dark wide" type="submit">Submit and see my score</button></form>`);
  }
  const cards = view.courses.map((c) => { const ready = Number(c.questions) >= 20; return `<article class="market-card row"><div><strong>${esc(c.course)}</strong><span>${esc(c.exam)} · ${Math.min(c.questions, 40)} questions</span></div><button class="button button-dark" type="button" data-market="start-mock" data-exam="${esc(c.exam)}" data-course="${esc(c.course)}" ${ready ? '' : 'disabled'}>${ready ? '₦1,000' : 'Soon'}</button></article>`; }).join('');
  return shell('Start mock exam', 'Pay ₦1,000, answer, then see your score and corrections', cards || empty('No mock exams yet', 'Subjects appear here once questions are added.'));
}

function papersPage() {
  if (view.paper) return shell(esc(view.paper.title), 'Saved to your account. Open it again for free.', `<div class="market-card paper-body">${esc(view.paper.body)}</div><button class="button button-dark wide" type="button" data-market="paper-close">Back to papers</button>`);
  const cards = view.papers.map((p) => `<article class="market-card row" data-search="${esc(`${p.exam} ${p.course} ${p.year}`.toLowerCase())}"><div><strong>${esc(p.course)} ${p.year}</strong><span>${esc(p.exam)} past questions</span></div><button class="button button-dark" type="button" data-market="open-paper" data-id="${p.id}">${view.owned.has(p.id) ? 'Open' : ctx.money(p.price)}</button></article>`).join('');
  return shell('Past questions', 'Choose by course and year', `<input class="admin-filter wide" id="m-search" placeholder="Search course or year" aria-label="Search past questions" />${cards || empty('No papers yet', 'Past questions appear here once they are added.')}`);
}

function ticketsPage() {
  const cards = view.events.map((e) => { const left = e.quantity - e.sold; return `<article class="market-card event"><img src="${esc(e.image_url)}" alt="${esc(e.title)} ticket" loading="lazy" /><strong>${esc(e.title)}</strong><span>${esc(ctx.dateText(e.event_date))} · ${esc(e.venue)}</span><span>Physical copy: ${esc(e.pickup_address)}</span><div class="buy-row"><b>${ctx.money(e.price)}</b><select aria-label="Quantity" data-qty="${e.id}">${Array.from({ length: Math.min(10, left) }, (_, i) => `<option>${i + 1}</option>`).join('')}</select><button class="button button-dark" type="button" data-market="buy-ticket" data-id="${e.id}" ${left ? '' : 'disabled'}>${left ? 'Buy' : 'Sold out'}</button></div></article>`; }).join('');
  const orders = view.orders.map((o) => `<article class="market-card"><strong>${esc(o.events?.title)}</strong><span>${o.quantity} ticket(s) · code <b>${esc(o.code)}</b></span><span>Show this code at: ${esc(o.events?.pickup_address)}</span></article>`).join('');
  const mine = view.mine.map((e) => `<article class="market-card row"><div><strong>${esc(e.title)}</strong><span>${e.sold}/${e.quantity} sold</span></div><span class="status-pill">${esc(e.status)}</span></article>`).join('');
  return shell('Tickets', 'Buy tickets for your favourite shows', `${cards || empty('No shows on sale', 'Approved events appear here.')}${orders ? `<h2>My tickets</h2>${orders}` : ''}${mine ? `<h2>My events</h2>${mine}` : ''}<details class="market-card"><summary>Sell your show tickets (₦10,000 listing fee)</summary><p>We check every listing before it goes live. If we reject it, the fee returns to your wallet. Buyers pay pudata, and we send your ticket money to your account after the event. Your account details stay private.</p><form id="m-event-form" class="market-form">${field('title', 'Show name')}${field('venue', 'Venue')}${field('date', 'Date and time', 'type="datetime-local"')}${field('price', 'Ticket price (₦)', 'type="number" min="100"')}${field('quantity', 'Number of tickets', 'type="number" min="1"')}${field('address', 'Address to collect physical tickets')}${field('image', 'Picture of the ticket (max 2MB)', 'type="file" accept="image/jpeg,image/png,image/webp"')}${field('bank', 'Bank name')}${field('account', 'Account number', 'inputmode="numeric" pattern="[0-9]{10}" maxlength="10"')}${field('accountName', 'Account name')}<button class="button button-dark wide" type="submit">Pay ₦10,000 and submit</button></form></details>`);
}

function adminPage() {
  if (!ctx.state.isAdmin) return shell('Not available', '', '');
  const events = (view.admin?.events || []).map((e) => { const p = Array.isArray(e.event_payouts) ? e.event_payouts[0] : e.event_payouts; const owed = (e.ticket_orders || []).reduce((s, o) => s + Number(o.amount), 0); const over = new Date(e.event_date) < new Date(); return `<article class="market-card event"><img src="${esc(e.image_url)}" alt="" /><strong>${esc(e.title)} · ${esc(e.status)}</strong><span>${esc(ctx.dateText(e.event_date))} · ${esc(e.venue)} · ${ctx.money(e.price)} × ${e.quantity}</span><span>${esc(p?.bank_name)} · ${esc(p?.account_number)} · ${esc(p?.account_name)}</span><span>Ticket money: ${ctx.money(owed)}${p?.paid_at ? ' (paid)' : ''}</span>${e.status === 'pending' ? `<div class="buy-row"><button class="button button-dark" type="button" data-market="approve" data-id="${e.id}">Approve</button><button class="button button-outline" type="button" data-market="reject" data-id="${e.id}">Reject and refund</button></div>` : over && !p?.paid_at ? `<button class="button button-outline" type="button" data-market="paid" data-id="${e.id}">Mark seller as paid</button>` : ''}</article>`; }).join('');
  return shell('Exams and tickets admin', 'Add questions and review events', `<details class="market-card"><summary>Add mock questions</summary><form id="m-questions-form" class="market-form">${examSelect}${field('course', 'Course', 'placeholder="Mathematics"')}<div class="field"><label for="m-rows">One question per line:<br />Question | A | B | C | D | Correct letter | Topic | Explanation</label><textarea id="m-rows" name="rows" rows="8" required></textarea></div><button class="button button-dark wide" type="submit">Save questions</button></form></details><details class="market-card"><summary>Add a past question paper</summary><form id="m-paper-form" class="market-form">${examSelect}${field('course', 'Course')}${field('year', 'Year', 'type="number" min="1978" max="2100"')}<div class="field"><label for="m-content">Questions and answers</label><textarea id="m-content" name="content" rows="10" required></textarea></div><p class="field-help">Only upload material you have permission to sell.</p><button class="button button-dark wide" type="submit">Save at ₦500</button></form></details><details class="market-card" open><summary>Import question files</summary><form id="m-import-form" class="market-form"><input name="files" type="file" accept=".json,application/json" multiple required aria-label="Question files" /><p class="field-help">Imported questions stay hidden until you publish them.</p><button class="button button-dark wide" type="submit">Import</button></form></details><h2>Events</h2>${events || empty('No events yet', '')}`);
}

export function renderMarket(route) {
  if (view.loaded !== route && !view.loading) load(route);
  if (view.loaded !== route) return shell('pudata', 'Loading…', '');
  return { '/mock': mockPage, '/past-questions': papersPage, '/tickets': ticketsPage, '/market-admin': adminPage }[route]();
}
export function refreshMarket() { view.loaded = ''; }

function requireLogin() { if (ctx.state.user) return false; ctx.showAuth('login'); return true; }
async function afterPayment() { await ctx.loadUserData(); }
function fail(error, amount) { if (/insufficient wallet balance/i.test(error.message)) return ctx.showInsufficientFunds(amount); ctx.showToast(error.message || 'Something went wrong.'); }

let busy = false;
async function once(task, amount) { if (busy) return; busy = true; try { await task(); } catch (error) { fail(error, amount); } finally { busy = false; } }

export function handleMarketClick(target) {
  const { market: action, id } = target.dataset;
  if (action === 'mock-done') { view.result = null; view.exam = null; ctx.render(); return; }
  if (action === 'paper-close') { view.paper = null; ctx.render(); return; }
  if (requireLogin()) return;
  if (action === 'start-mock') {
    const { exam, course } = target.dataset;
    if (!window.confirm(`Pay ₦1,000 from your wallet for the ${exam} ${course} mock? An unfinished mock reopens free.`)) return;
    once(async () => { const paper = await run(db().rpc('start_mock', { p_exam: exam, p_course: course })); view.exam = { ...paper, chosen: savedAnswers(paper.id) }; await afterPayment(); ctx.render(); window.scrollTo(0, 0); }, 1000);
  }
  if (action === 'open-paper') {
    const p = view.papers.find((x) => x.id === id); if (!p) return;
    if (!view.owned.has(id) && !window.confirm(`Pay ${ctx.money(p.price)} from your wallet for ${p.exam} ${p.course} ${p.year}?`)) return;
    once(async () => { const body = await run(db().rpc('open_paper', { p_paper: id })); view.owned.add(id); view.paper = { title: `${p.course} ${p.year}`, body }; await afterPayment(); ctx.render(); window.scrollTo(0, 0); }, p.price);
  }
  if (action === 'buy-ticket') {
    const e = view.events.find((x) => x.id === id); const qty = Number(document.querySelector(`[data-qty="${CSS.escape(id)}"]`)?.value || 1); if (!e) return;
    if (!window.confirm(`Pay ${ctx.money(e.price * qty)} from your wallet for ${qty} ticket(s)?`)) return;
    once(async () => { const code = await run(db().rpc('buy_ticket', { p_event: id, p_quantity: qty })); await afterPayment(); view.loaded = ''; ctx.render(); ctx.showToast(`Ticket bought. Code: ${code}`); }, e.price * qty);
  }
  if (action === 'approve' || action === 'reject') once(async () => { await run(db().rpc('review_event', { p_event: id, p_approve: action === 'approve' })); view.loaded = ''; ctx.render(); });
  if (action === 'paid') { if (!window.confirm('Confirm you have sent the money to the seller?')) return; once(async () => { await run(db().from('event_payouts').update({ paid_at: new Date().toISOString() }).eq('event_id', id)); view.loaded = ''; ctx.render(); }); }
}

// Keep ticked answers if the phone reloads in the middle of an exam.
function savedAnswers(id) { try { return JSON.parse(localStorage.getItem(`pudata_mock_${id}`)) || []; } catch { return []; } }
export function handleMarketInput(target) {
  if (target.id === 'm-search') { const term = target.value.toLowerCase().trim(); document.querySelectorAll('[data-search]').forEach((card) => { card.hidden = !term.split(/\s+/).every((word) => card.dataset.search.includes(word)); }); }
  if (view.exam && target.matches('#m-mock-form input[type="radio"]')) {
    view.exam.chosen[Number(target.name.slice(1))] = Number(target.value);
    try { localStorage.setItem(`pudata_mock_${view.exam.id}`, JSON.stringify(view.exam.chosen)); } catch { /* answers stay in memory */ }
  }
}

export function parseQuestions(text) {
  return text.split('\n').map((line) => line.trim()).filter(Boolean).map((line, index) => {
    const parts = line.split('|').map((part) => part.trim());
    const answer = letters.indexOf(String(parts[5] || '').toUpperCase());
    if (parts.length < 6 || answer < 0 || parts.slice(0, 5).some((part) => !part)) throw new Error(`Check line ${index + 1}: Question | A | B | C | D | letter`);
    return { question: parts[0], options: parts.slice(1, 5), answer, topic: parts[6] || 'General', explanation: parts.slice(7).join(' | ') };
  });
}

// Safe to repeat: existing papers keep their price and visibility, duplicates are skipped.
async function importFile({ exam, course, papers, questions }) {
  for (const { year, content } of papers) {
    await run(db().from('past_papers').upsert({ exam, course, year, active: false }, { onConflict: 'exam,course,year', ignoreDuplicates: true }));
    const paper = await run(db().from('past_papers').select('id').eq('exam', exam).eq('course', course).eq('year', year).single());
    await run(db().from('past_paper_content').upsert({ paper_id: paper.id, content }, { onConflict: 'paper_id', ignoreDuplicates: true }));
  }
  const existing = new Set();
  for (let start = 0; ; start += 1000) {
    const rows = await run(db().from('mock_questions').select('question').eq('exam', exam).eq('course', course).order('id').range(start, start + 999));
    rows.forEach((row) => existing.add(row.question));
    if (rows.length < 1000) break;
  }
  const fresh = questions.filter((q) => !existing.has(q.question)).map((q) => ({ ...q, exam, course, active: false }));
  for (let start = 0; start < fresh.length; start += 100) await run(db().from('mock_questions').insert(fresh.slice(start, start + 100)));
  return { papers: papers.length, questions: fresh.length };
}

export async function handleMarketSubmit(form) {
  const data = Object.fromEntries(new FormData(form));
  if (form.id === 'm-mock-form') {
    const answers = view.exam.questions.map((_, i) => view.exam.chosen[i] ?? null);
    const missed = answers.filter((a) => a === null).length;
    if (missed && !window.confirm(`${missed} question(s) not answered. Submit anyway?`)) return;
    view.result = await run(db().rpc('submit_mock', { p_attempt: view.exam.id, p_answers: answers }));
    try { localStorage.removeItem(`pudata_mock_${view.exam.id}`); } catch { /* nothing to clear */ }
    view.exam = null; ctx.render(); window.scrollTo(0, 0); return;
  }
  if (requireLogin()) return;
  if (form.id === 'm-import-form') {
    await once(async () => {
      let papers = 0; let questions = 0;
      for (const file of form.elements.files.files) {
        ctx.showToast(`Importing ${file.name}…`);
        const added = await importFile(JSON.parse(await file.text()));
        papers += added.papers; questions += added.questions;
      }
      form.reset(); ctx.showToast(`Done: ${papers} papers and ${questions} new questions.`);
    });
    return;
  }
  if (form.id === 'm-event-form') {
    await once(async () => {
      const file = form.elements.image.files[0];
      if (!file || file.size > 2 * 1024 * 1024) throw new Error('Choose a ticket picture under 2MB.');
      if (Number(ctx.state.wallet?.balance || 0) < 10000) return ctx.showInsufficientFunds(10000);
      if (!window.confirm('Pay ₦10,000 from your wallet to list this show?')) return;
      const path = `${ctx.state.user.id}/${crypto.randomUUID()}.${file.type.split('/')[1]}`;
      await run(db().storage.from('tickets').upload(path, file));
      const image = db().storage.from('tickets').getPublicUrl(path).data.publicUrl;
      await run(db().rpc('list_event', { p_title: data.title, p_venue: data.venue, p_date: new Date(data.date).toISOString(), p_price: Number(data.price), p_quantity: Number(data.quantity), p_address: data.address, p_image: image, p_bank: data.bank, p_account: data.account, p_account_name: data.accountName }));
      await afterPayment(); view.loaded = ''; ctx.render(); ctx.showToast('Submitted. We will review your show.');
    }, 10000);
  }
  if (form.id === 'm-questions-form') {
    const rows = parseQuestions(data.rows).map((q) => ({ ...q, exam: data.exam, course: data.course.trim() }));
    await run(db().from('mock_questions').insert(rows)); form.reset(); ctx.showToast(`${rows.length} question(s) saved.`);
  }
  if (form.id === 'm-paper-form') {
    const paper = await run(db().from('past_papers').upsert({ exam: data.exam, course: data.course.trim(), year: Number(data.year) }, { onConflict: 'exam,course,year' }).select('id').single());
    await run(db().from('past_paper_content').upsert({ paper_id: paper.id, content: data.content }));
    form.reset(); ctx.showToast('Paper saved.');
  }
}
