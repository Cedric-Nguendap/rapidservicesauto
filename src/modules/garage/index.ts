export { listServices, getService, listPublicServices, getPublicService, saveService, deleteService, type ServiceInput, type GarageService } from './application/services';
export {
  getOpeningHours, saveOpeningHours, listClosures, addClosure, deleteClosure, listResources, saveResource, deleteResource, getBookingRules, getAvailability, type AvailabilityResult,
} from './application/planning';
export { WEEKDAYS, localDay, localInstant, addDays, isoWeekday, type OpeningRange, type DaySlots } from './domain/availability';
export { PRICING_TYPES, RESOURCE_TYPES, formatDuration, type PricingType, type ResourceType } from './domain/services';
export {
  bookAppointment, createStaffAppointment, confirmAppointment, proposeAppointment, changeAppointmentStatus, saveAppointmentNotes, listAppointments, seesOnlyOwnAppointments,
  getAppointment, getAppointmentForCustomer, listCustomerAppointments, respondToProposal, cancelMyAppointment, countPendingAppointments,
  sendAppointmentReminders, appointmentDate, appointmentUrl, APPOINTMENT_VIEWS, type AppointmentView, type BookingInput, type StaffAppointmentInput,
} from './application/appointments';
export { APPOINTMENT_STATUSES, APPOINTMENT_SOURCES, type AppointmentStatus } from './domain/appointments';
