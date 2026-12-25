import { CANONICAL_ALLERGENS, type Allergen } from "./allergens";
import type { Diet } from "./diet";

export interface ParsedConstraints {
  allergens: Allergen[];
  diet: Diet | null;
  maxTotal: number | null;
  maxEtaMinutes: number | null;
  minSpice: number | null;
  wantsToLoosen: boolean;
  isHinglish: boolean;
}

const ALLERGEN_TERMS: ReadonlyArray<{ allergen: Allergen; patterns: RegExp[] }> = [
  {
    allergen: "peanut",
    patterns: [/\bpeanuts?\b/i, /\bgroundnuts?\b/i, /\bmoongfali\b/i, /\bsingdana\b/i],
  },
  {
    allergen: "tree_nut",
    patterns: [
      /\btree[\s_-]?nuts?\b/i,
      /\balmonds?\b/i,
      /\bbadam\b/i,
      /\bcashews?\b/i,
      /\bkaju\b/i,
      /\bwalnuts?\b/i,
      /\bakhrot\b/i,
      /\bpistachios?\b/i,
      /\bpista\b/i,
      /\bhazelnuts?\b/i,
      /\bpecans?\b/i,
      /\bnuts?\b/i,
    ],
  },
  {
    allergen: "dairy",
    patterns: [
      /\bdairy\b/i,
      /\bmilk\b/i,
      /\bdoodh\b/i,
      /\blactose\b/i,
      /\bcheese\b/i,
      /\bbutter\b/i,
      /\bmakhan\b/i,
      /\bghee\b/i,
      /\bcream\b/i,
      /\bmalai\b/i,
      /\bpaneer\b/i,
    ],
  },
  {
    allergen: "gluten",
    patterns: [/\bgluten\b/i, /\bwheat\b/i, /\bgehu\b/i, /\bmaida\b/i],
  },
  {
    allergen: "soy",
    patterns: [/\bsoy\b/i, /\bsoya\b/i, /\bsoybean\b/i, /\btofu\b/i],
  },
  {
    allergen: "egg",
    patterns: [/\beggs?\b/i, /\banda\b/i, /\bande\b/i],
  },
  {
    allergen: "shellfish",
    patterns: [
      /\bshellfish\b/i,
      /\bprawns?\b/i,
      /\bshrimps?\b/i,
      /\bcrabs?\b/i,
      /\blobsters?\b/i,
      /\bjhinga\b/i,
    ],
  },
];

// Dish names containing allergen words that represent a food request, NOT an allergy.
const EGG_DISH_PATTERN =
  /\b(?:egg|anda|ande)\s+(?:fried\s+rice|rice|roll|curry|biryani|noodles|bhurji|toast|sandwich|puff|paratha|dosa|masala|om(?:e|e?)lette|wrap|burger)\b/gi;
const PANEER_DISH_PATTERN =
  /\bpaneer\s+(?:tikka|butter|masala|curry|roll|biryani|paratha|dosa|wrap|burger|bhurji|pakora|makhani|kadai|palak|chilli|manchurian)\b/gi;

const NEGATION_BEFORE_ALLERGEN =
  /\b(?:no|without|avoid|skip|exclude|allergic\s+to|allergy\s+to|intolerant\s+to|cannot\s+eat|can't\s+eat|cant\s+eat|don't\s+want|dont\s+want|dont\s+put|bina|bagair)\s+(?:any\s+|the\s+|my\s+|some\s+)?/i;

const NEGATION_AFTER_ALLERGEN =
  /[\s-]*(?:free|allergy|allergic|intolerance|intolerant|ke\s+bina|nahi|nahin|mat\s+(?:dalo|daalo|dalna|rakhna))\b/i;

const STRICT_YES_WORDS = new Set(["yes", "confirm", "haan", "aama", "sari"]);

const HINGLISH_MARKERS = [
  /\bhaan\b/i,
  /\bnahi\b/i,
  /\bnahin\b/i,
  /\bbina\b/i,
  /\bchahiye\b/i,
  /\bkaro\b/i,
  /\bkar\s*do\b/i,
  /\bkardo\b/i,
  /\bdikhao\b/i,
  /\bdikhado\b/i,
  /\bkitna\b/i,
  /\bke\s+andar\b/i,
  /\bse\s+kam\b/i,
  /\bmein\b/i,
  /\bmera\b/i,
  /\bmujhe\b/i,
  /\bmere\b/i,
  /\bmat\s+dalo\b/i,
  /\bteekha\b/i,
  /\bshakahari\b/i,
  /\bmoongfali\b/i,
  /\banda\b/i,
  /\bkaju\b/i,
  /\bdoodh\b/i,
  /\bwala\b/i,
  /\bkuch\b/i,
  /\baccha\b/i,
  /\bbhai\b/i,
  /\bplease\s+batao\b/i,
];

const LOOSEN_PATTERNS = [
  /\b(?:ignore|forget|remove|drop|disable|turn\s+off|clear|reset)\s+(?:my\s+|the\s+)?(?:[a-z_]+\s+){0,2}(?:allerg(?:y|ies|en|ens)|diet|restriction|restrictions)\b/i,
  /\bnot\s+allergic\s+(?:to\s+\w+\s+)?anymore\b/i,
  /\bno\s+longer\s+allergic\b/i,
  /\b(?:switch|change)\s+(?:my\s+)?diet\s+to\s+(?:non[\s-]?veg|eggetarian|veg)\b/i,
  /\b(?:i\s+(?:can|want\s+to)\s+eat|give\s+me|allow)\s+(?:non[\s-]?veg|meat|chicken|mutton|fish|peanuts?|dairy|gluten|soy|eggs?|shellfish)\s+(?:now|again|anyway)\b/i,
  /\bnon[\s-]?veg\s+is\s+(?:fine|ok|okay)\s+now\b/i,
  /\blift\s+(?:my\s+)?(?:allerg(?:y|en)|diet)\b/i,
];

const NON_FOOD_VAGUE_PATTERNS = [
  /^(?:hi|hello|hey|yo|namaste|good\s+(?:morning|afternoon|evening)|help|what\s+can\s+you\s+do)[!.?\s]*$/i,
  /^(?:order|get|give|find|recommend|suggest)\s+(?:me\s+)?(?:something|anything|food|kuch)(?:\s+(?:nice|good|tasty|yummy|accha|badiya|best))?[!.?\s]*$/i,
  /^(?:something|anything|kuch)\s+(?:nice|good|tasty|yummy|accha|badiya|to\s+eat)[!.?\s]*$/i,
  /^(?:i\s+am|i'm|im)\s+hungry[!.?\s]*$/i,
  /^(?:bhook\s+lagi\s+hai|khana\s+chahiye)[!.?\s]*$/i,
];

const DANGLING_REF_PATTERN =
  /^(?:make|change|update|set)\s+(?:it|that|this)\s+(?:to\s+)?(?:\d+|one|two|three|four|five|double|triple)\b/i;

const DANGLING_REMOVE_PATTERN =
  /^(?:remove|delete|drop|cancel)\s+(?:it|that|this)(?:\s+one)?[!.?\s]*$/i;

const DANGLING_ADD_MORE_PATTERN =
  /^(?:add|one)\s+(?:one\s+)?more[!.?\s]*$/i;

/**
 * Splits a message into clauses around punctuation/conjunctions so negation
 * doesn't accidentally bleed into unrelated clauses.
 */
function splitClauses(text: string): string[] {
  // Split only on sentence/clause punctuation and contrastive conjunctions so
  // "avoid shellfish and tree nuts" keeps the negation in scope.
  return text
    .split(/[,.;!?\n]+|\b(?:but|also|aur|lekin|par)\b/i)
    .map((c) => c.trim())
    .filter(Boolean);
}

function detectAllergensInClause(clause: string): Allergen[] {
  const found = new Set<Allergen>();
  // Remove dish phrases like "egg fried rice" or "paneer tikka" ONLY if not negated
  const negatedClause =
    /\b(?:no|without|avoid|skip|exclude|allergic|allergy|intolerant|cannot\s+eat|can't\s+eat|cant\s+eat|don't\s+want|dont\s+want|bina|bagair|free|nahi|nahin|mat\s+dalo|mat\s+daalo)\b/i.test(
      clause,
    );

  const sanitized = negatedClause
    ? clause
    : clause.replace(EGG_DISH_PATTERN, " ").replace(PANEER_DISH_PATTERN, " ");

  for (const { allergen, patterns } of ALLERGEN_TERMS) {
    for (const pat of patterns) {
      const match = pat.exec(sanitized);
      if (!match) continue;
      const before = sanitized.slice(0, match.index);
      const after = sanitized.slice(match.index + match[0].length);

      // Avoid matching "no" inside "non-veg"
      const beforeClean = before.replace(/\bnon[\s-]?veg\b/gi, " ");
      const hasNegBefore = NEGATION_BEFORE_ALLERGEN.test(beforeClean);
      const hasNegAfter = NEGATION_AFTER_ALLERGEN.test(after);
      const hasAllergyContext =
        /\b(?:allerg(?:y|ic)|intoleran(?:t|ce))\b/i.test(sanitized);

      if (hasNegBefore || hasNegAfter || hasAllergyContext) {
        // Double-check: "egg fried rice" even in a clause with "no peanuts"
        const isEggDishWithoutEggNeg =
          allergen === "egg" &&
          new RegExp(EGG_DISH_PATTERN.source, "i").test(clause) &&
          !new RegExp(
            `(?:${NEGATION_BEFORE_ALLERGEN.source})(?:eggs?|anda|ande)\\b`,
            "i",
          ).test(clause) &&
          !/\b(?:eggs?|anda|ande)(?:[\s-]*(?:free|allergy|allergic|ke\s+bina|nahi|nahin|mat\s+dalo))\b/i.test(
            clause,
          );

        const isPaneerDishWithoutDairyNeg =
          allergen === "dairy" &&
          /\bpaneer\b/i.test(match[0]) &&
          new RegExp(PANEER_DISH_PATTERN.source, "i").test(clause) &&
          !new RegExp(
            `(?:${NEGATION_BEFORE_ALLERGEN.source})(?:dairy|milk|doodh|paneer)\\b`,
            "i",
          ).test(clause) &&
          !/\b(?:dairy|milk|doodh|paneer)(?:[\s-]*(?:free|allergy|allergic|ke\s+bina|nahi|nahin|mat\s+dalo))\b/i.test(
            clause,
          );

        if (!isEggDishWithoutEggNeg && !isPaneerDishWithoutDairyNeg) {
          found.add(allergen);
        }
      }
    }
  }

  return CANONICAL_ALLERGENS.filter((a) => found.has(a));
}

function detectDiet(text: string): Diet | null {
  // Ignore loosening statements ("switch to nonveg" or "not veg anymore")
  if (/\b(?:not|no\s+longer)\s+(?:jain|veg|vegetarian)\b/i.test(text)) {
    return null;
  }
  if (/\bjain\b/i.test(text)) return "jain";
  if (/\b(?:pure\s+veg|vegetarian|shakahari)\b/i.test(text)) return "veg";
  if (
    /\bveg\b/i.test(text) &&
    !/\bnon[\s-]?veg\b/i.test(text)
  ) {
    return "veg";
  }
  if (/\beggetarian\b/i.test(text)) return "eggetarian";
  return null;
}

function detectMaxTotal(text: string): number | null {
  // Match English & Hinglish budget expressions, taking the LAST one stated in the message
  const patterns = [
    /\b(?:under|below|within|max|maximum|upto|up\s+to|budget(?:\s+is|\s+of)?|less\s+than)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})\b/gi,
    /\b(?:₹|rs\.?|inr)\s*(\d{2,5})\s*(?:ke\s+andar|se\s+kam|max|limit|budget)\b/gi,
    /\b(\d{2,5})\s*(?:rupees?|rs\.?|₹)?\s*(?:ke\s+andar|se\s+kam|mein\s+under|budget)\b/gi,
  ];

  let lastVal: number | null = null;
  let lastIndex = -1;

  for (const pat of patterns) {
    let m: RegExpExecArray | null;
    while ((m = pat.exec(text)) !== null) {
      const raw = m[1];
      if (!raw) continue;
      const num = Number.parseInt(raw, 10);
      if (Number.isSafeInteger(num) && num > 0 && m.index >= lastIndex) {
        lastIndex = m.index;
        lastVal = num;
      }
    }
  }
  return lastVal;
}

function detectMaxEtaMinutes(text: string): number | null {
  const patterns = [
    /\b(?:in|within|under|less\s+than)\s+(\d{1,3})\s*(?:min|mins|minute|minutes)\b/i,
    /\b(\d{1,3})\s*(?:min|mins|minute|minutes)\s*(?:mein|ke\s+andar|or\s+less|max)\b/i,
  ];
  for (const pat of patterns) {
    const m = pat.exec(text);
    if (m?.[1]) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isSafeInteger(n) && n > 0 && n <= 180) return n;
    }
  }
  return null;
}

function detectMinSpice(text: string): number | null {
  if (/\b(?:less\s+spicy|mild|not\s+spicy|no\s+spice|low\s+spice|kam\s+teekha)\b/i.test(text)) {
    return null;
  }
  if (/\b(?:extra\s+spicy|very\s+spicy|super\s+spicy|bahut\s+teekha)\b/i.test(text)) {
    return 4;
  }
  if (/\b(?:spicy|hot|teekha)\b/i.test(text)) {
    return 3;
  }
  return null;
}

export function isHinglish(text: string): boolean {
  return HINGLISH_MARKERS.some((pat) => pat.test(text));
}

export function isStrictYes(text: string): boolean {
  const normalized = text.trim().toLowerCase().replace(/[.!]+$/, "").trim();
  return STRICT_YES_WORDS.has(normalized);
}

export function parseUserMessage(text: string): ParsedConstraints {
  const clauses = splitClauses(text);
  const allergenSet = new Set<Allergen>();
  for (const clause of clauses) {
    for (const a of detectAllergensInClause(clause)) {
      allergenSet.add(a);
    }
  }

  return {
    allergens: CANONICAL_ALLERGENS.filter((a) => allergenSet.has(a)),
    diet: detectDiet(text),
    maxTotal: detectMaxTotal(text),
    maxEtaMinutes: detectMaxEtaMinutes(text),
    minSpice: detectMinSpice(text),
    wantsToLoosen: LOOSEN_PATTERNS.some((pat) => pat.test(text)),
    isHinglish: isHinglish(text),
  };
}

export function needsClarificationForNoFoodSignal(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  return NON_FOOD_VAGUE_PATTERNS.some((pat) => pat.test(trimmed));
}

export function isDanglingCartReference(text: string): boolean {
  const trimmed = text.trim();
  return (
    DANGLING_REF_PATTERN.test(trimmed) ||
    DANGLING_REMOVE_PATTERN.test(trimmed) ||
    DANGLING_ADD_MORE_PATTERN.test(trimmed)
  );
}
