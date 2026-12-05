import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { appendCheckpointEvent } from "../../config/checkpoints";
import { createMemoryDraft, MANGA_STYLES } from "../../lib/mangaMemoryDraft";
import { getMangaImageMode, requestMangaImage } from "../../lib/mangaImageApi";
import MemoryLibraryPanel from "./MemoryLibraryPanel";

import {
  saveMemory,
  getAutoSave,
  memoryErrorMessage,
} from "../../lib/mangaMemoryStore";

const ERRORS = {
  unsupported: "Camera requires HTTPS and browser camera support.",
  NotAllowedError:
    "Camera permission denied. Check Chrome or Android settings.",
  NotFoundError: "No camera was found.",
  NotReadableError: "Camera is unavailable or already in use.",
  SecurityError: "Camera access is blocked by browser security settings.",
  OverconstrainedError: "Camera settings are not supported.",
  start_timeout: "Camera did not become ready. Check permission and retry.",
  preview_timeout: "Camera preview expired. Open it again.",
  stream_ended: "Camera disconnected. Please retry.",
  capture_failed: "Could not capture a real image. Please retry.",
  camera_error: "Could not open camera. Please retry.",
  image_api_not_connected: "Real Image API is not connected yet.",

  image_mode_disabled: "Image generation is disabled.",

  invalid_original_image: "The original photo is invalid.",

  image_too_large: "The original photo is too large.",

  invalid_style: "The selected manga style is invalid.",

  image_generation_failed: "Could not generate the image. Please retry.",

  image_request_cancelled: "Image processing was cancelled.",
};

function stopTracks(stream) {
  stream?.getTracks().forEach((track) => track.stop());
}

function emit(type, payload = {}) {
  try {
    appendCheckpointEvent(type, payload, "camera.capture");
  } catch {
    // Logging must never prevent camera cleanup.
  }
}

export default function CameraCapturePanel({
  context,
  onOpen,
  searchRequest = null,
}) {
  const searchQuery = searchRequest
    ? String(searchRequest.original_text || "")
    : null;
  const [phase, setPhase] = useState("idle");
  const [error, setError] = useState("");
  const [count, setCount] = useState(3);
  const [photo, setPhoto] = useState(null);
  const [manga, setManga] = useState(null);

  const imageMode = getMangaImageMode();
  const [memoryNotice, setMemoryNotice] = useState("");

  const [memoryBusy, setMemoryBusy] = useState(false);

  const memoryBusyRef = useRef(false);
  const phaseRef = useRef("idle");
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const timerRef = useRef(null);
  const generationRef = useRef(0);
  const urlRef = useRef(null);
  const mangaUrlRef = useRef(null);

  const mangaAbortRef = useRef(null);

  function changePhase(next) {
    phaseRef.current = next;
    setPhase(next);
  }

  function clearTimer() {
    clearTimeout(timerRef.current);
    timerRef.current = null;
  }

  function releaseStream() {
    stopTracks(streamRef.current);
    streamRef.current = null;

    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }

  function cleanup() {
    generationRef.current += 1;
    mangaAbortRef.current?.abort();
    mangaAbortRef.current = null;

    if (mangaUrlRef.current) {
      URL.revokeObjectURL(mangaUrlRef.current);

      mangaUrlRef.current = null;
    }

    clearTimer();
    releaseStream();

    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
    }

    urlRef.current = null;
  }

  function close() {
    cleanup();

    setPhoto(null);
    setManga(null);
    setMemoryNotice("");
    setError("");
    changePhase("idle");
  }

  function fail(code) {
    cleanup();

    const safeCode = Object.prototype.hasOwnProperty.call(ERRORS, code)
      ? code
      : "camera_error";

    setPhoto(null);
    setManga(null);
    setError(ERRORS[safeCode]);
    changePhase("error");

    emit("camera_capture_failed", {
      error_code: safeCode,
    });
  }

  useEffect(() => {
    function onHidden() {
      if (
        document.hidden &&
        ["starting", "preview", "countdown", "encoding", "generating"].includes(
          phaseRef.current,
        )
      ) {
        close();
      }
    }

    window.addEventListener("pagehide", close);

    document.addEventListener("visibilitychange", onHidden);

    return () => {
      window.removeEventListener("pagehide", close);

      document.removeEventListener("visibilitychange", onHidden);

      cleanup();
    };
  }, []);

  function markPreviewReady() {
    const video = videoRef.current;

    if (
      phaseRef.current !== "starting" ||
      !streamRef.current ||
      video?.srcObject !== streamRef.current ||
      !video.videoWidth ||
      video.readyState < 2
    ) {
      return;
    }

    clearTimer();
    changePhase("preview");

    timerRef.current = setTimeout(() => fail("preview_timeout"), 60000);
  }

  async function openCamera() {
    if (memoryBusyRef.current) return;
    if (
      !["idle", "error", "captured", "generated"].includes(phaseRef.current)
    ) {
      return;
    }

    onOpen?.();

    cleanup();

    const generation = generationRef.current;

    setPhoto(null);
    setManga(null);
    setMemoryNotice("");
    setError("");

    emit("camera_capture_requested", {
      input_source: context.input_source,
    });

    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      fail("unsupported");
      return;
    }

    changePhase("starting");

    timerRef.current = setTimeout(() => fail("start_timeout"), 20000);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: false,
      });

      if (generation !== generationRef.current) {
        stopTracks(stream);
        return;
      }

      streamRef.current = stream;

      const video = videoRef.current;

      if (
        !video ||
        !stream.getVideoTracks().some((track) => track.readyState === "live")
      ) {
        fail("stream_ended");
        return;
      }

      for (const track of stream.getVideoTracks()) {
        track.addEventListener(
          "ended",
          () => {
            if (
              generation === generationRef.current &&
              streamRef.current === stream
            ) {
              fail("stream_ended");
            }
          },
          { once: true },
        );
      }

      video.srcObject = stream;

      await video.play();

      if (generation === generationRef.current) {
        markPreviewReady();
      }
    } catch (err) {
      if (generation === generationRef.current) {
        fail(err?.name);
      }
    }
  }

  function captureFrame(generation) {
    if (
      generation !== generationRef.current ||
      phaseRef.current !== "countdown"
    ) {
      return;
    }

    clearTimer();

    try {
      const video = videoRef.current;

      if (
        !video?.videoWidth ||
        !video.videoHeight ||
        video.readyState < 2 ||
        !streamRef.current
          ?.getVideoTracks()
          .some((track) => track.readyState === "live")
      ) {
        fail("capture_failed");
        return;
      }

      const scale = Math.min(
        1,
        1280 / Math.max(video.videoWidth, video.videoHeight),
      );

      const width = Math.max(1, Math.round(video.videoWidth * scale));

      const height = Math.max(1, Math.round(video.videoHeight * scale));

      const canvas = document.createElement("canvas");

      canvas.width = width;
      canvas.height = height;

      const ctx = canvas.getContext("2d");

      if (!ctx) {
        throw new Error("Canvas unavailable");
      }

      ctx.drawImage(video, 0, 0, width, height);

      const capturedAt = new Date().toISOString();

      // Stop the physical camera immediately after capture.
      releaseStream();

      changePhase("encoding");

      timerRef.current = setTimeout(() => fail("capture_failed"), 5000);

      canvas.toBlob(
        (blob) => {
          canvas.width = canvas.height = 0;

          if (generation !== generationRef.current) {
            return;
          }

          if (!blob?.size || blob.type !== "image/jpeg") {
            fail("capture_failed");
            return;
          }

          clearTimer();

          try {
            const url = URL.createObjectURL(blob);

            urlRef.current = url;

            setPhoto({
              blob,
              url,
              width,
              height,
              capturedAt,
            });

            changePhase("captured");

            emit("camera_capture_completed", {
              width,
              height,
              mime_type: blob.type,
            });
          } catch {
            fail("capture_failed");
          }
        },
        "image/jpeg",
        0.9,
      );
    } catch {
      fail("capture_failed");
    }
  }

  async function persistManga(draft, originalPhoto, result, automatic = false) {
    if (memoryBusyRef.current) return;

    if (!draft || !originalPhoto || !result) {
      return;
    }

    memoryBusyRef.current = true;

    setMemoryBusy(true);
    setMemoryNotice("");

    const generation = generationRef.current;

    try {
      if (automatic) {
        const enabled = await getAutoSave();

        if (!enabled) return;
      }

      if (generation !== generationRef.current) {
        return;
      }

      await saveMemory({
        draft,
        photo: originalPhoto,
        result,
      });

      emit("memory_saved", {
        memory_id: draft.memory_id,

        image_status: draft.image_status,

        is_mock: result.isMock,

        save_mode: automatic ? "automatic" : "manual",
      });

      if (generation === generationRef.current) {
        setMemoryNotice(
          result.isMock
            ? "Mock memory saved on this device."
            : "Memory saved on this device.",
        );
      }
    } catch (err) {
      if (generation === generationRef.current) {
        setMemoryNotice(memoryErrorMessage(err));
      }
    } finally {
      memoryBusyRef.current = false;
      setMemoryBusy(false);
    }
  }

  function openSavedMemories() {
    if (phaseRef.current !== "idle" || memoryBusyRef.current) {
      return;
    }

    onOpen?.();

    cleanup();

    setPhoto(null);
    setManga(null);
    setError("");
    setMemoryNotice("");

    changePhase("library");
  }

  function restoreMemory(record) {
    if (phaseRef.current !== "library") {
      return;
    }

    if (
      !record?.draft?.memory_id ||
      !(record.original?.blob instanceof Blob) ||
      !record.original.blob.size ||
      !(record.result?.image instanceof Blob) ||
      !record.result.image.size
    ) {
      throw new Error("invalid_memory_record");
    }

    cleanup();

    try {
      urlRef.current = URL.createObjectURL(record.original.blob);

      mangaUrlRef.current = URL.createObjectURL(record.result.image);

      setPhoto({
        ...record.original,
        url: urlRef.current,
      });

      setManga({
        draft: record.draft,

        result: {
          ...record.result,
          url: mangaUrlRef.current,
        },
      });

      setError("");

      setMemoryNotice(
        record.result.isMock ? "Saved Mock memory." : "Saved memory.",
      );

      changePhase("generated");

      emit("memory_retrieved", {
        memory_id: record.draft.memory_id,

        image_status: record.draft.image_status,

        is_mock: record.result.isMock,
      });
    } catch (error) {
      cleanup();

      setPhoto(null);
      setManga(null);

      throw error;
    }
  }

  async function generateManga() {
    if (memoryBusyRef.current) return;

    if (manga?.result?.isMock === false && imageMode === "mock") {
      setMemoryNotice("Cannot replace a real AI image with a Mock result.");

      return;
    }
    if (!["captured", "generated"].includes(phaseRef.current) || !photo?.blob) {
      return;
    }

    setError("");
    setMemoryNotice("");

    let draft;

    try {
      draft =
        manga?.draft ||
        createMemoryDraft({
          context,
          capturedAt: photo.capturedAt,
        });
    } catch {
      setError("Could not prepare memory metadata.");

      return;
    }

    const generation = generationRef.current;

    const controller = new AbortController();

    mangaAbortRef.current = controller;

    if (mangaUrlRef.current) {
      URL.revokeObjectURL(mangaUrlRef.current);

      mangaUrlRef.current = null;
    }

    const isMockMode = imageMode === "mock";

    const logPrefix = isMockMode ? "manga_generation_mock" : "manga_generation";

    const logMetadata = {
      style_id: draft.style_id,
      generation_mode: imageMode,
      is_mock: isMockMode,
    };

    setManga({
      draft: {
        ...draft,
        image_status: "generating",
        image_id: null,
      },

      result: null,
    });

    changePhase("generating");

    emit(`${logPrefix}_started`, logMetadata);

    try {
      const result = await requestMangaImage({
        originalImage: photo.blob,
        styleId: draft.style_id,
        signal: controller.signal,
        mode: imageMode,
      });

      if (generation !== generationRef.current || controller.signal.aborted) {
        return;
      }

      if (
        result.isMock !== isMockMode ||
        result.styleId !== draft.style_id ||
        !(result.image instanceof Blob) ||
        !result.image.size
      ) {
        throw new Error("image_generation_failed");
      }

      const imageId = `${result.isMock ? "mock" : "ai"}_` + crypto.randomUUID();

      const url = URL.createObjectURL(result.image);

      mangaUrlRef.current = url;

      const completedDraft = {
        ...draft,

        image_id: imageId,

        image_status: result.isMock ? "mock_generated" : "generated",
      };

      setManga({
        draft: completedDraft,

        result: {
          ...result,
          url,
        },
      });

      changePhase("generated");

      emit(`${logPrefix}_completed`, {
        ...logMetadata,

        provider: result.provider,

        model: result.model,

        duration_ms: result.durationMs,

        image_status: completedDraft.image_status,
      });
      void persistManga(completedDraft, photo, result, true);
    } catch (err) {
      if (generation !== generationRef.current || controller.signal.aborted) {
        return;
      }

      const code = Object.hasOwn(ERRORS, err?.message)
        ? err.message
        : "image_generation_failed";

      setError(ERRORS[code]);

      setManga({
        draft: {
          ...draft,
          image_status: "generation_failed",
          image_id: null,
        },

        result: null,
      });

      // Preserve the original capture.
      changePhase("captured");

      emit(`${logPrefix}_failed`, {
        ...logMetadata,
        error_code: code,
      });
    } finally {
      if (mangaAbortRef.current === controller) {
        mangaAbortRef.current = null;
      }
    }
  }

  function startCountdown() {
    if (phaseRef.current !== "preview") {
      return;
    }

    clearTimer();

    const generation = generationRef.current;

    changePhase("countdown");

    function tick(n) {
      if (generation !== generationRef.current) {
        return;
      }

      if (n === 0) {
        return captureFrame(generation);
      }

      setCount(n);

      timerRef.current = setTimeout(() => tick(n - 1), 1000);
    }

    tick(3);
  }

  useEffect(() => {
    if (searchRequest && phaseRef.current === "idle") {
      openSavedMemories();
    }

    // Open only when a new search
    // request reaches this component.
  }, [searchRequest]);

  const buttonClass =
    "rounded-xl border border-[#a4f4d9]/40 px-4 py-2 text-sm text-[#a4f4d9]";

  return (
    <>
      {searchQuery === null && (
        <button
          type="button"
          className={`mt-3 ${buttonClass}`}
          onClick={() => void openCamera()}
        >
          Open Camera
        </button>
      )}

      <button
        type="button"
        className={`mt-3 ${buttonClass}`}
        disabled={memoryBusy}
        onClick={openSavedMemories}
      >
        {searchQuery === null ? "Saved Memories" : "Search Results"}
      </button>

      {createPortal(
        <div
          style={{
            display: phase === "idle" ? "none" : "flex",
          }}
          className="fixed inset-0 z-[200] items-center justify-center bg-black/90 p-3"
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label="Bravium camera"
            className="max-h-[95vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#a4f4d9]/30 bg-[#071210] p-4 text-white"
          >
            <h2 className="text-lg font-semibold text-[#a4f4d9]">
              Bravium Camera
            </h2>

            {phase === "library" && (
              <MemoryLibraryPanel
                onOpenMemory={restoreMemory}
                onEvent={emit}
                searchQuery={searchQuery}
              />
            )}

            {phase !== "library" &&
              (manga?.draft?.note || context.event_context) && (
                <p className="my-2 break-words text-sm">
                  {manga?.draft?.note || context.event_context}
                </p>
              )}

            {phase !== "library" && (
              <p className="my-2 text-xs text-zinc-300">
                Captures are temporary unless saved. Memory storage is local.
                External uploads require separate consent.
              </p>
            )}

            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              onLoadedData={markPreviewReady}
              onCanPlay={markPreviewReady}
              style={{
                display: ["starting", "preview", "countdown"].includes(phase)
                  ? "block"
                  : "none",
              }}
              className="max-h-[50vh] w-full rounded-xl bg-black object-contain"
            />

            {phase === "starting" && (
              <p role="status">Opening camera... Allow access if prompted.</p>
            )}

            {phase === "countdown" && (
              <p role="status" className="text-center text-4xl font-bold">
                {count}
              </p>
            )}

            {phase === "encoding" && <p role="status">Preparing image...</p>}

            {error && ["error", "captured"].includes(phase) && (
              <p role="alert" className="my-2 text-sm text-red-300">
                {error}
              </p>
            )}

            {["captured", "generating", "generated"].includes(phase) &&
              photo && (
                <>
                  <img
                    src={photo.url}
                    alt="Original camera capture"
                    className="max-h-[50vh] w-full rounded-xl object-contain"
                  />

                  <p className="my-2 text-sm text-[#a4f4d9]">
                    Original photo captured — {photo.width} × {photo.height}
                  </p>
                </>
              )}

            {phase !== "library" && imageMode === "mock" && (
              <p className="my-3 rounded-lg border border-yellow-500/40 bg-yellow-500/10 p-2 text-xs text-yellow-300">
                MOCK MODE — No AI image generation. No photo is uploaded.
              </p>
            )}

            {phase !== "library" && imageMode === "real" && (
              <p className="my-3 text-xs text-zinc-300">
                Real Image API is not connected yet. No photo will be uploaded
                in this build.
              </p>
            )}

            {phase === "generating" && (
              <p role="status" className="my-3 text-sm text-[#a4f4d9]">
                {imageMode === "mock"
                  ? "Simulating image processing..."
                  : "Processing image..."}
              </p>
            )}

            {phase === "generated" && manga?.result && (
              <div className="mt-4 space-y-3">
                <h3 className="font-semibold text-[#a4f4d9]">
                  {manga.result.isMock
                    ? "Mock Result — NOT AI GENERATED"
                    : "Manga Result"}
                </h3>

                <img
                  src={manga.result.url}
                  alt={
                    manga.result.isMock
                      ? "Mock image result"
                      : "Generated manga image"
                  }
                  className="max-h-[50vh] w-full rounded-xl object-contain"
                />
              </div>
            )}

            {manga?.draft && (
              <div className="mt-4 space-y-2 rounded-xl border border-[#a4f4d9]/20 p-3">
                <p className="font-semibold text-[#a4f4d9]">Memory Draft</p>

                <p className="text-sm">Title: {manga.draft.title}</p>

                <p className="text-sm">Note: {manga.draft.note}</p>

                <p className="text-sm">
                  Date: {manga.draft.event_date || "Not specified"}
                </p>

                <p className="text-sm">
                  Selected Style: {MANGA_STYLES[manga.draft.style_id]}
                </p>

                {manga.result?.isMock && (
                  <p className="text-xs text-yellow-300">
                    Selected style has not been applied by AI.
                  </p>
                )}

                <p className="text-xs text-zinc-400">
                  Image status: {manga.draft.image_status}
                </p>

                <p role="status" className="text-xs text-[#a4f4d9]">
                  {memoryBusy
                    ? "Checking or saving local memory..."
                    : memoryNotice || "Not saved to memory yet."}
                </p>
              </div>
            )}

            <div className="mt-3 flex flex-wrap gap-2">
              {phase === "generated" && manga?.draft && manga?.result && (
                <button
                  type="button"
                  className={buttonClass}
                  disabled={memoryBusy}
                  onClick={() =>
                    void persistManga(manga.draft, photo, manga.result, false)
                  }
                >
                  {memoryBusy
                    ? "Saving..."
                    : manga.result.isMock
                      ? "Save Mock Memory"
                      : "Save Memory"}
                </button>
              )}
              {["captured", "generated"].includes(phase) &&
                ["mock", "real"].includes(imageMode) && (
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={memoryBusy}
                    onClick={() => void generateManga()}
                  >
                    {phase === "generated"
                      ? "Regenerate"
                      : imageMode === "mock"
                        ? "Create Mock Manga"
                        : "Check Real Image API"}
                  </button>
                )}
              {phase === "preview" && (
                <button
                  type="button"
                  className={buttonClass}
                  onClick={startCountdown}
                >
                  Capture
                </button>
              )}

              {searchQuery === null &&
                ["error", "captured", "generated"].includes(phase) && (
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={memoryBusy}
                    onClick={() => void openCamera()}
                  >
                    {phase === "error" ? "Retry" : "Retake Photo"}
                  </button>
                )}

              <button type="button" className={buttonClass} onClick={close}>
                {["captured", "generated", "library"].includes(phase)
                  ? "Close"
                  : "Cancel"}
              </button>
            </div>
          </section>
        </div>,
        document.body,
      )}
    </>
  );
}
