const { Capability, getLogger } = require('@transitive-sdk/utils');
const { getCurrentOrNextWeeklyOccurrence, isValidTimeZone } =
  require('./weeklyRecurrence');
const log = getLogger('main');
log.setLevel('debug');

const MAX_TIMEOUT = 2_147_000_000;

class CloudCapability extends Capability {

  constructor() {
    super(() => {
      log.debug(`starting cloud cap ${this.fullName}`);

      const lockPattern = `/+/+/${this.fullName}/lock`;
      const reservationPattern = `/+/+/${this.fullName}/reservations`;
      const reservationPathPattern =
        `/+org/+deviceId/${this.fullName}/reservations/+reservationId`;
      const timers = new Map();

      /** Cancels any scheduled transition for a reservation. */
      const clearTimer = (key) => {
        if (!timers.has(key)) return;
        clearTimeout(timers.get(key));
        timers.delete(key);
      };

      /** Schedules a reservation and applies or releases its robot lock. */
      const syncReservation = ({org, deviceId, reservationId}, reservation) => {
        const key = `${org}/${deviceId}/${reservationId}`;
        const reservationTopic =
          `/${org}/${deviceId}/${this.fullName}/reservations/${reservationId}`;
        const lockTopic = `/${org}/${deviceId}/${this.fullName}/lock`;

        clearTimer(key);

        /** Unlocks only when this reservation still owns the robot lock. */
        const unlock = () => {
          const lock = this.data.getByTopic(lockTopic);
          if (lock?.reservationId === reservationId) {
            this.mqttSync.data.update(lockTopic, null);
          }
        };

        const start = Date.parse(reservation?.start);
        const end = Date.parse(reservation?.end);
        if (!reservation || typeof reservation.by !== 'string' ||
          !reservation.by || !Number.isFinite(start) || !Number.isFinite(end) ||
          start >= end) {
          unlock();
          return;
        }

        const now = Date.now();
        const isWeekly = reservation.recurrence?.frequency === 'weekly';
        let occurrence = {start: new Date(start), end: new Date(end)};
        if (isWeekly) {
          if (!isValidTimeZone(reservation.recurrence.timeZone)) {
            log.error(`Invalid timezone for reservation ${reservationId}`);
            unlock();
            return;
          }
          try {
            occurrence = getCurrentOrNextWeeklyOccurrence(
              reservation, new Date(now)
            );
          } catch (error) {
            if (!(error instanceof RangeError)) throw error;
            log.error(`Invalid timezone for reservation ${reservationId}`);
            unlock();
            return;
          }
          if (!occurrence) {
            unlock();
            return;
          }
        } else if (now >= end) {
          unlock();
          return;
        }

        const occurrenceStart = occurrence.start.getTime();
        const occurrenceEnd = occurrence.end.getTime();
        const occurrenceIsActive = now >= occurrenceStart && now < occurrenceEnd;
        if (occurrenceIsActive) {
          const message = typeof reservation.message === 'string' ?
            reservation.message : '';
          const lock = this.data.getByTopic(lockTopic);
          if (!lock) {
            this.mqttSync.data.update(lockTopic, {
              by: reservation.by,
              message,
              reservationId,
            });
          } else if (lock.reservationId === reservationId &&
            (lock.by !== reservation.by || lock.message !== message)) {
            this.mqttSync.data.update(lockTopic, {
              by: reservation.by,
              message,
              reservationId,
            });
          } else if (lock.reservationId !== reservationId) {
            log.warn(
              `Reservation ${reservationId} for ${deviceId} started while the robot was already locked by ${lock.by}`
            );
          }
        } else {
          unlock();
        }

        const nextTransition = occurrenceIsActive ? occurrenceEnd : occurrenceStart;
        const delay = Math.min(nextTransition - now, MAX_TIMEOUT);
        const timer = setTimeout(() => {
          timers.delete(key);
          syncReservation({org, deviceId, reservationId},
            this.data.getByTopic(reservationTopic));
        }, delay);
        timers.set(key, timer);
      };

      /** Rechecks a robot's reservations after its lock becomes available. */
      const syncDeviceReservations = (org, deviceId) => {
        const reservations = this.data.getByTopic(
          `/${org}/${deviceId}/${this.fullName}/reservations`
        ) || {};
        Object.entries(reservations).forEach(([reservationId, reservation]) => {
          syncReservation({org, deviceId, reservationId}, reservation);
        });
      };

      this.data.subscribePath(`/+org/+deviceId/${this.fullName}/lock`,
        (lock, key, {org, deviceId}) => {
          if (lock?.by) {
            log.info(`Device ${deviceId} was locked by ${lock.by} in org ${org}`);
          } else {
            log.info(`Device ${deviceId} was unlocked in org ${org}`);
            syncDeviceReservations(org, deviceId);
          }
        });

      this.data.subscribePath(reservationPathPattern,
        (reservation, key, {org, deviceId, reservationId}) => {
          syncReservation({org, deviceId, reservationId}, reservation);
        });

      this.mqttSync.subscribe(lockPattern,
        (err) => err && log.error(err));
      this.mqttSync.publish(lockPattern, {atomic: true});
      this.mqttSync.subscribe(reservationPattern,
        (err) => err && log.error(err));
    });
  }
}

new CloudCapability();
