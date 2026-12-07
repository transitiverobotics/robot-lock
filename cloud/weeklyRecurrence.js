const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
const formatters = new Map();

/** Pads a calendar field to two digits. */
const pad = (value) => String(value).padStart(2, '0');

/** Returns a cached formatter for a timezone. */
const getFormatter = (timeZone) => {
  if (!formatters.has(timeZone)) {
    formatters.set(timeZone, new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }));
  }
  return formatters.get(timeZone);
};

/** Checks whether Intl supports a timezone identifier. */
const isValidTimeZone = (timeZone) => {
  if (typeof timeZone !== 'string' || !timeZone) return false;
  try {
    getFormatter(timeZone);
    return true;
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
};

/** Returns the calendar and clock fields for an instant in a timezone. */
const getZonedParts = (date, timeZone) =>
  Object.fromEntries(getFormatter(timeZone).formatToParts(date)
    .filter(({type}) => type !== 'literal')
    .map(({type, value}) => [type, Number(value)]));

/** Converts calendar and clock fields into a UTC timestamp. */
const wallTimestamp = ({year, month, day, hour = 0, minute = 0, second = 0}) =>
  Date.UTC(year, month - 1, day, hour, minute, second);

/** Converts local wall-clock fields in a timezone into a UTC Date. */
const localPartsToDate = (parts, timeZone) => {
  const desired = wallTimestamp(parts);
  let timestamp = desired;
  for (let attempt = 0; attempt < 4; attempt++) {
    const observed = wallTimestamp(getZonedParts(new Date(timestamp), timeZone));
    const adjustment = desired - observed;
    if (adjustment === 0) break;
    timestamp += adjustment;
  }
  return new Date(timestamp);
};

/** Converts a datetime-local value in a timezone into a UTC Date. */
const localDateTimeToDate = (value, timeZone) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!match) return new Date(NaN);
  const [, year, month, day, hour, minute] = match.map(Number);
  return localPartsToDate({year, month, day, hour, minute}, timeZone);
};

/** Formats an instant as a datetime-local value in a timezone. */
const formatDateTimeInZone = (date, timeZone) => {
  const {year, month, day, hour, minute} = getZonedParts(date, timeZone);
  return `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}`;
};

/** Returns a UTC key for a timezone-local calendar day. */
const dayKey = ({year, month, day}) => Date.UTC(year, month - 1, day);

/** Combines a calendar day with a recurring clock time. */
const partsForDay = (key, clock) => {
  const date = new Date(key);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: clock.hour,
    minute: clock.minute,
    second: clock.second,
  };
};

/** Builds one occurrence using the original local start and end times. */
const occurrenceForDay = (startParts, endParts, dateKey, timeZone) => {
  const originalStartDay = dayKey(startParts);
  const originalEndDay = dayKey(endParts);
  const endDayOffset = Math.round((originalEndDay - originalStartDay) / DAY_MS);
  return {
    start: localPartsToDate(partsForDay(dateKey, startParts), timeZone),
    end: localPartsToDate(partsForDay(dateKey + endDayOffset * DAY_MS, endParts), timeZone),
  };
};

/** Expands a weekly series into the occurrences intersecting a calendar range. */
const getWeeklyOccurrencesInRange = (reservation, rangeStart, rangeEnd) => {
  const timeZone = reservation.recurrence?.timeZone;
  if (reservation.recurrence?.frequency !== 'weekly' ||
    !isValidTimeZone(timeZone)) return [];

  const startParts = getZonedParts(new Date(reservation.start), timeZone);
  const endParts = getZonedParts(new Date(reservation.end), timeZone);
  const startDay = dayKey(startParts);
  const rangeDay = dayKey(getZonedParts(rangeStart, timeZone));
  const durationWeeks = Math.ceil(
    (Date.parse(reservation.end) - Date.parse(reservation.start)) / WEEK_MS
  );
  const weeksBack = Math.max(1, durationWeeks);
  let candidateDay = startDay +
    Math.max(0, Math.floor((rangeDay - startDay) / WEEK_MS) - weeksBack) * WEEK_MS;
  const occurrences = [];

  while (true) {
    const occurrence = occurrenceForDay(startParts, endParts, candidateDay, timeZone);
    if (occurrence.start >= rangeEnd) break;
    if (occurrence.end > rangeStart) occurrences.push(occurrence);
    candidateDay += WEEK_MS;
  }
  return occurrences;
};

/** Finds the active or next occurrence of an endless weekly series. */
const getCurrentOrNextWeeklyOccurrence = (reservation, now = new Date()) => {
  const timeZone = reservation.recurrence?.timeZone;
  if (reservation.recurrence?.frequency !== 'weekly' ||
    !isValidTimeZone(timeZone)) return null;

  const startParts = getZonedParts(new Date(reservation.start), timeZone);
  const endParts = getZonedParts(new Date(reservation.end), timeZone);
  const startDay = dayKey(startParts);
  const nowDay = dayKey(getZonedParts(now, timeZone));
  const durationWeeks = Math.ceil(
    (Date.parse(reservation.end) - Date.parse(reservation.start)) / WEEK_MS
  );
  const weeksBack = Math.max(1, durationWeeks);
  let candidateDay = startDay +
    Math.max(0, Math.floor((nowDay - startDay) / WEEK_MS) - weeksBack) * WEEK_MS;
  let activeOccurrence = null;

  while (true) {
    const occurrence = occurrenceForDay(startParts, endParts, candidateDay, timeZone);
    if (occurrence.start <= now && occurrence.end > now) {
      if (!activeOccurrence || occurrence.end > activeOccurrence.end) {
        activeOccurrence = occurrence;
      }
    } else if (occurrence.start > now) {
      return activeOccurrence || occurrence;
    }
    candidateDay += WEEK_MS;
  }
};

module.exports = {
  formatDateTimeInZone,
  getCurrentOrNextWeeklyOccurrence,
  getWeeklyOccurrencesInRange,
  isValidTimeZone,
  localDateTimeToDate,
};
