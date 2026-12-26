export { registerCustomer, getOrCreateCustomerForUser, findMergeableCustomers } from './application/registration';
export {
  recordConsents, hasConsent, hasMarketingConsent, MARKETING_CHANNELS, getMarketingPreferences, setMarketingPreferences, unsubscribeUrl, isValidUnsubscribe, unsubscribe,
  countEmailAudience, emailAudiencePage,
  type ConsentPurpose, type MarketingChannel,
} from './application/consents';
export { createWebCustomer } from './application/guests';
export { customerCredit, setCustomerCredit, type CustomerCredit } from './application/credit';
export { deleteCustomer } from './application/removal';
export { listAddresses, getAddress, saveAddress, archiveAddress, type AddressInput } from './application/addresses';
export { listCustomerVehicles, saveCustomerVehicle, archiveCustomerVehicle, normalizePlate, type CustomerVehicleInput, type Fuel } from './application/vehicles';
export {
  listCustomers, getCustomer, saveCustomer, saveAddressForCustomer, archiveAddressForCustomer, saveVehicleForCustomer, archiveVehicleForCustomer,
  getBillingIdentity, CUSTOMER_SOURCES, CONSENT_LABELS, type CustomerInput,
} from './application/admin';
