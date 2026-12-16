/**
 * Helpers for displaying single- or multi-service appointment bookings.
 * Falls back to `appt.services` for legacy single-service rows.
 */
export function formatApptServices(appt) {
  if (Array.isArray(appt?.selected_services) && appt.selected_services.length > 0) {
    return appt.selected_services.map(s => s.name).filter(Boolean).join(' + ')
  }
  return appt?.services?.name || ''
}

export function getApptTotalPrice(appt) {
  if (appt?.total_price != null) return Number(appt.total_price)
  if (Array.isArray(appt?.selected_services) && appt.selected_services.length > 0) {
    return appt.selected_services.reduce((sum, s) => sum + Number(s.final_price ?? s.price ?? 0), 0)
  }
  return appt?.services?.price != null ? Number(appt.services.price) : null
}
