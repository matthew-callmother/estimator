const assert = require("node:assert/strict");
const { summarize } = require("../lib/ga4-quiz-report");

const config = {
  estimatorId: "test-quiz",
  quizName: "Test Quiz",
  questions: [{ id: "q1", title: "What happened?", options: [{ value: "slow", label: "Slow drain" }] }],
  results: [{ id: "result-a", title: "Result A" }]
};
const report = summarize(config,
  [
    { dimensions: ["estimator_start", "test-quiz", "", ""], count: 10 },
    { dimensions: ["estimator_lead_checkpoint", "test-quiz", "quiz_email_captured", "recorded"], count: 4 },
    { dimensions: ["estimator_submit_success", "test-quiz", "booking_completed", "created"], count: 2 }
  ],
  [
    { dimensions: ["estimator_step_view", "q1", "test-quiz"], count: 10 },
    { dimensions: ["estimator_step_complete", "q1", "test-quiz"], count: 7 }
  ],
  [{ dimensions: ["estimator_answer", "q1", "slow", "test-quiz"], count: 6 }],
  [{ dimensions: ["estimator_result_view", "result-a", "test-quiz"], count: 5 }],
  { startDate: "30daysAgo", endDate: "today" }
);
assert.equal(report.eventCounts.estimator_start, 10);
assert.equal(report.emailCaptures, 4);
assert.equal(report.bookingsCreated, 2);
assert.equal(report.steps[0].completionRate, 70);
assert.equal(report.answers[0].answer, "Slow drain");
assert.equal(report.results[0].title, "Result A");
console.log("GA4 quiz report tests passed.");
