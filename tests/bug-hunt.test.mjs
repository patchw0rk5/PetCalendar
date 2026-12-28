// Bugs and security gaps found in the Dec 2026 check of the whole app, each kept as a test on made-up pets.
// Drives the real index.html in a browser against the Firebase emulators. Needs the same setup as spending-privacy.test.mjs:
//   NM=<node_modules> firebase emulators:exec --only firestore,auth --project pet-calendar-f3b82 "node tests/bug-hunt.test.mjs index.html"
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import path from 'path';
import http from 'http';
const need = createRequire(path.resolve(process.env.NM || 'node_modules', 'x.js'));
const { initializeTestEnvironment } = need('@firebase/rules-unit-testing');
const { doc, setDoc, getDoc, getDocs, updateDoc, collection, query, where } = need('firebase/firestore');
const { chromium } = need('playwright');

const FILE = process.argv[2] || 'index.html', ONLY = process.argv[3];
const PROJECT = 'pet-calendar-f3b82', PORT = 5011, SITE = `http://localhost:${PORT}/`;
const env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { rules: readFileSync(process.env.RULES || 'firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 } });
await env.clearFirestore();
let n = 0, bad = 0;
const check = (name, ok, extra = '') => { n++; if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : '  -> ' + JSON.stringify(extra))); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await fn()) return true; return false; };
const day = (add = 0, from = new Date()) => new Date(from.getFullYear(), from.getMonth(), from.getDate() + add).toLocaleDateString('en-CA');
const admin = async fn => { let v; await env.withSecurityRulesDisabled(async c => { v = await fn(c.firestore()); }); return v; };
const put = (p, v) => admin(d => setDoc(doc(d, p), v));
const read = p => admin(async d => (await getDoc(doc(d, p))).data());
const readAll = p => admin(async d => (await getDocs(collection(d, p))).docs.map(x => ({ id: x.id, ...x.data() })));
const as = (email, uid = email) => env.authenticatedContext(uid, { email, email_verified: true }).firestore();
const allowed = p => p.then(() => true, () => false);

const page0 = readFileSync(FILE, 'utf8')
  .replace('getAuth, GoogleAuthProvider,', 'getAuth, connectAuthEmulator, signInWithCredential, GoogleAuthProvider,')
  .replace('import { initializeFirestore,', 'import { initializeFirestore, connectFirestoreEmulator,')
  .replace('  auth = getAuth(app);', `  auth = getAuth(app); connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    window.__signIn = email => signInWithCredential(auth, GoogleAuthProvider.credential(JSON.stringify({ sub: email, email, email_verified: true })));`)
  .replace('persistentMultipleTabManager() }) });', 'persistentMultipleTabManager() }) }); connectFirestoreEmulator(db, "127.0.0.1", 8080);');
if (!page0.includes('connectFirestoreEmulator(db') || !page0.includes('__signIn')) throw new Error('could not point the page at the emulators');
const sw = readFileSync(path.join(path.dirname(FILE), 'sw.js'), 'utf8'), SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
let hung = 0;
let broken = true;   // the server's first answer for /flaky.js is an error, to test what the service worker keeps
const server = http.createServer((q, r) => {
  if (q.url === '/sw.js') return r.setHeader('content-type', 'text/javascript').end(sw.replace(SDK, '/sdk/'));   // Google's address can't be reached from a test
  if (q.url === '/hang.js' && hung++) return;   // answers once, then never again, like a poor signal
  if (q.url === '/flaky.js') { r.statusCode = broken ? 503 : 200; broken = false; return r.end('x'); }
  if (/^\/(manifest|icons|sdk|hang)/.test(q.url)) return r.end('x');
  r.setHeader('content-type', 'text/html; charset=utf-8').end(q.url.startsWith('/blank') ? '<!DOCTYPE html>' : page0);
}).listen(PORT);
const browser = await chromium.launch();
async function device(opts = {}) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 }, ...opts });
  await ctx.route('https://www.gstatic.com/firebasejs/10.12.2/*', r =>
    r.fulfill({ contentType: 'text/javascript', body: readFileSync(need.resolve('firebase/package.json').replace('package.json', path.basename(r.request().url())), 'utf8') }));
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.errors = []; page.dialogs = [];
  page.on('pageerror', e => page.errors.push(e.message));
  page.on('dialog', d => { page.dialogs.push(d.message()); d.accept(d.type() === 'prompt' ? 'Sam' : undefined); });
  return page;
}
const open = page => page.waitForFunction(() => !document.body.classList.contains('gated'));
async function signIn(page, email, hash = '#home') {
  await page.goto(SITE + hash);
  await page.waitForFunction(() => window.__signIn);
  await page.evaluate(e => window.__signIn(e), email);
}
// Each check gets its own owner, household and pets, so they can all run at the same time
async function home(id, { pets = { Mochi: { species: 'Rabbit' } }, events = {}, hash, at, data = {} } = {}) {
  const email = id + '@x.com', root = `households/${id}`;
  await put(root, { owners: [email], ...data });
  for (const [name, v] of Object.entries(pets)) await put(`${root}/pets/p-${encodeURIComponent(name.toLowerCase())}`, { name, ...v });
  for (const [e, v] of Object.entries(events)) await put(`${root}/events/${e}`, { repeat: 'none', interval: 1, weekdays: [], until: '', notes: '', done: [], ...v });
  const page = await device();
  if (at) await page.clock.setFixedTime(at);
  await signIn(page, email, hash);
  await open(page);
  if (Object.keys(pets).length) await page.waitForFunction(() => document.getElementById('viewPet').options.length > 1);
  return { page, root, email };
}
const pick = (page, pet) => page.evaluate(p => { const s = document.getElementById('viewPet'); s.value = p; s.dispatchEvent(new Event('change')); }, pet);
const text = (page, sel) => page.locator(sel).first().textContent();
const tapRow = (page, label) => page.locator('#monthList .row-open', { hasText: label }).first().click();

const at = (hm, add = 0) => new Date(day(add) + 'T' + hm + ':00');
const rows = page => page.$$eval('#monthList li', l => l.map(x => x.innerText.replace(/\s*\n\s*/g, ' | ')));
const med = { pet: 'Mochi', type: 'medication', repeat: 'daily', notes: 'Gabapentin 0.1 ml' };

const flip = async (page, name) => { await page.click('#openSettings'); await page.locator('.part', { hasText: name }).click(); await page.click('#closeSettings'); };
const seen = (page, sel) => page.locator(sel).first().isVisible();

const scenarios = {
  async partsOwner() {
    const amber = { date: day(), at: Date.now(), eating: 'Less', poop: 'Normal', energy: 'Normal', note: '', by: 'Ann' };
    const { page, root } = await home('partsowner', { hash: '#finances',
      pets: { Mochi: { species: 'Rabbit', health: [{ ...amber, eating: 'Normal', date: day(-1), at: Date.now() - 20 * 36e5 }], weights: [{ date: day(), kg: 2 }] }, Bun: { species: 'Rabbit', health: [amber] } },
      events: { f: { pet: 'Mochi', type: 'feeding', date: day(-1), repeat: 'daily', notes: 'Hay' }, b: { pet: 'Mochi', type: 'birthday', date: day().replace(/^\d+/, y => y - 2) } } });
    const tabs = () => page.$$eval('.tabbar button', l => l.filter(b => b.offsetWidth).map(b => b.dataset.go).join());
    await flip(page, 'Finances');
    check('switching off the open tab goes to Today', await page.evaluate(() => document.body.dataset.tab) === 'home' && await tabs() === 'home,calendar,info,moments', await tabs());
    check('everything else starts on: birthday photo and check reminder show', /turns 2/.test(await text(page, '#momentPrompts')) && /Mochi: health check due/.test(await text(page, '#momentPrompts')), await text(page, '#momentPrompts'));
    for (const p of ['Moments', 'Health checks', 'Weight']) await flip(page, p);
    const prompts = await text(page, '#momentPrompts');
    check('off: no photo prompt or check reminder, but the amber alert stays', !/turns 2|due/.test(prompts) && /Bun: /.test(prompts), prompts);
    check('a daily task no longer says it repeats every day', !/Repeats/.test((await rows(page)).join()) && /Hay/.test((await rows(page)).join()), await rows(page));
    await tapRow(page, 'Feeding');
    check('a task offers no photos, and still can be deleted', await page.$$eval('#eventActions button', l => l.map(b => b.textContent).join()) === 'Add to my phone calendar,Delete event');
    await page.click('#cancelEdit');
    await pick(page, 'Mochi'); await page.evaluate(() => { location.hash = 'info/health'; });
    await page.waitForSelector('#visitsCard');
    check('Health keeps vet visits only', !await seen(page, '#healthCard') && !await seen(page, '#weightCard') && await seen(page, '#visitsCard'));
    await page.click('#addFab');
    check('+ offers only a vet visit there', await text(page, '#addMenu') === 'Vet visit', await text(page, '#addMenu'));
    await page.click('#addFab');
    await pick(page, 'Bun');
    check('an alert can still be opened and read', await seen(page, '#healthCard'));
    await page.reload(); await open(page);
    check('the choice is remembered', await until(async () => await tabs() === 'home,calendar,info'), await tabs());
    check('nothing was deleted', (await read(root + '/pets/p-mochi')).weights.length === 1);
    await flip(page, 'Moments'); await flip(page, 'Finances');
    check('switching back on brings the tabs back', await tabs() === 'home,calendar,info,moments,finances', await tabs());
    check('no errors', !page.errors.length, page.errors);
  },
  async medicineTimes() {
    const { page, root } = await home('medtimes', { at: at('15:00'), hash: '#home' });
    await page.click('#addFab');
    check('dose times are only offered for medicine', await page.isHidden('#timesField'));
    await page.selectOption('#petSelect', 'Mochi'); await page.selectOption('#type', 'medication');
    await page.selectOption('#repeat', 'daily'); await page.fill('#until', day(4)); await page.fill('#notes', med.notes);
    for (const t of ['20:00', '08:00', '08:00', '']) { await page.click('#addTime'); if (t) await page.locator('#timeBoxes input').last().fill(t); }
    await page.click('#submitBtn');
    await page.waitForSelector('#monthList .donebox');
    await until(async () => (await readAll(root + '/events')).length);
    const id = (await readAll(root + '/events'))[0].id, saved = () => read(`${root}/events/${id}`);
    check('times are saved in order, without repeats or empty boxes', (await saved()).times.join() === '08:00,20:00', await saved());
    let l = await rows(page);
    check('each dose has its own row and number', l.length === 2 && /8:00 am.*Dose 1 of 10/.test(l[0]) && /8:00 pm.*Dose 2 of 10/.test(l[1]), l);
    check('a dose from before the medicine was added is not called late', /8:00 am/.test(l[0]) && !/Late/.test(l.join()), l);
    await page.locator('#monthList .donebox').first().click();
    await until(async () => (await saved()).doneBy);
    check('a tick saves when and by whom', JSON.stringify((await saved()).doneBy[day() + 'T08:00']) === JSON.stringify({ at: day() + 'T15:00', by: 'Sam' }), await saved());
    await page.waitForSelector('.given'); l = await rows(page);
    check('the row says so, still names the medicine, and the other dose is still due', /8:00 pm/.test(l[0]) && !/Given|Late/.test(l[0]) && /Gabapentin.*Given 3:00 pm by Sam/.test(l[1]) && await text(page, '#todayProgress') === '1 of 2 done', l);
    await page.click('.given');
    await page.fill('#doseAt', day() + 'T15:30'); await page.click('#doseSheet .primary');
    check('a dose can\'t be given in the future', await page.isVisible('#doseSheet'));
    await page.fill('#doseAt', day() + 'T08:07'); await page.click('#doseSheet .primary');
    check('the time can be corrected', await until(async () => /Given 8:07 am by Sam/.test((await rows(page)).join())), await rows(page));
    await page.clock.setFixedTime(at('20:01'));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    check('an unticked dose turns late', /8:00 pm.*Late/.test((await rows(page))[0]), await rows(page));
    await page.locator('#monthList .donebox input').first().focus(); await page.keyboard.press('Space');
    await until(async () => await page.locator('.given').count() === 2);
    check('ticking by keyboard keeps focus on that dose', await page.evaluate(() => /T?20:00$/.test(document.activeElement.dataset.key)));
    check('all doses ticked is all done', await until(async () => await text(page, '#todayProgress') === 'All done'));
    await page.locator('#monthList li', { hasText: '8:00 am' }).locator('.donebox').click();
    check('unticking clears only that dose', await until(async () => Object.keys((await saved()).doneBy).join() === day() + 'T20:00'), await saved());
    check('no errors', !page.errors.length, page.errors);
  },
  async medicineOld() {   // medicines saved before dose times existed, and changing times later
    const hist = { [day(-1)]: 'Ann', [day()]: 'Ann' };
    const { page, root } = await home('medold', { at: at('12:00'), events: {
      a: { ...med, date: day(-3), done: [day(-1), day()], doneBy: hist } } });
    const saved = () => read(root + '/events/a');
    const edit = async fn => { await tapRow(page, 'Medication'); await fn(); await page.click('#submitBtn'); await sleep(1100); };   // the app ignores a second save within a second
    const goto = d => page.evaluate(d => { location.hash = 'calendar'; const c = [...document.querySelectorAll('.cell:not(.empty)')].find(x => x.querySelector('.num').textContent === String(d)); c.click(); }, d);
    check('a medicine without times still has one tick a day', (await rows(page)).length === 1 && await text(page, '#todayProgress') === 'All done');
    await edit(() => page.fill('#notes', 'x'));
    check('editing it leaves its ticks alone', (await saved()).done.length === 2 && !(await saved()).oldTimes, await saved());
    await edit(async () => { for (const t of ['08:00', '20:00']) { await page.click('#addTime'); await page.locator('#timeBoxes input').last().fill(t); } });
    let l = await rows(page);
    check('today\'s tick becomes the first dose', l.length === 2 && /8:00 pm/.test(l[0]) && !/Given/.test(l[0]) && /8:00 am.*Given by Ann/.test(l[1]), l);
    await edit(async () => { await page.locator('#timeBoxes input').first().fill('09:00'); });
    l = await rows(page);
    check('moving a time keeps the dose given', l.length === 2 && /8:00 pm/.test(l[0]) && !/Given/.test(l[0]) && /9:00 am.*Given by Ann/.test(l[1]), l);
    await edit(async () => { await page.locator('#timeBoxes button').first().click(); });
    l = await rows(page);
    check('removing a time still shows the dose given today', l.length === 2 && /Given by Ann/.test(l[1]), l);
    if (new Date().getDate() > 3) {
      await goto(new Date().getDate() - 1); l = await rows(page);
      check('earlier days keep the one tick they had', l.length === 1 && !/am|pm/.test(l[0]) && await page.isChecked('#monthList input'), l);
    }
    check('no errors', !page.errors.length, page.errors);
  },
  async medicineDays() {
    const { page, root } = await home('meddays', { at: at('00:10'), events: {
      a: { ...med, date: day(-2), times: ['08:00', '20:00'], doneBy: { [day(-1) + 'T08:00']: { at: day(-1) + 'T08:03', by: 'Ann' } } },
      bad: { ...med, date: day(), times: ['25:00', 7, null, '08:00'], oldTimes: 'x', added: 4, doneBy: { [day() + 'T08:00']: 'x', 'junk': 1, [day() + 'T09:00']: { at: 'soon', by: {} } } } } });
    check('damaged times and doses don\'t break the app', !page.errors.length && (await rows(page)).length > 2, page.errors);
    await admin(d => setDoc(doc(d, root + '/events/bad'), { ...med, date: '2020-01-01', repeat: 'none' }));
    const show = async add => { await page.evaluate(() => { location.hash = 'calendar'; }); const d = new Date(day(add) + 'T00:00');
      await page.evaluate(n => [...document.querySelectorAll('.cell:not(.empty)')].find(x => x.querySelector('.num').textContent === String(n)).click(), d.getDate()); };
    if (new Date(day(-1) + 'T00:00').getMonth() === new Date().getMonth()) {
      await show(-1);
      let l = await rows(page);
      check('yesterday\'s missed dose stays on yesterday', /8:00 pm.*Not ticked/.test(l[0]) && /Given 8:03 am by Ann/.test(l[1]), l);
      await page.locator('#monthList .donebox').first().click();
      check('a dose ticked after midnight says which day', await until(async () => /Given \w+, \d+ \w+, 12:10 am by Sam/.test((await rows(page)).join())), await rows(page));
    }
    if (new Date(day(1) + 'T00:00').getMonth() === new Date().getMonth()) {
      await show(1);
      check('tomorrow\'s dose can\'t be ticked today', await page.isDisabled('#monthList input'));
    }
    const [dl] = await Promise.all([page.waitForEvent('download'), (async () => { await tapRow(page, 'Medication'); await page.click('#eventActions button:nth-child(2)'); })()]);
    const ics = readFileSync(await dl.path(), 'utf8'), d0 = day(-2).replace(/-/g, '');
    check('the phone calendar gets an alert at each dose time', ics.match(/BEGIN:VEVENT/g).length === 2 && ics.includes(`DTSTART:${d0}T080000`) && ics.includes(`DTSTART:${d0}T200000`) && ics.match(/TRIGGER:PT0M/g).length === 2, ics);
  },
  async medicineSitter() {
    const { page, root } = await home('medsit', { at: at('09:00'), events: { a: { ...med, date: day(-2), times: ['08:00', '20:00'] } } });
    await admin(d => setDoc(doc(d, root + '/config/shares'), { keys: { Mochi: 'k'.repeat(24) } }));
    const s = await device(); await s.clock.setFixedTime(at('09:00'));
    await s.goto(`${SITE}?sitter=Mochi&k=${'k'.repeat(24)}&h=medsit`);
    await s.waitForSelector('#monthList .donebox');
    check('a sitter sees the late dose', /8:00 am.*Late/.test((await rows(s))[0]), await rows(s));
    await s.goto(SITE + '?sitter'); await s.waitForSelector('.client-tasks .late');
    await s.locator('.client-tasks .donebox').first().click();
    check('a sitter\'s dose reaches the owner with the time', await until(async () => /Given 9:00 am by Sam/.test((await rows(page)).join())), await rows(page));
    await s.click('.given'); await s.fill('#doseAt', day() + 'T08:30'); await s.click('#doseSheet .primary');
    check('a sitter can correct the time', await until(async () => /Given 8:30 am by Sam/.test((await rows(page)).join())), await rows(page));
    const db = as('stranger@x.com');
    check('a stranger can\'t tick a dose', !await allowed(updateDoc(doc(db, root + '/events/a'), { [`doneBy.${day()}T20:00`]: { at: 'x', by: 'y' } })));
    await pick(page, 'Mochi'); await page.evaluate(() => document.getElementById('openEmergency').click());
    check('the emergency card says which doses were given', /8:00 am dose: Given 8:30 am by Sam; Due 8:00 pm/.test(await text(page, '#emergencyFacts')), await text(page, '#emergencyFacts'));
    check('no errors', !page.errors.length && !s.errors.length, [page.errors, s.errors]);
  },
  async medicineOffline() {
    const { page, root } = await home('medoff', { at: at('21:00'), events: { a: { ...med, date: day(-2), times: ['08:00', '20:00'] } } });
    await page.context().setOffline(true);
    await page.locator('#monthList .donebox').first().click();   // the 8 am dose, saved on this phone only
    check('a dose ticked offline shows straight away', await until(async () => /Given 9:00 pm by Sam/.test((await rows(page)).join())), await rows(page));
    await admin(d => updateDoc(doc(d, root + '/events/a'), { [`doneBy.${day()}T20:00`]: { at: day() + 'T20:05', by: 'Ann' } }));
    await page.context().setOffline(false);
    check('and joins the dose someone else ticked meanwhile', await until(async () => await text(page, '#todayProgress') === 'All done' && Object.keys((await read(root + '/events/a')).doneBy).length === 2, 30000), await read(root + '/events/a'));
  },
  async editing() {
    const old = day(-40);
    const { page, root } = await home('editing', { events: {
      f: { pet: 'Mochi', type: 'feeding', date: old, repeat: 'daily', done: [day()], doneBy: { [day()]: 'Ann' } } } });
    await page.waitForSelector('#monthList .row-open');
    await tapRow(page, 'Feeding'); await page.click('#cancelEdit');
    await page.click('#addFab');
    check('a new event starts on today, not on the date of the event last opened', await page.inputValue('#date') === day(), await page.inputValue('#date'));
    await page.click('#cancelEdit');
    await tapRow(page, 'Feeding'); await page.fill('#notes', 'pellets'); await page.click('#submitBtn');
    await until(async () => (await read(root + '/events/f')).notes === 'pellets');
    const saved = await read(root + '/events/f');
    check('editing an event keeps who ticked it', saved.doneBy?.[day()] === 'Ann' && saved.done.includes(day()), saved);
    check('editing an old repeating event leaves Today on today', await text(page, '#agendaTitle') === 'Today', await text(page, '#agendaTitle'));
    await sleep(1100);   // the app ignores a second save within a second, against double taps
    await page.click('#addFab'); await page.selectOption('#type', 'vet'); await page.fill('#date', day(70)); await page.click('#submitBtn');
    await until(async () => (await readAll(root + '/events')).length === 2);
    check('adding an event for a later month leaves Today on today', await text(page, '#agendaTitle') === 'Today', await text(page, '#agendaTitle'));
    await sleep(1100);
    await page.click('.tabbar [data-go=calendar]'); await page.click('#addFab'); await page.selectOption('#type', 'vet'); await page.fill('#date', day(75)); await page.click('#submitBtn');
    await until(async () => (await readAll(root + '/events')).length === 3);
    check('adding from Calendar goes to the new event\'s day', (await text(page, '#monthList')).includes('Vet visit'), await text(page, '#agendaTitle'));
    await page.click('#today');
    check('the Today button on Calendar goes back to today', await text(page, '#agendaTitle') === 'Today', await text(page, '#agendaTitle'));
    await page.locator('#grid .cell:not(.empty)').nth(new Date().getDate() === 1 ? 1 : 0).click(); await page.click('#today');
    check('the Today button works within the same month', await text(page, '#agendaTitle') === 'Today', await text(page, '#agendaTitle'));
    check('no errors while editing', !page.errors.length, page.errors);
  },
  async overnight() {
    const now = new Date(); now.setHours(21, 0, 0);
    const { page, root } = await home('overnight', { at: now, events: { f: { pet: 'Mochi', type: 'feeding', date: day(-3), repeat: 'daily' } } });
    await page.waitForSelector('#monthList .row-open');
    const next = new Date(now); next.setDate(next.getDate() + 1); next.setHours(8);
    await page.clock.setFixedTime(next);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await sleep(300);
    check('left open overnight, Today moves on to the new day', await text(page, '#agendaTitle') === 'Today', await text(page, '#agendaTitle'));
    await page.locator('#monthList .donebox').first().click();
    await until(async () => (await read(root + '/events/f')).done.length);
    const done = (await read(root + '/events/f')).done;
    check('a tick the next morning counts for that morning', done[0] === day(1, now), done);
    check('new weights start on the new day', await page.inputValue('#weightDate') === day(1, now), await page.inputValue('#weightDate'));
  },
  async noPets() {
    const { page, root } = await home('nopets', { pets: {}, hash: '#moments' });
    await page.waitForSelector('#addFab'); await sleep(500);
    await page.click('#addFab');
    const lost = await page.evaluate(() => document.getElementById('momentSheet').open);
    check('with no pets yet, + on Moments asks for a pet first', !lost && await page.evaluate(() => document.getElementById('formCard').open));
  },
  async leapDay() {
    const { page } = await home('leap', { at: new Date(2027, 1, 28, 9), pets: { Leap: { species: 'Cat' } }, events: { b: { pet: 'Leap', type: 'birthday', date: '2024-02-29' } } });
    check('a 29 Feb birthday shows on 28 Feb in other years', await until(async () => (await text(page, '#monthList')).includes('Birthday'), 3000), await text(page, '#monthList'));
  },
  async health() {
    const { page } = await home('health', {
      pets: { Torty: { species: 'Tortoise', vet: 'Dr Tan 6123-4567', health: [{ date: day(-20), eating: 'Normal', poop: 'Normal', energy: 'Normal' }, { date: day(), eating: 'None', poop: 'None', energy: 'Very low' }] } },
      events: { a: { pet: 'Torty', type: 'adoption', date: day() } } });
    await page.waitForSelector('.alert-line');
    check('a red health check is never shown as amber', await page.locator('.alert-line .fdot.red').count() === 1, await text(page, '.alert-line'));
    check('an adoption day today doesn\'t say "0 years"', await until(async () => await page.locator('.prompt-card').count()) && !/\b0 year/.test(await text(page, '.prompt-card')), await text(page, '.prompt-card'));
    await pick(page, 'Torty'); await page.evaluate(() => { location.hash = 'info'; });
    await page.click('#openEmergency');
    check('the emergency card can call a number written with a dash', await page.locator('#emergencyFacts a[href="tel:61234567"]').count() === 1);
  },
  async twoPeople() {
    const { page, root } = await home('two', { hash: '#info', pets: { Mochi: { species: 'Rabbit', likes: 'hay', vet: 'old vet' } },
      events: { f: { pet: 'mochi', type: 'feeding', date: day() } } });
    await page.waitForFunction(() => /Rabbit/.test(document.getElementById('viewPet').textContent));
    await pick(page, 'Mochi'); await page.click('#editProfile'); await page.fill('#profile-likes', 'hay and naps');
    await admin(d => updateDoc(doc(d, root + '/pets/p-mochi'), { vet: 'new vet' }));
    await sleep(800);
    await page.click('#profileForm button[type=submit]');
    await until(async () => (await read(root + '/pets/p-mochi')).likes === 'hay and naps');
    const p = await read(root + '/pets/p-mochi');
    check('saving a profile keeps what someone else changed meanwhile', p.vet === 'new vet' && p.likes === 'hay and naps', p);
    await put(root + '/pets/p-ace', { name: 'Ace', species: 'Dog' });
    await page.waitForFunction(() => document.getElementById('viewPet').textContent.includes('Ace (Dog)'));
    await page.click('.tabbar [data-go=home]'); await tapRow(page, 'Feeding');
    check('an event saved as "mochi" stays with Mochi when edited', await page.inputValue('#petSelect') === 'Mochi', await page.inputValue('#petSelect'));
  },
  async visitPhoto() {
    const px = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const { page, root } = await home('visit', { hash: '#info/health' });
    await put(root + '/records/v1', { pet: 'Mochi', date: day(), reason: 'Checkup', photos: [px, px], cost: 0, clinic: '', diagnosis: '', meds: '', eventId: '' });
    await pick(page, 'Mochi'); await page.click('#visitsCard > summary');
    await page.locator('#visitsList .moment h3').click();
    const x = page.locator('#visitPreview button', { hasText: '✕' });
    if (await x.count()) { await x.first().click(); await page.click('#visitSheet button[type=submit]'); }
    check('a wrong photo can be removed from a vet visit', await until(async () => (await read(root + '/records/v1')).photos.length === 1, 3000));
  },
  // ---- Accounts
  async takeover() {
    await put('households/bobs', { owners: ['bob@x.com'] });
    await put('households/bobs/pets/p-real', { name: 'Real', species: 'Cat' });
    await put('households/evil', { owners: ['mallory@x.com', 'bob@x.com', 'zed@x.com'] });
    await put('households/evil/pets/p-trap', { name: 'Trap', species: 'Cat' });
    const page = await device();
    await signIn(page, 'bob@x.com');
    await until(() => page.evaluate(() => document.getElementById('viewPet').options.length > 1 || !!document.querySelector('.household-choice')));
    const pets = await page.evaluate(() => [...document.getElementById('viewPet').options].map(o => o.value));
    check('your own calendar is offered once, not twice', await page.locator('.household-choice').count() === 2, await page.locator('.household-choice').allTextContents());
    check('a stranger adding your email can\'t swap your pets for theirs', !pets.includes('Trap'), pets);
    const mallory = as('mallory@x.com');
    await put('households/evil2', { owners: ['mallory@x.com'] });
    const p2 = await device();
    await updateDoc(doc(mallory, 'households/evil2'), { owners: ['mallory@x.com', 'newbie@x.com'] });
    await signIn(p2, 'newbie@x.com');
    await until(() => p2.evaluate(() => !document.body.classList.contains('gated') || !!document.querySelector('.household-choice')));
    check('someone new is asked before opening a stranger\'s calendar', await p2.locator('.household-choice').count() > 0);
    if (await p2.locator('.household-choice').count()) {
      await p2.locator('.household-choice', { hasText: 'my own' }).click(); await open(p2);
      check('and can start their own instead', await until(async () => (await readAll('households')).some(h => h.owners[0] === 'newbie@x.com')));
    }
  },
  async familyRules() {
    await put('households/fam', { owners: ['ann@x.com', 'ben@x.com'] });
    const ben = as('ben@x.com'), ann = as('ann@x.com');
    check('family can\'t remove the person who set up the calendar', !await allowed(updateDoc(doc(ben, 'households/fam'), { owners: ['ben@x.com'] })));
    check('family can\'t put someone else first', !await allowed(updateDoc(doc(ben, 'households/fam'), { owners: ['ben@x.com', 'ann@x.com'] })));
    check('family can still add someone', await allowed(updateDoc(doc(ben, 'households/fam'), { owners: ['ann@x.com', 'ben@x.com', 'cat@x.com'] })));
    check('the first owner can remove family', await allowed(updateDoc(doc(ann, 'households/fam'), { owners: ['ann@x.com'] })));
  },
  async oldLinks() {
    await put('config/household', { owners: ['ann@x.com'] }); await put('config/shares', { keys: { Old: 'K' } });
    await put('pets/p-old', { name: 'Old', allergies: 'nuts' }); await put('events/o1', { pet: 'Old', type: 'feeding', date: day() });
    const sit = env.authenticatedContext('sit', { firebase: { sign_in_provider: 'anonymous' } }).firestore();
    await allowed(setDoc(doc(sit, 'grants/sit'), { keys: { Old: 'K' } }));
    check('old sitter links can\'t open the old calendar\'s profiles', !await allowed(getDoc(doc(sit, 'pets/p-old'))));
    check('or its events', !await allowed(getDoc(doc(sit, 'events/o1'))));
    check('its owner still can', await allowed(getDoc(doc(as('ann@x.com'), 'pets/p-old'))));
  },
  async removed() {
    await put('households/shared', { owners: ['dad@x.com', 'kid@x.com'] });
    await put('households/shared/pets/p-rex', { name: 'Rex', species: 'Dog' });
    const page = await device();
    await signIn(page, 'kid@x.com');
    await until(() => page.evaluate(() => !document.body.classList.contains('gated') || !!document.querySelector('.household-choice')));
    if (await page.locator('.household-choice').count()) await page.locator('.household-choice', { hasText: 'dad@x.com' }).click();
    await page.waitForFunction(() => document.getElementById('viewPet').options.length > 1);
    await put('households/shared', { owners: ['dad@x.com'] });
    const gated = await until(() => page.evaluate(() => document.body.classList.contains('gated')));
    if (gated) {
      await page.click('#claim'); await sleep(500); await open(page); await sleep(800);
      const pets = await page.evaluate(() => [...document.getElementById('viewPet').options].map(o => o.value));
      check('after being removed, starting your own shows none of the old pets', !pets.includes('Rex'), pets);
    } else check('removal closes the calendar', false);
  },
  async addFamily() {
    const { page, root } = await home('main2', { data: { oldSpendingMoved: true } });
    await page.click('#openSettings'); await page.fill('#ownerEmail', 'pal@x.com'); await page.click('#ownerForm button[type=submit]');
    await until(async () => (await read(root)).owners.length === 2);
    const h = await read(root);
    check('adding family keeps the household\'s other settings', h.oldSpendingMoved === true && h.owners.includes('pal@x.com'), h);
  },
  async secondTab() {
    const { page } = await home('tab2', {});
    const p2 = await page.context().newPage();
    await p2.goto(SITE); await open(p2);
    check('a second tab doesn\'t get stuck on "Still connecting"', await until(async () => !await text(p2, '#status'), 6000), await text(p2, '#status'));
  },
  async longText() {
    const { page } = await home('long', { events: { f: { pet: 'Mochi', type: 'medication', date: day(-1), repeat: 'daily', until: day(500), notes: 'https://example.com/' + 'x'.repeat(58) } } });
    await page.waitForSelector('#monthList .row-open'); await page.evaluate(() => { document.getElementById('upcomingFold').open = true; });
    check('a pasted link doesn\'t push the page sideways', await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    check('a course over 400 days counts every dose', (await text(page, '#monthList')).includes('Dose 2 of 502'), await text(page, '#monthList'));
  },
  async keyboard() {
    const { page } = await home('kb', { events: { f: { pet: 'Mochi', type: 'feeding', date: day() }, g: { pet: 'Mochi', type: 'vet', date: day() } } });
    await page.waitForSelector('#monthList .donebox');
    await page.locator('#monthList .donebox input').first().focus(); await page.keyboard.press('Space'); await sleep(700);
    check('after ticking by keyboard, focus stays on that box', await page.evaluate(() => document.activeElement.type === 'checkbox' && document.activeElement.checked));
    await page.evaluate(() => { location.hash = 'calendar'; });
    await page.locator('#grid .cell:not(.empty)').nth(3).focus(); await page.keyboard.press('Enter');
    check('after choosing a day by keyboard, focus stays on it', await page.evaluate(() => document.activeElement.classList.contains('sel')));
    await page.click('#addFab');
    check('a new event starts with a pet you have, not "Add a new pet"', await page.inputValue('#petSelect') === 'Mochi', await page.inputValue('#petSelect'));
    if (await page.inputValue('#petSelect') !== 'Mochi') await page.selectOption('#petSelect', 'Mochi');
    await page.selectOption('#type', 'vet'); await page.fill('#date', '2027-01-01'); await page.selectOption('#repeat', 'weekly');
    await page.locator('#weekdayBoxes input[value="1"]').check(); await page.fill('#until', '2027-01-03'); await page.click('#submitBtn');
    check('a repeat that would never show is refused', await until(() => page.dialogs.some(d => /never show/.test(d)), 2000), page.dialogs);
  },
  async printing() {
    await put('households/pr', { owners: ['pr@x.com'] }); await put('households/pr/config/shares', { keys: { Mochi: 'K' } });
    await put('households/pr/pets/p-mochi', { name: 'Mochi', species: 'Rabbit', habits: 'Litter trained' }); await put('households/pr/events/f', { pet: 'Mochi', type: 'feeding', date: day(), repeat: 'daily', notes: 'One cup' });
    const s = await device(); await s.addInitScript(() => localStorage.setItem('petcalendar.theme', 'dark'));
    await s.goto(SITE + '?sitter=Mochi&k=K&h=pr'); await s.waitForSelector('#monthList .donebox'); await s.waitForSelector('.profile-more', { state: 'attached' });
    await s.evaluate(() => dispatchEvent(new Event('beforeprint'))); await s.emulateMedia({ media: 'print' });
    check('a printed care sheet includes the folded parts', await s.locator('text=Litter trained').isVisible() && await s.locator('#upcomingList').isVisible());
    check('and is dark text on white, even in dark mode', await s.evaluate(() => getComputedStyle(document.body).color.match(/\d+/g).every(c => c < 100)));
    await s.emulateMedia({ media: 'screen' }); await s.evaluate(() => dispatchEvent(new Event('afterprint')));
    check('the screen goes back afterwards', await s.evaluate(() => !document.getElementById('upcomingFold').open && Number(getComputedStyle(document.body).color.match(/\d+/)[0]) > 100));
  },
  async twoMochis() {
    for (const [h, sp] of [['m1', 'Rabbit'], ['m2', 'Dog']]) {
      await put('households/' + h, { owners: [h + '@x.com'] }); await put(`households/${h}/config/shares`, { keys: { Mochi: h } });
      await put(`households/${h}/pets/p-mochi`, { name: 'Mochi', species: sp }); await put(`households/${h}/events/${h}`, { pet: 'Mochi', type: 'feeding', date: day(), repeat: 'none', done: [] });
    }
    const s = await device();
    for (const h of ['m1', 'm2']) { await s.goto(`${SITE}?sitter=Mochi&k=${h}&h=${h}`); await s.waitForSelector('#monthList .donebox'); await sleep(500); }
    await s.goto(SITE + '?sitter');
    check('two clients with the same pet name both show', await until(async () => await s.locator('.client-tasks').count() === 2), await s.locator('.card.client').allTextContents());
    await s.locator('.card.client', { hasText: 'Dog' }).locator('.donebox').click();
    check('and a tick goes to the right one', await until(async () => (await read('households/m2/events/m2')).done.length === 1) && !(await read('households/m1/events/m1')).done.length);
  },
  async signOutClears() {
    const { page } = await home('leaver', { pets: { Secretpet: { species: 'Cat', vet: 'PRIVATEVET' } } });
    await sleep(800);
    await page.click('#openSettings'); await page.click('#leaveApp');
    await page.waitForFunction(() => window.__signIn && !document.getElementById('signIn').hidden);
    await sleep(500);
    const left = await page.evaluate(async () => {
      let all = '';
      for (const { name } of await indexedDB.databases()) {
        const db = await new Promise((r, j) => { const q = indexedDB.open(name); q.onsuccess = () => r(q.result); q.onerror = j; });
        for (const s of db.objectStoreNames) all += JSON.stringify(await new Promise((r, j) => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result); q.onerror = j; }));
        db.close();
      }
      return all;
    });
    check('signing out leaves no pet details in the browser', !left.includes('PRIVATEVET'));
  },
  async serviceWorker() {
    const page = await device({ serviceWorkers: 'allow' });
    await page.goto(SITE + 'blank');
    const kept = await page.evaluate(async () => {
      await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready;
      while (!navigator.serviceWorker.controller) await new Promise(r => setTimeout(r, 50));
      await fetch('flaky.js'); await new Promise(r => setTimeout(r, 300));
      return !!(await caches.match('flaky.js'));
    });
    check('an error page is never kept as the offline copy', !kept);
    const imports = page0.match(/https:\/\/www\.gstatic\.com\/firebasejs\/[^"]+/g);
    const cached = await page.evaluate(async () => (await (await caches.open('petcalendar-v1')).keys()).map(k => new URL(k.url).pathname));
    check('Firebase\'s code is saved on the first visit, in the version the page uses', imports.length === 3 && imports.every(u => cached.includes(u.replace(SDK, '/sdk/'))), [imports, cached]);
    const slow = await page.evaluate(async () => { await fetch('hang.js'); await new Promise(r => setTimeout(r, 300));
      return Promise.race([fetch('hang.js').then(r => r.text()), new Promise(r => setTimeout(r, 7000, 'gave up'))]); });
    check('a signal that never answers falls back to the saved copy', slow === 'x', slow);
  },
  // ---- Found in the second full read, 28 Dec 2026
  async healthSwitch() {
    const { page, root } = await home('hsw', { hash: '#info/health', pets: { Mochi: { species: 'Rabbit' }, Bun: { species: 'Rabbit' } } });
    await pick(page, 'Mochi');
    await page.evaluate(() => { document.getElementById('healthCard').open = document.getElementById('healthMore').open = document.getElementById('weightCard').open = true; });
    await page.locator('#healthQs label', { hasText: 'Not eating' }).click();
    await page.fill('#healthNote', 'about Mochi'); await page.fill('#weightKg', '2.1');
    const form = () => page.evaluate(() => [document.querySelector('#healthForm [name=eating]:checked').value, document.getElementById('healthNote').value, document.getElementById('weightKg').value].join());
    await put(root + '/pets/p-bun', { name: 'Bun', species: 'Rabbit', likes: 'hay' }); await sleep(500);
    check('an update from another phone keeps half-filled answers', await form() === 'None,about Mochi,2.1', await form());
    await pick(page, 'Bun');
    check('half-filled answers don\'t follow you to another pet', await form() === 'Normal,,', await form());
  },
  async redStays() {
    const old = (days, eating) => ({ species: 'Rabbit', health: [{ date: day(-days), at: Date.now() - days * 864e5, eating, poop: 'Normal', energy: 'Normal', pee: 'Normal', eyes: 'Normal', belly: 'Normal', breathing: 'Normal', signs: [], note: '', by: 'Ann' }] });
    const { page, root } = await home('red', { pets: { Redd: old(6, 'None'), Ambr: old(6, 'Less') } });
    const alerts = () => text(page, '#momentPrompts');
    check('a red check stays on Today until a newer one, with its date', await until(async () => /Redd: call your .*last checked/.test(await alerts()), 3000), await alerts());
    check('an old amber one doesn\'t', !/Ambr/.test(await alerts()), await alerts());
    const fine = old(0, 'Normal').health[0];
    await admin(d => updateDoc(doc(d, root + '/pets/p-redd'), { health: [...old(6, 'None').health, fine] }));
    check('a normal check clears it', await until(async () => !/Redd/.test(await alerts())), await alerts());
  },
  async removeFamily() {
    const { page, root } = await home('rmf', { data: { owners: ['rmf@x.com', 'ex@x.com'] } });
    await put(root + '/config/shares', { keys: { Mochi: 'K1' } });
    const asEx = as('ex@x.com');
    await setDoc(doc(asEx, root + '/grants/ex@x.com'), { keys: { Mochi: (await getDoc(doc(asEx, root + '/config/shares'))).data().keys.Mochi } });
    await page.click('#openSettings'); await page.locator('#ownersList li', { hasText: 'ex@x.com' }).locator('button').click();
    check('removing family is saved', await until(async () => (await read(root)).owners.join() === 'rmf@x.com'), await read(root));
    check('the warning says sitter links stop', page.dialogs.some(d => /sitter links will stop/.test(d)), page.dialogs);
    check('someone removed can\'t get back in with a sitter link they saw', !await allowed(getDocs(query(collection(asEx, root + '/pets'), where('name', '==', 'Mochi')))));
    check('no errors', !page.errors.length, page.errors);
  },
  async photosWait() {
    const { page, root } = await home('pho', { hash: '#moments', pets: { Mochi: { species: 'Rabbit' }, Bun: { species: 'Rabbit' } } });
    await pick(page, 'Mochi');
    // each photo takes 0.4 s to open, as on an old phone
    const jpg = Buffer.from(await page.evaluate(() => {
      const Real = Image, src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
      window.Image = function () { const i = new Real(); Object.defineProperty(i, 'src', { get: () => src.get.call(i), set: v => setTimeout(() => src.set.call(i, v), 400) }); return i; };
      const c = document.createElement('canvas'); c.width = c.height = 50; return c.toDataURL('image/jpeg').split(',')[1];
    }), 'base64');
    const files = k => Array.from({ length: k }, (_, i) => ({ name: i + '.jpg', mimeType: 'image/jpeg', buffer: jpg }));
    await page.click('#addFab'); await page.setInputFiles('#momentFiles', files(4)); await page.click('#cancelMoment');
    await page.click('#addFab');
    check('a cancelled moment doesn\'t hold up the next one', await page.isEnabled('#saveMoment'));
    await sleep(2200);
    check('or put its photos in it', await page.locator('#momentPreview img').count() === 0, await page.locator('#momentPreview img').count());
    await page.fill('#momentTitle', 'Beach'); await page.setInputFiles('#momentFiles', files(4));
    await page.click('#saveMoment');   // waits until the button can be pressed
    check('Save waits for every photo of a moment', await until(async () => (await readAll(root + '/moments'))[0]?.photos.length === 4), (await readAll(root + '/moments')).map(m => m.photos.length));
    check('and the button says Save again', await page.textContent('#saveMoment') === 'Save');
    await page.evaluate(() => { location.hash = 'info/health'; }); await page.click('#addFab'); await page.locator('#addMenu button', { hasText: 'Vet visit' }).click();
    await page.fill('#visitReason', 'x'); await page.setInputFiles('#visitFiles', files(3)); await page.click('#visitSheet button[type=submit]');
    check('and of a vet visit', await until(async () => (await readAll(root + '/records'))[0]?.photos.length === 3), (await readAll(root + '/records')).map(m => m.photos.length));
    await page.evaluate(() => { location.hash = 'info'; });
    await page.click('#editProfile'); await page.setInputFiles('#photoInput', files(1)); await pick(page, 'Bun'); await page.click('#editProfile'); await sleep(900);
    check('a photo still opening doesn\'t land on another pet', await page.isHidden('#cropFrame'));
    await page.setInputFiles('#photoInput', files(1)); await page.click('#profileForm button[type=submit]');
    check('and Save waits for a profile photo', await until(async () => !!(await read(root + '/pets/p-bun')).photo, 3000));
    check('no errors', !page.errors.length, page.errors);
  },
  async lateInvite() {
    const { page } = await home('late', {});
    await put('households/inviter', { owners: ['boss@x.com', 'late@x.com'] }); await put('households/inviter/pets/p-rex', { name: 'Rex' });
    const back = async () => { await page.reload(); await until(() => page.evaluate(() => !document.body.classList.contains('gated') || !!document.querySelector('.household-choice'))); return page.locator('.household-choice').count(); };
    check('an invite is offered to someone who already has a calendar', await back() === 2);
    if (!await page.locator('.household-choice').count()) return;
    await page.locator('.household-choice', { hasText: 'my own' }).click(); await open(page);
    check('but only once', await back() === 0);
    await put('households/inviter2', { owners: ['aunt@x.com', 'late@x.com'] });
    check('a later invite is offered too', await back() === 3, await page.locator('.household-choice').allTextContents());
    await page.locator('.household-choice', { hasText: 'boss' }).click(); await open(page);
    check('and opens the pets chosen', await until(() => page.evaluate(() => [...document.getElementById('viewPet').options].some(o => o.value === 'Rex'))));
    check('which then open by themselves', await back() === 0 && await until(() => page.evaluate(() => [...document.getElementById('viewPet').options].some(o => o.value === 'Rex'))));
  },
  async offlineMessage() {
    const { page } = await home('ofm', { events: { a: { pet: 'Mochi', type: 'feeding', date: day() } } });
    const online = on => page.evaluate(on => { Object.defineProperty(navigator, 'onLine', { value: on, configurable: true }); dispatchEvent(new Event(on ? 'online' : 'offline')); }, on);
    await online(true); await page.context().setOffline(true); await online(false);
    await page.locator('#monthList .donebox').first().click(); await sleep(800);
    check('"You\'re offline" stays while offline, even after a tick', /You're offline/.test(await text(page, '#status')), await text(page, '#status'));
    await page.context().setOffline(false); await online(true);
    check('and goes once back online', !await text(page, '#status'), await text(page, '#status'));
  },
  // ---- Sitters, start to finish, including a hostile one
  async sitter() {
    const { page, root } = await home('sit', { hash: '#info', pets: { Mochi: { species: 'Rabbit', allergies: 'nuts' }, Bun: { species: 'Cat' } },
      events: { f: { pet: 'Mochi', type: 'feeding', date: day(-2), repeat: 'daily', notes: 'One cup of pellets at 7pm, then syringe 0.3 ml of the pink medicine' }, g: { pet: 'Bun', type: 'feeding', date: day() } } });
    await pick(page, 'Mochi');
    await page.evaluate(() => { navigator.clipboard.writeText = async t => { window.__link = t; }; });
    await page.waitForFunction(() => !document.getElementById('shareSitter').hidden);
    await page.click('#petMore summary'); await page.click('#shareSitter');
    await page.waitForFunction(() => window.__link);
    const link = await page.evaluate(() => window.__link);
    await until(async () => await read(root + '/config/shares'));
    const s = await device();
    await s.goto(link);
    await s.waitForSelector('#monthList .donebox');
    check('a sitter can read a long note in full', await s.evaluate(() => { const n = document.querySelector('#monthList .notes'); return n.scrollHeight <= n.clientHeight + 1; }));
    await s.locator('#monthList .donebox').first().click();
    check('a sitter\'s tick reaches the owner', await until(async () => (await read(root + '/events/f')).doneBy?.[day()] === 'Sam'));
    check('a sitter sees only their pet', !(await s.evaluate(() => document.body.innerText)).includes('Bun'));
    await s.evaluate(() => { document.getElementById('healthCard').open = true; document.getElementById('healthMore').open = true; });
    await s.click('#saveHealth');
    check('a sitter\'s health check is saved', await until(async () => (await read(root + '/pets/p-mochi')).health?.length === 1));
    check('a sitter can\'t switch off health checks', await s.$$eval('.part', l => l.map(x => x.textContent).join()) === 'Month calendar,Coming up,Weight');
    await s.evaluate(() => { document.getElementById('monthFold').open = true; });
    await s.locator('#grid .cell[data-key="' + day(day().endsWith('-01') ? 1 : -1) + '"]').click();
    for (const p of ['Month calendar', 'Coming up']) await flip(s, p);
    check('a sitter can hide the month and coming up, and is back on today', !await seen(s, '#monthFold') && !await seen(s, '#upcomingFold') && await text(s, '#agendaTitle') === 'Today' && await seen(s, '#healthCard'), await text(s, '#agendaTitle'));
    await s.goto(SITE + '?sitter');
    check('My clients keeps its own Coming up', await until(() => seen(s, '#upcomingFold')));
    check('the pet is on the sitter\'s client list', await until(async () => (await text(s, '#clientCards')).includes('Mochi')));
    // Things only a tampered phone would send: they must not run as code or break the owner's app
    const evil = '<img src=x onerror="window.__pwned=1">';
    await admin(d => updateDoc(doc(d, root + '/events/f'), { doneBy: { [day()]: evil }, done: [day(), evil, 5] }));
    await admin(d => updateDoc(doc(d, root + '/pets/p-mochi'), { health: [{ date: day(), eating: evil, poop: evil, energy: evil, note: evil, by: { a: 1 }, at: 'soon', signs: 'x', pee: evil }, 7, null] }));
    await sleep(800);
    for (const t of ['home', 'calendar', 'info', 'info/health', 'moments', 'finances']) { await page.evaluate(h => { location.hash = h; }, t); await sleep(100); }
    check('nothing a sitter saves can run code in the owner\'s app', !await page.evaluate(() => window.__pwned));
    check('or break it', !page.errors.length, page.errors);
    await page.evaluate(() => { location.hash = 'info'; }); await page.evaluate(() => { document.getElementById('petMore').open = true; }); await page.click('#stopSharing');
    await until(async () => !(await read(root + '/config/shares')).keys?.Mochi);
    await s.goto(link);
    check('Stop sharing switches the link off', await until(async () => /doesn't work any more/.test(await text(s, '#status'))), await text(s, '#status'));
  }
};
const run = Object.entries(scenarios).filter(([k]) => !ONLY || ONLY.split(',').includes(k));
// A few at a time: each one is a whole browser window
const next = async () => { for (let s; (s = run.shift());) try { await s[1](); } catch (e) { check(s[0] + ' ran to the end', false, e.message.slice(0, 300)); } };
await Promise.all([next(), next(), next()]);
console.log(n - bad + '/' + n + ' passed');
await browser.close(); server.close(); await env.cleanup();
process.exit(bad ? 1 : 0);
