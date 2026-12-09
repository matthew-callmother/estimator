"use strict";

const assert = require("node:assert/strict");
const {
  slugFromPath, sessionsBySlug, median, scorePosts, unmatchedPaths, writePopularity, getGoogleAccessToken
} = require("../lib/ga4-popularity");

assert.equal(slugFromPath("/blogs/water-heater-guide"), "water-heater-guide");
assert.equal(slugFromPath("/blogs/Water-Heater-Guide/"), "water-heater-guide");
assert.equal(slugFromPath("/blogs/water-heater-guide?utm_source=x"), "water-heater-guide");
assert.equal(slugFromPath("/blogs/"), "");
assert.equal(slugFromPath("/services/drains"), "");

const totals = sessionsBySlug([
  { path: "/blogs/a", sessions: 100 },
  { path: "/blogs/a/", sessions: 5 },
  { path: "/blogs/b", sessions: 40 },
  { path: "/blogs/orphan", sessions: 70 },
  { path: "/blogs/", sessions: 999 }
]);
assert.equal(totals.get("a"), 105);
assert.equal(totals.has(""), false);

assert.equal(median([]), 0);
assert.equal(median([5, 1, 3]), 3);
assert.equal(median([1, 2, 3, 4]), 3);

const now = Date.parse("2026-12-09T00:00:00Z");
const posts = [
  { id: "rec1", slug: "a", publishDate: "2025-01-01", current: 105 },
  { id: "rec2", slug: "b", publishDate: "2025-06-01", current: null },
  { id: "rec3", slug: "c", publishDate: "2024-01-01", current: 3 },
  { id: "rec4", slug: "new-post", publishDate: "2026-12-01", current: null },
  { id: "rec5", slug: "tie-newer", publishDate: "2025-08-01", current: null }
];
totals.set("tie-newer", 40);
const { scored, floor } = scorePosts(posts, totals, { now, newPostDays: 60 });
// Established posts: a=105, b=40, c=0 (missing), tie-newer=40 -> median 40.
assert.equal(floor, 40);
assert.deepEqual(scored.map((post) => post.slug), ["a", "new-post", "tie-newer", "b", "c"]);
assert.equal(scored.find((post) => post.slug === "c").popularity, 0);
assert.equal(scored.find((post) => post.slug === "new-post").floored, true);
assert.equal(scored[0].rank, 1);
assert.deepEqual(unmatchedPaths(totals, posts), [{ slug: "orphan", sessions: 70 }]);

(async () => {
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body) });
    return { ok: true, json: async () => ({}) };
  };
  const write = await writePopularity({ token: "t", popularityField: "fldPop", scored });
  assert.equal(write.unchanged, 1); // "a" already holds 105.
  assert.equal(write.updated, 4);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].body.records[0], { id: scored[1].id, fields: { fldPop: scored[1].popularity } });

  const authCalls = [];
  global.fetch = async (url, options) => {
    authCalls.push({ url, body: JSON.parse(options.body), auth: options.headers.Authorization });
    if (url.startsWith("https://sts.")) return { ok: true, json: async () => ({ access_token: "federated" }) };
    return { ok: true, json: async () => ({ accessToken: "impersonated" }) };
  };
  const env = {
    GCP_PROJECT_NUMBER: "123", GCP_WORKLOAD_IDENTITY_POOL_ID: "vercel",
    GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID: "vercel", GCP_SERVICE_ACCOUNT_EMAIL: "sa@p.iam.gserviceaccount.com"
  };
  assert.equal(await getGoogleAccessToken("oidc", env), "impersonated");
  assert.equal(authCalls[0].body.audience,
    "//iam.googleapis.com/projects/123/locations/global/workloadIdentityPools/vercel/providers/vercel");
  assert.equal(authCalls[0].body.subjectToken, "oidc");
  assert.equal(authCalls[1].auth, "Bearer federated");
  await assert.rejects(getGoogleAccessToken("", env), /OIDC/);
  console.log("popularity sync tests passed");
})().catch((error) => { console.error(error); process.exit(1); });
