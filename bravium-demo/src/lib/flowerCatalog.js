// --------------------------------
// P06.1 — MOCK FLOWER CATALOG
// --------------------------------

const catalog = Object.freeze([
  {
    id: "white-roses",

    name: "White Roses",

    flower: "rose",
    color: "white",

    item_cents: 6200,
    delivery_cents: 1000,
    tax_cents: 600,
  },

  {
    id: "pink-roses",

    name: "Pink Roses",

    flower: "rose",
    color: "pink",

    item_cents: 5600,
    delivery_cents: 1000,
    tax_cents: 500,
  },

  {
    id: "white-tulips",

    name: "White Tulips",

    flower: "tulip",
    color: "white",

    item_cents: 4400,
    delivery_cents: 1000,
    tax_cents: 400,
  },

  {
    id: "pink-peonies",

    name: "Pink Peonies",

    flower: "peony",
    color: "pink",

    item_cents: 8200,
    delivery_cents: 1200,
    tax_cents: 800,
  },

  {
    id: "mixed-flowers",

    name: "Mixed Seasonal Flowers",

    flower: "mixed",
    color: "mixed",

    item_cents: 3500,
    delivery_cents: 1000,
    tax_cents: 300,
  },

].map(Object.freeze));


// --------------------------------
// READ-ONLY CATALOG
// --------------------------------

export function listMockFlowers() {
  return catalog.map((item) => ({
    ...item,

    total_cents:
      item.item_cents +
      item.delivery_cents +
      item.tax_cents,

    currency: "USD",

    provider: "mock_catalog",

    is_mock: true,
  }));
}


// --------------------------------
// FLOWER SELECTION ENGINE
// --------------------------------

export function planFlowerSelection({
  budget_cents = null,

  flower = null,

  color = null,
} = {}) {
  const result = (
    status,
    issues = [],
    options = [],
  ) => ({
    status,

    issues,

    options,

    selected: null,

    budget_cents,

    currency: "USD",

    is_mock: true,

    requires_approval: true,
  });


  // --------------------------------
  // VALIDATE REQUEST
  // --------------------------------

  const issues = [];

  if (
    !Number.isSafeInteger(
      budget_cents,
    ) ||
    budget_cents <= 0
  ) {
    issues.push(
      "valid_budget_required",
    );
  }

  if (
    flower !== null &&
    !catalog.some(
      (item) =>
        item.flower === flower,
    )
  ) {
    issues.push(
      "unsupported_flower",
    );
  }

  if (
    color !== null &&
    !catalog.some(
      (item) =>
        item.color === color,
    )
  ) {
    issues.push(
      "unsupported_color",
    );
  }

  if (issues.length) {
    return result(
      "needs_input",
      issues,
    );
  }


  // --------------------------------
  // MATCH RECIPIENT PREFERENCES
  // --------------------------------

  const matching =
    listMockFlowers().filter(
      (item) =>
        (
          flower === null ||
          item.flower === flower
        ) &&
        (
          color === null ||
          item.color === color
        ),
    );

  if (!matching.length) {
    return result(
      "no_match",

      [
        "no_matching_preference",
      ],
    );
  }


  // --------------------------------
  // BUDGET FILTER
  // --------------------------------

  const options = matching
    .filter(
      (item) =>
        item.total_cents <=
        budget_cents,
    )
    .sort(
      (a, b) =>
        a.total_cents -
          b.total_cents ||
        a.id.localeCompare(b.id),
    );

  if (!options.length) {
    return result(
      "no_match",

      [
        "budget_insufficient",
      ],
    );
  }


  // --------------------------------
  // RETURN OPTIONS ONLY
  // --------------------------------

  return result(
    "options_ready",

    [],

    options,
  );
}