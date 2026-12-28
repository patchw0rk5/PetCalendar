// Bugs and security gaps found in the Dec 2026 check of the whole app, each kept as a test on made-up pets.
// Drives the real index.html in a browser against the Firebase emulators. Needs the same setup as spending-privacy.test.mjs:
//   NM=<node_modules> firebase emulators:exec --only firestore,auth --project pet-calendar-f3b82 "node tests/bug-hunt.test.mjs index.html"
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import path from 'path';
import http from 'http';
const need = createRequire(path.resolve(process.env.NM || 'node_modules', 'x.js'));
const { initializeTestEnvironment } = need('@firebase/rules-unit-testing');
const { doc, setDoc, getDoc, getDocs, updateDoc, collection } = need('firebase/firestore');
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
let broken = true;   // the server's first answer for /flaky.js is an error, to test what the service worker keeps
const server = http.createServer((q, r) => {
  if (q.url === '/sw.js') return r.setHeader('content-type', 'text/javascript').end(readFileSync(path.join(path.dirname(FILE), 'sw.js')));
  if (q.url === '/flaky.js') { r.statusCode = broken ? 503 : 200; broken = false; return r.end('x'); }
  if (/^\/(manifest|icons)/.test(q.url)) return r.end('x');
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

const scenarios = {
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
    await s.goto(SITE + '?sitter');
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
