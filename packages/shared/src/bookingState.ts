import type { BookingStatus } from './types';

const TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  requested: ['driver_assigned', 'cancelled'],
  // A driver may release the job before starting; it then goes back to `requested`.
  driver_assigned: ['driver_arrived', 'requested', 'cancelled'],
  driver_arrived: ['in_progress', 'requested', 'cancelled'],
  in_progress: ['completed'],
  completed: ['paid'],
  paid: [],
  cancelled: [],
};

export function canTransition(from: BookingStatus, to: BookingStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Bookings that occupy a driver and block a customer from booking again. */
export const ACTIVE_STATUSES: BookingStatus[] = ['requested', 'driver_assigned', 'driver_arrived', 'in_progress'];
export const DRIVER_BUSY_STATUSES: BookingStatus[] = ['driver_assigned', 'driver_arrived', 'in_progress'];

export const STATUS_LABEL: Record<BookingStatus, string> = {
  requested: 'Finding a driver',
  driver_assigned: 'Driver on the way',
  driver_arrived: 'Driver has arrived',
  in_progress: 'Trip in progress',
  completed: 'Payment due',
  paid: 'Completed',
  cancelled: 'Cancelled',
};
