import { MANGA_STYLES } from "./mangaMemoryDraft";

const MAX_INPUT_BYTES = 4 * 1024 * 1024;

export function getMangaImageMode() {
  return (
    import.meta.env?.VITE_MANGA_IMAGE_MODE ||
    "disabled"
  );
}

function mockDelay(signal) {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);

      reject(
        new Error("image_request_cancelled"),
      );
    };

    const timer = setTimeout(() => {
      signal?.removeEventListener(
        "abort",
        onAbort,
      );

      resolve();
    }, 1000);

    signal?.addEventListener(
      "abort",
      onAbort,
      { once: true },
    );

    if (signal?.aborted) {
      signal.removeEventListener(
        "abort",
        onAbort,
      );

      onAbort();
    }
  });
}

export async function requestMangaImage({
  originalImage,
  styleId,
  signal,
  mode = getMangaImageMode(),
}) {
  if (signal?.aborted) {
    throw new Error(
      "image_request_cancelled",
    );
  }

  if (
    !(originalImage instanceof Blob) ||
    !originalImage.size ||
    originalImage.type !== "image/jpeg"
  ) {
    throw new Error(
      "invalid_original_image",
    );
  }

  if (originalImage.size > MAX_INPUT_BYTES) {
    throw new Error("image_too_large");
  }

  if (!Object.hasOwn(MANGA_STYLES, styleId)) {
    throw new Error("invalid_style");
  }

  if (mode === "real") {
    // P04.2B: Connect the protected real
    // endpoint here later.

    // Never return a mock result
    // from this branch.

    throw new Error(
      "image_api_not_connected",
    );
  }

  if (mode !== "mock") {
    throw new Error(
      "image_mode_disabled",
    );
  }

  const startedAt = Date.now();

  await mockDelay(signal);

  if (signal?.aborted) {
    throw new Error(
      "image_request_cancelled",
    );
  }

  return {
    image: originalImage.slice(
      0,
      originalImage.size,
      originalImage.type,
    ),

    mimeType: originalImage.type,

    provider: "mock",

    model: null,

    durationMs: Date.now() - startedAt,

    styleId,

    isMock: true,
  };
}