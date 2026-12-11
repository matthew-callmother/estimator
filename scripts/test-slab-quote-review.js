const assert = require("node:assert/strict");
const config = require("../slab-leak-quote-review-config.json");

const steps = new Map([...config.questions, ...config.results].map((item) => [item.id, item]));
assert.ok(steps.has(config.start));

for (const question of config.questions) {
  for (const next of [question.next, ...(question.options || []).map((option) => option.next)].filter(Boolean)) {
    assert.ok(steps.has(next), `${question.id} points to missing step ${next}`);
  }
}

for (const [scope, measurement] of Object.entries(config.quoteReview.measurement_by_scope)) {
  if (scope === "not_sure") continue;
  const question = steps.get(measurement.answer_id);
  assert.equal(question.type, "slider");
  assert.equal(config.questions[0].options.find((option) => option.value === scope).next, question.id);
  const model = config.quoteReview.scope_models[scope];
  assert.ok(model.low_per_unit > 0 && model.high_per_unit >= model.low_per_unit);
}

assert.deepEqual(
  [config.quoteReview.scope_models.tunnel.low_per_unit * 10, config.quoteReview.scope_models.tunnel.high_per_unit * 10],
  [8400, 9200]
);
assert.deepEqual(
  [config.quoteReview.scope_models.reroute.low_per_unit * 5, config.quoteReview.scope_models.reroute.high_per_unit * 5],
  [8000, 9000]
);
assert.ok(config.quoteReview.no_comparison_scopes.includes("not_sure"));
assert.equal(config.quoteReview.require_measurement_for_comparison, true);
console.log("Slab quote-review config tests passed.");
