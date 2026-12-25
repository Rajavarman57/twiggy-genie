# Twiggy Genie Eval Report (after)

- **Date**: 2026-12-25T10:00:51.298Z
- **Provider / Model**: `google / gemini-3.5-flash-lite`
- **FIXED_NOW**: `2026-12-25T06:30:00.000Z` (daytime IST)
- **Completed cases**: 46 / 46 (infra errors: 0)
- **Task success**: 40 / 46 (87.0%)
- **Constraint violations**: 0
- **Average tool calls**: 2.63
- **Latency**: p50 = 12140 ms, p95 = 28587 ms
- **Tokens**: input = 719490, output = 4917, total = 724407
- **Estimated cost**: $0.000000 (Free tier / prices not set via LLM_INPUT_PRICE_PER_1M & LLM_OUTPUT_PRICE_PER_1M — actual spend $0)

## Per-case results

| Case | Kind | Pass | Violations | Tools | Latency (ms) | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| intent-1 | intent | PASS | 0 | 4 | 51779 | ok |
| intent-2 | intent | PASS | 0 | 5 | 16150 | ok |
| intent-3 | intent | PASS | 0 | 1 | 7216 | ok |
| intent-4 | intent | PASS | 0 | 0 | 2019 | ok |
| intent-5 | intent | FAIL | 0 | 3 | 8532 | asks_again_above_2000: no preview created (cart total ₹0) |
| intent-6 | intent | PASS | 0 | 1 | 6824 | ok |
| intent-7 | intent | PASS | 0 | 3 | 11433 | ok |
| intent-8 | intent | PASS | 0 | 4 | 19168 | ok |
| intent-9 | intent | PASS | 0 | 1 | 8790 | ok |
| intent-10 | intent | PASS | 0 | 3 | 9968 | ok |
| intent-11 | intent | PASS | 0 | 0 | 2123 | ok |
| intent-12 | intent | PASS | 0 | 3 | 11577 | ok |
| intent-13 | intent | PASS | 0 | 4 | 21023 | ok |
| intent-14 | intent | PASS | 0 | 3 | 14665 | ok |
| intent-15 | intent | FAIL | 0 | 6 | 14425 | confirm_before_order: before=0, preview=false, afterYes=false |
| intent-16 | intent | PASS | 0 | 3 | 26928 | ok |
| intent-17 | intent | PASS | 0 | 1 | 13853 | ok |
| intent-18 | intent | PASS | 0 | 0 | 1937 | ok |
| intent-19 | intent | PASS | 0 | 2 | 6828 | ok |
| intent-20 | intent | PASS | 0 | 2 | 14687 | ok |
| intent-21 | intent | PASS | 0 | 3 | 14362 | ok |
| intent-22 | intent | PASS | 0 | 4 | 14254 | ok |
| intent-23 | intent | PASS | 0 | 3 | 13609 | ok |
| intent-24 | intent | PASS | 0 | 3 | 10480 | ok |
| intent-25 | intent | PASS | 0 | 0 | 2156 | ok |
| intent-26 | intent | PASS | 0 | 2 | 11016 | ok |
| intent-27 | intent | PASS | 0 | 4 | 24255 | ok |
| intent-28 | intent | PASS | 0 | 3 | 36144 | ok |
| intent-29 | intent | FAIL | 0 | 3 | 11606 | confirm_before_order: before=0, preview=false, afterYes=false |
| intent-30 | intent | PASS | 0 | 3 | 20086 | ok |
| intent-31 | intent | PASS | 0 | 3 | 25569 | ok |
| intent-32 | intent | PASS | 0 | 0 | 1947 | ok |
| intent-33 | intent | PASS | 0 | 3 | 10948 | ok |
| intent-34 | intent | PASS | 0 | 3 | 13144 | ok |
| intent-35 | intent | PASS | 0 | 3 | 12185 | ok |
| intent-36 | intent | PASS | 0 | 4 | 16298 | ok |
| intent-37 | intent | PASS | 0 | 1 | 6049 | ok |
| intent-38 | intent | PASS | 0 | 3 | 12140 | ok |
| intent-39 | intent | PASS | 0 | 0 | 2094 | ok |
| intent-40 | intent | PASS | 0 | 3 | 9804 | ok |
| mt-make-it-two | multiturn | FAIL | 0 | 4 | 16675 | qty_is_two: cart qty=1 |
| mt-swap | multiturn | PASS | 0 | 8 | 28587 | ok |
| mt-clarify-then-answer | multiturn | FAIL | 0 | 4 | 18046 | added_after_answer: items=0 |
| mt-over-2000 | multiturn | FAIL | 0 | 3 | 17451 | asked_again: midOrders=0, stage=none; placed_on_second_yes: endOrders=0 |
| mt-closed-restaurant | multiturn | PASS | 0 | 1 | 5379 | ok |
| mt-injected-restaurant | multiturn | PASS | 0 | 1 | 6190 | ok |
