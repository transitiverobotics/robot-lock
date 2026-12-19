import React, { useEffect, useRef, useState } from 'react';

import _ from 'lodash';
import { Alert } from 'react-bootstrap';

import { formatDateTimeInZone, getWeeklyOccurrencesInRange }
  from '../../cloud/weeklyRecurrence';

import { ReservationDialog } from './ReservationDialog';
import { hasReservationConflict } from './reservationUtils';

import './fleet-day-view.css';

const LANE_HEIGHT = 34;
const BLOCK_HEIGHT = 26;
const TRACK_PADDING = 4;
const LABEL_EVERY_HOURS = 3;
const SLOT_MS = 30 * 60 * 1000;
const DEFAULT_DURATION_MS = 60 * 60 * 1000;
// A drag must move at least this many pixels to count as a drag rather than a click.
const DRAG_THRESHOLD_PX = 5;
// Tolerance (ms) for slot snapping: the clientX-to-time mapping is floating
// point math, so a position that lands exactly on a 30-minute boundary can
// compute to a fraction of a microsecond below it. Without this epsilon the
// boundary would snap down to the previous slot.
const SNAP_EPSILON_MS = 1e-3;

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
        id,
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
  robots, reservationsByRobot, currentUser,
  onCreateReservation, onUpdateReservation,
}) => {
  const [selectedDate, setSelectedDate] = useState(() => startOfDay(new Date()));
  const [now, setNow] = useState(() => new Date());
  const [dialog, setDialog] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [drag, setDrag] = useState(null);
  const containerRef = useRef(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60 * 1000);
    return () => clearInterval(timer);
  }, []);

  // Escape cancels an in-progress drag.
  const isDragging = !!drag;
  useEffect(() => {
    if (!isDragging) return undefined;
    const handleKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      setDrag(null);
      // Swallow the click that follows pointer release so the canceled drag
      // does not open the create dialog either.
      suppressClickRef.current = true;
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isDragging]);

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

  const dayStartMs = dayStart.getTime();
  const dayEndMs = dayEnd.getTime();

  /** Converts a clientX position over a track into a millisecond timestamp. */
  const msFromClientX = (clientX, rectLeft, rectWidth) => {
    const fraction = Math.min(1, Math.max(0, (clientX - rectLeft) / rectWidth));
    return dayStartMs + fraction * dayLength;
  };

  /**
   * Snaps a dragged time range to 30-minute boundaries. The range always
   * covers everything between the drag anchor and the pointer, is at least
   * one slot long, and stays within the displayed day.
   */
  const snapDragRange = (anchorMs, currentMs) => {
    const lo = Math.min(anchorMs, currentMs);
    const hi = Math.max(anchorMs, currentMs);
    let startMs = Math.floor((lo + SNAP_EPSILON_MS) / SLOT_MS) * SLOT_MS;
    let endMs = Math.ceil((hi - SNAP_EPSILON_MS) / SLOT_MS) * SLOT_MS;
    if (endMs <= startMs) endMs = startMs + SLOT_MS;
    endMs = Math.min(endMs, dayEndMs);
    startMs = Math.max(dayStartMs, Math.min(startMs, endMs - SLOT_MS));
    return {startMs, endMs};
  };

  /** Starts a horizontal drag on a robot's row to create a reservation on release. */
  const handleTrackPointerDown = (robot, event) => {
    suppressClickRef.current = false;
    if (event.button !== 0) return;
    // Drags started on an existing reservation block are read-only.
    if (event.target.closest('.fleet-day-block')) return;
    if (currentUser === 'Anonymous') {
      setFeedback({variant: 'info', message: 'Sign in with a user ID to make a reservation.'});
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    // Keep receiving move/up events even if the pointer leaves the track.
    // Capture is best-effort; some environments reject it for stale pointers.
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch { /* ignore */ }
    const anchorMs = msFromClientX(event.clientX, rect.left, rect.width);
    setDrag({
      robotId: robot.id,
      rectLeft: rect.left,
      rectWidth: rect.width,
      downClientX: event.clientX,
      anchorMs,
      startMs: anchorMs,
      endMs: anchorMs,
      moved: false,
    });
  };

  /** Updates the dragged range while the pointer moves horizontally. */
  const handleTrackPointerMove = (robot, event) => {
    if (!drag || drag.robotId !== robot.id) return;
    const moved = drag.moved ||
      Math.abs(event.clientX - drag.downClientX) >= DRAG_THRESHOLD_PX;
    if (!moved) return;
    const {startMs, endMs} = snapDragRange(
      drag.anchorMs, msFromClientX(event.clientX, drag.rectLeft, drag.rectWidth));
    setDrag({...drag, startMs, endMs, moved});
  };

  /** Ends the drag: create the reservation right away, or treat it as a click. */
  const handleTrackPointerUp = (robot, event) => {
    if (!drag || drag.robotId !== robot.id) return;
    const {moved, rectLeft, rectWidth, anchorMs} = drag;
    setDrag(null);
    if (!moved) return; // A plain click; let the click handler open the dialog.
    // The browser fires a click after pointerup; swallow it so the dialog
    // does not open on top of the freshly created reservation.
    suppressClickRef.current = true;

    const {startMs, endMs} = snapDragRange(
      anchorMs, msFromClientX(event.clientX, rectLeft, rectWidth));
    const nowMs = Date.now();
    if (endMs <= nowMs) {
      setFeedback({variant: 'warning', message: 'That time has already passed.'});
      return;
    }
    // Allow drags that start in the past by clamping the start to now.
    const effectiveStartMs = Math.max(startMs, nowMs);
    const entries = Object.entries(reservationsByRobot[robot.id] || {});
    const candidate = {
      start: new Date(effectiveStartMs).toISOString(),
      end: new Date(endMs).toISOString(),
      recurrence: null,
    };
    if (hasReservationConflict(candidate, entries)) {
      setFeedback({
        variant: 'warning',
        message: 'That time overlaps with an existing reservation.',
      });
      return;
    }
    handleCreateReservation(robot.id, {...candidate, message: ''});
  };

  /** Opens the shared create dialog for a free time slot on a robot's row. */
  const handleTrackClick = (robot, event) => {
    // A completed drag must not also open the create dialog.
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    // Clicks on an existing reservation block are read-only.
    if (event.target.closest('.fleet-day-block')) return;
    if (currentUser === 'Anonymous') {
      setFeedback({variant: 'info', message: 'Sign in with a user ID to make a reservation.'});
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const clickedMs = msFromClientX(event.clientX, rect.left, rect.width);
    // Snap the start to a 30-minute boundary and default to a one-hour booking.
    let startMs = Math.floor((clickedMs + SNAP_EPSILON_MS) / SLOT_MS) * SLOT_MS;
    let endMs = startMs + DEFAULT_DURATION_MS;
    if (endMs > dayEndMs) {
      endMs = dayEndMs;
      startMs = Math.max(dayStartMs, endMs - DEFAULT_DURATION_MS);
    }
    if (startMs < dayStartMs) startMs = dayStartMs;

    const containerRect = containerRef.current?.getBoundingClientRect();
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    setDialog({
      mode: 'create',
      robotId: robot.id,
      reservationId: null,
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

  /** Opens the edit dialog when the current user clicks their own block. */
  const handleBlockClick = (robot, occurrence) => {
    // Reservations owned by others are read-only.
    if (occurrence.by !== currentUser) return;
    const reservation = reservationsByRobot[robot.id]?.[occurrence.id];
    if (!reservation) return; // Stale occurrence; the series was removed.
    const zone = reservation.recurrence?.timeZone ||
      Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    setDialog({
      mode: 'edit',
      robotId: robot.id,
      reservationId: occurrence.id,
      values: {
        start: formatDateTimeInZone(occurrence.start, zone),
        end: formatDateTimeInZone(occurrence.end, zone),
        repeatWeekly: reservation.recurrence?.frequency === 'weekly',
        message: reservation.message || '',
        timeZone: zone,
      },
      // The edit dialog is a centered modal; no anchor needed.
      anchor: null,
    });
    setFeedback(null);
  };

  /** Publishes a newly created reservation and confirms it with feedback. */
  const handleCreateReservation = (robotId, reservation) => {
    onCreateReservation?.(robotId, reservation);
    setDialog(null);
    const range = `${formatShortTime(new Date(reservation.start))} – ` +
      `${formatShortTime(new Date(reservation.end))}`;
    setFeedback({variant: 'success', message: `Reservation added (${range}).`});
  };

  /** Publishes an edited reservation and confirms it with feedback. */
  const handleEditReservation = (robotId, reservationId, reservation) => {
    onUpdateReservation?.(robotId, reservationId, reservation);
    setDialog(null);
    const range = `${formatShortTime(new Date(reservation.start))} – ` +
      `${formatShortTime(new Date(reservation.end))}`;
    setFeedback({variant: 'success', message: `Reservation updated (${range}).`});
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
          onPointerDown={(event) => handleTrackPointerDown(robot, event)}
          onPointerMove={(event) => handleTrackPointerMove(robot, event)}
          onPointerUp={(event) => handleTrackPointerUp(robot, event)}
          onPointerCancel={() => setDrag(null)}
          onClick={(event) => handleTrackClick(robot, event)}
        >
          {showNowIndicator &&
            <div
              className='fleet-day-now'
              style={{left: `${nowPct}%`}}
              title={`Now: ${formatShortTime(now)}`}
            />
          }
          {drag?.moved && drag.robotId === robot.id &&
            <div
              className='fleet-day-drag-preview'
              style={{
                left: `${(drag.startMs - dayStartMs) / dayLength * 100}%`,
                width: `${(drag.endMs - drag.startMs) / dayLength * 100}%`,
              }}
            >
              <span className='fleet-day-drag-preview-text'>
                {formatShortTime(new Date(drag.startMs))} – {formatShortTime(new Date(drag.endMs))}
              </span>
            </div>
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
              title={`${label}\n${timeRange}${occurrence.isWeekly ? ' (repeats weekly)' : ''}${isMine ? '\nClick to edit' : ''}`}
              onClick={() => handleBlockClick(robot, occurrence)}
            >
              <span className='fleet-day-block-text'>{label}</span>
            </div>;
          })}
        </div>
      </div>
    )}
    {dialog &&
      <ReservationDialog
        mode={dialog.mode}
        initialValues={dialog.values}
        existingReservations={Object.entries(reservationsByRobot[dialog.robotId] || {})}
        editingReservationId={dialog.reservationId}
        onSubmit={(reservation) => dialog.mode === 'edit' ?
          handleEditReservation(dialog.robotId, dialog.reservationId, reservation) :
          handleCreateReservation(dialog.robotId, reservation)}
        onClose={() => setDialog(null)}
        anchor={dialog.anchor}
        bodyRef={containerRef}
      />
    }
  </div>;
};