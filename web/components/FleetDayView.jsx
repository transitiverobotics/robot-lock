import React, { useEffect, useRef, useState } from 'react';

import _ from 'lodash';
import { Alert } from 'react-bootstrap';

import { formatDateTimeInZone, getWeeklyOccurrencesInRange }
  from '../../cloud/weeklyRecurrence';

import { ReservationDialog } from './ReservationDialog';

import './fleet-day-view.css';

const LANE_HEIGHT = 34;
const BLOCK_HEIGHT = 26;
const TRACK_PADDING = 4;
const LABEL_EVERY_HOURS = 3;
const SLOT_MS = 30 * 60 * 1000;
const DEFAULT_DURATION_MS = 60 * 60 * 1000;

/** Returns the local midnight that starts the day containing `date`. */
const startOfDay = (date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());

/** Returns the local midnight that starts the day after `date`. */
const endOfDay = (date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);

/** Formats an hour (0-24) as a compact label, e.g. "9am", "12pm". */
const formatHourLabel = (hour) => {
  const h24 = hour % 24;
  if (h24 === 0) return '12am';
  if (h24 === 12) return '12pm';
  return h24 < 12 ? `${h24}am` : `${h24 - 12}pm`;
};

/** Formats a Date as a short local time, e.g. "9:30am". */
const formatShortTime = (date) =>
  date.toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'});

/** Expands one robot's reservations into occurrences overlapping the day. */
const getDayOccurrences = (reservations, dayStart, dayEnd) => {
  const occurrences = [];
  Object.entries(reservations || {}).forEach(([id, reservation]) => {
    if (!reservation) return;
    const startMs = Date.parse(reservation.start);
    const endMs = Date.parse(reservation.end);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return;

    const isWeekly = reservation.recurrence?.frequency === 'weekly';
    let dayOccurrences = [];
    if (isWeekly) {
      dayOccurrences = getWeeklyOccurrencesInRange(reservation, dayStart, dayEnd);
    } else if (endMs > dayStart.getTime() && startMs < dayEnd.getTime()) {
      dayOccurrences = [{start: new Date(startMs), end: new Date(endMs)}];
    }

    dayOccurrences.forEach((occurrence) => {
      occurrences.push({
        key: `${id}-${occurrence.start.getTime()}`,
        by: reservation.by,
        message: reservation.message,
        start: occurrence.start,
        end: occurrence.end,
        isWeekly,
      });
    });
  });
  return occurrences;
};

/** Greedily packs occurrences into the fewest non-overlapping lanes. */
const packLanes = (occurrences) => {
  const sorted = [...occurrences].sort((a, b) =>
    a.start - b.start || b.end - a.end);
  const laneEnds = [];
  return sorted.map((occurrence) => {
    let lane = laneEnds.findIndex((end) => occurrence.start >= end);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(occurrence.end);
    } else {
      laneEnds[lane] = occurrence.end;
    }
    return {...occurrence, lane};
  });
};

/** A single-day timeline of reservations, one row per robot. */
export const FleetDayView = ({
  robots, reservationsByRobot, currentUser, onCreateReservation,
}) => {
  const [selectedDate, setSelectedDate] = useState(() => startOfDay(new Date()));
  const [now, setNow] = useState(() => new Date());
  const [dialog, setDialog] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const containerRef = useRef(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60 * 1000);
    return () => clearInterval(timer);
  }, []);

  const dayStart = selectedDate;
  const dayEnd = endOfDay(selectedDate);
  const dayLength = dayEnd.getTime() - dayStart.getTime();

  const goToPrevDay = () => setSelectedDate((day) =>
    new Date(day.getFullYear(), day.getMonth(), day.getDate() - 1));
  const goToNextDay = () => setSelectedDate((day) =>
    new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1));
  const goToToday = () => setSelectedDate(startOfDay(new Date()));

  const dateLabel = selectedDate.toLocaleDateString(undefined, {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  });
  const isToday = startOfDay(now).getTime() === dayStart.getTime();
  const nowPct = (now.getTime() - dayStart.getTime()) / dayLength * 100;
  const showNowIndicator = isToday && nowPct >= 0 && nowPct <= 100;

  const hourTicks = [];
  for (let hour = 0; hour <= 24; hour += LABEL_EVERY_HOURS) {
    hourTicks.push({hour, leftPct: hour / 24 * 100});
  }

  /** Opens the shared create dialog for a free time slot on a robot's row. */
  const handleTrackClick = (robot, event) => {
    // Clicks on an existing reservation block are read-only.
    if (event.target.closest('.fleet-day-block')) return;
    if (currentUser === 'Anonymous') {
      setFeedback({variant: 'info', message: 'Sign in with a user ID to make a reservation.'});
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const fraction = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const clickedMs = dayStart.getTime() + fraction * dayLength;
    // Snap the start to a 30-minute boundary and default to a one-hour booking.
    let startMs = Math.floor(clickedMs / SLOT_MS) * SLOT_MS;
    let endMs = startMs + DEFAULT_DURATION_MS;
    if (endMs > dayEnd.getTime()) {
      endMs = dayEnd.getTime();
      startMs = Math.max(dayStart.getTime(), endMs - DEFAULT_DURATION_MS);
    }
    if (startMs < dayStart.getTime()) startMs = dayStart.getTime();

    const containerRect = containerRef.current?.getBoundingClientRect();
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    setDialog({
      robotId: robot.id,
      values: {
        start: formatDateTimeInZone(new Date(startMs), zone),
        end: formatDateTimeInZone(new Date(endMs), zone),
        repeatWeekly: false,
        message: '',
        timeZone: zone,
      },
      anchor: containerRect ? {
        x: event.clientX - containerRect.left,
        y: event.clientY - containerRect.top,
      } : null,
    });
    setFeedback(null);
  };

  /** Publishes a new reservation for the robot whose slot was clicked. */
  const handleCreateReservation = (robotId, reservation) => {
    onCreateReservation?.(robotId, reservation);
    setDialog(null);
    setFeedback({variant: 'success', message: 'Reservation added.'});
  };

  const robotRows = robots.map((robot) => {
    const reservations = reservationsByRobot[robot.id] || {};
    const lanes = packLanes(getDayOccurrences(reservations, dayStart, dayEnd));
    const laneCount = lanes.length ? _.maxBy(lanes, 'lane').lane + 1 : 0;
    return {...robot, lanes, laneCount};
  });

  return <div className='fleet-day-view' ref={containerRef}>
    {feedback &&
      <Alert variant={feedback.variant} className='py-2'>
        {feedback.message}
      </Alert>
    }
    <div className='fleet-day-nav d-flex align-items-center gap-2 mb-2'>
      <button
        type='button'
        className='btn btn-sm btn-outline-secondary'
        onClick={goToPrevDay}
        aria-label='Previous day'
      >
        &lsaquo; Prev
      </button>
      <div className='fleet-day-title fw-bold'>
        {dateLabel}
      </div>
      <button
        type='button'
        className='btn btn-sm btn-outline-secondary'
        onClick={goToNextDay}
        aria-label='Next day'
      >
        Next &rsaquo;
      </button>
      <button
        type='button'
        className='btn btn-sm btn-outline-primary'
        onClick={goToToday}
      >
        Today
      </button>
    </div>

    <div className='fleet-day-header d-flex'>
      <div className='fleet-day-name' />
      <div className='fleet-day-track fleet-day-track-header'>
        {hourTicks.map(({hour, leftPct}) =>
          <span
            key={hour}
            className='fleet-day-hour-label'
            style={{
              left: `${leftPct}%`,
              transform: hour === 0 ? 'none'
                : hour === 24 ? 'translateX(-100%)' : 'translateX(-50%)',
            }}
          >
            {formatHourLabel(hour)}
          </span>
        )}
      </div>
    </div>

    {robotRows.length === 0 &&
      <div className='fleet-day-empty'>No robots found.</div>
    }

    {robotRows.map((robot) =>
      <div key={robot.id} className='fleet-day-row d-flex'>
        <div className='fleet-day-name' title={robot.id}>
          {robot.name}
        </div>
        <div
          className='fleet-day-track'
          style={{minHeight: `${Math.max(robot.laneCount, 1) * LANE_HEIGHT + TRACK_PADDING * 2}px`}}
          onClick={(event) => handleTrackClick(robot, event)}
        >
          {showNowIndicator &&
            <div
              className='fleet-day-now'
              style={{left: `${nowPct}%`}}
              title={`Now: ${formatShortTime(now)}`}
            />
          }
          {robot.lanes.map((occurrence) => {
            const startMs = Math.max(occurrence.start.getTime(), dayStart.getTime());
            const endMs = Math.min(occurrence.end.getTime(), dayEnd.getTime());
            const leftPct = (startMs - dayStart.getTime()) / dayLength * 100;
            const widthPct = (endMs - startMs) / dayLength * 100;
            const isMine = occurrence.by === currentUser;
            const timeRange = `${formatShortTime(occurrence.start)} - ${formatShortTime(occurrence.end)}`;
            const who = occurrence.by || 'a team member';
            const label = occurrence.message ? `${who}: ${occurrence.message}` : who;
            return <div
              key={occurrence.key}
              className={`fleet-day-block ${isMine ? 'fleet-day-block-mine' : 'fleet-day-block-team'}`}
              style={{
                left: `${leftPct}%`,
                width: `${widthPct}%`,
                top: `${TRACK_PADDING + occurrence.lane * LANE_HEIGHT}px`,
                height: `${BLOCK_HEIGHT}px`,
              }}
              title={`${label}\n${timeRange}${occurrence.isWeekly ? ' (repeats weekly)' : ''}`}
            >
              <span className='fleet-day-block-text'>{label}</span>
            </div>;
          })}
        </div>
      </div>
    )}
    {dialog &&
      <ReservationDialog
        mode='create'
        initialValues={dialog.values}
        existingReservations={Object.entries(reservationsByRobot[dialog.robotId] || {})}
        onSubmit={(reservation) => handleCreateReservation(dialog.robotId, reservation)}
        onClose={() => setDialog(null)}
        anchor={dialog.anchor}
        bodyRef={containerRef}
      />
    }
  </div>;
};