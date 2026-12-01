import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { appendCheckpointEvent } from "../../config/checkpoints";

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

export default function CameraCapturePanel({ context, onOpen }) {
  const [phase, setPhase] = useState("idle");
  const [error, setError] = useState("");
  const [count, setCount] = useState(3);
  const [photo, setPhoto] = useState(null);

  const phaseRef = useRef("idle");
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const timerRef = useRef(null);
  const generationRef = useRef(0);
  const urlRef = useRef(null);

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
    setError("");
    changePhase("idle");
  }

  function fail(code) {
    cleanup();

    const safeCode = Object.prototype.hasOwnProperty.call(ERRORS, code)
      ? code
      : "camera_error";

    setPhoto(null);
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
        ["starting", "preview", "countdown", "encoding"].includes(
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
    if (!["idle", "error", "captured"].includes(phaseRef.current)) {
      return;
    }

    onOpen?.();

    cleanup();

    const generation = generationRef.current;

    setPhoto(null);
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

  const buttonClass =
    "rounded-xl border border-[#a4f4d9]/40 px-4 py-2 text-sm text-[#a4f4d9]";

  return (
    <>
      <button
        type="button"
        className={`mt-3 ${buttonClass}`}
        onClick={() => void openCamera()}
      >
        Open Camera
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

            {context.event_context && (
              <p className="my-2 break-words text-sm">
                {context.event_context}
              </p>
            )}

            <p className="my-2 text-xs text-zinc-300">
              Local preview only. No image is uploaded or saved.
            </p>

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

            {phase === "error" && (
              <p role="alert" className="my-2 text-sm text-red-300">
                {error}
              </p>
            )}

            {phase === "captured" && photo && (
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

            <div className="mt-3 flex flex-wrap gap-2">
              {phase === "preview" && (
                <button
                  type="button"
                  className={buttonClass}
                  onClick={startCountdown}
                >
                  Capture
                </button>
              )}

              {["error", "captured"].includes(phase) && (
                <button
                  type="button"
                  className={buttonClass}
                  onClick={() => void openCamera()}
                >
                  Retry
                </button>
              )}

              <button type="button" className={buttonClass} onClick={close}>
                {phase === "captured" ? "Close" : "Cancel"}
              </button>
            </div>
          </section>
        </div>,
        document.body,
      )}
    </>
  );
}
