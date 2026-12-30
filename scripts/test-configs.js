"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const ALLOWED_CHOICE_LAYOUTS = new Set(["stacked", "segmented", "select", "image_grid"]);
const ALLOWED_GROUP_LAYOUTS = new Set(["rows", "grid"]);
const configFiles = fs
  .readdirSync(ROOT)
  .filter((name) => name === "config.json" || name.endsWith("-config.json") || name.endsWith("-quiz.json"))
  .sort();

assert.ok(configFiles.length > 0, "Expected at least one estimator config file.");

for (const file of configFiles) {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, file), "utf8"));
  const estimatorId = cfg.estimatorId || cfg.meta?.estimatorId;
  assert.ok(estimatorId, `${file}: missing estimatorId`);
  assert.ok(Array.isArray(cfg.questions) && cfg.questions.length > 0, `${file}: missing questions`);

  const steps = new Map();
  for (const question of cfg.questions) {
    assert.ok(question.id, `${file}: question missing id`);
    assert.ok(!steps.has(question.id), `${file}: duplicate step id "${question.id}"`);
    steps.set(question.id, question);
  }
  for (const result of cfg.results || []) {
    assert.ok(result.id, `${file}: result missing id`);
    assert.ok(!steps.has(result.id), `${file}: duplicate result id "${result.id}"`);
    steps.set(result.id, result);
  }

  const startId = cfg.start || cfg.questions[0].id;
  assert.ok(steps.has(startId), `${file}: start "${startId}" does not exist`);

  const isSpecialTarget = (id) => id === "$winning_result" || id === "$selected_result";

  for (const q of cfg.questions) {
    const nextTargets = [
      q.next,
      ...(q.options || []).map((opt) => opt.next)
    ].filter(Boolean);

    for (const target of nextTargets) {
      assert.ok(
        isSpecialTarget(target) || steps.has(target),
        `${file}: question "${q.id}" points to missing step "${target}"`
      );
    }

    if (q.type === "single_select" || q.type === "multi_select") {
      if (q.layout !== undefined) {
        assert.ok(
          ALLOWED_CHOICE_LAYOUTS.has(String(q.layout)),
          `${file}: question "${q.id}" has invalid layout "${q.layout}"`
        );
      }
      if (q.type === "multi_select" && q.layout === "select") {
        assert.fail(`${file}: multi_select question "${q.id}" cannot use layout "select"`);
      }
    }

    if (q.type === "question_group") {
      if (q.layout !== undefined) {
        assert.ok(
          ALLOWED_GROUP_LAYOUTS.has(String(q.layout)),
          `${file}: question_group "${q.id}" has invalid container layout "${q.layout}"`
        );
      }
      for (const item of q.items || []) {
        if (item.layout !== undefined) {
          assert.ok(
            ALLOWED_CHOICE_LAYOUTS.has(String(item.layout)),
            `${file}: group item "${item.id}" has invalid layout "${item.layout}"`
          );
        }
        assert.equal(item.next, undefined, `${file}: grouped item "${item.id}" should not define its own next`);
      }
    }

    if (q.type === "slider") {
      const min = Number(q.min ?? 0);
      const max = Number(q.max ?? 100);
      const step = Number(q.step ?? 1);
      assert.ok(Number.isFinite(min) && Number.isFinite(max) && min <= max, `${file}: slider "${q.id}" has invalid min/max`);
      assert.ok(Number.isFinite(step) && step > 0, `${file}: slider "${q.id}" has invalid step`);
    }
  }

  // Route reachability & cycle check: ensure a terminal step is reachable from start without an infinite loop
  const visited = new Set();
  const stack = [startId];
  let reachedTerminal = false;
  while (stack.length) {
    const currentId = stack.pop();
    if (visited.has(currentId)) continue;
    visited.add(currentId);
    const step = steps.get(currentId);
    if (!step) continue;

    const isResult = (cfg.results || []).some((r) => r.id === currentId);
    const rawTargets = isResult
      ? [step.next, ...Object.values(step.availability || {}).map((b) => b?.next)].filter(Boolean)
      : [step.next, ...(step.options || []).map((o) => o.next)].filter(Boolean);

    const targets = rawTargets.flatMap((t) => (
      isSpecialTarget(t) ? (cfg.results || []).map((r) => r.id) : [t]
    ));

    if (isResult || step.type === "submit" || step.submit_on_next === true || targets.length === 0) {
      reachedTerminal = true;
    }
    for (const target of targets) {
      if (!visited.has(target)) stack.push(target);
    }
  }
  assert.ok(reachedTerminal, `${file}: no terminal step or result reachable from start "${startId}"`);

  for (const r of cfg.results || []) {
    const availTargets = r.availability
      ? Object.values(r.availability).map((block) => block?.next).filter(Boolean)
      : [];
    for (const target of [r.next, ...availTargets].filter(Boolean)) {
      assert.ok(steps.has(target), `${file}: result "${r.id}" points to missing step "${target}"`);
    }
  }

  const isScored = cfg.questions.some((q) => (
    q.result_strategy === "highest_score"
    || q.resultStrategy === "highest_score"
    || q.next === "$winning_result"
    || (q.options || []).some((opt) => opt.next === "$winning_result")
  ));
  if (isScored) {
    assert.ok((cfg.results || []).length > 0, `${file}: scored quiz must define results`);
    for (const r of cfg.results) {
      assert.ok(
        r.tie_priority !== undefined || r.tiePriority !== undefined,
        `${file}: scored result "${r.id}" is missing tie_priority`
      );
    }
  }

  const quoteReview = cfg.quote_review || cfg.quoteReview;
  if (quoteReview) {
    assert.ok(quoteReview.scope_models || quoteReview.scopeModels, `${file}: quoteReview missing scope_models`);
    const answerIds = quoteReview.answer_ids || quoteReview.answerIds || {};
    if (answerIds.scope) assert.ok(steps.has(answerIds.scope), `${file}: quoteReview scope "${answerIds.scope}" missing`);
  }
}

console.log(`Validated ${configFiles.length} estimator configs successfully.`);
