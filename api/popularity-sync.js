"use strict";

const { randomUUID } = require("node:crypto");
const {
  getGoogleAccessToken, fetchLandingPageSessions, sessionsBySlug, scorePosts, unmatchedPaths,
  fetchActiveBlogs, writePopularity
} = require("../lib/ga4-popularity");

module.exports = async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    return res.status(405).json({ error: "Use GET or POST." });
  }
  const dryRun = process.env.POPULARITY_SYNC_DRY_RUN !== "false";
  const secret = String(process.env.CRON_SECRET || "").trim();
  const previewRead = req.method === "GET" && process.env.VERCEL_ENV === "preview" && dryRun;
  if (!previewRead && (!secret || !req.headers || req.headers.authorization !== `Bearer ${secret}`)) {
    return res.status(401).json({ error: "Unauthorized." });
  }

  const runId = randomUUID();
  try {
    const airtableToken = String(process.env.AIRTABLE_TOKEN || "").trim();
    const propertyId = String(process.env.GA4_PROPERTY_ID || "").trim();
    if (!airtableToken || !propertyId) throw new Error("AIRTABLE_TOKEN and GA4_PROPERTY_ID are required.");
    const popularityField = String(process.env.POPULARITY_FIELD || "").trim();
    if (!dryRun && !popularityField) throw new Error("POPULARITY_FIELD is required for live writes.");
    const lookbackDays = integerEnv("POPULARITY_LOOKBACK_DAYS", 90, 7, 365);
    const newPostDays = integerEnv("POPULARITY_NEW_POST_DAYS", 60, 0, 365);

    const oidcToken = (req.headers && req.headers["x-vercel-oidc-token"]) || process.env.VERCEL_OIDC_TOKEN;
    const accessToken = await getGoogleAccessToken(oidcToken);
    const [rows, posts] = await Promise.all([
      fetchLandingPageSessions({ accessToken, propertyId, lookbackDays }),
      fetchActiveBlogs({ token: airtableToken, popularityField })
    ]);
    const totals = sessionsBySlug(rows);
    const { scored, floor } = scorePosts(posts, totals, { newPostDays });
    const stats = {
      lookbackDays, newPostDays, newPostFloor: floor,
      activePosts: posts.length,
      postsWithSessions: scored.filter((post) => post.sessions > 0).length,
      flooredNewPosts: scored.filter((post) => post.floored).length,
      ga4BlogPaths: totals.size,
      blogSessions: [...totals.values()].reduce((sum, value) => sum + value, 0)
    };

    if (dryRun) {
      return res.status(200).json({
        ok: true, dryRun, runId, stats,
        ranked: scored.map(({ rank, slug, popularity, sessions, ageDays, floored, current }) =>
          ({ rank, slug, popularity, sessions, ageDays, floored, current })),
        unmatchedGa4Slugs: unmatchedPaths(totals, posts)
      });
    }
    const write = await writePopularity({ token: airtableToken, popularityField, scored });
    console.log("Popularity sync wrote Airtable", { runId, ...stats, ...write });
    return res.status(200).json({ ok: true, dryRun, runId, stats, write });
  } catch (error) {
    console.error("Popularity sync failed", { runId, message: error.message });
    return res.status(502).json({ error: error.message, runId });
  }
};

function integerEnv(name, fallback, min, max) {
  const value = Number(process.env[name] || fallback);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be between ${min} and ${max}.`);
  }
  return value;
}
