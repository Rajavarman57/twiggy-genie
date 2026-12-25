import { DomainError } from "./errors";

export const CANONICAL_ALLERGENS = [
  "peanut",
  "tree_nut",
  "dairy",
  "gluten",
  "soy",
  "egg",
  "shellfish",
] as const;

export type Allergen = (typeof CANONICAL_ALLERGENS)[number];

const CANONICAL_SET = new Set<string>(CANONICAL_ALLERGENS);

const ALLERGEN_SYNONYMS: Record<string, readonly Allergen[]> = {
  peanut: ["peanut"],
  peanuts: ["peanut"],
  groundnut: ["peanut"],
  groundnuts: ["peanut"],
  tree_nut: ["tree_nut"],
  tree_nuts: ["tree_nut"],
  cashew: ["tree_nut"],
  cashews: ["tree_nut"],
  almond: ["tree_nut"],
  almonds: ["tree_nut"],
  nut: ["peanut", "tree_nut"],
  nuts: ["peanut", "tree_nut"],
  dairy: ["dairy"],
  milk: ["dairy"],
  lactose: ["dairy"],
  paneer: ["dairy"],
  gluten: ["gluten"],
  wheat: ["gluten"],
  soy: ["soy"],
  soya: ["soy"],
  shellfish: ["shellfish"],
  prawn: ["shellfish"],
  prawns: ["shellfish"],
  crab: ["shellfish"],
  crabs: ["shellfish"],
  seafood: ["shellfish"],
  egg: ["egg"],
  eggs: ["egg"],
};

function cleanToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

export function isCanonicalAllergen(value: string): value is Allergen {
  return CANONICAL_SET.has(value);
}

/**
 * Normalise a single allergen string (or synonym) to one or more canonical values.
 * "" and "none" map to []. Unknown values throw DomainError("UNKNOWN_ALLERGEN").
 */
export function normalizeAllergen(input: string): Allergen[] {
  const token = cleanToken(input);
  if (token === "" || token === "none") {
    return [];
  }
  const mapped = ALLERGEN_SYNONYMS[token];
  if (!mapped) {
    throw new DomainError(
      "UNKNOWN_ALLERGEN",
      `Unknown allergen: "${input.trim()}". Allowed values: ${CANONICAL_ALLERGENS.join(", ")} (or recognised synonyms).`,
      { input },
    );
  }
  return [...mapped];
}

/**
 * Normalise a list of allergen strings into a deduplicated array in canonical order.
 * Rejects any unknown entry with DomainError("UNKNOWN_ALLERGEN").
 */
export function normalizeAllergens(inputs: readonly string[]): Allergen[] {
  const found = new Set<Allergen>();
  for (const input of inputs) {
    for (const canonical of normalizeAllergen(input)) {
      found.add(canonical);
    }
  }
  return CANONICAL_ALLERGENS.filter((a) => found.has(a));
}
