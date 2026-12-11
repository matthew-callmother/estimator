"use strict";

const DIMENSIONS = {
  quiz: "customEvent:estimator_id",
  step: "customEvent:step_id",
  question: "customEvent:question_id",
  answer: "customEvent:answer_id",
  result: "customEvent:result_id",
  lifecycle: "customEvent:lifecycle_event",
  backend: "customEvent:backend_status"
};

function rows(response) {
  return (response.rows || []).map((row) => ({
    dimensions: (row.dimensionValues || []).map((value) => value.value || ""),
    count: Number(row.metricValues?.[0]?.value || 0)
  }));
}

function eventFilter(eventNames) {
  return {
    filter: {
      fieldName: "eventName",
      inListFilter: { values: eventNames }
    }
  };
}

function quizFilter(quizId) {
  return {
    filter: {
      fieldName: DIMENSIONS.quiz,
      stringFilter: { value: quizId, matchType: "EXACT" }
    }
  };
}

async function runReport({ propertyId, accessToken, startDate, endDate, dimensions, events }) {
  const response = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      dateRanges: [{ startDate, endDate }],
      dimensions: dimensions.map((name) => ({ name })),
      metrics: [{ name: "eventCount" }],
      dimensionFilter: { andGroup: { expressions: [quizFilter(events.quizId), eventFilter(events.names)] } },
      limit: "10000"
    })
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(`GA4 report failed (${response.status}): ${body.error?.message || "Check property access and custom dimensions."}`);
  }
  return rows(await response.json());
}

function summarize(config, funnelRows, stepRows, answerRows, resultRows, dates) {
  const questions = new Map();
  for (const question of config.questions || []) {
    questions.set(question.id, question);
    for (const item of question.items || []) questions.set(item.id, item);
  }
  const events = {};
  let emailCaptures = 0;
  let bookingsCreated = 0;
  for (const { dimensions: [event, , lifecycle, backend], count } of funnelRows) {
    events[event] = (events[event] || 0) + count;
    if (event === "estimator_lead_checkpoint" && lifecycle === "quiz_email_captured") emailCaptures += count;
    if (event === "estimator_submit_success" && backend === "created") bookingsCreated += count;
  }
  const steps = new Map();
  for (const { dimensions: [event, stepId], count } of stepRows) {
    const step = steps.get(stepId) || { id: stepId, title: questions.get(stepId)?.title || stepId, viewed: 0, completed: 0 };
    if (event === "estimator_step_view") step.viewed += count;
    if (event === "estimator_step_complete") step.completed += count;
    steps.set(stepId, step);
  }
  const answers = answerRows.map(({ dimensions: [, questionId, answerId], count }) => {
    const question = questions.get(questionId);
    const option = (question?.options || []).find((item) => String(item.value) === answerId);
    return { questionId, question: question?.title || question?.label || questionId, answerId, answer: option?.label || answerId, count };
  }).sort((a, b) => b.count - a.count);
  const results = resultRows.map(({ dimensions: [, resultId], count }) => ({
    id: resultId,
    title: (config.results || []).find((result) => result.id === resultId)?.title || resultId,
    count
  })).sort((a, b) => b.count - a.count);
  return {
    quizId: config.estimatorId || config.meta?.estimatorId,
    quizName: config.quizName,
    dates,
    eventCounts: events,
    emailCaptures,
    bookingsCreated,
    steps: [...steps.values()].sort((a, b) => (
      (config.questions || []).findIndex((question) => question.id === a.id)
      - (config.questions || []).findIndex((question) => question.id === b.id)
    )).map((step) => ({
      ...step,
      completionRate: step.viewed ? Math.round((step.completed / step.viewed) * 100) : null
    })),
    answers,
    results,
    note: "Counts are events, not distinct people or a session-sequenced funnel. Free-form answers and contact details are not in GA4."
  };
}

async function getQuizReport({ config, propertyId, accessToken, startDate = "30daysAgo", endDate = "today" }) {
  const quizId = config.estimatorId || config.meta?.estimatorId;
  if (!quizId || !/^\d+$/.test(String(propertyId)) || !accessToken) {
    throw new Error("A quiz config, numeric GA4 property ID, and read-only access token are required.");
  }
  const query = (dimensions, names) => runReport({
    propertyId, accessToken, startDate, endDate, dimensions,
    events: { quizId, names }
  });
  const [funnelRows, stepRows, answerRows, resultRows] = await Promise.all([
    query(["eventName", DIMENSIONS.quiz, DIMENSIONS.lifecycle, DIMENSIONS.backend], ["estimator_start", "estimator_result_view", "estimator_lead_checkpoint", "estimator_submit_success"]),
    query(["eventName", DIMENSIONS.step, DIMENSIONS.quiz], ["estimator_step_view", "estimator_step_complete"]),
    query(["eventName", DIMENSIONS.question, DIMENSIONS.answer, DIMENSIONS.quiz], ["estimator_answer"]),
    query(["eventName", DIMENSIONS.result, DIMENSIONS.quiz], ["estimator_result_view"])
  ]);
  return summarize(config, funnelRows, stepRows, answerRows, resultRows, { startDate, endDate });
}

module.exports = { getQuizReport, summarize };
