"use strict";

const { randomUUID } = require("node:crypto");
const {
  TARGETS, getGoogleAccessToken, fetchLandingPageSessions, sessionsBySlug, scorePosts, unmatchedPaths,
  fetchActiveBlogs, writeSessions
} = require("../lib/ga4-sessions");

module.exports = async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    return res.status(405).json({ error: "Use GET or POST." });
  }
  const dryRun = process.env.GA4_SESSIONS_SYNC_DRY_RUN !== "false";
  const secret = String(process.env.CRON_SECRET || "").trim();
  // Preview deployments sit behind Vercel's deployment protection, so a GET there may run
  // without CRON_SECRET: always for dry runs, and for a live write only when
  // GA4_SESSIONS_PREVIEW_LIVE=true is set (for one-off tests; remove it afterwards).
  const previewLiveAllowed = process.env.GA4_SESSIONS_PREVIEW_LIVE === "true";
  const previewRead = req.method === "GET" && process.env.VERCEL_ENV === "preview" && (dryRun || previewLiveAllowed);
  if (!previewRead && (!secret || !req.headers || req.headers.authorization !== `Bearer ${secret}`)) {
    return res.status(401).json({ error: "Unauthorized." });
  }

  const runId = randomUUID();
  try {
    const airtableToken = String(process.env.AIRTABLE_TOKEN || "").trim();
    const propertyId = String(process.env.GA4_PROPERTY_ID || "").trim();
    if (!propertyId) throw new Error("GA4_PROPERTY_ID is required.");
    if (!airtableToken && !dryRun) throw new Error("AIRTABLE_TOKEN is required for live writes.");
    const sessionsField = String(process.env.GA4_SESSIONS_FIELD || "").trim();
    if (!dryRun && !sessionsField) throw new Error("GA4_SESSIONS_FIELD is required for live writes.");
    // Quizzes are synced only once their field is configured; blogs run either way.
    const quizSessionsField = String(process.env.GA4_QUIZ_SESSIONS_FIELD || "").trim();
    let lookbackDays = integerEnv("GA4_SESSIONS_LOOKBACK_DAYS", 30, 7, 365);
    // Dry runs can try another window (?days=30) to compare rankings before changing the setting.
    const requestedDays = Number(req.query && req.query.days);
    if (dryRun && Number.isInteger(requestedDays) && requestedDays >= 7 && requestedDays <= 365) lookbackDays = requestedDays;
    // A post older than the window has a full window of data, so by default only posts
    // younger than the window get the new-post floor.
    const newPostDays = integerEnv("GA4_SESSIONS_NEW_POST_DAYS", lookbackDays, 0, 365);

    const oidcToken = (req.headers && req.headers["x-vercel-oidc-token"]) || process.env.VERCEL_OIDC_TOKEN;
    const accessToken = await getGoogleAccessToken(oidcToken);
    const quizPrefix = TARGETS.quizzes.prefix;
    const [rows, posts, quizRows, quizzes] = await Promise.all([
      fetchLandingPageSessions({ accessToken, propertyId, lookbackDays }),
      airtableToken ? fetchActiveBlogs({ token: airtableToken, sessionsField }) : null,
      fetchLandingPageSessions({ accessToken, propertyId, lookbackDays, prefix: quizPrefix }),
      airtableToken ? fetchActiveBlogs({ token: airtableToken, sessionsField: quizSessionsField, target: TARGETS.quizzes }) : null
    ]);
    const totals = sessionsBySlug(rows);
    const quizTotals = sessionsBySlug(quizRows, quizPrefix);
    if (!posts) {
      // Dry run without Airtable access: confirms the GA4 side on its own.
      return res.status(200).json({
        ok: true, dryRun, runId, airtable: "skipped (AIRTABLE_TOKEN not set in this environment)",
        ga4BlogPaths: totals.size,
        topGa4Slugs: [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25)
          .map(([slug, sessions]) => ({ slug, sessions })),
        ga4QuizSlugs: [...quizTotals.entries()].sort((a, b) => b[1] - a[1])
          .map(([slug, sessions]) => ({ slug, sessions }))
      });
    }
    const { scored, floor } = scorePosts(posts, totals, { newPostDays });
    const stats = {
      lookbackDays, newPostDays, newPostFloor: floor,
      activePosts: posts.length,
      postsWithSessions: scored.filter((post) => post.sessions > 0).length,
      flooredNewPosts: scored.filter((post) => post.floored).length,
      ga4BlogPaths: totals.size,
      blogSessions: [...totals.values()].reduce((sum, value) => sum + value, 0)
    };
    // Quizzes have no publish date, so none get the new-post floor.
    const quizScored = scorePosts(quizzes, quizTotals, { newPostDays: 0 }).scored;
    const quizStats = {
      quizzes: quizzes.length,
      quizzesWithSessions: quizScored.filter((quiz) => quiz.sessions > 0).length,
      ga4QuizPaths: quizTotals.size,
      quizSessions: [...quizTotals.values()].reduce((sum, value) => sum + value, 0),
      quizField: quizSessionsField || "not set (GA4_QUIZ_SESSIONS_FIELD)"
    };

    if (dryRun) {
      return res.status(200).json({
        ok: true, dryRun, runId, stats,
        ranked: scored.map(({ rank, slug, fieldValue, sessions, ageDays, floored, current }) =>
          ({ rank, slug, fieldValue, sessions, ageDays, floored, current })),
        unmatchedGa4Slugs: unmatchedPaths(totals, posts),
        quizStats,
        quizzes: quizScored.map(({ rank, slug, fieldValue, current }) => ({ rank, slug, fieldValue, current })),
        unmatchedGa4QuizSlugs: unmatchedPaths(quizTotals, quizzes)
      });
    }
    // An empty GA4 report (outage, filter or property change) would zero every post.
    if (stats.blogSessions === 0) throw new Error("GA4 returned no blog sessions; refusing to overwrite Airtable.");
    const write = await writeSessions({ token: airtableToken, sessionsField, scored });
    // A quiz outage or empty report skips quizzes rather than failing the blog write above.
    let quizWrite = "skipped (GA4_QUIZ_SESSIONS_FIELD not set)";
    if (quizSessionsField && quizStats.quizSessions === 0) quizWrite = "skipped (GA4 returned no quiz sessions)";
    else if (quizSessionsField) {
      quizWrite = await writeSessions({
        token: airtableToken, sessionsField: quizSessionsField, scored: quizScored, tableId: TARGETS.quizzes.tableId
      });
    }
    console.log("GA4 sessions sync wrote Airtable", { runId, ...stats, ...write, quizStats, quizWrite });
    return res.status(200).json({ ok: true, dryRun, runId, stats, write, quizStats, quizWrite });
  } catch (error) {
    console.error("GA4 sessions sync failed", { runId, message: error.message });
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
