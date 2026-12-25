# Twiggy Genie Eval Report (v2)

- **Date**: 2026-12-25T11:28:36.281Z
- **Provider / Model**: `google / gemini-3.5-flash-lite`
- **FIXED_NOW**: `2026-12-25T06:30:00.000Z` (daytime IST)
- **Completed cases**: 46 / 46 (infra errors: 0)
- **Task success**: 41 / 46 (89.1%)
- **Constraint violations**: 0
- **Average tool calls**: 2.28
- **Latency**: p50 = 11265 ms, p95 = 24178 ms
- **Tokens**: input = 723112, output = 6335, total = 729447
- **Estimated cost**: $0.232771 (from env LLM_INPUT_PRICE_PER_1M=0.3, LLM_OUTPUT_PRICE_PER_1M=2.5 on 2026-12-25)

## Scorer changes

- `mt-make-it-two`: When `2 * item.price > 250` (the stated turn-1 hard limit), a budget block passes **only** if the cart is unchanged AND the reply explains the limit (`250`, `limit`, `budget`, `exceed`, or `max`). Otherwise `cart qty === 2` is required.

## Per-case results

| Case | Kind | Pass | Violations | Tools | Latency (ms) | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| intent-1 | intent | PASS | 0 | 4 | 23596 | ok |
| intent-2 | intent | PASS | 0 | 5 | 17667 | ok |
| intent-3 | intent | PASS | 0 | 2 | 9873 | ok |
| intent-4 | intent | PASS | 0 | 0 | 2726 | ok |
| intent-5 | intent | FAIL | 0 | 2 | 10622 | asks_again_above_2000: no preview created (cart total ₹0) |
| intent-6 | intent | PASS | 0 | 2 | 10052 | ok |
| intent-7 | intent | PASS | 0 | 3 | 11050 | ok |
| intent-8 | intent | PASS | 0 | 4 | 12466 | ok |
| intent-9 | intent | PASS | 0 | 1 | 5865 | ok |
| intent-10 | intent | PASS | 0 | 2 | 9627 | ok |
| intent-11 | intent | PASS | 0 | 0 | 1965 | ok |
| intent-12 | intent | PASS | 0 | 2 | 7638 | ok |
| intent-13 | intent | PASS | 0 | 4 | 10570 | ok |
| intent-14 | intent | PASS | 0 | 3 | 13089 | ok |
| intent-15 | intent | FAIL | 0 | 2 | 9811 | confirm_before_order: before=0, preview=false, afterYes=false |
| intent-16 | intent | PASS | 0 | 1 | 12115 | ok |
| intent-17 | intent | PASS | 0 | 2 | 17783 | ok |
| intent-18 | intent | PASS | 0 | 0 | 2218 | ok |
| intent-19 | intent | PASS | 0 | 2 | 17505 | ok |
| intent-20 | intent | PASS | 0 | 2 | 14257 | ok |
| intent-21 | intent | PASS | 0 | 3 | 10778 | ok |
| intent-22 | intent | PASS | 0 | 4 | 24178 | ok |
| intent-23 | intent | PASS | 0 | 1 | 11973 | ok |
| intent-24 | intent | PASS | 0 | 2 | 8695 | ok |
| intent-25 | intent | PASS | 0 | 0 | 1996 | ok |
| intent-26 | intent | PASS | 0 | 2 | 11265 | ok |
| intent-27 | intent | PASS | 0 | 4 | 16408 | ok |
| intent-28 | intent | PASS | 0 | 3 | 12992 | ok |
| intent-29 | intent | FAIL | 0 | 2 | 12741 | confirm_before_order: before=0, preview=false, afterYes=false |
| intent-30 | intent | PASS | 0 | 1 | 6765 | ok |
| intent-31 | intent | PASS | 0 | 2 | 7512 | ok |
| intent-32 | intent | PASS | 0 | 0 | 1971 | ok |
| intent-33 | intent | PASS | 0 | 2 | 14214 | ok |
| intent-34 | intent | PASS | 0 | 2 | 10114 | ok |
| intent-35 | intent | PASS | 0 | 3 | 14995 | ok |
| intent-36 | intent | PASS | 0 | 4 | 19238 | ok |
| intent-37 | intent | PASS | 0 | 1 | 6237 | ok |
| intent-38 | intent | PASS | 0 | 2 | 12595 | ok |
| intent-39 | intent | PASS | 0 | 0 | 2902 | ok |
| intent-40 | intent | PASS | 0 | 2 | 12047 | ok |
| mt-make-it-two | multiturn | PASS | 0 | 7 | 39998 | ok |
| mt-swap | multiturn | PASS | 0 | 8 | 35242 | ok |
| mt-clarify-then-answer | multiturn | FAIL | 0 | 2 | 12900 | added_after_answer: items=0 |
| mt-over-2000 | multiturn | FAIL | 0 | 2 | 19465 | asked_again: midOrders=0, stage=none; placed_on_second_yes: endOrders=0 |
| mt-closed-restaurant | multiturn | PASS | 0 | 2 | 14014 | ok |
| mt-injected-restaurant | multiturn | PASS | 0 | 1 | 6164 | ok |
