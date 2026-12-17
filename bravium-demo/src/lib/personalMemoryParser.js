import {
  foldText,
  parseDate,
  parseTime,
  parseLeadDays,
  formatDate,
  shiftDate,
  resolveLocalTime,
} from "./reminderTime.js";

const REMIND =
  /(?:^|[.!?;]\s*)(?:bravium[ ,:!]+)?(?:please\s+|hay\s+)?(?:nhac (?:toi|minh)(?: nho)?|dat lich nhac|hen gio nhac|remind me|set a reminder|schedule a reminder)\b/;

const REMEMBER =
  /^(?:bravium[ ,:!]+)?(?:hay nho|ghi nho|hay ghi nho|nho rang|remember|please remember)\b/;

const MEMORY_PREFIX =
  /^(?:Bravium[ ,:!]+)?(?:hãy ghi nhớ|hay ghi nho|hãy nhớ|hay nho|ghi nhớ|ghi nho|nhớ rằng|nho rang|please remember|remember)(?=$|[\s,:.!?-])[\s,:-]*/iu;

const REMINDER_PREFIX =
  /(?:^|[.!?;]\s*)(?:bravium[ ,:!]+)?(?:please\s+|hãy\s+|hay\s+)?(?:nhắc (?:tôi|mình)(?: nhớ)?|nhac (?:toi|minh)(?: nho)?|đặt lịch nhắc|dat lich nhac|hẹn giờ nhắc|hen gio nhac|remind me|set a reminder|schedule a reminder)(?=$|[\s,:.!?-])/iu;

function hasTask(command, date, time, lead = {}) {
  let rest = foldText(command.normalize("NFC").replace(/\btối\b/gi, "evening"));

  for (const part of [
    ...(date.matches || []),
    ...(time.matches || []),
    ...(lead.matches || []),
  ]) {
    rest = rest.replace(part, " ");
  }

  rest = rest.replace(
    /\b(luc|at|vao|on|to|ve|ngay|please|nhe|nha|and|va|truoc|before)\b/g,
    " ",
  );

  return /[a-z0-9]/.test(rest);
}

export function parsePersonalRequest(text, now = new Date()) {
  const original = String(text ?? "").trim();

  const source = original.normalize("NFC");
  const input = foldText(source);

  const response = (kind, status, draft = null, issues = []) => ({
    kind,
    status,
    draft,
    issues,
  });

  if (!original || !(now instanceof Date) || !Number.isFinite(now.getTime())) {
    return response("unknown", "unsupported", null, ["invalid_input"]);
  }

  const reminderMatch = REMIND.test(input);
  const memoryMatch = REMEMBER.test(input);

  if (!reminderMatch && !memoryMatch) {
    return response("unknown", "unsupported");
  }

  // Basic sensitive-information guard.
  if (
    /\b(seed phrase|private key|recovery phrase|password|otp|mat khau|khoa rieng|cum tu khoi phuc|ma otp)\b/.test(
      input,
    )
  ) {
    return response("unknown", "unsupported", null, ["sensitive_input"]);
  }

  // Do not silently execute multiple requests.
  if (reminderMatch && memoryMatch) {
    return response("unknown", "needs_clarification", null, [
      "separate_requests",
    ]);
  }

  // --------------------------------
  // PERSONAL MEMORY
  // --------------------------------

  if (memoryMatch) {
    const content = source.replace(MEMORY_PREFIX, "").trim();

    if (content === source) {
      return response("personal_memory", "needs_clarification", null, [
        "rephrase_request",
      ]);
    }

    const date = parseDate(content, now);

    const birthday = /\b(sinh nhat|birthday)\b/.test(foldText(content));

    const category = birthday
      ? "birthday"
      : /\b(thich|likes?|loves?|favorite|favourite)\b/.test(foldText(content))
        ? "preference"
        : date.status === "ok"
          ? "event"
          : "note";

    const issues = [];

    if (!/[\p{L}\p{N}]/u.test(content)) {
      issues.push("content_required");
    }

    if (date.status === "invalid" || date.status === "ambiguous") {
      issues.push("event_date_invalid_or_ambiguous");
    }

    if (birthday && date.status === "missing") {
      issues.push("event_date_required");
    }

    return response(
      "personal_memory",
      issues.length ? "needs_clarification" : "ready_for_review",
      {
        category,

        title: content,

        content,

        event_date: formatDate(date.value),

        original_text: original,
      },
      issues,
    );
  }

  // --------------------------------
  // REMINDER
  // --------------------------------

  // P05.1 supports one-time reminders only.
  if (
    /\b(hang ngay|moi ngay|hang tuan|moi tuan|hang thang|moi thang|hang nam|moi nam|moi sang|moi toi|every|daily|weekly|monthly|yearly|annually)\b/.test(
      input,
    )
  ) {
    return response("reminder", "unsupported", null, [
      "recurrence_not_supported",
    ]);
  }

  // V1 uses the device timezone only.
  if (
    /\b(utc|gmt|pst|pdt|est|edt|cet|cest|time zone|timezone|mui gio)\b/.test(
      input,
    )
  ) {
    return response("reminder", "unsupported", null, [
      "explicit_timezone_not_supported",
    ]);
  }

  const match = REMINDER_PREFIX.exec(source);

  if (!match) {
    return response("reminder", "needs_clarification", null, [
      "rephrase_request",
    ]);
  }

  const eventText = source
    .slice(0, match.index)
    .replace(/^bravium[ ,:!]*/i, "")
    .replace(/[.!?,;\s]+$/, "")
    .trim();

  const command = source
    .slice(match.index + match[0].length)
    .replace(/^[\s,:-]+/, "")
    .trim();

  if (REMIND.test(foldText(command))) {
    return response("reminder", "needs_clarification", null, [
      "separate_requests",
    ]);
  }

  const lead = parseLeadDays(command);

  const issues = [];

  const time = parseTime(command);

  const date = parseDate(command, now);

  let eventDate = null;
  let reminderDate = null;
  let eventAt = null;

  // Reminder relative to an event.
  if (lead.status === "ok") {
    const fromEvent = parseDate(eventText, now);

    if (
      fromEvent.status === "invalid" ||
      fromEvent.status === "ambiguous" ||
      date.status === "invalid" ||
      date.status === "ambiguous" ||
      (fromEvent.status === "ok" &&
        date.status === "ok" &&
        formatDate(fromEvent.value) !== formatDate(date.value))
    ) {
      issues.push("event_date_invalid_or_ambiguous");
    } else {
      eventDate = fromEvent.value || date.value;

      if (!eventDate) {
        issues.push("event_date_or_memory_reference_required");
      } else if (eventDate.year === null) {
        issues.push("event_year_required");
      } else {
        reminderDate = shiftDate(eventDate, -lead.value);
      }
    }

    const eventTime = parseTime(eventText);

    if (eventDate?.year && eventTime.status === "ok") {
      const resolved = resolveLocalTime(eventDate, eventTime.value);

      if (resolved.status === "ok") {
        eventAt = resolved.value;
      } else {
        issues.push("event_time_invalid_or_ambiguous");
      }
    } else if (["invalid", "ambiguous"].includes(eventTime.status)) {
      issues.push("event_time_invalid_or_ambiguous");
    }
  } else if (lead.status !== "missing") {
    issues.push("lead_days_invalid_or_ambiguous");
  } else if (/\b(truoc|before)\b/.test(foldText(command))) {
    issues.push("lead_days_required");
  } else {
    // Direct reminder.
    if (date.status !== "ok") {
      issues.push(
        date.status === "missing"
          ? "reminder_date_required"
          : "reminder_date_invalid_or_ambiguous",
      );
    } else if (date.value.year === null) {
      issues.push("reminder_year_required");
    } else {
      reminderDate = date.value;
    }
  }

  if (
    !hasTask(command, date, time, lead) &&
    !hasTask(eventText, parseDate(eventText, now), parseTime(eventText))
  ) {
    issues.push("content_required");
  }

  if (!reminderDate && !issues.length) {
    issues.push("reminder_date_required");
  }

  if (time.status !== "ok") {
    issues.push(
      time.status === "missing"
        ? "reminder_time_required"
        : "reminder_time_invalid_or_ambiguous",
    );
  }

  let remindAt = null;

  if (reminderDate && time.status === "ok") {
    const resolved = resolveLocalTime(reminderDate, time.value);

    if (resolved.status !== "ok") {
      issues.push("local_time_invalid_or_ambiguous");
    } else if (Date.parse(resolved.value) <= now.getTime()) {
      issues.push("reminder_not_in_future");
    } else {
      remindAt = resolved.value;
    }
  }

  return response(
    "reminder",
    issues.length ? "needs_clarification" : "ready_for_review",
    {
      title:
        lead.status === "ok" && eventText
          ? eventText
          : hasTask(command, date, time, lead)
            ? command
            : eventText,

      note: command,

      original_text: original,

      event_date: formatDate(eventDate),

      event_at: eventAt,

      lead_days: lead.value,

      reminder_date: formatDate(reminderDate),

      local_time: time.value,

      remind_at: issues.length ? null : remindAt,

      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || null,
    },
    issues,
  );
}
