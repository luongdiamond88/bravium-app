const DB_NAME = "bravium-memory";
const DB_VERSION = 1;

const MAX_ORIGINAL = 4 * 1024 * 1024;
const MAX_RESULT = 8 * 1024 * 1024;

const DRAFT_FIELDS = [
  "memory_id",
  "created_at",
  "event_date",
  "title",
  "note",
  "original_transcript",
  "style_id",
  "image_status",
  "image_id",
  "storage_version",
];

function openDB() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error("memory_storage_unavailable"));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    let expired = false;

    const fail = (error) => {
      expired = true;
      clearTimeout(timer);
      reject(error);
    };

    const timer = setTimeout(() => {
      fail(new Error("memory_storage_timeout"));
    }, 10000);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains("memories")) {
        db.createObjectStore("memories", {
          keyPath: "draft.memory_id",
        });
      }

      if (!db.objectStoreNames.contains("settings")) {
        db.createObjectStore("settings");
      }
    };

    request.onblocked = () => fail(new Error("memory_storage_blocked"));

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

async function withStore(name, mode, operation) {
  const db = await openDB();

  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(name, mode);

      let value;
      let failure;

      const timer = setTimeout(() => {
        failure = new Error("memory_storage_timeout");

        try {
          tx.abort();
        } catch {
          // Already finished.
        }
      }, 10000);

      tx.oncomplete = () => {
        clearTimeout(timer);
        resolve(value);
      };

      tx.onerror = (event) => {
        failure = event.target?.error || tx.error || failure;
      };

      tx.onabort = () => {
        clearTimeout(timer);

        reject(failure || tx.error || new Error("memory_transaction_failed"));
      };

      try {
        operation(tx.objectStore(name), (result) => {
          value = result;
        });
      } catch (error) {
        failure = error;

        try {
          tx.abort();
        } catch {
          clearTimeout(timer);
          reject(error);
        }
      }
    });
  } finally {
    db.close();
  }
}

export async function saveMemory({ draft, photo, result }) {
  if (
    typeof draft?.memory_id !== "string" ||
    !draft.memory_id ||
    !draft.image_id ||
    draft.storage_version !== 1 ||
    !draft.style_id ||
    result?.styleId !== draft.style_id ||
    typeof result?.isMock !== "boolean" ||
    draft.image_status !== (result.isMock ? "mock_generated" : "generated") ||
    result.provider !== (result.isMock ? "mock" : "gemini") ||
    !(photo?.blob instanceof Blob) ||
    !photo.blob.size ||
    photo.blob.type !== "image/jpeg" ||
    !(result.image instanceof Blob) ||
    !result.image.size ||
    result.image.type !== result.mimeType ||
    !["image/jpeg", "image/png", "image/webp"].includes(result.mimeType)
  ) {
    throw new Error("invalid_memory_record");
  }

  if (photo.blob.size > MAX_ORIGINAL || result.image.size > MAX_RESULT) {
    throw new Error("memory_image_too_large");
  }

  const record = {
    draft: Object.fromEntries(DRAFT_FIELDS.map((key) => [key, draft[key]])),

    original: {
      blob: photo.blob,
      width: photo.width,
      height: photo.height,
      capturedAt: photo.capturedAt,
    },

    result: {
      image: result.image,
      mimeType: result.mimeType,
      provider: result.provider,
      model: result.model,
      durationMs: result.durationMs,
      styleId: result.styleId,
      isMock: result.isMock,
    },

    saved_at: new Date().toISOString(),
  };

  return withStore("memories", "readwrite", (store, done) => {
    const request = store.put(record);

    request.onsuccess = () => done(request.result);
  });
}

export function listMemories() {
  return withStore("memories", "readonly", (store, done) => {
    const items = [];
    const request = store.openCursor();

    request.onsuccess = () => {
      const cursor = request.result;

      if (!cursor) {
        done(items.sort((a, b) => b.saved_at.localeCompare(a.saved_at)));
        return;
      }

      const { draft, saved_at } = cursor.value;

      items.push({
        ...draft,
        saved_at,
      });

      cursor.continue();
    };
  });
}

export function getMemory(id) {
  return withStore("memories", "readonly", (store, done) => {
    const request = store.get(id);

    request.onsuccess = () => done(request.result || null);
  });
}

export function deleteMemory(id) {
  return withStore("memories", "readwrite", (store, done) => {
    const lookup = store.getKey(id);

    lookup.onsuccess = () => {
      if (lookup.result === undefined) {
        done(false);
        return;
      }

      const request = store.delete(id);

      request.onsuccess = () => done(true);
    };
  });
}

export function getAutoSave() {
  return withStore("settings", "readonly", (store, done) => {
    const request = store.get("auto_save");

    request.onsuccess = () => done(request.result === true);
  });
}

export function setAutoSave(enabled) {
  if (typeof enabled !== "boolean") {
    throw new Error("invalid_auto_save_setting");
  }

  return withStore("settings", "readwrite", (store, done) => {
    const request = store.put(enabled, "auto_save");

    request.onsuccess = () => done(enabled);
  });
}

export function memoryErrorMessage(error) {
  if (error?.name === "QuotaExceededError") {
    return "Device storage is full. Delete an old memory and retry.";
  }

  if (error?.message === "memory_storage_blocked") {
    return "Memory storage is busy. Close other Bravium tabs and retry.";
  }

  if (error?.message === "memory_storage_timeout") {
    return "Memory storage timed out. Please retry.";
  }

  if (error?.message === "memory_image_too_large") {
    return "The image is too large to save.";
  }

  return "Could not access or save local memories. Please retry.";
}
