import {
  foldText,
  parseDate,
  formatDate,
  shiftDate,
  resolveLocalTime,
} from "./reminderTime.js";

import { retrievePersonalContext } from "./personalMemorySearch.js";

const REFERENCE = "event_date_or_memory_reference_required";

function birthdaySubject(text) {
  const input = foldText(text)
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!?]+$/, "")
    .replace(/^bravium[ ,:!]+/, "");

  const vi = input.match(
    /^(?:hay )?nhac (?:toi|minh)(?: nho)? truoc sinh nhat ([a-z0-9]+(?: [a-z0-9]+){0,7}?) (?:\d{1,3}|[a-z]+) (?:ngay|hom)(?: (?:luc|vao luc) (.+))?$/,
  );

  const en = input.match(
    /^(?:please )?remind me (?:\d{1,3}|[a-z]+) days? before ([a-z0-9]+(?: [a-z0-9]+){0,7}?)'s birthday(?: at (.+))?$/,
  );

  const match = vi || en;

  if (!match) return null;

  // Do not silently ignore extra actions
  // or unsupported time expressions.

  if (
    match[2] &&
    !/^(?:\d{1,2}(?::\d{1,2}|h\d{0,2}|\s+gio(?:\s+\d{1,2}\s+phut)?)\s*(?:am|pm|sang|chieu|toi|buoi toi|dem)?|\d{1,2}\s*(?:am|pm))$/.test(
      match[2],
    )
  ) {
    return null;
  }

  return match[1];
}

function nextBirthday(saved, today) {
  const todayKey = formatDate(today);

  if (typeof saved !== "string" || !todayKey) {
    return null;
  }

  const partial = saved.match(/^--(\d{2})-(\d{2})$/);

  // A complete stored date must retain
  // its original year.

  if (!partial) {
    const full = saved.match(/^(\d{4})-(\d{2})-(\d{2})$/);

    if (!full) return null;

    const date = {
      year: +full[1],
      month: +full[2],
      day: +full[3],
    };

    return formatDate(date) === saved ? date : null;
  }

  // Find the next valid occurrence.
  // Eight years also covers leap-day gaps.

  for (let year = today.year; year <= today.year + 8; year++) {
    const date = {
      year,
      month: +partial[1],
      day: +partial[2],
    };

    const key = formatDate(date);

    if (key && key >= todayKey) {
      return date;
    }
  }

  return null;
}

export async function prepareMemoryLinkedReminder(
  parsed,
  { listPersonalMemories, now = new Date() } = {},
) {
  // Ordinary reminders remain unchanged.

  if (
    parsed?.kind !== "reminder" ||
    parsed.status !== "needs_clarification" ||
    !parsed.draft ||
    !parsed.issues?.includes(REFERENCE)
  ) {
    return parsed;
  }

  // Do not bypass any other parser issue.

  if (
    parsed.issues.some(
      (issue) =>
        ![
          REFERENCE,
          "reminder_time_required",
          "reminder_time_invalid_or_ambiguous",
        ].includes(issue),
    )
  ) {
    return parsed;
  }

  const subject = birthdaySubject(parsed.draft.original_text);

  const lead = parsed.draft.lead_days;

  if (!subject || !Number.isInteger(lead) || lead < 1 || lead > 365) {
    return parsed;
  }

  const records = await listPersonalMemories();

  const result = retrievePersonalContext({
    query: `sinh nhat ${subject} la ngay nao`,

    memories: records,

    now,
  });

  const blocked = (issue) => ({
    ...parsed,

    issues: [
      ...new Set([...parsed.issues.filter((x) => x !== REFERENCE), issue]),
    ],
  });

  if (!result.records.length) {
    return blocked("linked_memory_not_found");
  }

  if (result.records.length !== 1) {
    return blocked("linked_memory_ambiguous");
  }

  const memory = result.records[0];

  const today = parseDate("today", now).value;

  const event = nextBirthday(memory.event_date, today);

  if (!event || !memory.memory_id || !memory.updated_at) {
    return blocked("linked_event_date_invalid");
  }

  const eventDate = formatDate(event);

  if (eventDate < formatDate(today)) {
    return blocked("linked_event_date_past");
  }

  const reminderDate = shiftDate(event, -lead);

  if (!reminderDate) {
    return blocked("linked_event_date_invalid");
  }

  const issues = parsed.issues.filter((x) => x !== REFERENCE);

  const draft = {
    ...parsed.draft,

    event_date: eventDate,

    event_at: null,

    reminder_date: formatDate(reminderDate),

    remind_at: null,

    related_memory_id: memory.memory_id,

    related_memory_snapshot: {
      memory_id: memory.memory_id,

      content: memory.content,

      event_date: memory.event_date,

      updated_at: memory.updated_at,
    },
  };

  if (draft.reminder_date < formatDate(today)) {
    issues.push("reminder_not_in_future");
  }

  if (!issues.length) {
    const resolved = resolveLocalTime(reminderDate, draft.local_time);

    if (resolved.status !== "ok") {
      issues.push("local_time_invalid_or_ambiguous");
    } else if (Date.parse(resolved.value) <= now.getTime()) {
      issues.push("reminder_not_in_future");
    } else {
      draft.remind_at = resolved.value;
    }
  }

  return {
    ...parsed,

    status: issues.length ? "needs_clarification" : "ready_for_review",

    draft,

    issues: [...new Set(issues)],
  };
}
