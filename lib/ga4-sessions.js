"use strict";

// Weekly GA4 Sessions (30d): landing-page sessions per /blogs/{slug} and /quizzes/{slug},
// written to the Airtable Blogs and Quizzes tables.
// Google auth is keyless: the Vercel OIDC token is exchanged through Workload Identity
// Federation for a short-lived token that impersonates the GA4 service account.

const AIRTABLE_BASE_ID = "appx1LiCRhH04xhC4";
const BLOGS_TABLE_ID = "tbl6WEQUfvtQ5aktN";
const FIELDS = {
  slug: "flde9iYNAuGfBjnJL",
  publishDate: "fldqeVhorSoQ12lRt",
  webflowStatus: "fld3AB85ksIcrNpvD"
};
const BLOG_PREFIX = "/blogs/";
// Each synced table: where its pages live on the site and which Airtable fields to read.
// Quizzes have no status or publish date, so every quiz with a slug is scored.
const TARGETS = {
  blogs: { tableId: BLOGS_TABLE_ID, prefix: BLOG_PREFIX, slugField: FIELDS.slug,
    publishDateField: FIELDS.publishDate, statusField: FIELDS.webflowStatus },
  quizzes: { tableId: "tblJvmGvob6CBUvpq", prefix: "/quizzes/", slugField: "fldLThu2tAYs5ZDr4" }
};
const DAY_MS = 86400000;

async function getGoogleAccessToken(oidcToken, env = process.env) {
  if (!oidcToken) throw new Error("No Vercel OIDC token. Check that OIDC federation is enabled on the project.");
  const projectNumber = requireEnv(env, "GCP_PROJECT_NUMBER");
  const poolId = requireEnv(env, "GCP_WORKLOAD_IDENTITY_POOL_ID");
  const providerId = requireEnv(env, "GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID");
  const serviceAccount = requireEnv(env, "GCP_SERVICE_ACCOUNT_EMAIL");
  const audience = `//iam.googleapis.com/projects/${projectNumber}/locations/global/workloadIdentityPools/${poolId}/providers/${providerId}`;

  const stsResponse = await fetch("https://sts.googleapis.com/v1/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({
      grantType: "urn:ietf:params:oauth:grant-type:token-exchange",
      audience,
      scope: "https://www.googleapis.com/auth/cloud-platform",
      requestedTokenType: "urn:ietf:params:oauth:token-type:access_token",
      subjectTokenType: "urn:ietf:params:oauth:token-type:jwt",
      subjectToken: oidcToken
    })
  });
  const sts = await stsResponse.json().catch(() => ({}));
  if (!stsResponse.ok || !sts.access_token) {
    throw new Error(`Google STS exchange failed (${stsResponse.status}): ${sts.error_description || sts.error || "no token"}`);
  }

  const impersonation = await fetch(
    `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(serviceAccount)}:generateAccessToken`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${sts.access_token}` },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ scope: ["https://www.googleapis.com/auth/analytics.readonly"], lifetime: "600s" })
    }
  );
  const impersonated = await impersonation.json().catch(() => ({}));
  if (!impersonation.ok || !impersonated.accessToken) {
    throw new Error(`Service account impersonation failed (${impersonation.status}): ${impersonated.error?.message || "no token"}`);
  }
  return impersonated.accessToken;
}

async function fetchLandingPageSessions({ accessToken, propertyId, lookbackDays, prefix = BLOG_PREFIX }) {
  const response = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(30000),
    body: JSON.stringify({
      dateRanges: [{ startDate: `${lookbackDays}daysAgo`, endDate: "yesterday" }],
      dimensions: [{ name: "landingPage" }],
      metrics: [{ name: "sessions" }],
      dimensionFilter: {
        filter: { fieldName: "landingPage", stringFilter: { matchType: "BEGINS_WITH", value: prefix, caseSensitive: false } }
      },
      limit: 100000
    })
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`GA4 runReport failed (${response.status}): ${body.error?.message || "unknown error"}`);
  return (body.rows || []).map((row) => ({
    path: row.dimensionValues[0].value,
    sessions: Number(row.metricValues[0].value) || 0
  }));
}

function slugFromPath(path, prefix = BLOG_PREFIX) {
  const clean = String(path || "").split(/[?#]/)[0].trim().toLowerCase();
  if (!clean.startsWith(prefix)) return "";
  return clean.slice(prefix.length).replace(/\/+$/, "").split("/")[0];
}

function sessionsBySlug(rows, prefix = BLOG_PREFIX) {
  const totals = new Map();
  for (const row of rows) {
    const slug = slugFromPath(row.path, prefix);
    if (!slug) continue;
    totals.set(slug, (totals.get(slug) || 0) + row.sessions);
  }
  return totals;
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

// Field value = landing-page sessions. Missing data counts as 0. Posts younger than
// newPostDays get at least the median of established posts so they land mid-pack.
function scorePosts(posts, totals, { now = Date.now(), newPostDays = 30 } = {}) {
  const withSessions = posts.map((post) => {
    const published = post.publishDate ? Date.parse(post.publishDate) : NaN;
    const ageDays = Number.isFinite(published) ? Math.floor((now - published) / DAY_MS) : null;
    const isNew = ageDays !== null && ageDays < newPostDays;
    return { ...post, sessions: totals.get(post.slug.toLowerCase()) || 0, ageDays, isNew };
  });
  const floor = median(withSessions.filter((post) => !post.isNew).map((post) => post.sessions));
  const scored = withSessions.map((post) => ({
    ...post,
    fieldValue: post.isNew ? Math.max(post.sessions, floor) : post.sessions,
    floored: post.isNew && post.sessions < floor
  }));
  scored.sort((a, b) => b.fieldValue - a.fieldValue
    || String(b.publishDate || "").localeCompare(String(a.publishDate || ""))
    || a.slug.localeCompare(b.slug));
  scored.forEach((post, index) => { post.rank = index + 1; });
  return { scored, floor };
}

function unmatchedPaths(totals, posts, limit = 15) {
  const known = new Set(posts.map((post) => post.slug.toLowerCase()));
  return [...totals.entries()]
    .filter(([slug]) => !known.has(slug))
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([slug, sessions]) => ({ slug, sessions }));
}

async function fetchActiveBlogs({ token, sessionsField, target = TARGETS.blogs }) {
  const posts = [];
  let offset;
  do {
    const params = new URLSearchParams({ returnFieldsByFieldId: "true", pageSize: "100" });
    for (const field of [target.slugField, target.publishDateField, target.statusField, sessionsField]) {
      if (field) params.append("fields[]", field);
    }
    if (offset) params.set("offset", offset);
    const response = await fetch(`https://api.airtable.com/v0/${AIRTABLE_BASE_ID}/${target.tableId}?${params}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20000)
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`Airtable read failed (${response.status}): ${body.error?.message || body.error?.type || "unknown"}`);
    for (const record of body.records || []) {
      if (target.statusField && record.fields[target.statusField] !== "Active") continue;
      posts.push({
        id: record.id,
        slug: String(record.fields[target.slugField] || "").trim(),
        publishDate: (target.publishDateField && record.fields[target.publishDateField]) || null,
        current: sessionsField ? record.fields[sessionsField] ?? null : null
      });
    }
    offset = body.offset;
  } while (offset);
  return posts.filter((post) => post.slug);
}

async function writeSessions({ token, sessionsField, scored, tableId = BLOGS_TABLE_ID }) {
  const changed = scored.filter((post) => post.current !== post.fieldValue);
  for (let i = 0; i < changed.length; i += 10) {
    const batch = changed.slice(i, i + 10);
    const response = await fetch(`https://api.airtable.com/v0/${AIRTABLE_BASE_ID}/${tableId}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify({
        records: batch.map((post) => ({ id: post.id, fields: { [sessionsField]: post.fieldValue } }))
      })
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(`Airtable write failed (${response.status}) after ${i} updates: ${body.error?.message || body.error?.type || "unknown"}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250)); // Airtable allows 5 requests/second per base.
  }
  return { updated: changed.length, unchanged: scored.length - changed.length };
}

function requireEnv(env, name) {
  const value = String(env[name] || "").trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

module.exports = {
  FIELDS, TARGETS, getGoogleAccessToken, fetchLandingPageSessions, slugFromPath, sessionsBySlug,
  median, scorePosts, unmatchedPaths, fetchActiveBlogs, writeSessions
};
