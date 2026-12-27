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

// Sitter links open households/{id} (see households-rules.test.mjs), never this old copy, even with a key that still matches
test("an old sitter link opens nothing here", async () => {
  await no(setDoc(doc(sitter, "grants/anon"), { keys: { Mochi: "k1" } }));
  await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), "grants/anon"), { keys: { Mochi: "k1" } }));
  await no(eventsOf(sitter, "Mochi"));
  await no(petOf(sitter, "Mochi"));
  await no(updateDoc(doc(sitter, "events/m"), { done: ["2026-12-22"] }));
  await no(updateDoc(doc(sitter, "pets/p-mochi"), { health: [] }));
});
