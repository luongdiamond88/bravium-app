import { useEffect, useRef, useState } from "react";

import { createPortal } from "react-dom";

import { parsePersonalRequest } from "../../lib/personalMemoryParser";

import {
  createPersonalMemory,
  listPersonalMemories,
  updatePersonalMemory,
  deletePersonalMemory,
  createReminder,
  listReminders,
  updateReminder,
  cancelReminder,
  deleteReminder,
  personalStorageErrorMessage,
} from "../../lib/personalMemoryStore";

import { appendCheckpointEvent } from "../../config/checkpoints";
import { prepareMemoryLinkedReminder } from "../../lib/memoryLinkedReminder";

const ISSUE_MESSAGES = {
  content_required: "Please specify what you want to remember.",

  event_date_required: "Please provide the event date.",

  event_year_required: "Please specify the event year.",

  event_date_invalid_or_ambiguous: "Please clarify the event date.",

  event_date_or_memory_reference_required:
    "Please provide the event date or a supported saved birthday reference.",

  linked_memory_not_found:
    "No matching birthday memory was found. Save the birthday first or provide the event date.",

  linked_memory_ambiguous:
    "Multiple birthday memories match. Please review your saved memories before scheduling.",

  linked_event_date_invalid:
    "The saved event date could not be resolved. Please review the source memory.",

  linked_event_date_past:
    "The saved event date is in the past. Please provide the intended future date.",

  reminder_date_required: "Please specify the reminder date.",

  reminder_year_required: "Please specify the reminder year.",

  reminder_date_invalid_or_ambiguous: "Please clarify the reminder date.",

  reminder_time_required: "Please specify the reminder time.",

  reminder_time_invalid_or_ambiguous: "Please provide a valid reminder time.",

  reminder_not_in_future: "Please choose a future reminder time.",

  local_time_invalid_or_ambiguous: "Please choose an unambiguous local time.",

  lead_days_required: "Please specify how many days before the event.",

  lead_days_invalid_or_ambiguous: "Please clarify the reminder offset.",

  event_time_invalid_or_ambiguous: "Please clarify the event time.",

  recurrence_not_supported: "Recurring reminders are not supported yet.",

  explicit_timezone_not_supported: "Please use the current device timezone.",

  separate_requests: "Please submit one request at a time.",

  sensitive_input: "Do not save passwords, OTPs or private keys.",

  rephrase_request: "Please rephrase your request.",
};

function emit(type, payload = {}) {
  try {
    appendCheckpointEvent(type, payload, "personal_memory");
  } catch {
    // Logging must not invalidate
    // a completed storage transaction.
  }
}

function isReady(review) {
  return Boolean(
    review?.status === "ready_for_review" &&
      review.draft &&
      Array.isArray(review.issues) &&
      !review.issues.length,
  );
}

function formatTime(time) {
  if (!time) return "Not specified";

  return (
    String(time.hour).padStart(2, "0") +
    ":" +
    String(time.minute).padStart(2, "0")
  );
}

function formatEventDate(date) {
  if (!date) return "Not specified";

  if (date.startsWith("--")) {
    return date.slice(2) + " (month-day, year unspecified)";
  }

  return date;
}

function ReviewDetails({ review }) {
  const draft = review?.draft;

  return (
    <div className="space-y-3">
      {draft && (
        <div className="space-y-2 rounded-xl border border-[#a4f4d9]/20 p-3 text-sm">
          <p className="text-xs text-zinc-400">Title</p>

          <p className="break-words font-semibold">{draft.title}</p>

          {review.kind === "personal_memory" ? (
            <>
              <p>Category: {draft.category}</p>

              <p className="break-words">Content: {draft.content}</p>

              {draft.related_memory_snapshot && (
                <div className="space-y-2 rounded-lg border border-[#a4f4d9]/30 bg-black/20 p-3">
                  <p className="text-xs text-[#a4f4d9]">
                    Retrieved from Personal Memory
                  </p>

                  <p className="break-words text-sm">
                    {draft.related_memory_snapshot.content}
                  </p>

                  <p className="text-xs text-zinc-300">
                    Saved date:{" "}
                    {formatEventDate(draft.related_memory_snapshot.event_date)}
                  </p>

                  <p className="text-xs text-zinc-300">
                    Review the resolved event year before confirming.
                  </p>
                </div>
              )}

              <p>Event date: {formatEventDate(draft.event_date)}</p>
            </>
          ) : (
            <>
              <p>Event date: {formatEventDate(draft.event_date)}</p>

              {draft.lead_days != null && (
                <p>Days before event: {draft.lead_days}</p>
              )}

              <p className="text-xs text-zinc-400">Reminder date and time</p>

              <p className="text-lg font-semibold text-[#a4f4d9]">
                {draft.reminder_date || "Not specified"}{" "}
                {formatTime(draft.local_time)}
              </p>

              <p>Timezone: {draft.timezone || "Unknown"}</p>

              <p className="break-all text-xs text-zinc-400">
                UTC: {draft.remind_at || "Not resolved"}
              </p>

              <p className="break-words">Note: {draft.note}</p>
            </>
          )}
        </div>
      )}

      {review?.issues?.length > 0 && (
        <div className="space-y-1 rounded-lg border border-yellow-500/40 p-3 text-sm text-yellow-300">
          {review.issues.map((issue, index) => (
            <p key={`${issue}-${index}`}>
              {ISSUE_MESSAGES[issue] ||
                "Please review and clarify the request."}
            </p>
          ))}
        </div>
      )}

      <p className="text-xs text-zinc-400">
        Nothing will be saved until you confirm.
      </p>
    </div>
  );
}

export default function PersonalMemoryPanel({
  review = null,
  onReviewDone,
  onOpen,
}) {
  const [libraryOpen, setLibraryOpen] = useState(false);

  const [memories, setMemories] = useState([]);

  const [reminders, setReminders] = useState([]);

  const [action, setAction] = useState(null);

  const [editText, setEditText] = useState("");

  const [editReview, setEditReview] = useState(null);

  const [busy, setBusy] = useState(false);

  const [error, setError] = useState("");

  const [notice, setNotice] = useState("");

  const busyRef = useRef(false);

  useEffect(() => {
    if (!review) return;

    onOpen?.();

    setLibraryOpen(false);
    setAction(null);
    setEditReview(null);
    setError("");
    setNotice("");
  }, [review]);

  async function run(task) {
    if (busyRef.current) return;

    busyRef.current = true;

    setBusy(true);
    setError("");
    setNotice("");

    try {
      await task();
    } catch (err) {
      setError(personalStorageErrorMessage(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function refreshLibrary() {
    const [savedMemories, savedReminders] = await Promise.all([
      listPersonalMemories(),
      listReminders(),
    ]);

    setMemories(savedMemories);
    setReminders(savedReminders);
  }

  function openLibrary() {
    if (busyRef.current || review) {
      return;
    }

    onOpen?.();

    setAction(null);
    setEditReview(null);

    setMemories([]);
    setReminders([]);

    setLibraryOpen(true);

    void run(refreshLibrary);
  }

  function closePanel() {
    if (busyRef.current) return;

    if (review) {
      onReviewDone?.("cancelled");
    }

    setLibraryOpen(false);
    setAction(null);
    setEditReview(null);
    setError("");
    setNotice("");
  }

  function confirmCreate() {
    if (busyRef.current || !isReady(review)) {
      return;
    }

    void run(async () => {
      if (review.kind === "personal_memory") {
        const saved = await createPersonalMemory(review);

        emit("personal_memory_saved", {
          memory_id: saved.memory_id,

          storage_version: saved.storage_version,
        });

        onReviewDone?.("memory_saved");
      } else if (review.kind === "reminder") {
        const saved = await createReminder(review);

        emit("personal_reminder_scheduled", {
          reminder_id: saved.reminder_id,

          status: saved.status,

          storage_version: saved.storage_version,

          related_memory_id: saved.related_memory_id ?? null,
        });

        onReviewDone?.("reminder_saved");
      }
    });
  }

  function selectAction(type, kind, record) {
    if (busyRef.current) return;

    setError("");
    setNotice("");

    setAction({
      type,

      kind,

      id: kind === "personal_memory" ? record.memory_id : record.reminder_id,
    });

    setEditText(record.original_text || "");

    setEditReview(null);
  }

  function prepareEdit() {
    if (busyRef.current || action?.type !== "edit") {
      return;
    }

    setEditReview(null);

    void run(async () => {
      const now = new Date();

      let parsed = parsePersonalRequest(editText, now);

      if (parsed.kind !== action.kind) {
        setError("Please keep the original record type when editing.");

        return;
      }

      if (parsed.kind === "reminder") {
        parsed = await prepareMemoryLinkedReminder(parsed, {
          listPersonalMemories,
          now,
        });
      }

      setEditReview(parsed);
    });
  }

  function confirmAction() {
    if (!action || busyRef.current) {
      return;
    }

    if (action.type === "edit" && !isReady(editReview)) {
      return;
    }

    void run(async () => {
      const { type, kind, id } = action;

      if (type === "edit") {
        if (kind === "personal_memory") {
          await updatePersonalMemory(id, editReview);

          emit("personal_memory_updated", { memory_id: id });
        } else {
          await updateReminder(id, editReview);

          emit("personal_reminder_updated", { reminder_id: id });
        }

        setNotice("Record updated.");
      }

      if (type === "cancel") {
        const saved = await cancelReminder(id);

        emit("personal_reminder_cancelled", {
          reminder_id: id,
          status: saved.status,
        });

        setNotice("Reminder cancelled.");
      }

      if (type === "delete") {
        const deleted =
          kind === "personal_memory"
            ? await deletePersonalMemory(id)
            : await deleteReminder(id);

        if (!deleted) {
          throw new Error("personal_record_not_found");
        }

        emit(
          kind === "personal_memory"
            ? "personal_memory_deleted"
            : "personal_reminder_deleted",

          kind === "personal_memory" ? { memory_id: id } : { reminder_id: id },
        );

        setNotice("Record deleted.");
      }

      setAction(null);
      setEditReview(null);

      // Do not repeat a completed write
      // if refreshing the list fails.
      try {
        await refreshLibrary();
      } catch {
        setMemories([]);
        setReminders([]);

        setError(
          "Change completed, but the list could not be refreshed. Reopen the library.",
        );
      }
    });
  }

  const buttonClass =
    "rounded-lg border border-[#a4f4d9]/40 px-3 py-2 text-sm text-[#a4f4d9] disabled:opacity-40";

  const confirmClass =
    "rounded-lg bg-[#a4f4d9] px-4 py-2 text-sm font-semibold text-black disabled:opacity-40";

  const visible = Boolean(review) || libraryOpen;

  return (
    <>
      <button
        type="button"
        className={`mt-3 ${buttonClass}`}
        onClick={openLibrary}
        disabled={busy || Boolean(review)}
      >
        Personal Memory & Reminders
      </button>

      {visible &&
        createPortal(
          <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/90 p-3">
            <section
              role="dialog"
              aria-modal="true"
              aria-label="Personal Memory and Reminders"
              className="max-h-[95vh] w-full max-w-xl space-y-4 overflow-y-auto rounded-2xl border border-[#a4f4d9]/30 bg-[#071210] p-4 text-white"
            >
              <h2 className="text-lg font-semibold text-[#a4f4d9]">
                {review
                  ? review.kind === "reminder"
                    ? "Review Reminder"
                    : "Review Personal Memory"
                  : "Personal Memory & Reminders"}
              </h2>

              <p className="text-xs text-zinc-300">
                Stored on this device only. On supported devices, reminders
                appear when AI is active and the app is visible on a supported
                screen.
              </p>

              {review ? (
                <>
                  <ReviewDetails review={review} />

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className={confirmClass}
                      disabled={busy || !isReady(review)}
                      onClick={confirmCreate}
                    >
                      {busy ? "Saving..." : "Confirm"}
                    </button>

                    <button
                      type="button"
                      className={buttonClass}
                      disabled={busy}
                      onClick={() => onReviewDone?.("revise")}
                    >
                      Revise Request
                    </button>
                  </div>
                </>
              ) : (
                <>
                  {!action && (
                    <>
                      <button
                        type="button"
                        className={buttonClass}
                        disabled={busy}
                        onClick={() => void run(refreshLibrary)}
                      >
                        Refresh
                      </button>

                      <h3 className="font-semibold text-[#a4f4d9]">
                        Personal Memories
                      </h3>

                      {!busy && !memories.length && (
                        <p className="text-sm">No personal memories.</p>
                      )}

                      {memories.map((memory) => (
                        <div
                          key={memory.memory_id}
                          className="space-y-2 rounded-xl border border-[#a4f4d9]/20 p-3"
                        >
                          <p className="break-words font-semibold">
                            {memory.title}
                          </p>

                          <p className="break-words text-sm">
                            {memory.content}
                          </p>

                          <p className="text-xs text-zinc-400">
                            {memory.category}
                            {" · "}
                            {formatEventDate(memory.event_date)}
                          </p>

                          <div className="flex gap-2">
                            <button
                              type="button"
                              className={buttonClass}
                              disabled={busy}
                              onClick={() =>
                                selectAction("edit", "personal_memory", memory)
                              }
                            >
                              Edit
                            </button>

                            <button
                              type="button"
                              className={buttonClass}
                              disabled={busy}
                              onClick={() =>
                                selectAction(
                                  "delete",
                                  "personal_memory",
                                  memory,
                                )
                              }
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      ))}

                      <h3 className="font-semibold text-[#a4f4d9]">
                        Reminders
                      </h3>

                      {!busy && !reminders.length && (
                        <p className="text-sm">No reminders.</p>
                      )}

                      {reminders.map((reminder) => (
                        <div
                          key={reminder.reminder_id}
                          className="space-y-2 rounded-xl border border-[#a4f4d9]/20 p-3"
                        >
                          <p className="break-words font-semibold">
                            {reminder.title}
                          </p>

                          <p className="text-sm text-[#a4f4d9]">
                            {reminder.reminder_date}{" "}
                            {formatTime(reminder.local_time)}
                          </p>

                          <p className="text-xs text-zinc-400">
                            {reminder.timezone}
                          </p>

                          <p className="text-sm">Status: {reminder.status}</p>
                          {reminder.related_memory_id && (
                            <p className="text-xs text-[#a4f4d9]">
                              Linked to Personal Memory
                            </p>
                          )}

                          <div className="flex flex-wrap gap-2">
                            {reminder.status === "pending" && (
                              <>
                                <button
                                  type="button"
                                  className={buttonClass}
                                  disabled={busy}
                                  onClick={() =>
                                    selectAction("edit", "reminder", reminder)
                                  }
                                >
                                  Edit
                                </button>

                                <button
                                  type="button"
                                  className={buttonClass}
                                  disabled={busy}
                                  onClick={() =>
                                    selectAction("cancel", "reminder", reminder)
                                  }
                                >
                                  Cancel Reminder
                                </button>
                              </>
                            )}

                            <button
                              type="button"
                              className={buttonClass}
                              disabled={busy}
                              onClick={() =>
                                selectAction("delete", "reminder", reminder)
                              }
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      ))}
                    </>
                  )}

                  {action && (
                    <div className="space-y-3 rounded-xl border border-[#a4f4d9]/20 p-3">
                      {action.type === "edit" ? (
                        <>
                          <h3>Edit record</h3>

                          <p className="text-xs text-zinc-300">
                            Relative dates are recalculated when you prepare the
                            update. Review the resulting date before confirming.
                          </p>

                          <textarea
                            value={editText}
                            disabled={busy}
                            rows={4}
                            className="w-full rounded-lg border border-[#a4f4d9]/30 bg-black/30 p-2 text-sm"
                            onChange={(event) => {
                              setEditText(event.target.value);

                              setEditReview(null);
                            }}
                          />

                          <button
                            type="button"
                            className={buttonClass}
                            disabled={busy || !editText.trim()}
                            onClick={prepareEdit}
                          >
                            Review Update
                          </button>

                          {editReview && <ReviewDetails review={editReview} />}
                        </>
                      ) : (
                        <p className="text-sm">
                          {action.type === "delete"
                            ? "Permanently delete this record?"
                            : "Cancel this reminder?"}
                        </p>
                      )}

                      <div className="flex gap-2">
                        <button
                          type="button"
                          className={confirmClass}
                          disabled={
                            busy ||
                            (action.type === "edit" && !isReady(editReview))
                          }
                          onClick={confirmAction}
                        >
                          Confirm
                        </button>

                        <button
                          type="button"
                          className={buttonClass}
                          disabled={busy}
                          onClick={() => {
                            setAction(null);
                            setEditReview(null);
                          }}
                        >
                          Back
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}

              {busy && (
                <p role="status" className="text-sm">
                  Working with local storage...
                </p>
              )}

              {notice && (
                <p role="status" className="text-sm text-[#a4f4d9]">
                  {notice}
                </p>
              )}

              {error && (
                <p role="alert" className="text-sm text-red-300">
                  {error}
                </p>
              )}

              <button
                type="button"
                className={buttonClass}
                disabled={busy}
                onClick={closePanel}
              >
                {review ? "Cancel" : "Close"}
              </button>
            </section>
          </div>,

          document.body,
        )}
    </>
  );
}
