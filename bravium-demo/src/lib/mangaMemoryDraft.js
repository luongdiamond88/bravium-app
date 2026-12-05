export const MANGA_STYLES = Object.freeze({
  soft_memory_manga: "Soft Memory Manga",
  luxury_anime_portrait: "Luxury Anime Portrait",
  storybook_manga: "Storybook Manga",
  joyful_celebration: "Joyful Celebration",
  pure_ink_manga: "Pure Ink Manga",
});

function fold(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/gi, "d")
    .toLowerCase();
}

function resolveEventDate(text, capturedAt) {
  const input = fold(text);

  const today = /\b(hom nay|today)\b/.test(input);

  const yesterday = /\b(hom qua|yesterday)\b/.test(input);

  if (today === yesterday) return null;

  const date = new Date(capturedAt);

  if (Number.isNaN(date.getTime())) return null;

  if (yesterday) {
    date.setDate(date.getDate() - 1);
  }

  const year = date.getFullYear();

  const month = String(date.getMonth() + 1).padStart(2, "0");

  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

export function createMemoryDraft({
  context,
  capturedAt,
  random = Math.random,
}) {
  const original = String(context?.original_text || "");

  const event = String(context?.event_context || "").trim();

  const note = event || original.trim();

  const input = fold(note);

  const child = /\b(con (toi|minh)|my (child|kid|son|daughter))\b/.test(input);

  const ageMatch =
    input.match(
      /\bcon (?:toi|minh)\s+(?:vua len|vua tron|tron|len)\s+(\d{1,3})\s*tuoi\b/,
    ) ||
    input.match(
      /\bmy (?:child|kid|son|daughter)\s+(?:just turned|turned|turns)\s+(\d{1,3})\b/,
    );

  const age = ageMatch ? Number(ageMatch[1]) : null;

  const childBirthday = child && age !== null && age <= 120;

  const birthday = childBirthday || /\b(sinh nhat|birthday)\b/.test(input);

  const celebration =
    birthday || /\b(le ky niem|an mung|celebration|anniversary)\b/.test(input);

  let title = "Kỷ niệm";

  if (childBirthday) {
    title = `Sinh nhật con — ${age} tuổi`;
  } else if (birthday) {
    title = child ? "Sinh nhật con" : "Sinh nhật";
  }

  const roll = random();

  const styleId = celebration
    ? roll < 0.7
      ? "joyful_celebration"
      : roll < 0.9
        ? "storybook_manga"
        : "soft_memory_manga"
    : roll < 0.6
      ? "soft_memory_manga"
      : roll < 0.9
        ? "storybook_manga"
        : "joyful_celebration";

  return {
    memory_id: crypto.randomUUID(),

    created_at: capturedAt,

    event_date: resolveEventDate(note, capturedAt),

    title,

    note,

    original_transcript: original,

    style_id: styleId,

    image_status: "captured",

    image_id: null,

    storage_version: 1,
  };
}
