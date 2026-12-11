const fs = require("node:fs");
const path = require("node:path");
const { getQuizReport } = require("../lib/ga4-quiz-report");

async function main() {
  const configPath = process.argv[2];
  if (!configPath) throw new Error("Usage: npm run report:quiz -- path/to/quiz-config.json [startDate] [endDate]");
  const config = JSON.parse(fs.readFileSync(path.resolve(configPath), "utf8"));
  const report = await getQuizReport({
    config,
    propertyId: process.env.GA4_PROPERTY_ID,
    accessToken: process.env.GA4_ACCESS_TOKEN,
    startDate: process.argv[3] || "30daysAgo",
    endDate: process.argv[4] || "today"
  });
  console.log(JSON.stringify(report, null, 2));
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
