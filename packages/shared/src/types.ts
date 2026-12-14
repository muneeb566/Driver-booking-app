export type Role = 'customer' | 'driver' | 'admin';
export type Transmission = 'manual' | 'automatic';
export type CarType = 'hatchback' | 'sedan' | 'suv' | 'luxury';
export type DriverStatus = 'draft' | 'pending' | 'approved' | 'rejected' | 'suspended';
export type BookingStatus =
  | 'requested'
  | 'driver_assigned'
  | 'driver_arrived'
  | 'in_progress'
  | 'completed'
  | 'paid'
  | 'cancelled';

export const CAR_TYPES: CarType[] = ['hatchback', 'sedan', 'suv', 'luxury'];
export const DRIVER_DOC_TYPES = ['license_front', 'license_back', 'id_proof', 'photo'] as const;
export type DriverDocType = (typeof DRIVER_DOC_TYPES)[number];

/** All money is stored as integer paise. */
export interface PricingConfig {
  /** Fare covering the first `baseMinutes` of a booking. */
  baseFarePaise: number;
  baseMinutes: number;
  /** Charged per started 15-minute block beyond baseMinutes. */
  extraPer15MinPaise: number;
  /** Flat surcharge if any part of the trip falls in night hours (IST). */
  nightSurchargePaise: number;
  nightStartHour: number;
  nightEndHour: number;
  /** Platform share of the total, 0–100. */
  commissionPct: number;
  minBookingHours: number;
  maxBookingHours: number;
  /** Drivers within this distance of pickup get the request. */
  matchRadiusKm: number;
  /** After this many seconds without acceptance, ops is alerted to assign manually. */
  offerTimeoutSec: number;
}

export interface FareBreakdown {
  durationMinutes: number;
  billedMinutes: number;
  baseFarePaise: number;
  extraMinutes: number;
  extraFarePaise: number;
  nightSurchargePaise: number;
  totalPaise: number;
  commissionPaise: number;
  driverEarningPaise: number;
}

export interface User {
  id: number;
  role: Role;
  name: string | null;
  email: string | null;
  phone: string | null;
  phoneVerified: boolean;
}

export interface DriverProfile {
  status: DriverStatus;
  licenseNumber: string | null;
  licenseExpiry: string | null;
  drivesManual: boolean;
  drivesAutomatic: boolean;
  isOnline: boolean;
  reviewNote: string | null;
  rating: number | null;
  ratingCount: number;
  documents: { id: number; docType: DriverDocType; uploadedAt: number }[];
}

export interface Car {
  id: number;
  make: string;
  model: string;
  regNumber: string;
  transmission: Transmission;
  carType: CarType;
}

export interface PersonSummary {
  id: number;
  name: string | null;
  phone: string | null;
  rating?: number | null;
}

export interface Booking {
  id: number;
  status: BookingStatus;
  car: Car;
  pickupAddress: string;
  pickupLat: number;
  pickupLng: number;
  pickupNotes: string | null;
  estimatedHours: number;
  estimatePaise: number;
  fare: FareBreakdown | null;
  customer: PersonSummary | null;
  driver: PersonSummary | null;
  /** Only sent to the customer, and only while it is needed. */
  startOtp?: string;
  endOtp?: string;
  createdAt: number;
  assignedAt: number | null;
  arrivedAt: number | null;
  startedAt: number | null;
  endedAt: number | null;
  paidAt: number | null;
  cancelledAt: number | null;
  cancelledBy: Role | null;
  cancelReason: string | null;
  rating: number | null;
  feedback: string | null;
  payoutId: number | null;
}

export interface PublicConfig {
  googleClientId: string | null;
  /** Product analytics; null when POSTHOG_KEY is not set. */
  posthog: { key: string; host: string } | null;
  razorpayKeyId: string | null;
  devMode: boolean;
  serviceArea: { name: string; lat: number; lng: number; radiusKm: number };
  pricing: PricingConfig;
}
