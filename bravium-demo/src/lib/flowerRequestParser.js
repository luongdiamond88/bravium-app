// P06.2A — local, read-only flower request parser.

function fold(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function commandBody(text) {
  const input = fold(text)
    .replace(/[.!?]+$/, "")
    .replace(
      /^(?:(?:bravium|please|can you|could you|would you|i want to|i would like to|i'd like to|hay|vui long|giup toi|giup minh)[ ,:!]+)+/,
      "",
    );

  const action = input.match(
    /^(?:prepare|buy|order|send|find|choose|pick|recommend|arrange|mua|dat|gui|tang|chuan bi|tim|chon|goi y)\s+(.+)$/,
  );

  const subject = action?.[1].split(/\s+(?:for|to|cho|tang)\s+/)[0] ?? "";

  if (
    action &&
    /\b(?:flowers?|roses?|tulips?|peon(?:y|ies)|bouquets?|orchids?|lilies|lily|dais(?:y|ies)|carnations?|sunflowers?|hoa)\b/.test(
      subject,
    )
  ) {
    return action[1];
  }

  if (/^flower (?:assistant|delivery)\b/.test(input)) {
    return input.replace(/^flower (?:assistant|delivery)\b/, "flowers");
  }

  return null;
}

// --------------------------------
// INTENT DETECTION
// --------------------------------

export function isFlowerRequest(text) {
  return commandBody(text) !== null;
}

// --------------------------------
// FLOWER PREFERENCES
// --------------------------------

function parsePreference(value) {
  const text = value
    .replace(
      /^(?:a bouquet of|a bunch of|a bouquet with|some|a|mot bo|bo)\s+/,
      "",
    )
    .trim();

  if (
    /^(?:mixed(?: seasonal)? flowers|hoa (?:hon hop|nhieu mau|theo mua))$/.test(
      text,
    )
  ) {
    return {
      flower: "mixed",
      color: "mixed",
    };
  }

  const english = text.match(
    /^(?:(white|pink)\s+)?(roses?|tulips?|peony|peonies|flowers?|bouquet)$/,
  );

  if (english) {
    const noun = english[2];

    const flower = noun.startsWith("rose")
      ? "rose"
      : noun.startsWith("tulip")
        ? "tulip"
        : noun.startsWith("peon")
          ? "peony"
          : null;

    return {
      flower,
      color: english[1] ?? null,
    };
  }

  const vietnamese = text.match(/^hoa (hong|tulip|mau don)(?: (trang|hong))?$/);

  if (vietnamese) {
    const flower = {
      hong: "rose",
      tulip: "tulip",
      "mau don": "peony",
    }[vietnamese[1]];

    return {
      flower,

      color:
        vietnamese[2] === "trang"
          ? "white"
          : vietnamese[2] === "hong"
            ? "pink"
            : null,
    };
  }

  if (/^hoa(?: (trang|mau hong))?$/.test(text)) {
    return {
      flower: null,

      color: text.endsWith("trang")
        ? "white"
        : text.endsWith("mau hong")
          ? "pink"
          : null,
    };
  }

  return null;
}

// --------------------------------
// FLOWER REQUEST PARSER
// --------------------------------

export function parseFlowerRequest(text) {
  const body = commandBody(text);

  if (body === null) {
    return {
      kind: null,

      status: "not_flower_request",

      draft: null,

      issues: [],
    };
  }

  const issues = [];

  const draft = {
    recipient: null,

    flower: null,

    color: null,

    budget_cents: null,

    currency: "USD",
  };

  // --------------------------------
  // EXTRACT EXPLICIT USD BUDGET
  // --------------------------------

  const money =
    /(?:^|[\s,;])(?:(?:with (?:a )?budget(?: of)?|no more than|less than|up to|at most|under|within|max(?:imum)?|budget(?: of| is)?|for|voi ngan sach(?: la)?|ngan sach(?: la)?|khong qua|toi da|duoi)\s+)?(?:\$\s*(\d+(?:\.\d{1,2})?)|usd\s+(\d+(?:\.\d{1,2})?)|(\d+(?:\.\d{1,2})?)\s*(?:usd|dollars?|do))(?=$|[\s,;])/g;

  const amounts = [...body.matchAll(money)];

  let remaining = body;

  if (amounts.length === 1) {
    const amount = amounts[0];

    const value = amount[1] ?? amount[2] ?? amount[3];

    const [whole, fraction = ""] = value.split(".");

    const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));

    if (Number.isSafeInteger(cents) && cents > 0) {
      draft.budget_cents = cents;
    }

    remaining = body.replace(money, " ");
  } else if (amounts.length > 1) {
    issues.push("multiple_budgets");

    remaining = body.replace(money, " ");
  }

  if (draft.budget_cents === null && amounts.length <= 1) {
    issues.push("valid_budget_required");
  }

  // --------------------------------
  // REJECT AMBIGUOUS AMOUNTS
  // --------------------------------

  if (
    /\d|[$€£¥₫]|\b(?:usd|usdt|vnd|eur|gbp|cad|aud|dollars?|do|dong|budget|ngan sach)\b/.test(
      remaining,
    )
  ) {
    issues.push("unsupported_or_ambiguous_amount");

    draft.budget_cents = null;
  }

  // --------------------------------
  // EXTRACT RECIPIENT
  // --------------------------------

  remaining = remaining.replace(/[,;]+/g, " ").replace(/\s+/g, " ").trim();

  const parts = remaining.split(/\s+(?:for|to|cho|tang)\s+/);

  if (parts.length > 2) {
    issues.push("ambiguous_recipient");
  } else if (parts.length === 2) {
    const recipient = parts[1].replace(/^my\s+/, "").trim();

    if (
      !recipient ||
      recipient.length > 80 ||
      /\b(?:tomorrow|today|tonight|delivery|deliver|before|after|under|within|and|or|instead|not|over|above|at least|between|around|about|approximately|more than|birthday|with|ngay mai|hom nay|giao|truoc|sau|va|hoac|tren|it nhat|khoang|sinh nhat)\b/.test(
        recipient,
      )
    ) {
      issues.push("recipient_needs_clarification");
    } else {
      draft.recipient = recipient;
    }
  }

  // --------------------------------
  // EXTRACT FLOWER PREFERENCE
  // --------------------------------

  const preference = parsePreference(parts[0].trim());

  if (!preference) {
    issues.push("unsupported_or_ambiguous_preference");
  } else {
    Object.assign(draft, preference);
  }

  // --------------------------------
  // RETURN STRUCTURED REQUEST
  // --------------------------------

  return {
    kind: "flower_assistant",

    status: issues.length ? "needs_clarification" : "ready_for_selection",

    draft,

    issues,
  };
}
