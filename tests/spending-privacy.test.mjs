// Checks that a pet's spending never reaches a sitter link, and that moving it out of the profiles loses nothing.
// Drives the real index.html in a browser against the Firebase emulators, on made-up pets only.
// Run from the repo, with firebase-tools, @firebase/rules-unit-testing, firebase@10.12.2 and playwright in $NM (a node_modules folder)
// and an empty firebase.json naming firestore.rules and the auth (9099) and firestore (8080) emulators:
//   firebase emulators:exec --only firestore,auth --project pet-calendar-f3b82 "node tests/spending-privacy.test.mjs index.html"
// Pass an older index.html as a second file to compare what Finances shows, and to act as a phone that hasn't updated.
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import path from 'path';
import http from 'http';
const need = createRequire(path.resolve(process.env.NM || 'node_modules', 'x.js'));
const { initializeTestEnvironment } = need('@firebase/rules-unit-testing');
const fs = need('firebase/firestore');
const { chromium } = need('playwright');
const { doc, setDoc, getDoc, getDocs, collection } = fs;

const PROJECT = 'pet-calendar-f3b82', SITE = 'http://localhost:5010/';
const NEW = process.argv[2], OLD = process.argv[3];
const SECRET = 'SECRETHAY';
const REST = `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents`;
const env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 } });
let n = 0, bad = 0;
const check = (name, ok, extra = '') => { n++; if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : ' ' + extra)); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await fn()) return true; return false; };

// ---- Made-up data
const today = new Date().toLocaleDateString('en-CA');
const E = (id, amount, more = {}) => ({ id, date: today, amount, cat: 'Food', note: SECRET + ' ' + id, ...more });
const { id: _, ...noId } = E('x', 3.33);
const MOCHI = [E('a1', 42.9), E('a2', 10, { repeat: 'monthly', until: today }), E('s1', 5.01, { split: true }), E('visit-v1', 80, { cat: 'Vet' }), noId];
const BUN = [E('s1', 5, { split: true }), E('b1', 7.5)];
const ODD = [E('ok1', 1), 'SECRETHAY loose text', { amount: 'SECRETHAY not a number' }, null, E('c9', 2)];
const PETS = {
  'p-mochi': { name: 'Mochi', species: 'Rabbit', vet: 'Dr Tan', health: [{ date: today, eating: 'All', poop: 'Normal', energy: 'Normal' }], weights: [{ date: today, kg: 2 }], expenses: MOCHI },
  'p-bun': { name: 'Bun', species: 'Cat', expenses: BUN },
  'p-odd%20one': { name: 'Odd One', species: 'Dog', expenses: ODD },
  'p-maponly': { name: 'Maponly', expenses: E('m1', 9) },
  'p-none': { name: 'None', species: 'Dog' },
  'p-empty': { name: 'Empty', expenses: [] }
};
const KEYS = { Mochi: 'K1', Bun: 'K2', 'Odd One': 'K3', Maponly: 'K4', Empty: 'K5' };
const admin = fn => env.withSecurityRulesDisabled(c => fn(c.firestore()));
const read = async p => { let v; await admin(async d => { v = (await getDoc(doc(d, p))).data(); }); return v; };
const readAll = async p => { let v; await admin(async d => { v = Object.fromEntries((await getDocs(collection(d, p))).docs.map(x => [x.id, x.data()])); }); return v; };
async function seed(oldCopy = true) {
  await env.clearFirestore();
  await admin(async d => {
    const w = (p, v) => setDoc(doc(d, p), v);
    await w('config/household', { owners: ['char@x.com'] });
    await w('config/shares', { keys: KEYS });
    await w('households/main', { owners: ['char@x.com', 'fam@x.com'], copied: true });
    await w('households/main/config/shares', { keys: KEYS });
    await w('households/hb', { owners: ['bob@x.com'] });
    for (const root of oldCopy ? ['', 'households/main/'] : ['households/main/']) {
      for (const [id, v] of Object.entries(PETS)) await w(root + 'pets/' + id, v);
      await w(root + 'events/e1', { pet: 'Mochi', type: 'feeding', date: today, repeat: 'none', notes: 'pellets', done: [] });
      await w(root + 'records/v1', { pet: 'Mochi', date: today, clinic: 'Clinic', reason: 'Checkup', cost: 80, photos: [] });
    }
  });
}
const norm = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x);
const same = (a, b) => norm(a) === norm(b);
const sorted = l => l.map(norm).sort().join('\n');
const left = async root => Object.entries(await readAll(root + 'pets')).filter(([, v]) => 'expenses' in v).map(([k]) => k);
const moved = root => until(async () => !(await left(root)).length);
const listOf = v => [].concat(v ?? []).filter(x => x !== null);
async function allMoved(root) {   // every entry, exactly as it was, exactly once
  const rec = await readAll(root + 'records');
  return Object.entries(PETS).every(([id, p]) => sorted(listOf(rec['spend-' + id]?.expenses)) === sorted(listOf(p.expenses)));
}

// ---- Browsers
const browser = await chromium.launch();
const server = http.createServer((q, r) => r.setHeader('content-type', 'text/html; charset=utf-8').end(q.url.startsWith('/old') ? pageFor(OLD) : pageFor(NEW))).listen(5010);
const siteOf = file => SITE + (file === OLD ? 'old' : 'new');
function pageFor(file) {   // the real page, pointed at the emulators
  const html = readFileSync(file, 'utf8')
    .replace('getAuth, GoogleAuthProvider,', 'getAuth, connectAuthEmulator, signInWithCredential, GoogleAuthProvider,')
    .replace('import { initializeFirestore,', 'import { initializeFirestore, connectFirestoreEmulator,')
    .replace('  auth = getAuth(app);', `  auth = getAuth(app); connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
      window.__signIn = email => signInWithCredential(auth, GoogleAuthProvider.credential(JSON.stringify({ sub: email, email, email_verified: true })));`)
    .replace('persistentMultipleTabManager() }) });', 'persistentMultipleTabManager() }) }); connectFirestoreEmulator(db, "127.0.0.1", 8080);');
  if (!html.includes('connectFirestoreEmulator(db') || !html.includes('__signIn')) throw new Error('could not point the page at the emulators');
  return html;
}
async function device(file = NEW) {
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  await ctx.route('https://www.gstatic.com/firebasejs/10.12.2/*', r =>
    r.fulfill({ contentType: 'text/javascript', body: readFileSync(need.resolve('firebase/package.json').replace('package.json', path.basename(r.request().url())), 'utf8') }));
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  if (process.env.DEBUG) { page.on('requestfailed', r => console.log('reqfail', r.url().slice(0, 120), r.failure()?.errorText)); page.on('console', m => console.log('console', m.text().slice(0, 300))); }
  page.on('dialog', d => d.accept(d.type() === 'prompt' ? 'Sam' : undefined));
  return { ctx, page };
}
async function owner(file, email = 'char@x.com', before) {
  const d = await device(file);
  if (before) await before(d);
  await d.page.goto(siteOf(file) + '#finances');
  await d.page.waitForFunction(() => window.__signIn);
  await d.page.evaluate(e => window.__signIn(e), email);
  await d.page.waitForFunction(() => {   // family are asked before opening a calendar someone else set up
    document.querySelector('.household-choice')?.click();
    return !document.body.classList.contains('gated');
  }, null, { timeout: 20000 });
  await d.page.waitForFunction(() => document.getElementById('viewPet').options.length > 1, null, { timeout: 20000 });
  return d;
}
const pick = (page, pet) => page.evaluate(p => { const s = document.getElementById('viewPet'); s.value = p; s.dispatchEvent(new Event('change')); }, pet);
async function finances(page) {
  const out = {};
  for (const p of ['all', 'Mochi', 'Bun', 'Odd One', 'Maponly', 'None', 'Empty']) {
    await pick(page, p);
    out[p] = await page.evaluate(() => {
      const m = document.getElementById('spendMore'); if (!m.hidden && m.textContent !== 'Show fewer') m.click();
      return ['spendMonth', 'spendYear', 'spendCatList', 'spendList'].map(i => [...document.getElementById(i).querySelectorAll('li')].map(l => l.textContent).sort().join() || document.getElementById(i).textContent).join('|');   // the order of same-day costs may differ
    });
  }
  await pick(page, 'all');
  return out;
}
// Everything the browser's own storage holds: what Firebase really sent to that phone, shown or not
const onPhone = page => page.evaluate(async () => {
  let all = JSON.stringify({ ...localStorage });
  for (const { name } of await indexedDB.databases()) {
    const db = await new Promise((r, j) => { const q = indexedDB.open(name); q.onsuccess = () => r(q.result); q.onerror = j; });
    for (const s of db.objectStoreNames) all += JSON.stringify(await new Promise((r, j) => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result); q.onerror = j; }));
    db.close();
  }
  return all + document.documentElement.outerHTML.replace(/<script[\s\S]*?<\/script>/g, '');
});
async function sitterPhone(file, pet) {
  const d = await device(file);
  await d.page.goto(siteOf(file) + `?sitter=${encodeURIComponent(pet)}&k=${KEYS[pet]}&h=main`);
  let seen = '';
  await until(async () => (seen = await onPhone(d.page)).includes(`"${pet}"`) && seen.includes('p-' + encodeURIComponent(pet.toLowerCase()).replace(/%/g, '%')));
  await sleep(800);
  seen = await onPhone(d.page);
  await d.ctx.close();
  return seen;
}

// ---- A sitter who skips the app and asks the database directly, with every key they could have
async function anonToken() {
  const r = await (await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"returnSecureToken":true}' })).json();
  return { uid: r.localId, token: r.idToken };
}
async function attack(root, keys = KEYS) {
  const { uid, token } = await anonToken();
  const h = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
  const go = async (url, o = {}) => { const r = await fetch(url, { headers: h, ...o }); return { status: r.status, body: await r.text() }; };
  await go(`${REST}/${root}grants/${uid}`, { method: 'PATCH', body: JSON.stringify({ fields: { keys: { mapValue: { fields: Object.fromEntries(Object.entries(keys).map(([k, v]) => [k, { stringValue: v }])) } } } }) });
  const parent = REST + (root ? '/' + root.slice(0, -1) : '');
  const query = (from, where, extra = {}) => go(parent + ':runQuery', { method: 'POST', body: JSON.stringify({ structuredQuery: { from: [from], ...(where ? { where: { fieldFilter: { field: { fieldPath: where[0] }, op: 'EQUAL', value: { stringValue: where[1] } } } } : {}), ...extra } }) });
  const got = [];
  for (const [id, p] of Object.entries(PETS)) {
    const enc = encodeURIComponent(id);
    got.push(['profile ' + id, await go(`${REST}/${root}pets/${enc}`)]);
    got.push(['profile query ' + id, await query({ collectionId: 'pets' }, ['name', p.name])]);
    got.push(['only the spending field ' + id, await query({ collectionId: 'pets' }, ['name', p.name], { select: { fields: [{ fieldPath: 'expenses' }] } })]);
    got.push(['spending entry ' + id, await go(`${REST}/${root}records/spend-${enc}`)]);
    got.push(['records query ' + id, await query({ collectionId: 'records' }, ['pet', p.name])]);
    got.push(['events query ' + id, await query({ collectionId: 'events' }, ['pet', p.name])]);
    got.push(['write spending ' + id, await go(`${REST}/${root}records/spend-${enc}`, { method: 'PATCH', body: '{"fields":{"pet":{"stringValue":"x"}}}' })]);
    got.push(['write profile spending ' + id, await go(`${REST}/${root}pets/${enc}?updateMask.fieldPaths=expenses`, { method: 'PATCH', body: '{"fields":{"expenses":{"stringValue":"x"}}}' })]);
    got.push(['delete spending ' + id, await go(`${REST}/${root}records/spend-${enc}`, { method: 'DELETE' })]);
  }
  for (const c of ['pets', 'records', 'moments', 'events', 'config', 'grants']) {
    got.push(['list ' + c, await go(`${REST}/${root}${c}`)]);
    got.push(['query everything in ' + c, await query({ collectionId: c })]);
    got.push(['search all households for ' + c, await query({ collectionId: c, allDescendants: true })]);
  }
  got.push(['household', await go(`${REST}/${root || 'config/household/'}`.slice(0, -1))]);
  return got;
}
const leaks = got => got.filter(([, r]) => r.body.includes(SECRET)).map(([k]) => k);

// ==== 1. The old app leaks (proves these checks can see a leak)
let oldView;
if (OLD) {
  await seed();
  const o = await owner(OLD);
  await sleep(1500);
  oldView = await finances(o.page);
  await o.ctx.close();
  check('OLD app: sitter phone receives spending', (await sitterPhone(OLD, 'Mochi')).includes(SECRET));
  check('OLD app: direct read of the current calendar leaks', leaks(await attack('households/main/')).length > 0);
}

// ==== 2. The move, while a sitter who already has the old profile keeps the page open
await seed();
const held = await device();
await held.page.goto(siteOf(NEW) + '?sitter=Mochi&k=K1&h=main');
check('sitter phone holds spending before the move', await until(async () => (await onPhone(held.page)).includes(SECRET)));
const o = await owner(NEW);
check('current calendar: spending leaves every profile', await moved('households/main/'), await left('households/main/'));
check('old calendar: spending leaves every profile', await moved(''), await left(''));
check('current calendar: every entry arrived once, unchanged', await allMoved('households/main/'));
check('old calendar: every entry arrived once, unchanged', await allMoved(''));
for (const root of ['households/main/', '']) {
  const label = root ? 'current calendar: ' : 'old calendar: ';
  const now = await readAll(root + 'pets');
  check(label + 'rest of each profile unchanged', Object.entries(PETS).every(([id, { expenses, ...rest }]) => same(now[id], rest)));
}
check('old calendar is marked as done', await until(async () => (await read('households/main')).oldSpendingMoved === true));
await sleep(500);
if (oldView) {
  const now = await finances(o.page);
  // Maponly's spending is damaged on purpose: the old app hid it, the new one repairs and shows it
  check('Finances shows the same as before, for every pet', ['Mochi', 'Bun', 'Odd One', 'None', 'Empty'].every(p => now[p] === oldView[p]), '\n' + norm(oldView) + '\n' + norm(now));
  check('and that view had real content', oldView.all.includes(SECRET) && oldView.Mochi.includes('monthly'));
}
check('no "still in profiles" note once moved', await o.page.evaluate(() => document.getElementById('spendUnmoved').hidden));

// ==== 3. What a sitter can get
check('that sitter phone drops its saved copy', await until(async () => !(await onPhone(held.page)).includes(SECRET)));
await held.ctx.close();
for (const pet of Object.keys(KEYS)) {
  const seen = await sitterPhone(NEW, pet);
  check(`sitter phone for ${pet}: profile arrived, no spending`, seen.includes('p-') && !seen.includes(SECRET) && !seen.includes('expenses'));
}
for (const root of ['households/main/', '']) {
  const label = root ? 'current calendar: ' : 'old calendar: ';
  const before = norm(await readAll(root + 'records'));
  const got = await attack(root);
  check(`${label}${got.length} direct requests, no spending`, !leaks(got).length, leaks(got));
  // The rules no longer let any sitter link open the old calendar
  check(label + (root ? 'the key itself works (reads the profile)' : 'the key opens nothing'), got.find(([k]) => k === 'profile p-mochi')[1].body.includes('Dr Tan') === !!root);
  check(label + 'only its own profiles and events opened', got.filter(([k, r]) => /spending|records|list|everything|search|household/.test(k) && !k.startsWith('only') && r.status === 200).length === 0,
    got.filter(([k, r]) => /spending|records|list|everything|search|household/.test(k) && r.status === 200).map(x => x[0]));
  check(label + 'attempts to change spending did nothing', before === norm(await readAll(root + 'records')));
}

// ==== 4. Everyday use keeps spending out of the profiles
const page = o.page;
const spend = async id => listOf((await read('households/main/records/spend-' + id))?.expenses);
const clean = async what => check(what + ': profiles stay clean', !(await left('households/main/')).length, await left('households/main/'));
const fill = (f) => page.evaluate(f => { for (const [k, v] of Object.entries(f)) { const e = document.getElementById(k); e.value = v; e.dispatchEvent(new Event('change')); } }, f);
const save = async form => { await page.evaluate(f => document.getElementById(f).requestSubmit(), form); await sleep(1100); };
await pick(page, 'Mochi');
await page.evaluate(() => document.getElementById('addFab').click());
await fill({ spendAmount: '12.34', spendPet: 'Mochi', spendNote: SECRET + ' new' });
await save('spendForm');
check('add', await until(async () => (await spend('p-mochi')).some(x => x.amount === 12.34)));
await clean('add');
check('a cost just added shows without tapping See all', await page.evaluate(t => document.getElementById('spendList').textContent.includes(t), SECRET + ' new'));
const openRow = text => page.evaluate(t => [...document.querySelectorAll('#spendList li')].find(l => l.textContent.includes(t)).click(), text);
await openRow(SECRET + ' new');
await fill({ spendAmount: '20' });
await save('spendForm');
check('edit replaces the entry', await until(async () => { const l = (await spend('p-mochi')).filter(x => x.note === SECRET + ' new'); return l.length === 1 && l[0].amount === 20; }));
await clean('edit');
await openRow(SECRET + ' new');
await page.evaluate(() => document.getElementById('deleteSpend').click());
check('delete', await until(async () => !(await spend('p-mochi')).some(x => x.note === SECRET + ' new')));
await clean('delete');
await pick(page, 'all');
await page.evaluate(() => document.getElementById('addFab').click());
await fill({ spendAmount: '10', spendPet: 'all', spendNote: SECRET + ' shared' });
await save('spendForm');
check('split adds up over all six pets', await until(async () => {
  const l = Object.values(await readAll('households/main/records')).flatMap(r => listOf(r.expenses)).filter(x => x.note === SECRET + ' shared');
  return l.length === 6 && Math.round(l.reduce((t, x) => t + x.amount * 100, 0)) === 1000;
}));
await clean('split');
await pick(page, 'Mochi');
await page.evaluate(() => { document.querySelector('#visitsList article').click(); });
await fill({ visitCost: '99' });
await save('visitForm');
check('vet visit cost updates its one entry', await until(async () => { const l = (await spend('p-mochi')).filter(x => x.id === 'visit-v1'); return l.length === 1 && l[0].amount === 99; }));
await clean('vet visit');
const [dl] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.getElementById('downloadData').click())]);
const backup = readFileSync(await dl.path(), 'utf8');
check('backup file still includes spending', backup.includes(SECRET + ' a1'));
check('backup counts vet records, not spending lists', (await page.textContent('#backupMsg')).includes('1 vet record,'), await page.textContent('#backupMsg'));
await pick(page, 'Bun');
await page.evaluate(() => document.getElementById('deletePet').click());
check('deleting a pet deletes its spending', await until(async () => !(await read('households/main/records/spend-p-bun')) && !(await read('households/main/pets/p-bun'))));

// ==== 5. A phone still on the old version writes to a profile; the updated one clears it
if (OLD) {
  const old = await owner(OLD, 'fam@x.com');
  await pick(old.page, 'Mochi');
  await old.page.evaluate(s => {
    document.getElementById('addFab').click();
    for (const [k, v] of Object.entries({ spendAmount: '33', spendPet: 'Mochi', spendNote: s + ' stale' })) document.getElementById(k).value = v;
    document.getElementById('spendForm').requestSubmit();
  }, SECRET);
  check('old version writes, updated version moves it', await until(async () => (await spend('p-mochi')).some(x => x.amount === 33) && !(await left('households/main/')).length));
  await old.ctx.close();
}

// ==== 6. No signal
await o.ctx.setOffline(true);
await pick(page, 'Mochi');
await page.evaluate(() => { location.hash = '#finances'; });
await sleep(200);
await page.evaluate(() => document.getElementById('addFab').click());
await fill({ spendAmount: '44', spendPet: 'Mochi', spendNote: SECRET + ' offline' });
await save('spendForm');
check('offline add shows straight away', (await page.textContent('#spendList')).includes(SECRET + ' offline'));
await o.ctx.setOffline(false);
check('and is saved privately on reconnect', await until(async () => (await spend('p-mochi')).some(x => x.amount === 44), 40000));
await clean('offline add');
check('no script errors', !page.errors.length, page.errors);
await o.ctx.close();

// ==== 7. Interrupted moves: the app is killed at a random moment, over and over; nothing may be lost or doubled
const total = sorted(Object.values(PETS).flatMap(p => listOf(p.expenses)));
const everywhere = async root => {   // read in one go, so a move can't slip between the two reads
  let l = [];
  await admin(d => fs.runTransaction(d, async t => {
    l = [];
    for (const id of Object.keys(PETS)) {
      l.push(...listOf((await t.get(doc(d, root + 'pets/' + id))).data()?.expenses), ...listOf((await t.get(doc(d, root + 'records/spend-' + id))).data()?.expenses));
    }
  }));
  return sorted(l);
};
const ROUNDS = 12;
let intact = 0, partial = 0;
for (let i = 0; i < ROUNDS; i++) {
  await seed(false);
  let commits = 0;
  const d = await owner(NEW, 'char@x.com', x => x.ctx.route(/documents:commit|:commit/, async r => {
    if (++commits > i % 6) return r.abort();   // signal dies after a few saves
    await r.continue();
  }));
  await sleep(100 + i * 60);
  await d.ctx.close();   // app killed
  const l = await left('households/main/');
  if (l.length && l.length < 5) partial++;
  if (await everywhere('households/main/') === total) intact++;
}
check(`${ROUNDS} interrupted moves: every entry still there exactly once`, intact === ROUNDS, `${intact}/${ROUNDS}`);
check('some of those really stopped half way', partial > 0, String(partial));
// The save lands but the phone never hears back, so it tries again
await seed(false);
let lost = 0;
const deaf = await owner(NEW, 'char@x.com', x => x.ctx.route(/:commit/, async r => { if (lost++ < 6) { await r.fetch(); return r.abort(); } await r.continue(); }));
check('saves whose replies were lost: every entry once', await moved('households/main/') && await allMoved('households/main/') && lost > 0);
await deaf.ctx.close();
const blocked = await owner(NEW, 'char@x.com', async x => { await seed(false); await x.ctx.route(/:commit/, r => r.abort()); });
check('a stuck move says so in Finances', await until(() => blocked.page.evaluate(() => !document.getElementById('spendUnmoved').hidden)));
await blocked.ctx.close();
const oldStuck = await owner(NEW, 'char@x.com', async x => {
  await seed();
  await admin(async d => { for (const [id, { expenses, ...rest }] of Object.entries(PETS)) await setDoc(doc(d, 'households/main/pets/' + id), rest); });
  await x.ctx.route(/:commit/, r => r.abort());
});
check('so does a stuck move in the old calendar', await until(() => oldStuck.page.evaluate(() => !document.getElementById('spendUnmoved').hidden)));
await oldStuck.ctx.close();
await seed(false);
let allowed = 0;
const half = await owner(NEW, 'char@x.com', x => x.ctx.route(/:commit/, r => ++allowed > 2 ? r.abort() : r.continue()));
await until(async () => (await left('households/main/')).length < 5);
await half.ctx.close();
check('a move stopped half way leaves some behind', (await left('households/main/')).length > 0);
const again = await owner(NEW);
check('opening the app again finishes the move', await moved('households/main/') && await allMoved('households/main/'));
await again.ctx.close();

// ==== 8. Several devices moving at the same time, then opening again
await seed();
const many = await Promise.all(['char@x.com', 'fam@x.com', 'char@x.com', 'fam@x.com'].map(e => owner(NEW, e)));
check('four devices at once: moved', await moved('households/main/') && await moved(''));
await sleep(1500);
check('four devices at once: every entry once, both calendars', await allMoved('households/main/') && await allMoved(''));
await Promise.all(many.map(d => d.ctx.close()));
const last = norm(await readAll('households/main/records'));
const re = await owner(NEW);
await sleep(1500);
check('opening again changes nothing', last === norm(await readAll('households/main/records')));
await re.ctx.close();

// ==== 9. Links that were switched off, and other households
await admin(async d => { await setDoc(doc(d, 'households/main/config/shares'), { keys: {} }); });
const off = await attack('households/main/');
check('a switched-off link opens nothing', off.every(([, r]) => r.status !== 200), off.filter(([, r]) => r.status === 200).map(x => x[0]));
const stranger = env.authenticatedContext('bob', { email: 'bob@x.com', email_verified: true }).firestore();
check('another owner cannot open it', await getDoc(doc(stranger, 'households/main/records/spend-p-mochi')).then(() => false, () => true));

console.log(`\n${n - bad}/${n} passed`);
await browser.close();
server.close();
await env.cleanup();
process.exit(bad ? 1 : 0);
