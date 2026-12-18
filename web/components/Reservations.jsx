import React, { useEffect, useRef, useState } from 'react';

import _ from 'lodash';
import FullCalendar from '@fullcalendar/react';
// import classicThemePlugin from '@fullcalendar/react/themes/classic';
import themePlugin from '@fullcalendar/react/themes/forma';
import dayGridPlugin from '@fullcalendar/react/daygrid';
import interactionPlugin from '@fullcalendar/react/interaction';
import timeGridPlugin from '@fullcalendar/react/timegrid';
import { Alert, Button, Card } from 'react-bootstrap';

import { topicToPath } from '@transitive-sdk/utils-web';

import {
  formatDateTimeInZone,
  getCurrentOrNextWeeklyOccurrence,
  getWeeklyOccurrencesInRange,
  isValidTimeZone,
  localDateTimeToDate,
} from '../../cloud/weeklyRecurrence';

import { ReservationDialog } from './ReservationDialog';
import { hasReservationConflict, hasWeeklySelfOverlap } from './reservationUtils';

import './reservations.css';

const darkMode = window.matchMedia('(prefers-color-scheme: dark)')?.matches;

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

/** Formats a reservation timestamp for display. */
const formatTime = (time) => new Date(time).toLocaleString(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

/** Renders and manages one robot's shared reservation calendar. */
export const Reservations = ({mqttSync, data, prefixVersion, currentUser}) => {
  const [feedback, setFeedback] = useState(null);
  const [popupMode, setPopupMode] = useState(null);
  const [popupAnchor, setPopupAnchor] = useState(null);
  const [dialogValues, setDialogValues] = useState(null);
  const [selectedReservationId, setSelectedReservationId] = useState(null);
  const [selectedOccurrence, setSelectedOccurrence] = useState(null);
  const [editingReservationId, setEditingReservationId] = useState(null);
  const [calendarRange, setCalendarRange] = useState(null);
  const [draftRange, setDraftRange] = useState(null);
  const calendarRef = useRef(null);
  const calendarBodyRef = useRef(null);

  const reservationsTopic = `${prefixVersion}/reservations`;

  useEffect(() => {
    if (!mqttSync) return;
    mqttSync.subscribe(reservationsTopic);
  }, [mqttSync, reservationsTopic]);

  const reservations = _.get(data, topicToPath(reservationsTopic)) || {};
  const now = Date.now();
  const sorted = Object.entries(reservations)
      .sort(([, a], [, b]) => Date.parse(a.start) - Date.parse(b.start));

  const events = [
    ...sorted.flatMap(([id, reservation]) => {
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
  const selectedReservation = sorted
    .find(([id]) => id === selectedReservationId)?.[1];

  /** Publishes a validated reservation handed over by the shared dialog. */
  const handleCreateReservation = (reservation) => {
    const isEditing = !!editingReservationId;
    const id = editingReservationId ||
      `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    const topic = `${reservationsTopic}/${id}`;
    mqttSync.publish(topic, {atomic: true});
    mqttSync.data.update(topic, {
      by: currentUser,
      start: reservation.start,
      end: reservation.end,
      message: reservation.message,
      recurrence: reservation.recurrence,
    });
    closePopup();
    setFeedback({
      variant: 'success',
      message: isEditing ? 'Reservation updated.' : 'Reservation added.',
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
    setDialogValues(null);
    setSelectedReservationId(null);
    setSelectedOccurrence(null);
    setEditingReservationId(null);
    setDraftRange(null);
  };

  /** Builds the calendar preview shown while a reservation popup is open. */
  const buildDraftRange = (startTime, endTime, mode) => ({
    id: 'reservation-draft',
    start: startTime.toISOString(),
    end: endTime.toISOString(),
    className: mode === 'create' ?
      'reservation-event-draft reservation-event-draft-block' :
      'reservation-event-draft',
    color: '#0d6efd',
    ...(mode === 'create' ? {
      title: 'New reservation',
      textColor: '#ffffff',
    } : {
      display: 'background',
    }),
  });

  /** Opens a prefilled reservation popup for a selected time range. */
  const openCreatePopup = (startTime, endTime, jsEvent) => {
    if (currentUser === 'Anonymous') {
      setFeedback({variant: 'info', message: 'Sign in with a user ID to make a reservation.'});
      return;
    }
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    setDialogValues({
      start: formatDateTimeInZone(startTime, zone),
      end: formatDateTimeInZone(endTime, zone),
      repeatWeekly: false,
      message: '',
      timeZone: zone,
    });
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
    setDraftRange(buildDraftRange(startTime, endTime, 'create'));
    setFeedback(null);
  };

  /** Keeps the calendar preview aligned with edited start and end times. */
  const updateDraftRange = (startValue, endValue, mode = 'create',
    zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC') => {
    const startTime = localDateTimeToDate(startValue, zone);
    const endTime = localDateTimeToDate(endValue, zone);
    if (!Number.isFinite(startTime.getTime()) || !Number.isFinite(endTime.getTime()) ||
      endTime <= startTime) {
      setDraftRange(null);
      return;
    }
    setDraftRange(buildDraftRange(startTime, endTime, mode));
  };

  /** Opens the editor for an existing reservation owned by the current user. */
  const openEditPopup = () => {
    if (!selectedReservation) return;
    const zone = selectedReservation.recurrence?.timeZone ||
      Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const occurrenceStart = selectedOccurrence?.start || selectedReservation.start;
    const occurrenceEnd = selectedOccurrence?.end || selectedReservation.end;
    const startValue = formatDateTimeInZone(new Date(occurrenceStart), zone);
    const endValue = formatDateTimeInZone(new Date(occurrenceEnd), zone);
    setDialogValues({
      start: startValue,
      end: endValue,
      repeatWeekly: selectedReservation.recurrence?.frequency === 'weekly',
      message: selectedReservation.message || '',
      timeZone: zone,
    });
    setEditingReservationId(selectedReservationId);
    setPopupMode('edit');
    updateDraftRange(startValue, endValue, 'edit', zone);
  };

  /** Opens the clicked Month-view day, or a one-hour reservation popup for a clicked slot. */
  const handleDateClick = ({date, view, jsEvent}) => {
    if (view?.type === 'dayGridMonth') {
      calendarRef.current?.getApi().changeView('timeGridDay', date);
      return;
    }
    const endTime = new Date(date);
    endTime.setHours(endTime.getHours() + 1);
    openCreatePopup(date, endTime, jsEvent);
  };

  /** Opens the reservation popup for a dragged calendar range. */
  const handleSelect = ({start: selectionStart, end: selectionEnd, jsEvent}) => {
    calendarRef.current?.getApi().unselect();
    openCreatePopup(selectionStart, selectionEnd, jsEvent);
  };

  /** Shows reservation details when a calendar event is clicked. */
  const handleEventClick = ({event}) => {
    if (event.id === 'reservation-draft') return;
    setPopupAnchor(null);
    setSelectedReservationId(event.extendedProps.reservationId);
    setSelectedOccurrence({
      start: event.extendedProps.start,
      end: event.extendedProps.end,
    });
    setEditingReservationId(null);
    setPopupMode('view');
    setDraftRange(null);
    setFeedback(null);
  };

  /** Persists an owner's dragged reservation with its new time. */
  const handleEventDrop = ({event, revert}) => {
    const id = event.extendedProps.reservationId;
    const reservation = sorted.find(([reservationId]) => reservationId === id)?.[1];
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
      hasReservationConflict(candidate, sorted, id)) {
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

  return <div className='my-2 reservation-calendar'>
    <div ref={calendarBodyRef} className='reservation-calendar-body'>
      <h6>Robot reservations</h6>
      <div className='text-muted small mb-2'>
        Click a time slot or drag to select a duration; in Month view, click a day to open it. Drag your reservations to reschedule. Click an event to view or cancel it; team reservations are read-only. Times use your local timezone.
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
      {(popupMode === 'create' || popupMode === 'edit') && dialogValues &&
        <ReservationDialog
          mode={popupMode}
          initialValues={dialogValues}
          existingReservations={sorted}
          editingReservationId={editingReservationId}
          onSubmit={handleCreateReservation}
          onClose={closePopup}
          onValuesChange={({start: startValue, end: endValue, timeZone: zone}) =>
            updateDraftRange(startValue, endValue, popupMode, zone)}
          anchor={popupAnchor}
          bodyRef={calendarBodyRef}
        />
      }
      {popupMode === 'view' &&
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
              {selectedReservation ?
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
    </div>
  </div>;
};
