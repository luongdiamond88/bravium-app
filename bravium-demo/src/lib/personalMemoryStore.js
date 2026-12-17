const DB_NAME = "bravium-personal-memory";
const DB_VERSION = 1;

const MEMORIES = "personal_memories";
const REMINDERS = "reminders";

function openDB() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error("personal_storage_unavailable"));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    let expired = false;

    const timer = setTimeout(
      () => fail(new Error("personal_storage_timeout")),
      10000,
    );

    function fail(error) {
      expired = true;
      clearTimeout(timer);
      reject(error);
    }

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(MEMORIES)) {
        db.createObjectStore(MEMORIES, {
          keyPath: "memory_id",
        });
      }

      if (!db.objectStoreNames.contains(REMINDERS)) {
        const store = db.createObjectStore(REMINDERS, {
          keyPath: "reminder_id",
        });

        store.createIndex("remind_at", "remind_at");
      }
    };

    request.onblocked = () => fail(new Error("personal_storage_blocked"));

    request.onerror = () => fail(request.error);

    request.onsuccess = () => {
      clearTimeout(timer);

      const db = request.result;

      db.onversionchange = () => db.close();

      if (expired) db.close();
      else resolve(db);
    };
  });
}

async function transaction(name, mode, operation) {
  const db = await openDB();

  try {
    return await new Promise((resolve, reject) => {
      const names = Array.isArray(name) ? name : [name];

      const tx = db.transaction(names, mode);

      let value;
      let failure;

      function fail(error) {
        failure = error;

        try {
          tx.abort();
        } catch {
          clearTimeout(timer);
          reject(error);
        }
      }

      const timer = setTimeout(
        () => fail(new Error("personal_storage_timeout")),
        10000,
      );

      tx.oncomplete = () => {
        clearTimeout(timer);
        resolve(value);
      };

      tx.onerror = (event) => {
        failure ||= event.target?.error || tx.error;
      };

      tx.onabort = () => {
        clearTimeout(timer);

        reject(failure || tx.error || new Error("personal_transaction_failed"));
      };

      try {
        operation(
          tx.objectStore(names[0]),

          (result) => {
            value = result;
          },

          fail,

          tx,
        );
      } catch (error) {
        fail(error);
      }
    });
  } finally {
    db.close();
  }
}

// --------------------------------
// VALIDATION
// --------------------------------

function text(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 4000) {
    throw new Error("invalid_personal_text");
  }

  const folded = value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/gi, "d")
    .toLowerCase();

  if (
    /\b(seed phrase|private key|recovery phrase|password|otp|mat khau|khoa rieng|cum tu khoi phuc)\b/.test(
      folded,
    )
  ) {
    throw new Error("sensitive_input");
  }

  return value.trim();
}

function dateKey(value, partial = false) {
  if (value == null) return null;

  if (typeof value !== "string") {
    throw new Error("invalid_personal_date");
  }

  const isPartial = /^--\d{2}-\d{2}$/.test(value);

  const full = isPartial && partial ? `2000${value.slice(1)}` : value;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(full)) {
    throw new Error("invalid_personal_date");
  }

  const d = new Date(`${full}T00:00:00.000Z`);

  if (
    +full.slice(0, 4) < 1900 ||
    !Number.isFinite(d.getTime()) ||
    d.toISOString().slice(0, 10) !== full
  ) {
    throw new Error("invalid_personal_date");
  }

  return value;
}

function instant(value) {
  if (typeof value !== "string") {
    throw new Error("invalid_reminder_time");
  }

  const d = new Date(value);

  if (!Number.isFinite(d.getTime()) || d.toISOString() !== value) {
    throw new Error("invalid_reminder_time");
  }

  return value;
}

function reviewed(parsed, kind) {
  if (
    parsed?.kind !== kind ||
    parsed.status !== "ready_for_review" ||
    !parsed.draft ||
    !Array.isArray(parsed.issues) ||
    parsed.issues.length
  ) {
    throw new Error("personal_draft_not_ready");
  }

  return parsed.draft;
}

function memoryFields(parsed) {
  const d = reviewed(parsed, "personal_memory");

  if (!["birthday", "preference", "event", "note"].includes(d.category)) {
    throw new Error("invalid_memory_category");
  }

  const event_date = dateKey(d.event_date, true);

  if (d.category === "birthday" && !event_date) {
    throw new Error("event_date_required");
  }

  return {
    category: d.category,

    title: text(d.title),

    content: text(d.content),

    event_date,

    original_text: text(d.original_text),
  };
}

function localParts(value, timezone) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,

    year: "numeric",

    month: "2-digit",

    day: "2-digit",

    hour: "2-digit",

    minute: "2-digit",

    hourCycle: "h23",
  });

  const p = Object.fromEntries(
    formatter.formatToParts(new Date(value)).map((x) => [x.type, x.value]),
  );

  return {
    date: `${p.year}-${p.month}-${p.day}`,

    hour: +p.hour,

    minute: +p.minute,
  };
}

function reminderFields(parsed) {
  const d = reviewed(parsed, "reminder");

  const remind_at = instant(d.remind_at);

  if (Date.parse(remind_at) <= Date.now()) {
    throw new Error("reminder_not_in_future");
  }

  if (typeof d.timezone !== "string" || !d.timezone) {
    throw new Error("invalid_timezone");
  }

  const reminder_date = dateKey(d.reminder_date);

  const event_date = dateKey(d.event_date);

  const event_at = d.event_at == null ? null : instant(d.event_at);

  const lead_days = d.lead_days ?? null;

  let local;

  try {
    local = localParts(remind_at, d.timezone);
  } catch {
    throw new Error("invalid_timezone");
  }

  if (
    local.date !== reminder_date ||
    local.hour !== d.local_time?.hour ||
    local.minute !== d.local_time?.minute
  ) {
    throw new Error("inconsistent_reminder_time");
  }

  if (event_at && localParts(event_at, d.timezone).date !== event_date) {
    throw new Error("inconsistent_event_time");
  }

  if (event_at && Date.parse(remind_at) >= Date.parse(event_at)) {
    throw new Error("reminder_not_before_event");
  }

  if (
    lead_days !== null &&
    (!Number.isInteger(lead_days) ||
      lead_days < 1 ||
      lead_days > 365 ||
      !event_date ||
      (Date.parse(event_date) - Date.parse(reminder_date)) / 86400000 !==
        lead_days)
  ) {
    throw new Error("invalid_lead_days");
  }

  const related_memory_id = d.related_memory_id ?? null;

  if (
    related_memory_id !== null &&
    (typeof related_memory_id !== "string" ||
      !related_memory_id.trim() ||
      lead_days === null ||
      !event_date)
  ) {
    throw new Error("invalid_memory_link");
  }

  return {
    title: text(d.title),

    note: text(d.note),

    original_text: text(d.original_text),

    event_date,

    event_at,

    lead_days,

    reminder_date,

    local_time: {
      hour: local.hour,
      minute: local.minute,
    },

    remind_at,

    timezone: d.timezone,

    related_memory_id,
  };
}

// --------------------------------
// STORAGE OPERATIONS
// --------------------------------

function insert(name, record) {
  return transaction(name, "readwrite", (store, done) => {
    const request = store.add(record);

    request.onsuccess = () => done(record);
  });
}

function get(name, id) {
  return transaction(name, "readonly", (store, done) => {
    const request = store.get(id);

    request.onsuccess = () => done(request.result || null);
  });
}

function list(name) {
  return transaction(name, "readonly", (store, done) => {
    const request = store.getAll();

    request.onsuccess = () => done(request.result);
  });
}

function change(name, id, transform) {
  return transaction(name, "readwrite", (store, done, fail) => {
    const request = store.get(id);

    request.onsuccess = () => {
      try {
        const old = request.result;

        if (!old) {
          throw new Error("personal_record_not_found");
        }

        const next = transform(old);

        const write = store.put(next);

        write.onsuccess = () => done(next);
      } catch (error) {
        fail(error);
      }
    };
  });
}

function remove(name, id) {
  return transaction(name, "readwrite", (store, done) => {
    const request = store.getKey(id);

    request.onsuccess = () => {
      if (request.result === undefined) {
        done(false);
        return;
      }

      const write = store.delete(id);

      write.onsuccess = () => done(true);
    };
  });
}

// --------------------------------
// PERSONAL MEMORY
// --------------------------------

export async function createPersonalMemory(parsed) {
  const fields = memoryFields(parsed);

  const now = new Date().toISOString();

  return insert(MEMORIES, {
    ...fields,

    memory_id: crypto.randomUUID(),

    created_at: now,

    updated_at: now,

    storage_version: 1,
  });
}

export const getPersonalMemory = (id) => get(MEMORIES, id);

export async function listPersonalMemories() {
  return (await list(MEMORIES)).sort((a, b) =>
    b.created_at.localeCompare(a.created_at),
  );
}

export async function updatePersonalMemory(id, parsed) {
  const fields = memoryFields(parsed);

  return change(MEMORIES, id, (old) => ({
    ...old,

    ...fields,

    updated_at: new Date().toISOString(),
  }));
}

export const deletePersonalMemory = (id) => remove(MEMORIES, id);

// --------------------------------
// REMINDERS
// --------------------------------

function writeLinkedReminder(fields, snapshot, id = null) {
  return transaction(
    [REMINDERS, MEMORIES],

    "readwrite",

    (store, done, fail, tx) => {
      const memoryStore = tx.objectStore(MEMORIES);

      const lookup = memoryStore.get(fields.related_memory_id);

      lookup.onsuccess = () => {
        try {
          const memory = lookup.result;

          if (
            !memory ||
            !snapshot ||
            memory.category !== "birthday" ||
            snapshot.memory_id !== fields.related_memory_id ||
            memory.content !== snapshot.content ||
            memory.event_date !== snapshot.event_date ||
            memory.updated_at !== snapshot.updated_at
          ) {
            throw new Error("linked_memory_changed");
          }

          const sourceDate = memory.event_date;

          const matchesDate = sourceDate.startsWith("--")
            ? fields.event_date.slice(4) === sourceDate.slice(1)
            : fields.event_date === sourceDate;

          if (!matchesDate) {
            throw new Error("invalid_memory_link");
          }

          function write(old = null) {
            if (Date.parse(fields.remind_at) <= Date.now()) {
              throw new Error("reminder_not_in_future");
            }

            const now = new Date().toISOString();

            let next;

            if (old) {
              if (old.status !== "pending") {
                throw new Error("reminder_not_pending");
              }

              if (
                old.related_memory_id &&
                old.related_memory_id !== fields.related_memory_id
              ) {
                throw new Error("linked_reminder_requires_reference");
              }

              next = {
                ...old,

                ...fields,

                updated_at: now,
              };
            } else {
              next = {
                ...fields,

                reminder_id: crypto.randomUUID(),

                status: "pending",

                delivered_at: null,

                created_at: now,

                updated_at: now,

                storage_version: 1,
              };
            }

            const request = old ? store.put(next) : store.add(next);

            request.onsuccess = () => done(next);
          }

          if (id === null) {
            write();
            return;
          }

          const existing = store.get(id);

          existing.onsuccess = () => {
            try {
              if (!existing.result) {
                throw new Error("personal_record_not_found");
              }

              write(existing.result);
            } catch (error) {
              fail(error);
            }
          };
        } catch (error) {
          fail(error);
        }
      };
    },
  );
}

export async function createReminder(parsed) {
  const fields = reminderFields(parsed);

  if (fields.related_memory_id !== null) {
    return writeLinkedReminder(
      fields,

      parsed.draft.related_memory_snapshot,
    );
  }

  const now = new Date().toISOString();

  return insert(REMINDERS, {
    ...fields,

    reminder_id: crypto.randomUUID(),

    status: "pending",

    delivered_at: null,

    created_at: now,

    updated_at: now,

    storage_version: 1,
  });
}

export const getReminder = (id) => get(REMINDERS, id);

export async function listReminders() {
  return (await list(REMINDERS)).sort((a, b) =>
    a.remind_at.localeCompare(b.remind_at),
  );
}

export async function updateReminder(id, parsed) {
  const fields = reminderFields(parsed);

  if (fields.related_memory_id !== null) {
    return writeLinkedReminder(
      fields,

      parsed.draft.related_memory_snapshot,

      id,
    );
  }

  return change(
    REMINDERS,

    id,

    (old) => {
      if (old.status !== "pending") {
        throw new Error("reminder_not_pending");
      }

      if (old.related_memory_id) {
        throw new Error("linked_reminder_requires_reference");
      }

      return {
        ...old,

        ...fields,

        updated_at: new Date().toISOString(),
      };
    },
  );
}

export const cancelReminder = (id) =>
  change(REMINDERS, id, (old) => {
    if (old.status === "cancelled") {
      return old;
    }

    if (old.status !== "pending") {
      throw new Error("reminder_not_pending");
    }

    return {
      ...old,

      status: "cancelled",

      updated_at: new Date().toISOString(),
    };
  });

export const deleteReminder = (id) => remove(REMINDERS, id);

// --------------------------------
// REMINDER LIFECYCLE — P05.5B
// --------------------------------

function changeReminderLifecycle(expected, from, to, canProceed) {
  if (
    !expected ||
    typeof expected.reminder_id !== "string" ||
    expected.status !== from ||
    typeof canProceed !== "function"
  ) {
    throw new Error("invalid_reminder_transition");
  }

  return transaction(
    REMINDERS,

    "readwrite",

    (store, done, fail) => {
      const lookup = store.get(expected.reminder_id);

      lookup.onsuccess = () => {
        try {
          const old = lookup.result;

          // Recheck the record inside
          // the same transaction.

          if (
            !old ||
            old.status !== from ||
            old.updated_at !== expected.updated_at ||
            old.remind_at !== expected.remind_at ||
            old.delivered_at !== expected.delivered_at ||
            old.title !== expected.title
          ) {
            done({
              changed: false,
              reason: "stale",
            });

            return;
          }

          // Fail closed if delivery or
          // acknowledgement is blocked.

          if (canProceed() !== true) {
            done({
              changed: false,
              reason: "blocked",
            });

            return;
          }

          const now = new Date();

          const due = Date.parse(old.remind_at);

          const delivered = Date.parse(old.delivered_at);

          if (
            !Number.isFinite(due) ||
            (from === "pending" &&
              (old.delivered_at !== null || due > now.getTime())) ||
            (from === "delivered" &&
              (!Number.isFinite(delivered) || delivered < due))
          ) {
            done({
              changed: false,

              reason: "invalid_state",
            });

            return;
          }

          const at = now.toISOString();

          const next = {
            ...old,

            status: to,

            updated_at: at,

            delivered_at: to === "delivered" ? at : old.delivered_at,
          };

          const write = store.put(next);

          write.onsuccess = () =>
            done({
              changed: true,

              record: next,
            });
        } catch (error) {
          fail(error);
        }
      };
    },
  );
}

export const markReminderDelivered = (expected, canProceed) =>
  changeReminderLifecycle(expected, "pending", "delivered", canProceed);

export const acknowledgeReminder = (expected, canProceed) =>
  changeReminderLifecycle(expected, "delivered", "acknowledged", canProceed);

// --------------------------------
// USER-FACING ERROR MESSAGES
// --------------------------------

export function personalStorageErrorMessage(error) {
  if (error?.message === "linked_memory_changed") {
    return "The source memory has changed or was deleted. Review your request again.";
  }

  if (error?.message === "linked_reminder_requires_reference") {
    return "Keep the original memory reference, or cancel this reminder and create a new one.";
  }

  if (error?.message === "invalid_memory_link") {
    return "The reminder does not match its source memory. Please review it again.";
  }
  if (error?.name === "QuotaExceededError") {
    return "Device storage is full. Free storage and retry.";
  }

  if (error?.message === "personal_storage_blocked") {
    return "Storage is busy. Close other Bravium tabs and retry.";
  }

  if (error?.message === "personal_storage_timeout") {
    return "Storage timed out. Please retry.";
  }

  if (error?.message === "personal_record_not_found") {
    return "This record no longer exists.";
  }

  if (error?.message === "reminder_not_in_future") {
    return "Choose a future reminder time.";
  }

  if (error?.message === "sensitive_input") {
    return "Do not save passwords, OTPs or private keys.";
  }

  return "Could not complete the local memory operation. Please review and retry.";
}
