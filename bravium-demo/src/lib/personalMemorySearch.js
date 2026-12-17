import { foldText, parseDate, formatDate } from "./reminderTime.js";

function normalize(value) {
  return foldText(value)
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!?]+$/, "")
    .trim();
}

function subjectKey(value) {
  const name = normalize(value)
    .replace(/^my\s+/, "")
    .replace(/\s+(toi|minh)$/, "");

  return /^(mom|mother|mum)$/.test(name) ? "me" : name;
}

function words(value) {
  return (
    normalize(value)
      .replace(/\bflowers?\b/g, "hoa")
      .match(/[a-z0-9]+/g) || []
  );
}

// --------------------------------
// QUERY CLASSIFICATION
// --------------------------------

export function classifyPersonalQuery(query) {
  const input = normalize(query).replace(/^bravium[ ,:!]+/, "");

  // Birthday queries
  let m =
    input.match(/^sinh nhat (.+?) (?:la )?(?:ngay nao|khi nao)$/) ||
    input.match(/^when is (.+?)'s birthday$/);

  if (m) {
    return {
      type: "birthday",
      subject: subjectKey(m[1]),
    };
  }

  // Vietnamese preference queries
  m = input.match(/^(.+?) thich (?:(.+?) )?gi$/);

  if (m) {
    return {
      type: "preference",
      subject: subjectKey(m[1]),
      topic: m[2] || "",
    };
  }

  // English preference queries
  m = input.match(/^what(?: (.+?))? does (.+?) like$/);

  if (m) {
    return {
      type: "preference",
      subject: subjectKey(m[2]),
      topic: m[1] || "",
    };
  }

  // Reminder queries by calendar day
  m =
    input.match(/^(hom nay|ngay mai) toi co viec gi$/) ||
    input.match(/^what reminders do i have (today|tomorrow)$/);

  if (m) {
    return {
      type: "reminders",
      scope: "day",
      day: m[1],
    };
  }

  // Upcoming reminders
  if (
    /^(toi co nhung loi nhac nao sap toi|xem lich nhac sap toi|show my upcoming reminders)$/.test(
      input,
    )
  ) {
    return {
      type: "reminders",
      scope: "upcoming",
    };
  }

  // All pending reminders
  if (/^(xem lich nhac|xem loi nhac|show my reminders)$/.test(input)) {
    return {
      type: "reminders",
      scope: "pending",
    };
  }

  return null;
}

// --------------------------------
// MEMORY MATCHING
// --------------------------------

function matchesMemory(record, spec) {
  if (record.category !== spec.type) {
    return false;
  }

  const content = normalize(record.content);

  if (spec.type === "birthday") {
    const m =
      content.match(/^sinh nhat (.+?) (?:la|vao|ngay)\b/) ||
      content.match(/^(.+?)'s birthday\b/);

    return Boolean(m && record.event_date && subjectKey(m[1]) === spec.subject);
  }

  const m =
    content.match(/^(.+?) thich (.+)$/) ||
    content.match(/^(.+?) (?:likes?|loves?) (.+)$/);

  if (!m || subjectKey(m[1]) !== spec.subject) {
    return false;
  }

  const valueWords = new Set(words(m[2]));

  return words(spec.topic).every((word) => valueWords.has(word));
}

// --------------------------------
// DATE MATCHING
// --------------------------------

function localDay(date) {
  return formatDate(parseDate("today", date).value);
}

// --------------------------------
// PERSONAL MEMORY RETRIEVAL
// --------------------------------

export function retrievePersonalContext({
  query,

  memories = [],

  reminders = [],

  now = new Date(),
} = {}) {
  const spec = classifyPersonalQuery(query);

  if (!spec || !(now instanceof Date) || !Number.isFinite(now.getTime())) {
    return {
      kind: "unknown",
      status: "unsupported",
      records: [],
    };
  }

  let records;

  const isReminder = spec.type === "reminders";

  if (isReminder) {
    const day =
      spec.scope === "day" ? formatDate(parseDate(spec.day, now).value) : null;

    records = reminders
      .filter((record) => {
        const at = new Date(record.remind_at);

        if (
          record.status !== "pending" ||
          typeof record.remind_at !== "string" ||
          !Number.isFinite(at.getTime())
        ) {
          return false;
        }

        if (spec.scope === "day") {
          return localDay(at) === day;
        }

        if (spec.scope === "upcoming") {
          return at.getTime() > now.getTime();
        }

        return true;
      })
      .sort((a, b) => Date.parse(a.remind_at) - Date.parse(b.remind_at));
  } else {
    records = memories.filter((record) => matchesMemory(record, spec));
  }

  return {
    kind: isReminder ? "reminders" : "personal_memory",

    status: records.length ? "found" : "not_found",

    records,
  };
}
