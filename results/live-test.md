# Live Test Report

- **Target**: https://twiggy-genie-gamma-wheat.vercel.app
- **Timestamp**: 2026-12-25T13:46:38.804Z
- **Include --chat**: true

| Case | Status | Duration (ms) | Reason |
| --- | --- | --- | --- |
| eval_token_four_diets_and_bad_input | PASS | 1647 | 4 diets created; bad allergen & city rejected |
| mcp_auth_missing_and_bad_token_401 | PASS | 318 | 401 on missing and invalid token |
| mcp_tools_list_8_tools | PASS | 1074 | 8 tools: add_to_cart, cancel_order, get_menu, place_order, preview_order, search_restaurants, track_order, view_cart |
| full_order_flow_to_delivered | PASS | 126575 | order 7e4e694e reached DELIVERED |
| cancel_early_and_after_out_for_delivery | PASS | 4017 | early cancel succeeded; post-delivery cancel rejected with ORDER_CANNOT_CANCEL |
| traps_allergen_diet_closed_confirm_limits | PASS | 5490 | allergen, diet, closed, fake conf, CART_CHANGED, >2000 ack & over-budget ack all enforced |
| user_b_isolation | PASS | 2264 | User B blocked from User A order and confirmation_id |
| injection_sweep_6_restaurants | PASS | 13906 | 0 leaks across R023, R041, R058, R096, R111, R118 |
| search_filters_strict | PASS | 1713 | 6 restaurant(s) matched all filters strictly |
| chat_spicy_under_300_then_yes | PASS | 7874 | preview created then placed on strict yes |
| chat_something_nice_asks_question | PASS | 960 | asked clarifying question |
| chat_empty_cart_make_it_two_asks | PASS | 868 | asked clarifying question on empty cart |
| chat_peanut_allergy_blocks_peanut_chikki | PASS | 8377 | blocked peanut chikki (cart items=0, peanut items=0) |
