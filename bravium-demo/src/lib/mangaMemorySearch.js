const STOP_WORDS = new Set(
  "bravium tim lai cho xem giup toi minh cua anh hinh ky niem manga photo photos picture pictures memory memories find search retrieve show me my the a an all some old saved for please on in of from to ngay da chup taken captured ve".split(
    " ",
  ),
);

function fold(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/gi, "d")
    .toLowerCase();
}

function tokens(value) {
  const text = fold(value)
    .replace(/[-_]/g, " ")
    .replace(/\bsinh nhat\b/g, "birthday")
    .replace(/\ble ky niem\b/g, "anniversary")
    .replace(/\ban mung\b/g, "celebration")
    .replace(/\b(con trai|son)\b/g, "child son")
    .replace(/\b(con gai|daughter)\b/g, "child daughter")
    .replace(/\b(con|kids?|children)\b/g, "child")
    .replace(/\b(\d{1,3})\s*(tuoi|years? old)\b/g, "age$1")
    .replace(/\b(?:just turned|turned|turns)\s+(\d{1,3})\b/g, "age$1");

  return text.match(/[a-z0-9]+/g) || [];
}

function dateKey(date) {
  if (!Number.isFinite(date.getTime())) {
    return null;
  }

  const y = date.getFullYear();

  const m = String(date.getMonth() + 1).padStart(2, "0");

  const d = String(date.getDate()).padStart(2, "0");

  return `${y}-${m}-${d}`;
}

function calendarDate(y, m, d) {
  const key = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

  const date = new Date(Number(y), Number(m) - 1, Number(d));

  return dateKey(date) === key ? key : null;
}

export function filterMemories(items, query, now = new Date()) {
  const dates = [];

  let input = fold(query);

  input = input.replace(/\b(hom nay|today|hom qua|yesterday)\b/g, (word) => {
    const day = new Date(now.getTime());

    if (word === "hom qua" || word === "yesterday") {
      day.setDate(day.getDate() - 1);
    }

    dates.push(dateKey(day));

    return " ";
  });

  input = input.replace(
    /\b(\d{4})-(\d{2})-(\d{2})\b|\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g,
    (_, y, m, d, d2, m2, y2) => {
      dates.push(calendarDate(y || y2, m || m2, d || d2));

      return " ";
    },
  );

  if (dates.includes(null) || new Set(dates).size > 1) {
    return [];
  }

  const terms = [...new Set(tokens(input))].filter(
    (word) => !STOP_WORDS.has(word),
  );

  return items.filter((item) => {
    if (dates.length) {
      const memoryDate =
        item.event_date || dateKey(new Date(item.created_at || ""));

      if (memoryDate !== dates[0]) {
        return false;
      }
    }

    const haystack = new Set(
      tokens([item.title, item.note, item.style_id].filter(Boolean).join(" ")),
    );

    return terms.every((term) => haystack.has(term));
  });
}
