import React, { useLayoutEffect, useRef, useState } from 'react';

import { Alert, Button, Card, Form } from 'react-bootstrap';

import {
  formatDateTimeInZone,
  localDateTimeToDate,
} from '../../cloud/weeklyRecurrence';

import { hasReservationConflict, hasWeeklySelfOverlap } from './reservationUtils';

import './reservation-dialog.css';

const localZone = () =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/**
 * Shared create/edit reservation dialog. Used by both the per-robot device
 * calendar (Reservations) and the fleet-wide day view (FleetDayView) so the
 * reservation form, validation, and look-and-feel stay in one place.
 *
 * The dialog owns its form field state and validates on submit. On success it
 * calls `onSubmit` with the finalized reservation; publishing is left to the
 * caller because the MQTT topic differs between the device and fleet views.
 *
 * Props:
 *  - mode: 'create' | 'edit'
 *  - initialValues: {start, end, repeatWeekly, message, timeZone} (datetime-local strings)
 *  - existingReservations: [[id, reservation], ...] checked for conflicts
 *  - editingReservationId: id being edited, or null when creating
 *  - onSubmit: (reservation) => void, called after validation passes
 *  - onClose: () => void
 *  - onValuesChange: optional ({start, end, timeZone}) => void, for live previews
 *  - anchor: optional {x, y} to position a create popup next to a clicked slot
 *  - bodyRef: optional ref to the container the anchor is relative to
 */
export const ReservationDialog = ({
  mode,
  initialValues,
  existingReservations = [],
  editingReservationId = null,
  onSubmit,
  onClose,
  onValuesChange,
  anchor,
  bodyRef,
}) => {
  const [start, setStart] = useState(initialValues.start);
  const [end, setEnd] = useState(initialValues.end);
  const [repeatWeekly, setRepeatWeekly] = useState(!!initialValues.repeatWeekly);
  const [message, setMessage] = useState(initialValues.message || '');
  const [timeZone, setTimeZone] = useState(initialValues.timeZone || localZone());
  const [error, setError] = useState('');
  const [popupPosition, setPopupPosition] = useState(null);
  const popupRef = useRef(null);

  const anchored = mode === 'create' && !!anchor;

  /** Keeps the anchored popup beside the slot it was opened from. */
  useLayoutEffect(() => {
    if (!anchored) return;
    const body = bodyRef?.current;
    const popup = popupRef.current;
    if (!body || !popup) return;

    const {width: bodyWidth, height: bodyHeight} = body.getBoundingClientRect();
    const popupWidth = popup.offsetWidth;
    const popupHeight = popup.offsetHeight;
    const padding = 12;
    const gap = 12;
    let left = anchor.x + gap;
    let top = anchor.y + gap;
    if (left + popupWidth > bodyWidth - padding) {
      left = anchor.x - popupWidth - gap;
    }
    if (top + popupHeight > bodyHeight - padding) {
      top = anchor.y - popupHeight - gap;
    }
    left = Math.max(padding, Math.min(left, bodyWidth - popupWidth - padding));
    top = Math.max(padding, Math.min(top, bodyHeight - popupHeight - padding));
    setPopupPosition({left, top});
  }, [anchored, anchor, start, end, error]);

  /** Validates the form and hands the finalized reservation to the caller. */
  const handleSubmit = (event) => {
    event.preventDefault();
    setError('');

    const startTime = localDateTimeToDate(start, timeZone).getTime();
    const endTime = localDateTimeToDate(end, timeZone).getTime();
    const existingReservation = existingReservations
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

    const recurrence = repeatWeekly ? {frequency: 'weekly', timeZone} : null;
    const candidate = {
      start: new Date(startTime).toISOString(),
      end: new Date(endTime).toISOString(),
      recurrence,
    };
    if (hasWeeklySelfOverlap(candidate)) {
      setError('A weekly reservation must be shorter than one week.');
      return;
    }
    if (hasReservationConflict(candidate, existingReservations, editingReservationId)) {
      setError('That time overlaps with an existing reservation.');
      return;
    }

    onSubmit({
      start: candidate.start,
      end: candidate.end,
      recurrence,
      message: message.trim(),
    });
  };

  return <div
    className={`reservation-popup-backdrop${anchored ? ' reservation-popup-backdrop-anchored' : ''}`}
    onClick={onClose}
  >
    <Card
      ref={popupRef}
      className='reservation-popup'
      style={anchored && popupPosition ? {
        left: popupPosition.left,
        top: popupPosition.top,
      } : undefined}
      role='dialog'
      aria-modal='true'
      onClick={(event) => event.stopPropagation()}
    >
      <Card.Body>
        <Card.Title as='h6'>
          {mode === 'edit' ? 'Edit reservation' : 'New reservation'}
        </Card.Title>
        <Form onSubmit={handleSubmit}>
          <Form.Group className='mb-2'>
            <Form.Label>Start ({timeZone})</Form.Label>
            <Form.Control
              type='datetime-local'
              value={start}
              onChange={(event) => {
                setStart(event.target.value);
                onValuesChange?.({start: event.target.value, end, timeZone});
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
                onValuesChange?.({start, end: event.target.value, timeZone});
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
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button type='submit'>
              {mode === 'edit' ? 'Save changes' : 'Reserve robot'}
            </Button>
          </div>
        </Form>
      </Card.Body>
    </Card>
  </div>;
};