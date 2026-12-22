// Checks who can see and change what. Needs Java. From the repo folder:
//   npm i --no-save firebase@10 firebase-tools@14 @firebase/rules-unit-testing@3
//   npx firebase emulators:exec --only firestore --project demo-pets "node --test tests/rules.test.mjs"
import { test, before, after } from "node:test";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertSucceeds as ok, assertFails as no } from "@firebase/rules-unit-testing";
import { collection, deleteDoc, doc, getDoc, getDocs, query, setDoc, updateDoc, where } from "firebase/firestore";

let env, owner, stranger, sitter, visitor;
const eventsOf = (db, pet) => getDocs(query(collection(db, "events"), where("pet", "==", pet)));
const petOf = (db, pet) => getDocs(query(collection(db, "pets"), where("name", "==", pet)));

before(async () => {
  env = await initializeTestEnvironment({ projectId: "demo-pets",
    firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8") } });
  await env.clearFirestore();
  const as = (uid, token) => env.authenticatedContext(uid, token).firestore();
  owner = as("o", { email: "Owner@x.com", email_verified: true });
  stranger = as("s", { email: "stranger@x.com", email_verified: true });
  sitter = as("anon", {});
  visitor = env.unauthenticatedContext().firestore();
});
after(() => env.cleanup());

test("nothing opens before the calendar is claimed", async () => {
  await no(getDocs(collection(visitor, "events")));
  await no(setDoc(doc(stranger, "events/x"), { pet: "Mochi" }));
  await ok(getDoc(doc(visitor, "config/household")));
  await no(setDoc(doc(visitor, "config/household"), { owners: ["owner@x.com"] }));
  await no(setDoc(doc(stranger, "config/household"), { owners: ["owner@x.com"] }));
  await ok(setDoc(doc(owner, "config/household"), { owners: ["owner@x.com"] }));
});

test("only owners see and edit the calendar", async () => {
  await ok(setDoc(doc(owner, "events/m"), { pet: "Mochi", notes: "", done: [] }));
  await ok(setDoc(doc(owner, "events/t"), { pet: "Taro", notes: "", done: [] }));
  await ok(setDoc(doc(owner, "pets/p-mochi"), { name: "Mochi", vet: "Dr Tan" }));
  await ok(setDoc(doc(owner, "pets/p-taro"), { name: "Taro" }));
  await ok(setDoc(doc(owner, "records/r"), { pet: "Mochi" }));
  await ok(setDoc(doc(owner, "moments/a"), { pet: "Mochi" }));
  await ok(setDoc(doc(owner, "config/shares"), { keys: { Mochi: "k1" } }));
  for (const c of ["events", "pets", "records", "moments"]) {
    await ok(getDocs(collection(owner, c)));
    for (const db of [stranger, visitor, sitter]) await no(getDocs(collection(db, c)));
  }
  for (const db of [stranger, visitor, sitter]) {
    await no(getDoc(doc(db, "config/household")));
    await no(getDoc(doc(db, "config/shares")));
    await no(setDoc(doc(db, "config/household"), { owners: ["stranger@x.com"] }));
    await no(eventsOf(db, "Mochi"));
  }
});

test("a sitter's key opens one pet, for reading, ticking and health checks", async () => {
  await no(setDoc(doc(visitor, "grants/anon"), { keys: { Mochi: "k1" } }));
  await no(setDoc(doc(stranger, "grants/anon"), { keys: { Mochi: "k1" } }));
  await ok(setDoc(doc(sitter, "grants/anon"), { keys: { Mochi: "guess", Taro: "guess" } }));
  await no(eventsOf(sitter, "Mochi"));
  await ok(setDoc(doc(sitter, "grants/anon"), { keys: { Mochi: "k1", Taro: "guess" } }));
  await ok(eventsOf(sitter, "Mochi"));
  await ok(petOf(sitter, "Mochi"));
  await no(eventsOf(sitter, "Taro"));
  await no(petOf(sitter, "Taro"));
  await no(getDocs(collection(sitter, "events")));
  await no(getDocs(query(collection(sitter, "records"), where("pet", "==", "Mochi"))));
  await no(getDocs(query(collection(sitter, "moments"), where("pet", "==", "Mochi"))));
  await ok(updateDoc(doc(sitter, "events/m"), { done: ["2026-12-22"], doneBy: { "2026-12-22": "Sam" } }));
  await no(updateDoc(doc(sitter, "events/m"), { notes: "changed" }));
  await no(updateDoc(doc(sitter, "events/m"), { pet: "Taro" }));
  await no(updateDoc(doc(sitter, "events/t"), { done: ["2026-12-22"] }));
  await no(deleteDoc(doc(sitter, "events/m")));
  await ok(updateDoc(doc(sitter, "pets/p-mochi"), { health: [{ date: "2026-12-22" }] }));
  await no(updateDoc(doc(sitter, "pets/p-mochi"), { vet: "changed" }));
});

test("a link stops working when the owner stops sharing", async () => {
  await ok(setDoc(doc(owner, "config/shares"), { keys: {} }));
  await no(eventsOf(sitter, "Mochi"));
  await no(petOf(sitter, "Mochi"));
  await no(updateDoc(doc(sitter, "events/m"), { done: [] }));
});
