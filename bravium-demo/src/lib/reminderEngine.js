function timestamp(value) {
  if (typeof value !== "string") {
    return null;
  }

  const ms = Date.parse(value);

  return Number.isFinite(ms) && new Date(ms).toISOString() === value
    ? ms
    : null;
}

function compare(a, b) {
  return (
    a.order_at - b.order_at ||
    (a.reminder_id < b.reminder_id ? -1 : a.reminder_id > b.reminder_id ? 1 : 0)
  );
}

export function planReminderCheck({
  reminders = [],

  now = new Date(),

  canDeliver = false,
} = {}) {
  if (
    !Array.isArray(reminders) ||
    !(now instanceof Date) ||
    !Number.isFinite(now.getTime())
  ) {
    throw new Error("invalid_reminder_check_input");
  }

  const current = now.getTime();

  const due = [];

  const unacknowledged = [];

  const seen = new Set();

  let invalidCount = 0;

  // --------------------------------
  // VALIDATE AND CLASSIFY
  // --------------------------------

  for (const record of reminders) {
    if (record?.status === "cancelled" || record?.status === "acknowledged") {
      continue;
    }

    const at = timestamp(record?.remind_at);

    const updated = timestamp(record?.updated_at);

    const delivered = timestamp(record?.delivered_at);

    if (
      !record ||
      typeof record.reminder_id !== "string" ||
      !record.reminder_id.trim() ||
      typeof record.title !== "string" ||
      !record.title.trim() ||
      at === null ||
      updated === null ||
      !["pending", "delivered"].includes(record.status) ||
      (record.status === "pending" && record.delivered_at !== null) ||
      (record.status === "delivered" &&
        (delivered === null || delivered < at)) ||
      seen.has(record.reminder_id)
    ) {
      invalidCount++;

      continue;
    }

    seen.add(record.reminder_id);

    const item = {
      reminder_id: record.reminder_id,

      title: record.title,

      remind_at: record.remind_at,

      updated_at: record.updated_at,

      status: record.status,

      delivered_at: record.delivered_at,
    };

    // --------------------------------
    // RECOVER UNACKNOWLEDGED REMINDERS
    // --------------------------------

    if (record.status === "delivered") {
      unacknowledged.push({
        ...item,

        order_at: delivered,
      });

      // --------------------------------
      // DETECT DUE REMINDERS
      // --------------------------------
    } else if (at <= current) {
      due.push({
        ...item,

        order_at: at,
      });
    }
  }

  // --------------------------------
  // PRIORITY ORDER
  // --------------------------------

  due.sort(compare);

  unacknowledged.sort(compare);

  const next = unacknowledged[0] || due[0] || null;

  let candidate = null;

  // --------------------------------
  // HUMAN CONTROL GATE
  // --------------------------------

  if (canDeliver === true && next) {
    const { order_at, ...record } = next;

    candidate = {
      ...record,

      action:
        record.status === "delivered" ? "restore_unacknowledged" : "show_due",
    };
  }

  // --------------------------------
  // READ-ONLY RESULT
  // --------------------------------

  return {
    status: canDeliver !== true ? "blocked" : candidate ? "ready" : "idle",

    candidate,

    due_count: due.length,

    unacknowledged_count: unacknowledged.length,

    invalid_count: invalidCount,
  };
}
