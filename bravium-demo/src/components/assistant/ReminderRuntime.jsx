import { useEffect, useRef, useState } from "react";

import { useLocation } from "react-router-dom";

import { planReminderCheck } from "../../lib/reminderEngine";

import {
  listReminders,
  markReminderDelivered,
  acknowledgeReminder,
} from "../../lib/personalMemoryStore";

import {
  appendCheckpointEvent,
  getCurrentSession,
} from "../../config/checkpoints";

// --------------------------------
// RUNTIME CONFIGURATION
// --------------------------------

const SAFE_PAGES = new Set(["/dashboard", "/tasks"]);

const LOCK_NAME = "bravium-personal-reminder-runtime-v1";

const CHECK_MS = 2000;

function pathKey(path) {
  return (
    String(path || "")
      .toLowerCase()
      .replace(/\/+$/, "") || "/"
  );
}

// Protect existing confirmation
// screens and camera overlays.

function overlayOpen() {
  return Array.from(
    document.querySelectorAll(
      '[aria-modal="true"], dialog[open], .fixed.inset-0',
    ),
  ).some((element) => {
    const style = window.getComputedStyle(element);

    return (
      element.getClientRects().length > 0 &&
      style.visibility !== "hidden" &&
      style.display !== "none"
    );
  });
}

function recordKey(record) {
  return JSON.stringify([
    record.reminder_id,
    record.status,
    record.remind_at,
    record.updated_at,
    record.delivered_at,
    record.title,
  ]);
}

function emit(type, record) {
  try {
    appendCheckpointEvent(
      type,

      {
        reminder_id: record.reminder_id,

        status: record.status,
      },

      "personal_memory",
    );
  } catch {
    console.warn("[Bravium] Reminder event log unavailable.");
  }
}

// --------------------------------
// REMINDER RUNTIME
// --------------------------------

export default function ReminderRuntime() {
  const { pathname } = useLocation();

  const [view, setView] = useState(null);

  const [acknowledging, setAcknowledging] = useState(false);

  const bannerRef = useRef(null);
  const ackRef = useRef(null);

  useEffect(() => {
    let stopped = false;
    let suspended = false;
    let running = false;
    let viewKey = null;
    let wake = null;
    let warned = false;

    // P05.5B — Recovery event deduplication
    const announcedKeys = new Set();

    let lastRecoveryAllowed = null;

    ackRef.current = null;

    setView(null);
    setAcknowledging(false);

    // No unsafe multi-tab fallback.

    if (!navigator.locks?.request) {
      console.warn(
        "[Bravium] Web Locks unavailable. Reminder delivery disabled.",
      );

      return;
    }

    // --------------------------------
    // HUMAN CONTROL GATE
    // --------------------------------

    function allowed() {
      if (
        stopped ||
        suspended ||
        document.visibilityState !== "visible" ||
        !SAFE_PAGES.has(pathKey(pathname)) ||
        pathKey(window.location.hash.slice(1).split(/[?#]/)[0]) !==
          pathKey(pathname) ||
        overlayOpen()
      ) {
        return false;
      }

      const session = getCurrentSession();

      return Boolean(
        session?.sessionId &&
          session.aiActivationConfirmed === true &&
          session.isPaused === false,
      );
    }

    // --------------------------------
    // UI STATE
    // --------------------------------

    function clearView() {
      if (stopped) return;

      viewKey = null;
      ackRef.current = null;

      setView(null);
      setAcknowledging(false);
    }

    function publish(record) {
      if (stopped) return;

      const key = recordKey(record);

      if (viewKey === key) return;

      viewKey = key;
      ackRef.current = null;

      setAcknowledging(false);

      setView({
        key,
        record,
        pathname,
      });
    }

    function visible(key) {
      if (!allowed()) return false;

      const element = bannerRef.current;

      if (!element || element.dataset.reminderKey !== key) {
        return false;
      }

      const rect = element.getBoundingClientRect();

      if (rect.width <= 0 || rect.height <= 0) {
        return false;
      }

      const hit = document.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
      );

      return Boolean(hit && element.contains(hit));
    }

    // Interruptible polling delay.

    function wait() {
      return new Promise((resolve) => {
        const timer = setTimeout(done, CHECK_MS);

        function done() {
          clearTimeout(timer);

          wake = null;

          resolve();
        }

        wake = done;
      });
    }

    // --------------------------------
    // PROCESS REMINDER QUEUE
    // --------------------------------

    async function runQueue() {
      try {
        while (allowed()) {
          const reminders = await listReminders();

          if (!allowed()) break;

          const plan = planReminderCheck({
            reminders,

            now: new Date(),

            canDeliver: true,
          });

          const candidate = plan.candidate;

          if (!candidate) break;

          const key = recordKey(candidate);

          // Publish first, then allow
          // React to render the banner.

          if (viewKey !== key) {
            publish(candidate);

            await wait();

            continue;
          }

          // Only persist delivery if
          // the banner is observable
          // and Human Control allows it.

          if (visible(key)) {
            if (candidate.action === "show_due") {
              const result = await markReminderDelivered(
                candidate,

                () => visible(key),
              );

              if (result.changed) {
                announcedKeys.add(recordKey(result.record));

                emit(
                  "personal_reminder_delivered",

                  result.record,
                );

                if (allowed()) {
                  publish(result.record);
                }
              }
            } else {
              // Restore an existing
              // unacknowledged reminder.

              if (!announcedKeys.has(key)) {
                announcedKeys.add(key);

                emit(
                  "personal_reminder_restored",

                  candidate,
                );
              }

              // Explicit user acknowledgement.

              if (ackRef.current === key) {
                const result = await acknowledgeReminder(
                  candidate,

                  () => visible(key),
                );

                if (result.changed) {
                  emit(
                    "personal_reminder_acknowledged",

                    result.record,
                  );
                }

                clearView();
              }
            }
          }

          if (!allowed()) break;

          await wait();
        }
      } finally {
        clearView();
      }
    }

    // --------------------------------
    // EXCLUSIVE RUNTIME LOCK
    // --------------------------------

    async function tick() {
      if (running || !allowed()) {
        return;
      }

      running = true;

      try {
        await navigator.locks.request(
          LOCK_NAME,

          {
            ifAvailable: true,
          },

          async (lock) => {
            if (lock && allowed()) {
              await runQueue();
            }
          },
        );

        warned = false;
      } catch {
        clearView();

        if (!warned) {
          console.warn("[Bravium] Reminder runtime unavailable. Will retry.");
        }

        warned = true;
      } finally {
        running = false;
      }
    }

    // --------------------------------
    // LIFECYCLE & RECOVERY SIGNALS
    // --------------------------------

    function signal() {
      const session = getCurrentSession();

      const recoveryAllowed =
        !stopped &&
        !suspended &&
        document.visibilityState === "visible" &&
        Boolean(session?.sessionId) &&
        session?.aiActivationConfirmed === true &&
        session?.isPaused === false;

      // Start a new recovery episode only
      // after an actual lifecycle interruption.

      if (recoveryAllowed && lastRecoveryAllowed === false) {
        announcedKeys.clear();
      }

      lastRecoveryAllowed = recoveryAllowed;

      // Existing delivery gate remains unchanged.

      if (!allowed()) {
        clearView();

        wake?.();
      } else {
        void tick();
      }
    }

    function onPageHide() {
      suspended = true;

      signal();
    }

    function onPageShow() {
      suspended = false;

      signal();
    }

    function onStorage(event) {
      if (event.key === "bravium-checkpoints" || event.key === null) {
        signal();
      }
    }

    const interval = setInterval(
      signal,

      CHECK_MS,
    );

    document.addEventListener(
      "visibilitychange",

      signal,
    );

    window.addEventListener(
      "bravium-checkpoints-updated",

      signal,
    );

    window.addEventListener(
      "storage",

      onStorage,
    );

    window.addEventListener(
      "pagehide",

      onPageHide,
    );

    window.addEventListener(
      "pageshow",

      onPageShow,
    );

    signal();

    // --------------------------------
    // CLEANUP
    // --------------------------------

    return () => {
      stopped = true;

      clearInterval(interval);

      wake?.();

      document.removeEventListener("visibilitychange", signal);

      window.removeEventListener("bravium-checkpoints-updated", signal);

      window.removeEventListener("storage", onStorage);

      window.removeEventListener("pagehide", onPageHide);

      window.removeEventListener("pageshow", onPageShow);
    };
  }, [pathname]);

  // --------------------------------
  // REMINDER NOTIFICATION
  // --------------------------------

  if (
    !view ||
    view.pathname !== pathname ||
    !SAFE_PAGES.has(pathKey(pathname))
  ) {
    return null;
  }

  const record = view.record;

  const scheduled = new Date(record.remind_at).toLocaleString(
    "en-GB",

    {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",

      hour: "2-digit",
      minute: "2-digit",

      timeZoneName: "short",
    },
  );

  const delivered = record.status === "delivered";

  return (
    <aside
      ref={bannerRef}
      data-reminder-key={view.key}
      aria-label="Personal reminder"
      className="fixed bottom-24 left-1/2 z-40 w-11/12 max-w-sm -translate-x-1/2 rounded-2xl border border-[#a4f4d9]/40 bg-[#071210] p-4 text-white shadow-xl"
    >
      <p className="text-xs font-semibold tracking-wider text-[#a4f4d9]">
        PERSONAL REMINDER
      </p>

      <p
        role="status"
        className="my-2 max-h-24 overflow-y-auto whitespace-pre-wrap break-words text-base font-semibold"
      >
        {record.title}
      </p>

      <p className="text-xs text-zinc-300">Scheduled: {scheduled}</p>

      <button
        type="button"
        disabled={!delivered || acknowledging}
        onClick={() => {
          if (!delivered || ackRef.current !== null) {
            return;
          }

          ackRef.current = view.key;

          setAcknowledging(true);
        }}
        className="mt-3 w-full rounded-lg bg-[#a4f4d9] px-4 py-2 text-sm font-semibold text-black disabled:opacity-40"
      >
        {acknowledging
          ? "Confirming..."
          : delivered
            ? "Got it"
            : "Preparing..."}
      </button>
    </aside>
  );
}
