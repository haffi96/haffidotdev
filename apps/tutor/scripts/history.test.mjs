import assert from "node:assert/strict";
import test from "node:test";

const origin = "http://localhost:8787";

async function browser() {
  const page = await fetch(origin);
  const cookie = page.headers.get("set-cookie").split(";")[0];
  await page.body.cancel();
  return async (path, method = "GET", body) => {
    const response = await fetch(origin + path, {
      method,
      body,
      headers: { Origin: origin, Cookie: cookie },
    });
    assert.equal(response.status, 200);
    return response.json();
  };
}

test("separate OpenCode lessons can be resumed and deleted within one browser", async (t) => {
  const [first, other] = await Promise.all([browser(), browser()]);
  const a = crypto.randomUUID();
  const b = crypto.randomUUID();
  const path = (id) => "/lesson/latin?session=" + id;
  t.after(async () => {
    for (const id of [a, b]) await first(path(id), "DELETE");
  });

  assert.deepEqual(await first("/history"), []);
  const original = await first(path(a), "POST", "How do you say window?");
  const next = await first(path(b), "POST", "Teach me to say hello.");
  assert.equal(next.filter((message) => message.role === "user").length, 1);
  assert.deepEqual(
    (await first("/history")).map(({ id, language, title }) => [id, language, title]),
    [
      [b, "latin", "Teach me to say hello."],
      [a, "latin", "How do you say window?"],
    ],
  );
  assert.deepEqual(await first(path(a)), original);
  assert.deepEqual(await first("/lesson/farsi?session=" + a), []);
  assert.deepEqual(await other(path(a)), []);
  await other(path(a), "DELETE");
  assert.deepEqual(await first(path(a)), original);
  await first(path(b), "DELETE");
  assert.deepEqual(await first(path(b)), []);
  assert.deepEqual(await first("/lesson/latin"), original);
  assert.deepEqual(
    (await first("/history")).map((item) => item.id),
    [a],
  );
});
