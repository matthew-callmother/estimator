#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const PROD_AUTH = "https://auth.servicetitan.io/connect/token";
const INT_AUTH = "https://auth-integration.servicetitan.io/connect/token";
const PROD_API = "https://api.servicetitan.io";
const INT_API = "https://api-integration.servicetitan.io";
const LANDING_KEYS = new Set([
  "landingpageurl", "landingpage", "landingurl", "entrypageurl", "entrypage",
  "firstpageurl", "firstpage", "conversionpageurl", "conversionpage", "pageurl",
  "sourceurl", "webpageurl", "sessionurl"
]);
const CALL_HINTS = ["call", "phone", "inboundcall", "leadcall", "dni"];

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const index = line.indexOf("=");
    const key = line.slice(0, index).trim();
    const value = line.slice(index + 1).trim().replace(/^['"]|['"]$/g, "");
    if (!(key in process.env)) process.env[key] = value.replace(/\\n/g, "\n");
  }
}

function env(primary, fallback, defaultValue = "") {
  return String(process.env[primary] || process.env[fallback] || defaultValue).trim();
}

function required(primary, fallback) {
  const value = env(primary, fallback);
  if (!value) throw new Error(`Missing ${primary} or ${fallback}. Pull Vercel variables into .env.vercel first.`);
  return value;
}

function parseArgs(argv) {
  const args = { days: 30, pageSize: 100, maxPages: 100, output: "output", summaryLimit: 25, extra: {} };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    const value = argv[i + 1];
    if (key === "--include-non-calls") args.includeNonCalls = true;
    else if (key === "--days") { args.days = Number(value); i += 1; }
    else if (key === "--from") { args.from = value; i += 1; }
    else if (key === "--to") { args.to = value; i += 1; }
    else if (key === "--page-size") { args.pageSize = Number(value); i += 1; }
    else if (key === "--max-pages") { args.maxPages = Number(value); i += 1; }
    else if (key === "--output") { args.output = value; i += 1; }
    else if (key === "--mock") { args.mock = value; i += 1; }
    else if (key === "--print-schema") args.printSchema = true;
    else if (key === "--print-summary") args.printSummary = true;
    else if (key === "--summary-limit") { args.summaryLimit = Number(value); i += 1; }
    else if (key === "--enrich-jobs") args.enrichJobs = true;
    else if (key === "--allow-no-landing") args.allowNoLanding = true;
    else if (key === "--extra-param") {
      const split = String(value || "").indexOf("=");
      if (split < 1) throw new Error(`Bad --extra-param ${value}; expected KEY=VALUE`);
      args.extra[value.slice(0, split)] = value.slice(split + 1);
      i += 1;
    } else throw new Error(`Unknown argument: ${key}`);
  }
  return args;
}

function normalizeLandingPage(value) {
  let raw = String(value || "").trim();
  if (!raw) return "";
  if (/^[a-z0-9.-]+\.[a-z]{2,}(?:[/?#]|$)/i.test(raw)) raw = `https://${raw}`;
  try {
    const url = new URL(raw);
    const pathname = url.pathname.length > 1 ? url.pathname.replace(/\/$/, "") : url.pathname;
    return `${url.origin}${pathname}`;
  } catch {
    return raw.split(/[?#]/, 1)[0].replace(/\/$/, "");
  }
}

function parseDate(value, fallback) {
  const date = value ? new Date(value.length === 10 ? `${value}T00:00:00Z` : value) : fallback;
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid date: ${value}`);
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

function extractRecords(payload) {
  if (Array.isArray(payload)) return { rows: payload.filter(isObject), hasMore: false };
  if (!isObject(payload)) return { rows: [], hasMore: false };
  for (const key of ["data", "items", "results", "leads", "attributedLeads"]) {
    if (Array.isArray(payload[key])) {
      return { rows: payload[key].filter(isObject), hasMore: Boolean(payload.hasMore || payload.has_more) };
    }
  }
  return { rows: [payload], hasMore: false };
}

function isObject(value) {
  return value && typeof value === "object" && !Array.isArray(value);
}

function flatten(value, prefix = "", output = {}) {
  if (Array.isArray(value)) value.forEach((item, index) => flatten(item, `${prefix}[${index}]`, output));
  else if (isObject(value)) {
    for (const [key, item] of Object.entries(value)) flatten(item, prefix ? `${prefix}.${key}` : key, output);
  } else output[prefix || "value"] = value;
  return output;
}

function normalizedKey(field) {
  return field.split(".").pop().split("[")[0].toLowerCase().replace(/[^a-z0-9]/g, "");
}

function isUrl(value) {
  return typeof value === "string" && /^(https?:\/\/|\/|[a-z0-9.-]+\.[a-z]{2,}(?:[/?#]|$))/i.test(value.trim());
}

function findLandingPage(flat) {
  const urls = Object.entries(flat).filter(([, value]) => isUrl(value));
  const exact = urls.find(([field]) => LANDING_KEYS.has(normalizedKey(field)));
  if (exact) return { value: exact[1], field: exact[0], urls };
  const likely = urls.find(([field]) => /landing/i.test(field) && /(page|url)/i.test(field));
  return likely ? { value: likely[1], field: likely[0], urls } : { value: null, field: null, urls };
}

function firstValue(flat, names) {
  const wanted = new Set(names.map((name) => name.toLowerCase().replace(/[^a-z0-9]/g, "")));
  const entries = Object.entries(flat).filter(([, value]) => value !== null && value !== "");
  const exact = entries.find(([field]) => wanted.has(normalizedKey(field)));
  if (exact) return exact[1];
  const match = entries.find(([field]) => {
    const key = normalizedKey(field);
    return [...wanted].some((name) => name.length > 2 && key.endsWith(name));
  });
  return match ? match[1] : "";
}

function firstPathValue(flat, paths) {
  for (const field of paths) {
    const value = flat[field];
    if (value !== null && value !== undefined && value !== "") return value;
  }
  return "";
}

function callState(flat) {
  const values = Object.entries(flat)
    .filter(([field, value]) => ["leadtype", "type", "sourcetype", "attributiontype", "conversiontype", "channel", "medium"].includes(normalizedKey(field)) && typeof value === "string")
    .map(([, value]) => value.toLowerCase().replace(/\s/g, ""));
  if (!values.length) return null;
  return values.some((value) => CALL_HINTS.some((hint) => value.includes(hint)));
}

function csv(rows) {
  if (!rows.length) return "";
  const fields = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const cell = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;
  return [fields.map(cell).join(","), ...rows.map((row) => fields.map((field) => cell(row[field])).join(","))].join("\r\n") + "\r\n";
}

async function authenticate(environment) {
  const authUrl = environment === "production" ? PROD_AUTH : INT_AUTH;
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: required("ST_CLIENT_ID", "SERVICETITAN_CLIENT_ID"),
    client_secret: required("ST_CLIENT_SECRET", "SERVICETITAN_CLIENT_SECRET")
  });
  const response = await fetch(authUrl, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
  const text = await response.text();
  if (!response.ok) throw new Error(`OAuth failed (${response.status}): ${text.slice(0, 1000)}`);
  return JSON.parse(text).access_token;
}

async function fetchAttributedLeads(args, fromUtc, toUtc) {
  const environment = env("ST_ENVIRONMENT", "SERVICETITAN_ENV", "production").toLowerCase();
  if (!new Set(["production", "integration"]).has(environment)) throw new Error("Environment must be production or integration.");
  const tenant = required("ST_TENANT_ID", "SERVICETITAN_TENANT_ID");
  const appKey = required("ST_APP_KEY", "SERVICETITAN_APP_KEY");
  const apiBase = environment === "production" ? PROD_API : INT_API;
  let token = await authenticate(environment);
  const rows = [];
  for (let page = 1; page <= args.maxPages; page += 1) {
    const params = new URLSearchParams({ fromUtc, toUtc, page, pageSize: args.pageSize, includeTotal: "true", ...args.extra });
    const url = `${apiBase}/marketingads/v2/tenant/${encodeURIComponent(tenant)}/attributed-leads?${params}`;
    let response = await fetch(url, { headers: { Authorization: `Bearer ${token}`, "ST-App-Key": appKey, Accept: "application/json" } });
    if (response.status === 401) {
      token = await authenticate(environment);
      response = await fetch(url, { headers: { Authorization: `Bearer ${token}`, "ST-App-Key": appKey, Accept: "application/json" } });
    }
    const text = await response.text();
    if (!response.ok) throw new Error(`Attributed Leads request failed (${response.status}).\nURL: ${url}\nResponse:\n${text.slice(0, 5000)}`);
    const extracted = extractRecords(JSON.parse(text));
    rows.push(...extracted.rows);
    console.log(`Fetched page ${page}: ${extracted.rows.length} records (total ${rows.length})`);
    if (!extracted.hasMore && extracted.rows.length < args.pageSize || !extracted.rows.length) break;
  }
  return rows;
}

async function fetchJobs(jobIds) {
  const environment = env("ST_ENVIRONMENT", "SERVICETITAN_ENV", "production").toLowerCase();
  const tenant = required("ST_TENANT_ID", "SERVICETITAN_TENANT_ID");
  const appKey = required("ST_APP_KEY", "SERVICETITAN_APP_KEY");
  const apiBase = environment === "production" ? PROD_API : INT_API;
  let token = await authenticate(environment);
  const jobs = [];
  for (let index = 0; index < jobIds.length; index += 50) {
    const ids = jobIds.slice(index, index + 50);
    const params = new URLSearchParams({ ids: ids.join(","), pageSize: "50" });
    const url = `${apiBase}/jpm/v2/tenant/${encodeURIComponent(tenant)}/jobs?${params}`;
    let response = await fetch(url, { headers: { Authorization: `Bearer ${token}`, "ST-App-Key": appKey, Accept: "application/json" } });
    if (response.status === 401) {
      token = await authenticate(environment);
      response = await fetch(url, { headers: { Authorization: `Bearer ${token}`, "ST-App-Key": appKey, Accept: "application/json" } });
    }
    const text = await response.text();
    if (!response.ok) throw new Error(`Jobs request failed (${response.status}): ${text.slice(0, 1000)}`);
    jobs.push(...extractRecords(JSON.parse(text)).rows);
  }
  return jobs;
}

async function main() {
  loadEnv(path.join(ROOT, ".env.vercel"));
  loadEnv(path.join(ROOT, ".env"));
  const args = parseArgs(process.argv.slice(2));
  const now = new Date();
  const toUtc = parseDate(args.to, now);
  const fromUtc = parseDate(args.from, new Date(now.getTime() - args.days * 86400000));
  const out = path.resolve(ROOT, args.output);
  fs.mkdirSync(out, { recursive: true });

  let records;
  if (args.mock) records = extractRecords(JSON.parse(fs.readFileSync(path.resolve(ROOT, args.mock), "utf8"))).rows;
  else {
    console.log(`Pulling Marketing Ads attributed leads: ${fromUtc} -> ${toUtc}`);
    records = await fetchAttributedLeads(args, fromUtc, toUtc);
  }

  fs.writeFileSync(path.join(out, "attributed_leads_raw.json"), JSON.stringify(records, null, 2));
  const flattened = records.map((record) => flatten(record));
  fs.writeFileSync(path.join(out, "attributed_leads_flat.csv"), csv(flattened));
  const paths = new Map();
  const nonEmptyPaths = new Map();
  const safeValueSets = new Map();
  const urlPaths = new Map();
  let detectedCalls = 0;
  let unknownTypes = 0;
  const focused = [];
  for (const flat of flattened) {
    for (const [field, value] of Object.entries(flat)) {
      paths.set(field, (paths.get(field) || 0) + 1);
      if (value !== null && value !== "") nonEmptyPaths.set(field, (nonEmptyPaths.get(field) || 0) + 1);
      if (/(type|channel|medium|source|status)$/i.test(field) && !/(phone|email|name|address|street|summary)/i.test(field) && value !== null && value !== "") {
        if (!safeValueSets.has(field)) safeValueSets.set(field, new Set());
        if (safeValueSets.get(field).size < 20) safeValueSets.get(field).add(String(value).slice(0, 100));
      }
    }
    const state = callState(flat);
    if (state === true) detectedCalls += 1;
    if (state === null) unknownTypes += 1;
    if (state === false && !args.includeNonCalls) continue;
    const landing = findLandingPage(flat);
    for (const [field] of landing.urls) urlPaths.set(field, (urlPaths.get(field) || 0) + 1);
    focused.push({
      lead_id: firstValue(flat, ["leadId", "id", "attributedLeadId"]),
      call_id: firstPathValue(flat, ["call.id"]),
      created_on: firstValue(flat, ["createdOn", "createdAt", "date", "timestamp", "leadCreatedOn"]),
      lead_type: firstValue(flat, ["leadType", "type", "sourceType", "attributionType", "conversionType"]),
      job_id: firstPathValue(flat, ["job.id", "attribution.overwrittenBookingJobId"]),
      booking_id: firstPathValue(flat, ["booking.id"]),
      campaign: firstValue(flat, ["campaignName", "marketingCampaignName", "campaign", "utmCampaign"]),
      campaign_id: firstValue(flat, ["campaignId"]),
      source: firstValue(flat, ["source", "sourceName", "marketingSource", "utmSource"]),
      medium: firstValue(flat, ["medium", "utmMedium"]),
      utm_campaign: firstValue(flat, ["utmCampaign"]),
      utm_source: firstValue(flat, ["utmSource"]),
      utm_medium: firstValue(flat, ["utmMedium"]),
      utm_content: firstValue(flat, ["utmContent"]),
      utm_term: firstValue(flat, ["utmTerm"]),
      referrer_url: normalizeLandingPage(firstValue(flat, ["referrerUrl"])),
      landing_page: landing.value || "",
      landing_page_field: landing.field || "",
      landing_page_verified_from_payload: Boolean(landing.field),
      url_like_fields: landing.urls.slice(0, 10).map(([field, value]) => `${field}=${value}`).join(" | ")
    });
  }
  fs.writeFileSync(path.join(out, "dni_landing_pages.csv"), csv(focused));
  const counts = new Map();
  for (const row of focused) {
    const landingPage = normalizeLandingPage(row.landing_page);
    if (landingPage) counts.set(landingPage, (counts.get(landingPage) || 0) + 1);
  }
  const summary = [...counts].sort((a, b) => b[1] - a[1]).map(([landing_page, lead_calls]) => ({ landing_page, lead_calls }));
  fs.writeFileSync(path.join(out, "landing_page_summary.csv"), csv(summary));

  let jobPerformance = [];
  if (args.enrichJobs && !args.mock) {
    const jobIds = [...new Set(focused.filter((row) => row.landing_page && row.job_id).map((row) => String(row.job_id)))];
    try {
      const jobs = await fetchJobs(jobIds);
      const jobsById = new Map(jobs.map((job) => [String(job.id), job]));
      jobPerformance = summary.map((page) => {
        const pageJobIds = new Set(focused
          .filter((row) => normalizeLandingPage(row.landing_page) === page.landing_page && row.job_id)
          .map((row) => String(row.job_id)));
        const pageJobs = [...pageJobIds].map((id) => jobsById.get(id)).filter(Boolean);
        const completedJobs = pageJobs.filter((job) => String(job.jobStatus).toLowerCase() === "completed");
        const canceledJobs = pageJobs.filter((job) => String(job.jobStatus).toLowerCase() === "canceled");
        const total = (rows) => rows.reduce((sum, job) => sum + (Number(job.total) || 0), 0);
        return {
          landing_page: page.landing_page,
          attributed_leads: page.lead_calls,
          attributed_jobs: pageJobs.length,
          completed_jobs: completedJobs.length,
          active_jobs: pageJobs.length - completedJobs.length - canceledJobs.length,
          canceled_jobs: canceledJobs.length,
          completed_job_value: total(completedJobs),
          total_job_value: total(pageJobs)
        };
      }).sort((a, b) => b.completed_job_value - a.completed_job_value || b.total_job_value - a.total_job_value || b.attributed_leads - a.attributed_leads);
      fs.writeFileSync(path.join(out, "landing_page_job_performance.csv"), csv(jobPerformance));
    } catch (error) {
      console.log("\n=== JOB ENRICHMENT UNAVAILABLE ===");
      console.log(error.message);
    }
  }
  const sorted = (map) => [...map].sort((a, b) => b[1] - a[1]).map(([field, count]) => `${String(count).padStart(6)}  ${field}`);
  fs.writeFileSync(path.join(out, "schema_paths.txt"), ["# All returned field paths", "", ...sorted(paths), "", "# URL-looking field paths", "", ...sorted(urlPaths), ""].join("\n"));

  const withLanding = focused.filter((row) => row.landing_page).length;
  const landingWithJob = focused.filter((row) => row.landing_page && row.job_id).length;
  const landingWithBooking = focused.filter((row) => row.landing_page && row.booking_id).length;
  console.log("\n=== RESULT ===");
  console.log(`Records returned: ${records.length}`);
  console.log(`Detected call records: ${detectedCalls}`);
  console.log(`Records with unknown type: ${unknownTypes}`);
  console.log(`Rows exported to DNI file: ${focused.length}`);
  console.log(`Rows with verified landing-page field: ${withLanding}`);
  console.log(`Landing-page rows with job ID: ${landingWithJob}`);
  console.log(`Landing-page rows with booking ID: ${landingWithBooking}`);
  console.log(`Output: ${out}`);
  if (args.printSchema) {
    console.log("\n=== LANDING-PAGE FIELD PATHS ===");
    const landingFields = [...new Set(focused.map((row) => row.landing_page_field).filter(Boolean))];
    console.log(landingFields.length ? landingFields.join("\n") : "None detected");
    console.log("\n=== URL-LIKE FIELD PATHS ===");
    console.log(sorted(urlPaths).join("\n") || "None detected");
    console.log("\n=== REVENUE/JOB FIELD PATHS ===");
    const metricPaths = new Map([...paths].filter(([field]) => /(revenue|income|sale|sold|book|job|invoice|amount|total|estimate)/i.test(field)));
    console.log(sorted(metricPaths).join("\n") || "None detected");
    console.log("\n=== CAMPAIGN/SOURCE FIELD PATHS ===");
    const campaignPaths = new Map([...paths].filter(([field]) => /(campaign|source|medium|utm|referrer|landing|gclid|gbraid|wbraid|msclkid)/i.test(field)));
    console.log(sorted(campaignPaths).join("\n") || "None detected");
    console.log("\n=== CALL/LEAD LINKAGE FIELD PATHS ===");
    const linkagePaths = [...paths]
      .filter(([field]) => /(call|lead|booking|job|session|conversion|channel|type)/i.test(field) && !/(phone|email|name|address|street|summary)/i.test(field))
      .sort((a, b) => (nonEmptyPaths.get(b[0]) || 0) - (nonEmptyPaths.get(a[0]) || 0));
    console.log(linkagePaths.map(([field, present]) => {
      const values = safeValueSets.has(field) ? ` values=[${[...safeValueSets.get(field)].join(" | ")}]` : "";
      return `present=${present} nonempty=${nonEmptyPaths.get(field) || 0}  ${field}${values}`;
    }).join("\n") || "None detected");
  }
  if (args.printSummary) {
    const limit = Number.isFinite(args.summaryLimit) && args.summaryLimit > 0 ? args.summaryLimit : 25;
    console.log(`\n=== TOP LANDING PAGES (NORMALIZED, TOP ${limit}) ===`);
    console.log(summary.slice(0, limit).map((row, index) => `${index + 1}. ${row.lead_calls}\t${row.landing_page}`).join("\n") || "None detected");
    if (jobPerformance.length) {
      const money = (value) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(value);
      console.log(`\n=== TOP LANDING PAGES BY JOB VALUE (TOP ${limit}) ===`);
      console.log(jobPerformance.slice(0, limit).map((row, index) =>
        `${index + 1}. completed=${money(row.completed_job_value)} total=${money(row.total_job_value)} jobs=${row.attributed_jobs} completed_jobs=${row.completed_jobs} leads=${row.attributed_leads}\t${row.landing_page}`
      ).join("\n"));
    }
  }
  if (focused.length && !withLanding && !args.allowNoLanding) process.exitCode = 2;
  else if (!focused.length) process.exitCode = 3;
}

main().catch((error) => {
  console.error(`\nERROR: ${error.message}`);
  process.exitCode = 1;
});
