import assert from "node:assert/strict";
import { test } from "node:test";
import { createCaptureStore, draftRuler } from "../src/journal/capture-store.ts";

const object = "vessel";
function photo(ref) {
  return { location: "device", ref, width: 600, height: 420 };
}
let ticks = 0;
const clock = () => 1_000_000 + ticks++;

test("a late camera result is routed to the task that pressed the shutter, not the open anchor", () => {
  const store = createCaptureStore(clock);
  // Keeper starts a capture on the rim, then walks to the foot ring before the
  // camera promise resolves.
  const rim = store.openCamera({ objectId: object, anchorId: "rim" });
  const foot = store.openCamera({ objectId: object, anchorId: "foot" });
  assert.deepEqual(store.pendingFor(object).map(task => task.id), [rim.id, foot.id]);

  // The keeper is now looking at the foot ring when the rim photo returns.
  const resolved = store.resolveCamera(rim.id, photo("rim-shot.jpeg"));
  assert.equal(resolved?.anchorId, "rim");
  const rimDrafts = store.tasksFor(object, "rim");
  assert.equal(rimDrafts.length, 1);
  assert.equal(rimDrafts[0].media?.ref, "rim-shot.jpeg");
  // The foot ring capture is still pending and untouched.
  assert.deepEqual(store.pendingFor(object).map(task => task.id), [foot.id]);
  assert.equal(store.tasksFor(object, "foot").length, 0);
});

test("a returned photograph and the ruler entered afterwards stay with the original object and point", () => {
  const store = createCaptureStore(clock);
  const jar = store.openCamera({ objectId: "vessel", anchorId: "rim" });
  store.resolveCamera(jar.id, photo("jar-rim.jpeg"));
  // Meanwhile another object with an identically labelled anchor is opened.
  const plate = store.openSample({ objectId: "plate", anchorId: "fold" }, photo("paper.jpeg"));
  store.update(plate.id, { note: "paper draft" });

  // Marks made after switching back land on the jar draft, not the plate.
  const jarDraft = store.tasksFor("vessel", "rim")[0];
  store.update(jarDraft.id, { marks: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.2 }], mm: "20", verified: true });
  const marked = store.get(jarDraft.id);
  assert.equal(marked.objectId, "vessel");
  assert.equal(marked.anchorId, "rim");
  assert.equal(marked.media?.ref, "jar-rim.jpeg");
  assert.deepEqual(draftRuler(marked)?.from, { x: 0.1, y: 0.2 });
  // The other object's same-named anchor kept its own separate draft.
  assert.equal(store.tasksFor("plate", "fold")[0].media?.ref, "paper.jpeg");
  assert.equal(store.tasksFor("plate", "fold")[0].note, "paper draft");
});

test("reopening a capture for the same point keeps every draft independently markable", () => {
  const store = createCaptureStore(clock);
  const first = store.openSample({ objectId: object, anchorId: "rim" }, photo("a.jpeg"));
  const second = store.openSample({ objectId: object, anchorId: "rim" }, photo("b.jpeg"));
  store.update(first.id, { trace: [{ x: 0.1, y: 0.1 }, { x: 0.2, y: 0.2 }] });
  store.update(second.id, { mm: "15" });

  const drafts = store.tasksFor(object, "rim");
  assert.deepEqual(drafts.map(task => task.media?.ref), ["a.jpeg", "b.jpeg"]);
  assert.equal(drafts[0].trace.length, 2);
  assert.equal(drafts[1].trace.length, 0);
  assert.equal(drafts[1].mm, "15");
  // Continuing to mark the older draft never disturbs the newer one.
  store.update(first.id, { trace: [...drafts[0].trace, { x: 0.3, y: 0.3 }] });
  assert.equal(store.get(first.id).trace.length, 3);
  assert.equal(store.get(second.id).trace.length, 0);
});

test("withdrawing a pending capture makes a duplicate or late return unable to bring it back", () => {
  const store = createCaptureStore(clock);
  const task = store.openCamera({ objectId: object, anchorId: "rim" });
  store.withdraw(task.id);
  assert.equal(store.get(task.id)?.status, "withdrawn");

  // The camera promise settles twice (late return + duplicate callback).
  assert.equal(store.resolveCamera(task.id, photo("late.jpeg")), null);
  assert.equal(store.resolveCamera(task.id, photo("duplicate.jpeg")), null);
  assert.equal(store.get(task.id)?.status, "withdrawn");
  assert.equal(store.get(task.id)?.media, null);
  assert.equal(store.tasksFor(object, "rim").length, 0);
  assert.equal(store.pendingFor(object).length, 0);
});

test("a late return for one capture cannot overwrite another draft already in place", () => {
  const store = createCaptureStore(clock);
  const first = store.openCamera({ objectId: object, anchorId: "rim" });
  store.resolveCamera(first.id, photo("first.jpeg"));
  // A second capture for the same point is opened and already has a photo.
  const second = store.openSample({ objectId: object, anchorId: "rim" }, photo("second.jpeg"));

  // A duplicated late return for the first task must not replace anything.
  const duplicate = store.resolveCamera(first.id, photo("stale.jpeg"));
  assert.equal(duplicate, null);
  const refs = store.tasksFor(object, "rim").map(task => task.media?.ref);
  assert.deepEqual(refs, ["first.jpeg", "second.jpeg"]);
  assert.equal(store.get(second.id).media?.ref, "second.jpeg");
});

test("interleaved receipts, point switches and withdrawals across several objects resolve in order", () => {
  const store = createCaptureStore(clock);
  const jarRim = store.openCamera({ objectId: "vessel", anchorId: "rim" });
  const plateFold = store.openCamera({ objectId: "plate", anchorId: "fold" });
  const jarFoot = store.openCamera({ objectId: "vessel", anchorId: "foot" });

  store.withdraw(plateFold.id);
  store.resolveCamera(jarRim.id, photo("rim-1.jpeg"));
  // Plate's camera comes back late: it was withdrawn.
  assert.equal(store.resolveCamera(plateFold.id, photo("fold-late.jpeg")), null);
  // Keeper starts another rim capture while marking the first rim draft.
  const rimAgain = store.openCamera({ objectId: "vessel", anchorId: "rim" });
  store.update(jarRim.id, { verified: true, mm: "20", marks: [{ x: 0, y: 0 }, { x: 0.1, y: 0 }] });
  store.resolveCamera(jarFoot.id, photo("foot-1.jpeg"));
  store.withdraw(rimAgain.id);
  assert.equal(store.resolveCamera(rimAgain.id, photo("rim-2-late.jpeg")), null);

  const rimDrafts = store.tasksFor("vessel", "rim");
  assert.deepEqual(rimDrafts.map(task => task.media?.ref), ["rim-1.jpeg"]);
  assert.equal(rimDrafts[0].verified, true);
  assert.deepEqual(store.tasksFor("vessel", "foot").map(task => task.media?.ref), ["foot-1.jpeg"]);
  assert.equal(store.tasksFor("plate", "fold").length, 0);
  assert.equal(store.pendingFor("vessel").length, 0);
});

test("a saved draft is consumed and later callbacks for its task are ignored", () => {
  const store = createCaptureStore(clock);
  const task = store.openSample({ objectId: object, anchorId: "rim" }, photo("saved.jpeg") );
  store.consume(task.id);
  assert.equal(store.get(task.id), undefined);
  assert.equal(store.resolveCamera(task.id, photo("after-save.jpeg")), null);
  assert.equal(store.tasksFor(object, "rim").length, 0);
});

test("subscribers are notified only when the registry actually changes", () => {
  const store = createCaptureStore(clock);
  let calls = 0;
  store.subscribe(() => { calls++; });
  const task = store.openCamera({ objectId: object, anchorId: "rim" });
  assert.equal(calls, 1);
  // No-op operations do not wake listeners.
  store.withdraw("unknown-task");
  store.resolveCamera("unknown-task", photo("x.jpeg"));
  assert.equal(calls, 1);
  store.withdraw(task.id);
  assert.equal(calls, 2);
  store.resolveCamera(task.id, photo("late.jpeg"));
  assert.equal(calls, 2);
});
