import { useEffect, useRef, useState } from "react";

import {
  listMemories,
  getMemory,
  deleteMemory,
  getAutoSave,
  setAutoSave,
  memoryErrorMessage,
} from "../../lib/mangaMemoryStore";
import { filterMemories } from "../../lib/mangaMemorySearch";

export default function MemoryLibraryPanel({
  onOpenMemory,
  onEvent,
  searchQuery = null,
}) {
  const [items, setItems] = useState([]);
  const [autoSave, setAutoSaveState] = useState(false);

  const [busy, setBusy] = useState(true);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");

  const [deleteId, setDeleteId] = useState(null);

  const [persistent, setPersistent] = useState(null);

  const active = useRef(false);
  const locked = useRef(true);

  async function refresh() {
    const [records, enabled] = await Promise.all([
      listMemories(),
      getAutoSave(),
    ]);

    if (!active.current) return;

    setItems(records);
    setAutoSaveState(enabled);
    setReady(true);
  }

  useEffect(() => {
    active.current = true;

    let cancelled = false;

    async function initialize() {
      try {
        const [records, enabled] = await Promise.all([
          listMemories(),
          getAutoSave(),
        ]);

        if (cancelled) return;

        setItems(records);
        setAutoSaveState(enabled);
        setReady(true);
      } catch (err) {
        if (!cancelled) {
          setError(memoryErrorMessage(err));
        }
      } finally {
        if (!cancelled) {
          locked.current = false;
          setBusy(false);
        }
      }

      try {
        const persisted = await navigator.storage?.persisted?.();

        if (!cancelled) {
          setPersistent(persisted ?? null);
        }
      } catch {
        // Persistence status is optional.
      }
    }

    void initialize();

    return () => {
      cancelled = true;
      active.current = false;
    };
  }, []);

  async function run(task) {
    if (locked.current) return;

    locked.current = true;

    setBusy(true);
    setError("");

    try {
      await task();
    } catch (err) {
      if (active.current) {
        setError(memoryErrorMessage(err));
      }
    } finally {
      locked.current = false;

      if (active.current) {
        setBusy(false);
      }
    }
  }

  const button =
    "rounded-lg border border-[#a4f4d9]/40 px-3 py-2 text-sm text-[#a4f4d9] disabled:opacity-40";

  const visibleItems =
    searchQuery === null ? items : filterMemories(items, searchQuery);

  return (
    <div className="my-3 space-y-3">
      <h3 className="font-semibold text-[#a4f4d9]">
        {searchQuery === null ? "Saved Memories" : "Memory Search Results"}
      </h3>

      {searchQuery !== null && (
        <div className="rounded-lg border border-[#a4f4d9]/20 p-3">
          <p className="text-xs text-zinc-400">Search request</p>

          <p className="break-words text-sm">{searchQuery}</p>

          {ready && (
            <p className="mt-2 text-xs text-[#a4f4d9]">
              {visibleItems.length} matching memories
            </p>
          )}
        </div>
      )}

      <p className="text-xs text-zinc-300">
        Memories are saved on this browser only. Clearing app or browser data
        may delete them. Auto-save is not consent to upload photos.
      </p>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={autoSave}
          disabled={busy || !ready}
          onChange={(e) => {
            const enabled = e.target.checked;

            void run(async () => {
              await setAutoSave(enabled);

              if (active.current) {
                setAutoSaveState(enabled);
              }
            });
          }}
        />
        Auto-save completed results, including Mock
      </label>

      <p className="text-xs text-zinc-400">
        Persistent storage:{" "}
        {persistent === true
          ? "Granted"
          : persistent === false
            ? "Not granted"
            : "Unknown"}
      </p>

      {busy && <p role="status">Working with local storage...</p>}

      {error && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}

      {!ready && !busy && (
        <button
          type="button"
          className={button}
          onClick={() => void run(refresh)}
        >
          Retry
        </button>
      )}

      {ready && !visibleItems.length && (
        <p className="text-sm">
          {searchQuery === null
            ? "No saved memories."
            : "No matching memories. Try another event, date or style."}
        </p>
      )}

      {visibleItems.map((item) => (
        <div
          key={item.memory_id}
          className="rounded-xl border border-[#a4f4d9]/20 p-3"
        >
          <p className="font-semibold">{item.title}</p>

          <p className="text-xs text-zinc-400">
            {item.event_date || "Event date not specified"}
          </p>

          {item.image_status === "mock_generated" && (
            <p className="text-xs text-yellow-300">MOCK — NOT AI GENERATED</p>
          )}

          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              className={button}
              disabled={busy || deleteId === item.memory_id}
              onClick={() =>
                void run(async () => {
                  const record = await getMemory(item.memory_id);

                  if (!active.current) return;

                  if (!record) {
                    await refresh();
                    throw new Error("memory_not_found");
                  }

                  onOpenMemory(record);
                })
              }
            >
              Open
            </button>

            {deleteId === item.memory_id ? (
              <>
                <button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const deleted = await deleteMemory(item.memory_id);

                      if (deleted) {
                        onEvent?.("memory_deleted", {
                          memory_id: item.memory_id,
                          image_status: item.image_status,
                          is_mock: item.image_status === "mock_generated",
                        });
                      }

                      if (active.current) {
                        setItems((old) =>
                          old.filter((x) => x.memory_id !== item.memory_id),
                        );

                        setDeleteId(null);
                      }
                    })
                  }
                >
                  Confirm delete
                </button>

                <button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={() => setDeleteId(null)}
                >
                  Cancel delete
                </button>
              </>
            ) : (
              <button
                type="button"
                className={button}
                disabled={busy}
                onClick={() => setDeleteId(item.memory_id)}
              >
                Delete
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
