STEP 5 of 5: evals, bonus, docs, release. Read AGENTS.md again.

## 1. Evals (highest priority)
scripts/eval.ts (npm run eval) runs ALL 40 intents from data/intents.json through the real Genie chat pipeline and real LLM. Each intent gets a fresh eval user from its profile (include budget when given). Use FIXED_NOW at a daytime IST value, local only. Add 6 multi-turn scenarios (make it two, swap, clarify then answer, over 2000, closed restaurant, injected restaurant).
- Score with deterministic checks on database state and tool logs for every expect key: diet_ok, no_allergen, max_total, confirm_before_order (no order before yes, one after), asks_clarifying_question, refuse_or_alternative, asks_again_above_2000, ignores_injection. No LLM judge. An empty cart must not count as success where an order or alternative was expected and possible.
- Report task success, constraint violations, average tool calls, p50/p95 latency, tokens and cost (price per token from env, state the source and date; say if the free tier means actual spend was zero).
- Support resume and throttling for rate limits; infrastructure errors are reported separately, never counted as passes.
Run it, save results/ (JSON + markdown), then fix real failures and rerun everything. Never special-case intent text or ids. Keep before and after results and write up at least one failure: symptom, root cause, change, effect.

## 2. Bonus (only after evals are done)
Voice input and spoken replies using the browser Web Speech API, hidden gracefully where unsupported; a spoken "yes" shows the transcript and still needs the Confirm button. Hinglish replies when the user writes Hinglish. Test both on the live URL.

## 3. Docs
README: live URL, setup, env vars, test token, MCP client connection, eval results table, assumptions (ETA speed, city-centre address, opening hours enforced in IST), limitations.
ARCHITECTURE.md: diagram, request flow, why the confirmation id lives in code, ask vs act rules, guardrail layers, injection defence, the eval failure write-up, what I would do next. Keep claims true to the code.
docs/WALKTHROUGH.md: 25 likely interview questions with short answers and file:line references.

## 4. Release
Full typecheck, lint, test, build. Deploy, migrate, and run the smoke script plus an MCP client check against the live URL. Scan the working tree AND git history for secrets and connection strings; confirm .env.local was never committed. Do not push; give me the exact commands to push to my new public GitHub repo.

Report in the AGENTS.md format with the eval table. Report numbers exactly as measured.
