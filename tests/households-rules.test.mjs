// Firestore rules checks for households. Run: npx firebase emulators:exec --only firestore --project demo-pp "node tests/households-rules.test.mjs firestore.rules"
// (needs firebase-tools, @firebase/rules-unit-testing and firebase@10 installed next to it)
import { initializeTestEnvironment, assertSucceeds as ok, assertFails as no } from '@firebase/rules-unit-testing';
import { readFileSync } from 'fs';
import { doc, setDoc, getDoc, getDocs, updateDoc, collection, query, where, deleteDoc } from 'firebase/firestore';
const env = await initializeTestEnvironment({ projectId: 'demo-pp', firestore: { rules: readFileSync(process.argv[2], 'utf8'), host: '127.0.0.1', port: 8080 } });
await env.clearFirestore();
const u = (email, uid = email) => env.authenticatedContext(uid, { email, email_verified: true }).firestore();
const char = u('char@x.com'), fam = u('fam@x.com'), bob = u('bob@x.com'), unver = env.authenticatedContext('nv', { email: 'nv@x.com', email_verified: false }).firestore();
const sitter = env.authenticatedContext('sit1', { firebase: { sign_in_provider: 'anonymous' } }).firestore();
const anon = env.unauthenticatedContext().firestore();
let n = 0, bad = 0;
const t = async (name, p) => { n++; try { await p; } catch (e) { bad++; console.log('FAIL', name, e.message.slice(0, 150)); } };
await env.withSecurityRulesDisabled(async c => {
  const d = c.firestore();
  await setDoc(doc(d, 'config/household'), { owners: ['char@x.com', 'fam@x.com'] });
  await setDoc(doc(d, 'pets/p-mochi'), { name: 'Mochi' });
  await setDoc(doc(d, 'lab-config/household'), { owners: ['char@x.com'] });
});
// legacy still readable by its owners
await t('legacy owner read', ok(getDoc(doc(char, 'pets/p-mochi'))));
await t('legacy stranger read', no(getDoc(doc(bob, 'pets/p-mochi'))));
// migration household
await t('stranger cannot squat main', no(setDoc(doc(bob, 'households/main'), { owners: ['bob@x.com'] })));
await t('stranger cannot create main as legacy', no(setDoc(doc(bob, 'households/main'), { owners: ['char@x.com', 'fam@x.com'] })));
await t('char cannot create main with other owners', no(setDoc(doc(char, 'households/main'), { owners: ['char@x.com'] })));
await t('char creates main with legacy owners', ok(setDoc(doc(char, 'households/main'), { owners: ['char@x.com', 'fam@x.com'] })));
await t('char copies pet', ok(setDoc(doc(char, 'households/main/pets/p-mochi'), { name: 'Mochi' })));
await t('fam reads', ok(getDoc(doc(fam, 'households/main/pets/p-mochi'))));
await t('fam finds household by query', ok(getDocs(query(collection(fam, 'households'), where('owners', 'array-contains', 'fam@x.com')))));
await t('bob cannot query others', no(getDocs(query(collection(bob, 'households'), where('owners', 'array-contains', 'char@x.com')))));
await t('bob query own (empty) ok', ok(getDocs(query(collection(bob, 'households'), where('owners', 'array-contains', 'bob@x.com')))));
await t('bob cannot list all', no(getDocs(collection(bob, 'households'))));
// new owner
await t('bob creates own', ok(setDoc(doc(bob, 'households/hb'), { owners: ['bob@x.com'] })));
await t('bob cannot create with char', no(setDoc(doc(bob, 'households/hb2'), { owners: ['bob@x.com', 'char@x.com'] })));
await t('unverified cannot create', no(setDoc(doc(unver, 'households/hn'), { owners: ['nv@x.com'] })));
await t('bob writes own pet', ok(setDoc(doc(bob, 'households/hb/pets/p-mochi'), { name: 'Mochi' })));
await t('bob cannot read char pet', no(getDoc(doc(bob, 'households/main/pets/p-mochi'))));
await t('char cannot read bob pet', no(getDoc(doc(char, 'households/hb/pets/p-mochi'))));
await t('bob cannot add self to main', no(updateDoc(doc(bob, 'households/main'), { owners: ['char@x.com', 'bob@x.com'] })));
await t('bob adds fam to own', ok(updateDoc(doc(bob, 'households/hb'), { owners: ['bob@x.com', 'fam@x.com'] })));
await t('fam cannot remove whoever set it up', no(updateDoc(doc(fam, 'households/hb'), { owners: ['fam@x.com'] })));
await t('cannot empty owners', no(updateDoc(doc(bob, 'households/hb'), { owners: [] })));
await t('anon reads nothing', no(getDoc(doc(anon, 'households/main'))));
await t('unknown collection denied', no(setDoc(doc(char, 'households/main/junk/1'), { a: 1 })));
// sitter
await t('owner sets shares', ok(setDoc(doc(char, 'households/main/config/shares'), { keys: { Mochi: 'K1' } })));
await t('sitter cannot read shares', no(getDoc(doc(sitter, 'households/main/config/shares'))));
await t('owner adds event', ok(setDoc(doc(char, 'households/main/events/e1'), { pet: 'Mochi', type: 'feeding', date: '2026-12-01', done: [] })));
await t('owner adds other event', ok(setDoc(doc(char, 'households/main/events/e2'), { pet: 'Bun', type: 'feeding', date: '2026-12-01' })));
await t('sitter without grant cannot read', no(getDocs(query(collection(sitter, 'households/main/events'), where('pet', '==', 'Mochi')))));
await t('sitter wrong key grant', ok(setDoc(doc(sitter, 'households/main/grants/sit1'), { keys: { Mochi: 'WRONG' } })));
await t('sitter wrong key cannot read', no(getDocs(query(collection(sitter, 'households/main/events'), where('pet', '==', 'Mochi')))));
await t('sitter right key grant', ok(setDoc(doc(sitter, 'households/main/grants/sit1'), { keys: { Mochi: 'K1' } })));
await t('sitter reads Mochi events', ok(getDocs(query(collection(sitter, 'households/main/events'), where('pet', '==', 'Mochi')))));
await t('sitter reads Mochi pet', ok(getDocs(query(collection(sitter, 'households/main/pets'), where('name', '==', 'Mochi')))));
await t('sitter cannot read all events', no(getDocs(collection(sitter, 'households/main/events'))));
await t('sitter cannot read Bun', no(getDoc(doc(sitter, 'households/main/events/e2'))));
await t('sitter ticks', ok(updateDoc(doc(sitter, 'households/main/events/e1'), { done: ['2026-12-01'], doneBy: { '2026-12-01': 'Sam' } })));
await t('sitter cannot edit notes', no(updateDoc(doc(sitter, 'households/main/events/e1'), { notes: 'x' })));
await t('sitter health check', ok(updateDoc(doc(sitter, 'households/main/pets/p-mochi'), { health: [{ date: '2026-12-01' }] })));
await t('sitter cannot rename pet', no(updateDoc(doc(sitter, 'households/main/pets/p-mochi'), { name: 'X' })));
await t('sitter cannot read household', no(getDoc(doc(sitter, 'households/main'))));
await t('other sitter cannot write my grant', no(setDoc(doc(env.authenticatedContext('sit2', {}).firestore(), 'households/main/grants/sit1'), { keys: {} })));
await t('sitter key from main does not open hb', no(getDocs(query(collection(sitter, 'households/hb/pets'), where('name', '==', 'Mochi')))));
// stop sharing
await t('owner stops sharing', ok(setDoc(doc(char, 'households/main/config/shares'), { keys: {} })));
await t('sitter loses access', no(getDocs(query(collection(sitter, 'households/main/events'), where('pet', '==', 'Mochi')))));
// lab
await t('lab main', ok(setDoc(doc(char, 'lab-households/main'), { owners: ['char@x.com'] })));
await t('removed member loses access', ok(updateDoc(doc(char, 'households/main'), { owners: ['char@x.com'] })));
await t('fam now locked out', no(getDoc(doc(fam, 'households/main/pets/p-mochi'))));
await t('owner deletes pet', ok(deleteDoc(doc(char, 'households/main/pets/p-mochi'))));
console.log(n - bad + '/' + n + ' passed');
await env.cleanup();
