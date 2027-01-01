"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const engine = require("../app");

const isChoice = q => ["single_select", "multi_select"].includes(q?.type);
const nonempty = s => typeof s === "string" && s.trim().length > 0;

function validateDesign(cfg) {
  const steps = engine.indexQuestions(cfg);
  function checkWhen(when, at) {
    assert(when && typeof when === "object" && !Array.isArray(when) && Object.keys(when).length, at + ": missing when");
    for (const [key, expected] of Object.entries(when)) {
      const q = steps.get(key);
      assert(isChoice(q), at + ": expected a preset choice, got " + key);
      const checkValues = values => {
        assert(Array.isArray(values) && values.length, at + ": empty condition on " + key);
        for (const value of values) {
          assert(q.options.some(o => o.value === value), at + ": unknown " + key + " option " + value);
        }
      };
      if (expected && typeof expected === "object" && !Array.isArray(expected)) {
        assert(q.type === "multi_select" && Object.keys(expected).length, at + ": expected multi-select operator");
        for (const [op, values] of Object.entries(expected)) {
          assert(["includes_all", "excludes"].includes(op), at + ": unknown operator " + op);
          checkValues(values);
        }
        const required = expected.includes_all || [];
        assert(!required.some(v => expected.excludes?.includes(v)), at + ": conflicting conditions on " + key);
        assert(new Set(required).size <= (q.max_selected ?? q.maxSelected ?? Infinity), at + ": impossible selection count");
      } else {
        checkValues(Array.isArray(expected) ? expected : [expected]);
      }
    }
  }

  if (cfg.result_reasons) {
    const rules = cfg.result_reasons.rules;
    assert(Array.isArray(rules) && rules.length, "result_reasons needs ordered rules");
    for (const rule of rules) {
      checkWhen(rule.when, "result_reasons");
      assert(nonempty(rule.text) && rule.text.length <= 160, "Use a short, nonempty reason");
      if (rule.result !== undefined) {
        assert(["result", "summary"].includes(steps.get(rule.result)?.type), "Unknown reason result " + rule.result);
      }
    }
    if (cfg.results?.length > 1) {
      for (const result of cfg.results) {
        assert(rules.some(rule => rule.result === result.id), result.id + ": missing a winner-specific reason");
      }
    }
  }
  for (const q of cfg.questions) {
    if (q.routes === undefined) continue;
    assert(isChoice(q) && Array.isArray(q.routes), q.id + ": routes require a choice step and an ordered list");
    assert(q.next || q.options.every(o => o.next), q.id + ": missing fallback route");
    for (const rule of q.routes) {
      checkWhen(rule.when, q.id);
      assert(rule.next !== q.id && (steps.has(rule.next) || ["$winning_result", "$selected_result"].includes(rule.next)),
        q.id + ": invalid route to " + rule.next);
    }
  }
  for (const result of cfg.results || []) {
    if (result.messages === undefined) continue;
    assert(Array.isArray(result.messages) && nonempty(result.message), result.id + ": provide messages and fallback message");
    for (const rule of result.messages) {
      checkWhen(rule.when, result.id);
      assert(nonempty(rule.message), result.id + ": empty personalized message");
    }
  }
}

// Replay choice-based recommendations only. Never collect contact data or call a backend.
function replay(cfg, inputs) {
  const steps = engine.indexQuestions(cfg);
  const answers = {};
  const visited = [];
  const cards = [];
  let id = cfg.start || cfg.questions[0].id;
  let outcome;
  while (id) {
    if (id === "$winning_result") {
      outcome = engine.getWinningResultOutcome(cfg, answers);
      id = outcome.winnerId;
    }
    const q = steps.get(id);
    assert(q && !visited.includes(id), "Missing or repeated step: " + id);
    visited.push(id);
    if (q.type === "result") {
      assert.deepEqual(Object.keys(answers).sort(), Object.keys(inputs).sort(), "Case contains off-path answers");
      const reasons = engine.getResultReasons(cfg, id, answers);
      return { visited, cards, id, outcome, reasons, message: outcome?.tieBreakerReason || engine.getResultMessage(q, answers) };
    }
    if (isChoice(q) || q.type === "question_group") {
      const grouped = q.type === "question_group";
      for (const item of grouped ? q.items : [q]) {
        assert(isChoice(item), "Unsupported replay item: " + item.id);
        const value = inputs[item.id];
        const options = engine.getVisibleOptions(item, answers);
        const values = item.type === "multi_select" ? value : [value];
        assert(Array.isArray(values) && new Set(values).size === values.length &&
          values.every(v => options.some(o => o.value === v)), "Invalid answer for " + item.id);
        assert(values.length <= (item.max_selected ?? item.maxSelected ?? Infinity), "Too many answers for " + item.id);
        answers[item.id] = value;
      }
      assert(engine.isQuestionComplete(q, answers), "Incomplete " + id);
      id = grouped ? q.next : engine.getChoiceNext(q, answers);
    } else {
      if (q.type === "content") cards.push(q.id);
      else assert(q.type === "form" && q.id === "result_gate", "Unsupported replay step: " + id);
      id = q.next;
    }
  }
  throw Error("No recommendation reached");
}

function review(cfg, brief) {
  const lines = [cfg.quizName || cfg.estimatorId];
  const choices = [...engine.indexQuestions(cfg).values()].filter(isChoice);
  const routes = cfg.questions.flatMap(q => q.routes || []);
  const messages = (cfg.results || []).flatMap(r => r.messages || []);
  const reasons = cfg.result_reasons?.rules || [];
  if (brief) lines.push(brief.goal, "Hypothesis: " + brief.hypothesis, "Measure: " + brief.measure);
  lines.push("Choice review (scoring, branching and result copy only):");
  for (const q of choices) {
    const uses = [];
    if (q.options.some(o => o.scores && Object.keys(o.scores).length)) uses.push("scores");
    if (q.options.some(o => o.next) || routes.some(r => Object.hasOwn(r.when, q.id))) uses.push("routes");
    if (messages.some(r => Object.hasOwn(r.when, q.id))) uses.push("explains");
    if (reasons.some(r => Object.hasOwn(r.when, q.id))) uses.push("reason");
    lines.push("  " + q.id + ": " + (uses.join(", ") || "check purpose") + (brief?.purpose?.[q.id] ? " | " + brief.purpose[q.id] : ""));
  }
  if (!brief) return lines;
  lines.push("Synthetic paths, not customer data:");
  for (const example of brief.cases) {
    const result = replay(cfg, { ...brief.defaults, ...example.answers });
    assert.deepEqual(result.cards, example.cards, example.name + ": unexpected cards");
    assert.equal(result.id, example.result, example.name + ": unexpected result");
    assert(result.message.includes(example.contains), example.name + ": explanation mismatch");
    lines.push(example.name + ": " + result.visited.join(" > ") + (result.outcome?.isTie ? " (tie)" : ""));
    for (const card of result.cards) lines.push("  " + cfg.questions.find(q => q.id === card).title);
    lines.push("  " + result.message);
    if (cfg.result_reasons) {
      assert(result.reasons.length >= 3, example.name + ": fewer than three reasons");
      if (cfg.results.length > 1) {
        assert(reasons.some(rule => rule.result === result.id && rule.text === result.reasons[0]),
          example.name + ": only shared reasons matched");
      }
      for (const reason of result.reasons) lines.push("    - " + reason);
    }
  }

  if (brief.scoreGrid) {
    const steps = engine.indexQuestions(cfg);
    const [a, b] = brief.scoreGrid.map(id => steps.get(id));
    assert(a?.type === "single_select" && b?.type === "single_select", "scoreGrid needs two single choices");
    let ties = 0;
    const wins = {};
    for (const x of a.options) {
      for (const y of b.options) {
        const { id, outcome } = replay(cfg, { ...brief.defaults, ...brief.scoreGridAnswers, [a.id]: x.value, [b.id]: y.value });
        assert(outcome, "scoreGrid requires a scored outcome");
        if (outcome.isTie) ties++;
        wins[id] = (wins[id] || 0) + 1;
      }
    }
    lines.push(a.id + " x " + b.id + ": " + ties + "/" + a.options.length * b.options.length +
      " combinations tied before tie-breaking. Winners: " + JSON.stringify(wins));
  }
  return lines;
}

function reviewFile(file, cfg) {
  validateDesign(cfg);
  const briefPath = path.join(__dirname, "..", "quiz-design", path.basename(file));
  return review(cfg, fs.existsSync(briefPath) ? JSON.parse(fs.readFileSync(briefPath, "utf8")) : null);
}

if (require.main === module) {
  const file = process.argv[2];
  assert(file, "Usage: npm run quiz:design -- <quiz-config.json>");
  console.log(reviewFile(file, JSON.parse(fs.readFileSync(file, "utf8"))).join("\n"));
}

module.exports = { reviewFile, validateDesign };
