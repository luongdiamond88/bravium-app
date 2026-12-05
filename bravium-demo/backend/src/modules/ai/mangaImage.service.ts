import { GoogleGenAI, Modality } from "@google/genai";

const MAX_INPUT_BYTES = 4 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const IMAGE_TIMEOUT_MS = 90000;

const MANGA_PROMPT = `
Transform the supplied original photograph into a beautiful,
hand-drawn memory manga illustration.

Visual direction:
- Soft and refined manga linework.
- Warm, gentle colors.
- Expressive but natural facial features.
- Elegant, emotionally meaningful atmosphere.
- Detailed and polished illustration.

Preservation requirements:
- Preserve the number of people in the photograph.
- Preserve recognizable facial characteristics.
- Preserve apparent age, clothing, pose and composition.
- Preserve the meaningful details of the original scene.
- Do not add or remove people.
- Do not invent relationships or event details.
- Do not add text, captions or decorative borders.
- Do not blur the image.

Return one finished manga illustration.
`;

function isSupportedOutput(mimeType: string, bytes: Buffer): boolean {
  if (mimeType === "image/png") {
    return (
      bytes.length >= 8 &&
      bytes
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    );
  }

  if (mimeType === "image/jpeg") {
    return (
      bytes.length >= 3 &&
      bytes[0] === 0xff &&
      bytes[1] === 0xd8 &&
      bytes[2] === 0xff
    );
  }

  if (mimeType === "image/webp") {
    return (
      bytes.length >= 12 &&
      bytes.toString("ascii", 0, 4) === "RIFF" &&
      bytes.toString("ascii", 8, 12) === "WEBP"
    );
  }

  return false;
}

export async function editMangaImage(originalImage: Buffer) {
  if (!Buffer.isBuffer(originalImage) || originalImage.length < 3) {
    throw new Error("invalid_original_image");
  }

  if (originalImage.length > MAX_INPUT_BYTES) {
    throw new Error("image_too_large");
  }

  if (
    originalImage[0] !== 0xff ||
    originalImage[1] !== 0xd8 ||
    originalImage[2] !== 0xff
  ) {
    throw new Error("invalid_jpeg");
  }

  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;

  const model = process.env.GEMINI_IMAGE_MODEL;

  if (!apiKey) {
    throw new Error("image_provider_not_configured");
  }

  if (!model) {
    throw new Error("image_model_not_configured");
  }

  const ai = new GoogleGenAI({ apiKey });

  const startedAt = Date.now();

  const controller = new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, IMAGE_TIMEOUT_MS);

  try {
    const response = await ai.models.generateContent({
      model,

      contents: [
        {
          role: "user",
          parts: [
            {
              text: MANGA_PROMPT,
            },
            {
              inlineData: {
                mimeType: "image/jpeg",
                data: originalImage.toString("base64"),
              },
            },
          ],
        },
      ],

      config: {
        responseModalities: [Modality.IMAGE],

        imageConfig: {
          imageSize: "1K",
        },

        abortSignal: controller.signal,
      },
    });

    for (const candidate of response.candidates || []) {
      for (const part of candidate.content?.parts || []) {
        if (part.thought) continue;

        const image = part.inlineData;

        if (!image?.data || !image.mimeType) {
          continue;
        }

        if (image.data.length > Math.ceil(MAX_OUTPUT_BYTES / 3) * 4) {
          throw new Error("generated_image_too_large");
        }

        const generatedImage = Buffer.from(image.data, "base64");

        if (
          generatedImage.length > MAX_OUTPUT_BYTES ||
          !isSupportedOutput(image.mimeType, generatedImage)
        ) {
          throw new Error("invalid_generated_image");
        }

        if (generatedImage.equals(originalImage)) {
          throw new Error("unchanged_image");
        }

        return {
          image: generatedImage,
          mimeType: image.mimeType,
          provider: "gemini",
          model,
          durationMs: Date.now() - startedAt,
        };
      }
    }

    throw new Error("no_generated_image");
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error("image_generation_timeout");
    }

    const safeErrors = [
      "no_generated_image",
      "generated_image_too_large",
      "invalid_generated_image",
      "unchanged_image",
    ];

    if (error instanceof Error && safeErrors.includes(error.message)) {
      throw error;
    }

    const status = Number((error as { status?: number })?.status);

    if (status === 429) {
      throw new Error("image_provider_rate_limited");
    }

    if (status === 401 || status === 403) {
      throw new Error("image_provider_access_denied");
    }

    if (status === 404) {
      throw new Error("image_model_unavailable");
    }

    if (status === 400) {
      throw new Error("image_provider_invalid_request");
    }

    throw new Error("image_provider_failed");
  } finally {
    clearTimeout(timeout);
  }
}
