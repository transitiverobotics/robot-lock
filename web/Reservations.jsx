import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

import _ from 'lodash';
import FullCalendar from '@fullcalendar/react';
// import classicThemePlugin from '@fullcalendar/react/themes/classic';
import themePlugin from '@fullcalendar/react/themes/forma';
import dayGridPlugin from '@fullcalendar/react/daygrid';
import interactionPlugin from '@fullcalendar/react/interaction';
import timeGridPlugin from '@fullcalendar/react/timegrid';
import { Alert, Button, Card, Collapse, Form } from 'react-bootstrap';

import { topicToPath } from '@transitive-sdk/utils-web';

import {
  formatDateTimeInZone,
  getCurrentOrNextWeeklyOccurrence,
  getWeeklyOccurrencesInRange,
  isValidTimeZone,
  localDateTimeToDate,
} from '../cloud/weeklyRecurrence';

import './reservations.css';

const darkMode = window.matchMedia('(prefers-color-scheme: dark)')?.matches;

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

/** Pads date and time fields to two digits. */
const pad = (value) => String(value).padStart(2, '0');

/** Formats a Date as a local calendar date. */
const toLocalDate = (date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** Formats a Date for a local datetime input. */
const toLocalDateTime = (date) =>
  `${toLocalDate(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;

/** Picks a default one-hour slot when a month date is clicked. */
const defaultTimesForDate = (dateString) => {
  let startTime = new Date(`${dateString}T09:00`);
  if (dateString === toLocalDate(new Date())) {
    startTime = new Date();
    startTime.setMinutes(0, 0, 0);
    startTime.setHours(startTime.getHours() + 1);
    if (toLocalDate(startTime) !== dateString) return ['', ''];
  }
  const endTime = new Date(startTime);
  endTime.setHours(endTime.getHours() + 1);
  return [toLocalDateTime(startTime), toLocalDateTime(endTime)];
};

/** Formats a reservation timestamp for display. */
const formatTime = (time) => new Date(time).toLocaleString(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

/** Checks a reservation against other upcoming one-off and weekly reservations. */
const hasReservationConflict = (candidate, reservations, excludedId) => {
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
const hasWeeklySelfOverlap = (reservation) => {
  if (reservation.recurrence?.frequency !== 'weekly') return false;
  const startTime = Date.parse(reservation.start);
  const occurrences = getWeeklyOccurrencesInRange(
    reservation, new Date(startTime), new Date(startTime + 3 * WEEK_MS)
  );
  return occurrences.some((occurrence, index) =>
    index > 0 && occurrences[index - 1].end > occurrence.start
  );
};

/** Renders and manages one robot's shared reservation calendar. */
export const Reservations = ({mqttSync, data, prefixVersion, currentUser}) => {
  const [expanded, setExpanded] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [popupMode, setPopupMode] = useState(null);
  const [popupAnchor, setPopupAnchor] = useState(null);
  const [popupPosition, setPopupPosition] = useState(null);
  const [selectedReservationId, setSelectedReservationId] = useState(null);
  const [selectedOccurrence, setSelectedOccurrence] = useState(null);
  const [editingReservationId, setEditingReservationId] = useState(null);
  const [calendarRange, setCalendarRange] = useState(null);
  const [draftRange, setDraftRange] = useState(null);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [repeatWeekly, setRepeatWeekly] = useState(false);
  const [timeZone, setTimeZone] = useState(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  );
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const calendarRef = useRef(null);
  const calendarBodyRef = useRef(null);
  const popupRef = useRef(null);

  const reservationsTopic = `${prefixVersion}/reservations`;

  useEffect(() => {
    if (!mqttSync) return;
    mqttSync.subscribe(reservationsTopic);
  }, [mqttSync, reservationsTopic]);

  const reservations = _.get(data, topicToPath(reservationsTopic)) || {};
  const now = Date.now();
  const upcoming = Object.entries(reservations)
    .filter(([, reservation]) => {
      const startTime = Date.parse(reservation?.start);
      const endTime = Date.parse(reservation?.end);
      if (!Number.isFinite(startTime) || !Number.isFinite(endTime) ||
        startTime >= endTime) return false;
      return reservation.recurrence?.frequency === 'weekly' ?
        isValidTimeZone(reservation.recurrence.timeZone) &&
        Boolean(getCurrentOrNextWeeklyOccurrence(reservation, new Date(now))) :
        endTime > now;
    })
    .sort(([, a], [, b]) => Date.parse(a.start) - Date.parse(b.start));

  const events = [
    ...upcoming.flatMap(([id, reservation]) => {
      const eventTitle = `${reservation.by === currentUser ? 'You' : reservation.by || 'Team member'}${reservation.message ? `: ${reservation.message}` : ''}${reservation.recurrence?.frequency === 'weekly' ? ' (weekly)' : ''}`;
      const eventClass = reservation.by === currentUser ?
        'reservation-event-mine' : 'reservation-event-team';
      const occurrences = reservation.recurrence?.frequency === 'weekly' ?
        (calendarRange ? getWeeklyOccurrencesInRange(
          reservation, calendarRange.start, calendarRange.end
        ) : []) :
        [{start: new Date(reservation.start), end: new Date(reservation.end)}];
      return occurrences.map((occurrence) => ({
        id: `${id}-${occurrence.start.getTime()}`,
        title: eventTitle,
        start: occurrence.start,
        end: occurrence.end,
        extendedProps: {
          reservationId: id,
          by: reservation.by,
          start: occurrence.start.toISOString(),
          end: occurrence.end.toISOString(),
        },
        className: eventClass,
        color: reservation.by === currentUser ? '#0d6efd' : '#198754',
      }));
    }),
    ...(draftRange ? [draftRange] : []),
  ];
  const selectedReservation = upcoming
    .find(([id]) => id === selectedReservationId)?.[1];

  /** Validates and publishes the reservation being edited. */
  const createReservation = (event) => {
    event.preventDefault();
    setError('');

    const startTime = localDateTimeToDate(start, timeZone).getTime();
    const endTime = localDateTimeToDate(end, timeZone).getTime();
    const existingReservation = upcoming
      .find(([id]) => id === editingReservationId)?.[1];
    const canKeepPastStart = existingReservation &&
      Date.parse(existingReservation.start) <= Date.now();
    const editingWeeklySeries = repeatWeekly &&
      existingReservation?.recurrence?.frequency === 'weekly';
    if (!Number.isFinite(startTime) || !Number.isFinite(endTime) ||
      (!canKeepPastStart && startTime <= Date.now()) ||
      (!editingWeeklySeries && endTime <= Date.now()) || endTime <= startTime) {
      setError('Choose a valid time range that has not ended.');
      return;
    }
    if (formatDateTimeInZone(new Date(startTime), timeZone) !== start ||
      formatDateTimeInZone(new Date(endTime), timeZone) !== end) {
      setError('Choose times that exist in the selected timezone.');
      return;
    }

    const candidate = {
      start: new Date(startTime).toISOString(),
      end: new Date(endTime).toISOString(),
      recurrence: repeatWeekly ? {frequency: 'weekly', timeZone} : null,
    };
    if (hasWeeklySelfOverlap(candidate)) {
      setError('A weekly reservation must be shorter than one week.');
      return;
    }
    if (hasReservationConflict(candidate, upcoming, editingReservationId)) {
      setError('That time overlaps with an existing reservation.');
      return;
    }

    const id = editingReservationId ||
      `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    const topic = `${reservationsTopic}/${id}`;
    mqttSync.publish(topic, {atomic: true});
    mqttSync.data.update(topic, {
      by: currentUser,
      start: new Date(startTime).toISOString(),
      end: new Date(endTime).toISOString(),
      message: message.trim(),
      recurrence: repeatWeekly ? {frequency: 'weekly', timeZone} : null,
    });
    setPopupMode(null);
    setPopupAnchor(null);
    setPopupPosition(null);
    setEditingReservationId(null);
    setDraftRange(null);
    setFeedback({
      variant: 'success',
      message: editingReservationId ? 'Reservation updated.' : 'Reservation added.',
    });
  };

  /** Removes a reservation from shared MQTT state. */
  const cancelReservation = (id) => {
    const topic = `${reservationsTopic}/${id}`;
    mqttSync.publish(topic, {atomic: true});
    mqttSync.data.update(topic, null);
    setSelectedReservationId(null);
    setSelectedOccurrence(null);
    setEditingReservationId(null);
    setPopupMode(null);
    setDraftRange(null);
    setFeedback({variant: 'success', message: 'Reservation canceled.'});
  };

  /** Closes the popup and clears its calendar draft. */
  const closePopup = () => {
    setPopupMode(null);
    setPopupAnchor(null);
    setPopupPosition(null);
    setSelectedReservationId(null);
    setSelectedOccurrence(null);
    setEditingReservationId(null);
    setDraftRange(null);
  };

  /** Opens a prefilled reservation popup for a selected time range. */
  const openCreatePopup = (startTime, endTime, jsEvent) => {
    if (currentUser === 'Anonymous') {
      setFeedback({variant: 'info', message: 'Sign in with a user ID to make a reservation.'});
      return;
    }
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    setTimeZone(zone);
    setStart(formatDateTimeInZone(startTime, zone));
    setEnd(formatDateTimeInZone(endTime, zone));
    setMessage('');
    setError('');
    setRepeatWeekly(false);
    setSelectedReservationId(null);
    setSelectedOccurrence(null);
    setEditingReservationId(null);
    setPopupMode('create');
    const bodyRect = calendarBodyRef.current?.getBoundingClientRect();
    setPopupAnchor(bodyRect && jsEvent ? {
      x: jsEvent.clientX - bodyRect.left,
      y: jsEvent.clientY - bodyRect.top,
    } : bodyRect ? {
      x: bodyRect.width / 2,
      y: bodyRect.height / 2,
    } : null);
    setPopupPosition(null);
    setDraftRange({
      id: 'reservation-draft',
      start: startTime.toISOString(),
      end: endTime.toISOString(),
      display: 'background',
      className: 'reservation-event-draft',
      color: '#0d6efd',
    });
    setFeedback(null);
  };

  /** Keeps the calendar preview aligned with edited start and end times. */
  const updateDraftRange = (startValue, endValue, zone = timeZone) => {
    const startTime = localDateTimeToDate(startValue, zone);
    const endTime = localDateTimeToDate(endValue, zone);
    if (!Number.isFinite(startTime.getTime()) || !Number.isFinite(endTime.getTime()) ||
      endTime <= startTime) {
      setDraftRange(null);
      return;
    }
    setDraftRange({
      id: 'reservation-draft',
      start: startTime.toISOString(),
      end: endTime.toISOString(),
      display: 'background',
      className: 'reservation-event-draft',
      color: '#0d6efd',
    });
  };

  /** Opens the editor for an existing reservation owned by the current user. */
  const openEditPopup = () => {
    if (!selectedReservation) return;
    const zone = selectedReservation.recurrence?.timeZone ||
      Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const occurrenceStart = selectedOccurrence?.start || selectedReservation.start;
    const occurrenceEnd = selectedOccurrence?.end || selectedReservation.end;
    setTimeZone(zone);
    setStart(formatDateTimeInZone(new Date(occurrenceStart), zone));
    setEnd(formatDateTimeInZone(new Date(occurrenceEnd), zone));
    setMessage(selectedReservation.message || '');
    setRepeatWeekly(selectedReservation.recurrence?.frequency === 'weekly');
    setError('');
    setEditingReservationId(selectedReservationId);
    setPopupMode('edit');
    updateDraftRange(
      formatDateTimeInZone(new Date(occurrenceStart), zone),
      formatDateTimeInZone(new Date(occurrenceEnd), zone),
      zone
    );
  };

  /** Opens a one-hour reservation popup for a clicked calendar date or slot. */
  const handleDateClick = ({date, allDay, jsEvent}) => {
    calendarRef.current?.getApi().gotoDate(date);
    if (allDay) {
      const [startValue, endValue] = defaultTimesForDate(toLocalDate(date));
      if (!startValue || !endValue) {
        setFeedback({
          variant: 'warning',
          message: 'Choose a time in Week view to reserve today.',
        });
        return;
      }
      openCreatePopup(new Date(startValue), new Date(endValue), jsEvent);
    } else {
      const endTime = new Date(date);
      endTime.setHours(endTime.getHours() + 1);
      openCreatePopup(date, endTime, jsEvent);
    }
  };

  /** Opens the reservation popup for a dragged calendar range. */
  const handleSelect = ({start: selectionStart, end: selectionEnd, jsEvent}) => {
    calendarRef.current?.getApi().unselect();
    openCreatePopup(selectionStart, selectionEnd, jsEvent);
  };

  /** Shows reservation details when a calendar event is clicked. */
  const handleEventClick = ({event}) => {
    setPopupAnchor(null);
    setPopupPosition(null);
    setSelectedReservationId(event.extendedProps.reservationId);
    setSelectedOccurrence({
      start: event.extendedProps.start,
      end: event.extendedProps.end,
    });
    setEditingReservationId(null);
    setError('');
    setPopupMode('view');
    setDraftRange(null);
    setFeedback(null);
  };

  /** Persists an owner's dragged reservation with its new time. */
  const handleEventDrop = ({event, revert}) => {
    const id = event.extendedProps.reservationId;
    const reservation = upcoming.find(([reservationId]) => reservationId === id)?.[1];
    if (!reservation || reservation.by !== currentUser ||
      !event.start || !event.end) {
      revert();
      setFeedback({variant: 'warning', message: 'This reservation cannot be moved.'});
      return;
    }

    const candidate = {
      ...reservation,
      start: event.start.toISOString(),
      end: event.end.toISOString(),
    };
    const isWeekly = reservation.recurrence?.frequency === 'weekly';
    if ((!isWeekly && Date.parse(candidate.start) <= Date.now()) ||
      Date.parse(candidate.end) <= Date.parse(candidate.start) ||
      hasWeeklySelfOverlap(candidate) ||
      hasReservationConflict(candidate, upcoming, id)) {
      revert();
      setFeedback({
        variant: 'warning',
        message: 'That move is invalid or overlaps another reservation.',
      });
      return;
    }

    const topic = `${reservationsTopic}/${id}`;
    mqttSync.publish(topic, {atomic: true});
    mqttSync.data.update(topic, candidate);
    setFeedback({
      variant: 'success',
      message: isWeekly ?
        'Reservation series updated.' : 'Reservation time updated.',
    });
  };

  /** Tracks the visible calendar range for weekly occurrence expansion. */
  const handleDatesSet = ({start: rangeStart, end: rangeEnd}) => {
    setCalendarRange({start: rangeStart, end: rangeEnd});
  };

  /** Positions the creation popup beside its selected calendar time slot. */
  useLayoutEffect(() => {
    if (popupMode !== 'create' || !popupAnchor) return;
    const body = calendarBodyRef.current;
    const popup = popupRef.current;
    if (!body || !popup) return;

    const {width: bodyWidth, height: bodyHeight} = body.getBoundingClientRect();
    const popupWidth = popup.offsetWidth;
    const popupHeight = popup.offsetHeight;
    const padding = 12;
    const gap = 12;
    let left = popupAnchor.x + gap;
    let top = popupAnchor.y + gap;
    if (left + popupWidth > bodyWidth - padding) {
      left = popupAnchor.x - popupWidth - gap;
    }
    if (top + popupHeight > bodyHeight - padding) {
      top = popupAnchor.y - popupHeight - gap;
    }
    left = Math.max(padding, Math.min(left, bodyWidth - popupWidth - padding));
    top = Math.max(padding, Math.min(top, bodyHeight - popupHeight - padding));
    setPopupPosition({left, top});
  }, [popupAnchor, popupMode, start, end, error]);

  return <div className='my-2 reservation-calendar'>
    <Button
      variant='outline-secondary'
      size='sm'
      aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}
    >
      Reservations ({upcoming.length})
    </Button>
    <Collapse in={expanded}>
      <div>
        <Card className='mt-2'>
          <Card.Body ref={calendarBodyRef} className='reservation-calendar-body'>
            <Card.Title as='h6'>Robot reservations</Card.Title>
            <div className='text-muted small mb-2'>
              Click a time slot or drag to select a duration. Drag your reservations to reschedule. Click an event to view or cancel it; team reservations are read-only. Times use your local timezone.
            </div>
            {feedback &&
              <Alert variant={feedback.variant} className='py-2'>
                {feedback.message}
              </Alert>
            }
            <FullCalendar
              ref={calendarRef}
              colorScheme={darkMode ? 'dark' : 'light'}
              plugins={[
                // classicThemePlugin,
                themePlugin,
                dayGridPlugin,
                interactionPlugin,
                timeGridPlugin,
              ]}
              initialView='timeGridWeek'
              headerToolbar={{
                left: 'prev,next today',
                center: 'title',
                right: 'timeGridWeek,dayGridMonth',
              }}
              toolbarClass='reservation-calendar-toolbar'
              toolbarTitleClass='reservation-calendar-toolbar-title'
              dayCellClass='reservation-calendar-day-cell'
              todayText='Today'
              weekTextLong='Week'
              monthText='Month'
              slotDuration='00:30:00'
              slotHeaderInterval='01:00:00'
              allDaySlot={false}
              selectable
              selectMirror
              select={handleSelect}
              selectAllow={({allDay}) => !allDay}
              editable
              eventStartEditable
              eventDurationEditable={false}
              eventAllow={(_, event) =>
                event.extendedProps.by === currentUser &&
                currentUser !== 'Anonymous'
              }
              events={events}
              datesSet={handleDatesSet}
              dateClick={handleDateClick}
              eventClick={handleEventClick}
              eventDrop={handleEventDrop}
              dayMaxEvents
              height='auto'
              // height='70vh'
              nowIndicator={true}
            />
            {popupMode &&
              <div
                className={`reservation-popup-backdrop${popupMode === 'create' ? ' reservation-popup-backdrop-anchored' : ''}`}
                onClick={closePopup}
              >
                <Card
                  ref={popupRef}
                  className='reservation-popup'
                  style={popupMode === 'create' && popupPosition ? {
                    left: popupPosition.left,
                    top: popupPosition.top,
                  } : undefined}
                  role='dialog'
                  aria-modal='true'
                  onClick={(event) => event.stopPropagation()}
                >
                  <Card.Body>
                    {popupMode === 'create' || popupMode === 'edit' ?
                      <>
                        <Card.Title as='h6'>
                          {popupMode === 'edit' ? 'Edit reservation' : 'New reservation'}
                        </Card.Title>
                        <Form onSubmit={createReservation}>
                          <Form.Group className='mb-2'>
                            <Form.Label>Start ({timeZone})</Form.Label>
                            <Form.Control
                              type='datetime-local'
                              value={start}
                              onChange={(event) => {
                                setStart(event.target.value);
                                updateDraftRange(event.target.value, end);
                              }}
                              required
                            />
                          </Form.Group>
                          <Form.Group className='mb-2'>
                            <Form.Label>End ({timeZone})</Form.Label>
                            <Form.Control
                              type='datetime-local'
                              value={end}
                              onChange={(event) => {
                                setEnd(event.target.value);
                                updateDraftRange(start, event.target.value);
                              }}
                              required
                            />
                          </Form.Group>
                          <Form.Check
                            className='mb-2'
                            type='checkbox'
                            label='Repeat weekly (no end date)'
                            checked={repeatWeekly}
                            onChange={(event) => setRepeatWeekly(event.target.checked)}
                          />
                          <Form.Group className='mb-2'>
                            <Form.Label>Description (optional)</Form.Label>
                            <Form.Control
                              type='text'
                              value={message}
                              onChange={(event) => setMessage(event.target.value)}
                              placeholder='What will you use the robot for?'
                            />
                          </Form.Group>
                          {error && <Alert variant='danger'>{error}</Alert>}
                          <div className='d-flex justify-content-end gap-2'>
                            <Button
                              type='button'
                              variant='secondary'
                              onClick={closePopup}
                            >
                              Cancel
                            </Button>
                            <Button type='submit'>
                              {popupMode === 'edit' ? 'Save changes' : 'Reserve robot'}
                            </Button>
                          </div>
                        </Form>
                      </> :
                      selectedReservation ?
                        <>
                          <Card.Title as='h6'>Reservation details</Card.Title>
                          <p>
                            {formatTime(selectedOccurrence?.start || selectedReservation.start)} – {formatTime(selectedOccurrence?.end || selectedReservation.end)}
                          </p>
                          {selectedReservation.recurrence?.frequency === 'weekly' &&
                            <p>Repeats weekly with no end date. Editing or canceling affects the entire series.</p>
                          }
                          <p>
                            {selectedReservation.by === currentUser ? 'Reserved by you' : `Reserved by ${selectedReservation.by || 'a team member'}`}
                          </p>
                          {selectedReservation.message && <p>{selectedReservation.message}</p>}
                          <div className='d-flex justify-content-end gap-2'>
                            <Button
                              variant='secondary'
                              onClick={closePopup}
                            >
                              Close
                            </Button>
                            {selectedReservation.by === currentUser &&
                              <Button
                                variant='outline-primary'
                                onClick={openEditPopup}
                              >
                                Edit
                              </Button>
                            }
                            {selectedReservation.by === currentUser &&
                              <Button
                                variant='danger'
                                onClick={() => cancelReservation(selectedReservationId)}
                              >
                                Cancel reservation
                              </Button>
                            }
                          </div>
                        </> :
                        <p>Reservation no longer exists.</p>
                    }
                  </Card.Body>
                </Card>
              </div>
            }
          </Card.Body>
        </Card>
      </div>
    </Collapse>
  </div>;
};
