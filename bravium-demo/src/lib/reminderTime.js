export function foldText(value) {
  return String(value ?? "")
    .normalize("NFC")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/gi, "d")
    .toLowerCase();
}

const WORDS = {
  mot: 1,
  hai: 2,
  ba: 3,
  bon: 4,
  tu: 4,
  nam: 5,
  sau: 6,
  bay: 7,
  tam: 8,
  chin: 9,
  muoi: 10,

  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

const N = `(?:\\d{1,3}|${Object.keys(WORDS).join("|")})`;

const number = (s) => (/^\d+$/.test(s) ? Number(s) : WORDS[s]);

const pad = (n) => String(n).padStart(2, "0");

const missing = () => ({
  status: "missing",
  value: null,
  matches: [],
});

const invalid = () => ({
  status: "invalid",
  value: null,
  matches: [],
});

const ok = (value, matches = []) => ({
  status: "ok",
  value,
  matches,
});

function validDate({ year, month, day }) {
  // Use a leap year to validate partial dates.
  const y = year ?? 2000;

  if (
    !Number.isInteger(y) ||
    y < 1900 ||
    y > 9999 ||
    !Number.isInteger(month) ||
    !Number.isInteger(day)
  ) {
    return false;
  }

  const d = new Date(Date.UTC(y, month - 1, day));

  return (
    d.getUTCFullYear() === y &&
    d.getUTCMonth() + 1 === month &&
    d.getUTCDate() === day
  );
}

export function formatDate(value) {
  if (!value || !validDate(value)) {
    return null;
  }

  const { year, month, day } = value;

  return year === null
    ? `--${pad(month)}-${pad(day)}`
    : `${year}-${pad(month)}-${pad(day)}`;
}

export function shiftDate(value, days) {
  if (
    !value ||
    value.year === null ||
    !validDate(value) ||
    !Number.isInteger(days)
  ) {
    return null;
  }

  const d = new Date(Date.UTC(value.year, value.month - 1, value.day + days));

  const next = {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };

  return validDate(next) ? next : null;
}

function today(now) {
  return {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
  };
}

export function parseDate(text, now = new Date()) {
  const input = foldText(text);

  if (/-\d+\s+(?:days?|ngay|hom)\b/.test(input)) {
    return invalid();
  }

  const found = [];
  const matches = [];

  const add = (value, match) => {
    found.push(value);
    matches.push(match);
  };

  const relative = (days, match) => add(shiftDate(today(now), days), match);

  // Relative calendar dates.
  for (const m of input.matchAll(
    /\b(hom nay|ngay mai|ngay kia|hom qua|day after tomorrow|tomorrow|yesterday|today)\b/g,
  )) {
    relative(
      {
        "hom nay": 0,
        "ngay mai": 1,
        "ngay kia": 2,
        "hom qua": -1,
        "day after tomorrow": 2,
        tomorrow: 1,
        yesterday: -1,
        today: 0,
      }[m[1]],
      m[0],
    );
  }

  // Examples: ba hôm nữa, in three days.
  const relativePattern = new RegExp(
    `\\b(${N})\\s+(?:ngay|hom)\\s+nua\\b|\\bin\\s+(${N})\\s+days?\\b|\\b(${N})\\s+days?\\s+from\\s+now\\b`,
    "g",
  );

  for (const m of input.matchAll(relativePattern)) {
    const days = number(m[1] || m[2] || m[3]);

    if (days > 365) {
      add(null, m[0]);
    } else {
      relative(days, m[0]);
    }
  }

  // ISO, DD/MM/YYYY and Vietnamese dates.
  for (const m of input.matchAll(
    /\b(\d{4})-(\d{1,2})-(\d{1,2})\b|\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?![\d/])|\b(?:ngay\s+)?(\d{1,2})\s+thang\s+(\d{1,2})(?:\s+nam\s+(\d{4}))?\b/g,
  )) {
    add(
      m[1]
        ? {
            year: +m[1],
            month: +m[2],
            day: +m[3],
          }
        : m[4]
          ? {
              year: m[6] ? +m[6] : null,
              month: +m[5],
              day: +m[4],
            }
          : {
              year: m[9] ? +m[9] : null,
              month: +m[8],
              day: +m[7],
            },
      m[0],
    );
  }

  // English month names.
  const months =
    "january february march april may june july august september october november december".split(
      " ",
    );

  const english = new RegExp(
    `\\b(${months.join("|")})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`,
    "g",
  );

  for (const m of input.matchAll(english)) {
    add(
      {
        year: m[3] ? +m[3] : null,
        month: months.indexOf(m[1]) + 1,
        day: +m[2],
      },
      m[0],
    );
  }

  if (!found.length) {
    return missing();
  }

  if (found.some((v) => !v || !validDate(v))) {
    return invalid();
  }

  if (new Set(found.map(formatDate)).size !== 1) {
    return {
      status: "ambiguous",
      value: null,
    };
  }

  return ok(found[0], matches);
}

export function parseTime(text) {
  const source = String(text).normalize("NFC");

  // Unaccented "toi" may mean "I" or "evening".
  if (/\b\d{1,2}(?::\d{1,2}|h\d{0,2}|\s+gio)\s+toi\b/i.test(source)) {
    return {
      status: "ambiguous",
      value: null,
    };
  }

  // Preserve the distinction between tối and tôi.
  const input = foldText(source.replace(/\btối\b/gi, "evening"));

  const pattern =
    /\b(\d{1,2})(?::(\d{1,2})|h(\d{1,2})?|\s+gio(?:\s+(\d{1,2})\s+phut)?)\s*(am|pm|sang|chieu|evening|buoi toi|dem)?\b|\b(\d{1,2})\s*(am|pm)\b/g;

  const found = [];
  const matches = [];

  for (const m of input.matchAll(pattern)) {
    let hour = Number(m[1] || m[6]);

    const minute = Number(m[2] || m[3] || m[4] || 0);

    const period = m[5] || m[7];

    if (minute > 59 || hour > 23 || (period && (hour < 1 || hour > 12))) {
      return invalid();
    }

    if (period) {
      const pm = ["pm", "chieu", "evening", "buoi toi", "dem"].includes(period);

      hour = (hour % 12) + (pm ? 12 : 0);
    }

    found.push({ hour, minute });

    matches.push(m[0].trim());
  }

  if (!found.length) {
    return missing();
  }

  if (new Set(found.map((v) => `${v.hour}:${v.minute}`)).size !== 1) {
    return {
      status: "ambiguous",
      value: null,
    };
  }

  return ok(found[0], matches);
}

export function parseLeadDays(text) {
  const input = foldText(text);

  const pattern = new RegExp(
    `\\btruoc\\s+(?:[^.!?]{1,80}?\\s+)?(${N}\\s+(?:ngay|hom))\\b|\\b(${N}\\s+(?:ngay|hom|days?))\\s+(?:truoc|before)\\b|\\bbefore\\s+(${N}\\s+days?)\\b`,
    "g",
  );

  const matches = [...input.matchAll(pattern)].map((m) => m[1] || m[2] || m[3]);

  const found = matches.map((m) => number(m.split(/\s+/)[0]));

  if (!found.length) {
    return missing();
  }

  if (found.some((n) => n < 1 || n > 365)) {
    return invalid();
  }

  if (new Set(found).size !== 1) {
    return {
      status: "ambiguous",
      value: null,
    };
  }

  return ok(found[0], matches);
}

export function resolveLocalTime(date, time) {
  if (
    !date ||
    date.year === null ||
    !validDate(date) ||
    !time ||
    !Number.isInteger(time.hour) ||
    !Number.isInteger(time.minute) ||
    time.hour < 0 ||
    time.hour > 23 ||
    time.minute < 0 ||
    time.minute > 59
  ) {
    return invalid();
  }

  const { year, month, day } = date;
  const { hour, minute } = time;

  const nominal = Date.UTC(year, month - 1, day, hour, minute);

  const offsets = new Set(
    [-86400000, 0, 86400000].map((delta) =>
      new Date(nominal + delta).getTimezoneOffset(),
    ),
  );

  const candidates = [...offsets]
    .map((offset) => new Date(nominal + offset * 60000))
    .filter(
      (d) =>
        d.getFullYear() === year &&
        d.getMonth() + 1 === month &&
        d.getDate() === day &&
        d.getHours() === hour &&
        d.getMinutes() === minute,
    );

  // Daylight-saving gap: local time does not exist.
  if (!candidates.length) {
    return invalid();
  }

  // Daylight-saving overlap: local time occurs twice.
  if (candidates.length !== 1) {
    return {
      status: "ambiguous",
      value: null,
    };
  }

  return ok(candidates[0].toISOString());
}
