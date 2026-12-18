import { getWeeklyOccurrencesInRange } from '../../cloud/weeklyRecurrence';

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

/** Checks a reservation against other sorted one-off and weekly reservations. */
export const hasReservationConflict = (candidate, reservations, excludedId) => {
  const startTime = Date.parse(candidate.start);
  const endTime = Date.parse(candidate.end);
  const repeatsWeekly = candidate.recurrence?.frequency === 'weekly';
  const rangeStart = repeatsWeekly ?
    new Date(Math.max(startTime, Date.now())) : new Date(startTime);
  const rangeEnd = repeatsWeekly ?
    new Date(rangeStart.getTime() + 2 * 366 * DAY_MS) : new Date(endTime);
  const candidateOccurrences = repeatsWeekly ?
    getWeeklyOccurrencesInRange(candidate, rangeStart, rangeEnd) :
    [{start: new Date(startTime), end: new Date(endTime)}];

  return reservations.some(([id, reservation]) => {
    if (id === excludedId) return false;
    let existingOccurrences;
    if (reservation.recurrence?.frequency === 'weekly') {
      existingOccurrences = getWeeklyOccurrencesInRange(
        reservation, rangeStart, rangeEnd
      );
    } else {
      const existingStart = new Date(reservation.start);
      const existingEnd = new Date(reservation.end);
      const intersectsRange = existingStart < rangeEnd &&
        existingEnd > rangeStart;
      existingOccurrences = intersectsRange ?
        [{start: existingStart, end: existingEnd}] :
        (repeatsWeekly ?
          getWeeklyOccurrencesInRange(candidate, existingStart, existingEnd) : []);
    }

    return candidateOccurrences.some((candidateOccurrence) =>
      existingOccurrences.some((existingOccurrence) =>
        candidateOccurrence.start < existingOccurrence.end &&
        candidateOccurrence.end > existingOccurrence.start
      )
    );
  });
};

/** Rejects weekly series whose own occurrences would overlap. */
export const hasWeeklySelfOverlap = (reservation) => {
  if (reservation.recurrence?.frequency !== 'weekly') return false;
  const startTime = Date.parse(reservation.start);
  const occurrences = getWeeklyOccurrencesInRange(
    reservation, new Date(startTime), new Date(startTime + 3 * WEEK_MS)
  );
  return occurrences.some((occurrence, index) =>
    index > 0 && occurrences[index - 1].end > occurrence.start
  );
};