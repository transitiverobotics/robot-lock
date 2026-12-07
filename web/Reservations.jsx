import React, { useEffect, useRef, useState } from 'react';

import _ from 'lodash';
import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/daygrid';
import interactionPlugin from '@fullcalendar/interaction';
import timeGridPlugin from '@fullcalendar/timegrid';
import { Alert, Button, Card, Collapse, Form } from 'react-bootstrap';

import { topicToPath } from '@transitive-sdk/utils-web';

import './reservations.css';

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

/** Renders and manages one robot's shared reservation calendar. */
export const Reservations = ({mqttSync, data, prefixVersion, currentUser}) => {
  const [expanded, setExpanded] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [popupMode, setPopupMode] = useState(null);
  const [selectedReservationId, setSelectedReservationId] = useState(null);
  const [editingReservationId, setEditingReservationId] = useState(null);
  const [draftRange, setDraftRange] = useState(null);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const calendarRef = useRef(null);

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
      return Number.isFinite(startTime) && Number.isFinite(endTime) &&
        startTime < endTime && endTime > now;
    })
    .sort(([, a], [, b]) => Date.parse(a.start) - Date.parse(b.start));

  const events = [
    ...upcoming.map(([id, reservation]) => ({
      id,
      title: `${reservation.by === currentUser ? 'You' : reservation.by || 'Team member'}${reservation.message ? `: ${reservation.message}` : ''}`,
      start: reservation.start,
      end: reservation.end,
      extendedProps: {by: reservation.by},
      classNames: [reservation.by === currentUser ? 'reservation-event-mine' : 'reservation-event-team'],
    })),
    ...(draftRange ? [draftRange] : []),
  ];
  const selectedReservation = upcoming
    .find(([id]) => id === selectedReservationId)?.[1];

  /** Validates and publishes the reservation being edited. */
  const createReservation = (event) => {
    event.preventDefault();
    setError('');

    const startTime = new Date(start).getTime();
    const endTime = new Date(end).getTime();
    const existingReservation = upcoming
      .find(([id]) => id === editingReservationId)?.[1];
    const canKeepPastStart = existingReservation &&
      Date.parse(existingReservation.start) <= Date.now();
    if (!Number.isFinite(startTime) || !Number.isFinite(endTime) ||
      (!canKeepPastStart && startTime <= Date.now()) ||
      endTime <= Date.now() || endTime <= startTime) {
      setError('Choose a valid time range that has not ended.');
      return;
    }

    const overlaps = upcoming.some(([id, reservation]) =>
      id !== editingReservationId &&
      startTime < Date.parse(reservation.end) &&
      endTime > Date.parse(reservation.start));
    if (overlaps) {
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
    });
    setPopupMode(null);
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
    setEditingReservationId(null);
    setPopupMode(null);
    setDraftRange(null);
    setFeedback({variant: 'success', message: 'Reservation canceled.'});
  };

  /** Closes the popup and clears its calendar draft. */
  const closePopup = () => {
    setPopupMode(null);
    setSelectedReservationId(null);
    setEditingReservationId(null);
    setDraftRange(null);
  };

  /** Opens a prefilled reservation popup for a selected time range. */
  const openCreatePopup = (startTime, endTime) => {
    if (currentUser === 'Anonymous') {
      setFeedback({variant: 'info', message: 'Sign in with a user ID to make a reservation.'});
      return;
    }
    setStart(toLocalDateTime(startTime));
    setEnd(toLocalDateTime(endTime));
    setMessage('');
    setError('');
    setSelectedReservationId(null);
    setEditingReservationId(null);
    setPopupMode('create');
    setDraftRange({
      id: 'reservation-draft',
      start: startTime.toISOString(),
      end: endTime.toISOString(),
      display: 'background',
      classNames: ['reservation-event-draft'],
    });
    setFeedback(null);
  };

  /** Keeps the calendar preview aligned with edited start and end times. */
  const updateDraftRange = (startValue, endValue) => {
    const startTime = new Date(startValue);
    const endTime = new Date(endValue);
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
      classNames: ['reservation-event-draft'],
    });
  };

  /** Opens the editor for an existing reservation owned by the current user. */
  const openEditPopup = () => {
    if (!selectedReservation) return;
    setStart(toLocalDateTime(new Date(selectedReservation.start)));
    setEnd(toLocalDateTime(new Date(selectedReservation.end)));
    setMessage(selectedReservation.message || '');
    setError('');
    setEditingReservationId(selectedReservationId);
    setPopupMode('edit');
    updateDraftRange(selectedReservation.start, selectedReservation.end);
  };

  /** Opens a one-hour reservation popup for a clicked calendar date or slot. */
  const handleDateClick = ({date, allDay}) => {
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
      openCreatePopup(new Date(startValue), new Date(endValue));
    } else {
      const endTime = new Date(date);
      endTime.setHours(endTime.getHours() + 1);
      openCreatePopup(date, endTime);
    }
  };

  /** Opens the reservation popup for a dragged calendar range. */
  const handleSelect = ({start: selectionStart, end: selectionEnd}) => {
    calendarRef.current?.getApi().unselect();
    openCreatePopup(selectionStart, selectionEnd);
  };

  /** Shows reservation details when a calendar event is clicked. */
  const handleEventClick = ({event}) => {
    setSelectedReservationId(event.id);
    setEditingReservationId(null);
    setError('');
    setPopupMode('view');
    setDraftRange(null);
    setFeedback(null);
  };

  /** Recalculates calendar dimensions after its collapsed panel opens. */
  const updateCalendarSize = () => {
    window.requestAnimationFrame(() => {
      calendarRef.current?.getApi().updateSize();
    });
  };

  return <div className='my-2 reservation-calendar'>
    <Button
      variant='outline-secondary'
      size='sm'
      aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}
    >
      Reservations ({upcoming.length})
    </Button>
    <Collapse in={expanded} onEntered={updateCalendarSize}>
      <div>
        <Card className='mt-2'>
          <Card.Body className='reservation-calendar-body'>
            <Card.Title as='h6'>Robot reservations</Card.Title>
            <div className='text-muted small mb-2'>
              Click a time slot or drag to select a duration. Click an event to view or cancel it. Times use your local timezone.
            </div>
            {feedback &&
              <Alert variant={feedback.variant} className='py-2'>
                {feedback.message}
              </Alert>
            }
            <FullCalendar
              ref={calendarRef}
              plugins={[dayGridPlugin, interactionPlugin, timeGridPlugin]}
              initialView='timeGridWeek'
              headerToolbar={{
                left: 'prev,next today',
                center: 'title',
                right: 'timeGridWeek,dayGridMonth',
              }}
              buttonText={{today: 'Today', week: 'Week', month: 'Month'}}
              slotDuration='00:30:00'
              slotLabelInterval='01:00:00'
              allDaySlot={false}
              selectable
              selectMirror
              select={handleSelect}
              selectAllow={({allDay}) => !allDay}
              events={events}
              dateClick={handleDateClick}
              eventClick={handleEventClick}
              dayMaxEvents
              height='auto'
              nowIndicator={true}
            />
            {popupMode &&
              <div
                className='reservation-popup-backdrop'
                onClick={closePopup}
              >
                <Card
                  className='reservation-popup'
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
                            <Form.Label>Start</Form.Label>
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
                            <Form.Label>End</Form.Label>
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
                            {formatTime(selectedReservation.start)} – {formatTime(selectedReservation.end)}
                          </p>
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
