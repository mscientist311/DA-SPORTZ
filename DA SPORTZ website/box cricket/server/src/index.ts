import 'dotenv/config'
import { randomInt, timingSafeEqual } from 'node:crypto'
import express, { type NextFunction, type Request, type Response } from 'express'
import { BookingStore, SlotUnavailableError, type BookingInput } from './store.js'
import { WhatsAppService, type WhatsAppProvider } from './whatsapp.js'

const app = express()
const port = Number(process.env.PORT ?? 3001)
const otpSecret = process.env.OTP_SECRET ?? 'local-only-change-this-secret'
const adminToken = process.env.ADMIN_TOKEN ?? (process.env.NODE_ENV === 'production' ? '' : 'local-admin-change-me')
const adminWhatsAppNumber = process.env.ADMIN_WHATSAPP_NUMBER?.trim() || '+10000000000'
const venueName = 'OVERTHROW BOX CRICKET (A UNIT OF DA SPORTZ)'
const venueAddress = 'Chanakyapuri Colony, Safilguda Railway Station, Malkajgiri, Hyderabad, Telangana 500047'
const venueMapsUrl = 'https://www.google.com/maps/search/?api=1&query=DA+SPORTZ%2C+Chanakyapuri+Colony%2C+Safilguda+Railway+Station%2C+Malkajgiri%2C+Hyderabad%2C+Telangana+500047'
const database = new BookingStore(
  process.env.DATABASE_PATH ?? (process.env.VERCEL ? '/tmp/cricket.sqlite' : 'data/cricket.sqlite'),
)
const provider = (process.env.WHATSAPP_PROVIDER ?? 'mock') as WhatsAppProvider
const whatsapp = new WhatsAppService({
  provider,
  twilioAccountSid: process.env.TWILIO_ACCOUNT_SID,
  twilioAuthToken: process.env.TWILIO_AUTH_TOKEN,
  twilioFrom: process.env.TWILIO_WHATSAPP_FROM,
  metaPhoneNumberId: process.env.META_WHATSAPP_PHONE_NUMBER_ID,
  metaAccessToken: process.env.META_WHATSAPP_ACCESS_TOKEN,
  metaApiVersion: process.env.META_WHATSAPP_API_VERSION,
})

app.use(express.json({ limit: '16kb' }))

app.get('/api/slots', (request, response) => {
  const date = String(request.query.date ?? '')
  if (!isValidDate(date)) return response.status(400).json({ error: 'Choose a valid date.' })
  return response.json({ date, slots: database.getSlots(date) })
})

app.get('/api/pricing', (_request, response) => {
  return response.json({ pricing: database.getPricing() })
})

app.post('/api/book/request-otp', async (request, response) => {
  const parsed = parseBookingInput(request.body)
  if (!parsed) return response.status(400).json({ error: 'Check the name, WhatsApp number, date, and requested hours.' })
  const otp = randomInt(100000, 1000000).toString()
  let hold: { id: string; lockExpiresAt: number }
  try {
    hold = database.createHold(parsed, otp, otpSecret)
  } catch (error) {
    if (error instanceof SlotUnavailableError) return response.status(409).json({ error: error.message })
    console.error('Could not create booking hold:', error)
    return response.status(500).json({ error: 'Could not reserve those hours. Please try again.' })
  }

  try {
    await whatsapp.send(parsed.phone, `Your Box Cricket verification code is ${otp}. It expires in 3 minutes.`)
  } catch (error) {
    database.releaseHold(hold.id)
    console.error('WhatsApp delivery failed:', error)
    return response.status(502).json({ error: 'We could not send the WhatsApp code. Your slot has been released.' })
  }
  return response.status(201).json({
    bookingId: hold.id,
    expiresAt: hold.lockExpiresAt,
    ...(provider === 'mock' ? { devOtp: otp } : {}),
  })
})

app.post('/api/book/verify-otp', async (request, response) => {
  const bookingId = typeof request.body?.bookingId === 'string' ? request.body.bookingId : ''
  const otp = typeof request.body?.otp === 'string' ? request.body.otp : ''
  if (!bookingId || !/^\d{6}$/.test(otp)) return response.status(400).json({ error: 'Enter the 6-digit code.' })
  const result = database.verifyOtp(bookingId, otp, otpSecret)
  if (!result.ok || !result.booking) return response.status(400).json({ error: result.message })
  const booking = result.booking
  const timeRange = formatSlotRange(booking.date, booking.slotHours, booking.slotDates)
  const confirmation = `Booking confirmed for ${booking.name}: ${timeRange} (${booking.durationHours} hour${booking.durationHours === 1 ? '' : 's'}). Total amount: ₹${booking.totalAmount.toLocaleString('en-IN')}. Venue: ${venueName}. Address: ${venueAddress}. Directions: ${venueMapsUrl}.`
  const adminAlert = `🏏 NEW BOOKING ALERT — OVER THROW BOX CRICKET! Customer: ${booking.name}, Phone: ${booking.phone}, Slot: ${timeRange}, Duration: ${booking.durationHours} hr(s), Total Amount: ₹${booking.totalAmount.toLocaleString('en-IN')}.`
  let messageWarning: string | undefined
  const [customerDelivery, adminDelivery] = await Promise.allSettled([
    whatsapp.send(booking.phone, confirmation),
    whatsapp.send(adminWhatsAppNumber, adminAlert),
  ])
  if (customerDelivery.status === 'rejected') {
    console.error('Customer confirmation WhatsApp delivery failed:', customerDelivery.reason)
    messageWarning = 'Your booking is confirmed, but the WhatsApp confirmation could not be sent.'
  }
  if (adminDelivery.status === 'rejected') console.error('Admin booking WhatsApp alert failed:', adminDelivery.reason)
  return response.json({ booking, message: messageWarning ?? 'Booking confirmed.' })
})

app.get('/api/admin/bookings', requireAdmin, (_request, response) => {
  return response.json({ bookings: database.listBookings() })
})

app.get('/api/admin/earnings', requireAdmin, (request, response) => {
  const date = String(request.query.date ?? '')
  const month = String(request.query.month ?? '')
  if (!isValidDate(date) || !isValidMonth(month)) {
    return response.status(400).json({ error: 'Choose a valid date and month.' })
  }
  return response.json({ earnings: database.getEarnings(date, month) })
})

app.get('/api/admin/notifications', requireAdmin, (request, response) => {
  const since = request.query.since === undefined ? Date.now() - 24 * 60 * 60 * 1000 : Number(request.query.since)
  if (!Number.isSafeInteger(since) || since < 0) return response.status(400).json({ error: 'Choose a valid notification timestamp.' })
  return response.json({ notifications: database.listNotifications(since) })
})

app.post('/api/admin/bookings/:id/cancel', requireAdmin, (request, response) => {
  const bookingId = String(request.params.id ?? '')
  if (!database.cancelBooking(bookingId)) return response.status(409).json({ error: 'That confirmed booking could not be cancelled.' })
  return response.json({ message: 'Booking cancelled and hours released.' })
})

app.post('/api/admin/bookings/:id/reschedule', requireAdmin, (request, response) => {
  const bookingId = String(request.params.id ?? '')
  const { date, startHour, durationHours } = request.body ?? {}
  if (!isValidDate(date) || !Number.isInteger(startHour) || startHour < 0 || startHour > 23 ||
    !Number.isInteger(durationHours) || durationHours < 1 || durationHours > 5) {
    return response.status(400).json({ error: 'Choose a valid date, start hour, and duration.' })
  }
  if (!database.rescheduleBooking(bookingId, date, startHour, durationHours)) {
    return response.status(409).json({ error: 'That booking could not be rescheduled because it no longer exists or the selected hours are unavailable.' })
  }
  return response.json({ message: 'Booking rescheduled.' })
})

app.post('/api/admin/bookings/:id/extend', requireAdmin, (request, response) => {
  const bookingId = String(request.params.id ?? '')
  const additionalHours = request.body?.additionalHours
  if (!Number.isInteger(additionalHours) || additionalHours < 1 || additionalHours > 5) {
    return response.status(400).json({ error: 'Choose a valid extension duration.' })
  }
  if (!database.extendBooking(bookingId, additionalHours)) {
    return response.status(409).json({ error: 'That booking could not be extended because it is not confirmed, exceeds 5 hours, or the next hours are unavailable.' })
  }
  return response.json({ message: 'Booking extended and pricing recalculated.' })
})

app.put('/api/admin/pricing', requireAdmin, (request, response) => {
  const body = request.body ?? {}
  const pricing = {
    dayRate: body.dayRate,
    nightRate: body.nightRate,
    discountType: body.discountType,
    discountValue: body.discountValue,
    showStrikethrough: body.showStrikethrough,
  }
  if (!Number.isSafeInteger(pricing.dayRate) || pricing.dayRate < 0 ||
    !Number.isSafeInteger(pricing.nightRate) || pricing.nightRate < 0 ||
    !['PERCENTAGE', 'FIXED'].includes(pricing.discountType) ||
    !Number.isSafeInteger(pricing.discountValue) || pricing.discountValue < 0 ||
    (pricing.discountType === 'PERCENTAGE' && pricing.discountValue > 100) ||
    typeof pricing.showStrikethrough !== 'boolean') {
    return response.status(400).json({ error: 'Enter valid rates and discount settings.' })
  }
  database.updatePricing(pricing)
  return response.json({ pricing: database.getPricing(), message: 'Pricing settings saved.' })
})

app.post('/api/admin/block-slot', requireAdmin, (request, response) => {
  const { date, hour, action } = request.body ?? {}
  if (!isValidDate(date) || !Number.isInteger(hour) || hour < 0 || hour > 23 || !['block', 'unblock'].includes(action)) {
    return response.status(400).json({ error: 'Choose a valid date, hour, and block action.' })
  }
  const changed = database.setBlocked(date, hour, action === 'block')
  if (!changed) return response.status(409).json({ error: 'That hour is booked, held, or already has the requested state.' })
  return response.json({ message: action === 'block' ? 'Hour blocked.' : 'Hour unblocked.' })
})

app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
  console.error('Unhandled API error:', error)
  return response.status(500).json({ error: 'An unexpected server error occurred.' })
})

if (!process.env.VERCEL) {
  app.listen(port, () => console.info(`Booking API listening on http://localhost:${port} (${provider} WhatsApp mode)`))
}

export default app

function requireAdmin(request: Request, response: Response, next: NextFunction): void {
  const supplied = request.header('x-admin-token') ?? ''
  const expected = adminToken
  const suppliedBytes = Buffer.from(supplied)
  const expectedBytes = Buffer.from(expected)
  if (!expected || suppliedBytes.length !== expectedBytes.length || !timingSafeEqual(suppliedBytes, expectedBytes)) {
    response.status(401).json({ error: 'Admin access token is missing or invalid.' })
    return
  }
  next()
}

function parseBookingInput(value: unknown): BookingInput | null {
  if (!value || typeof value !== 'object') return null
  const body = value as Record<string, unknown>
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const phone = typeof body.phone === 'string' ? body.phone.replace(/[\s()-]/g, '') : ''
  const date = typeof body.date === 'string' ? body.date : ''
  const startHour = body.startHour
  const durationHours = body.durationHours
  if (name.length < 2 || name.length > 80 || !/^\+?[1-9]\d{7,14}$/.test(phone) || !isValidDate(date)) return null
  if (Array.isArray(body.hours)) {
    const hours = [...new Set(body.hours)]
    if (!hours.length || hours.length > 5 || hours.some((hour) => !Number.isInteger(hour) || (hour as number) < 0 || (hour as number) > 23)) return null
    const slotDates = Array.isArray(body.slotDates) ? body.slotDates : undefined
    if (slotDates && (slotDates.length !== hours.length || slotDates.some((slotDate) => !isValidDate(slotDate)))) return null
    return { name, phone, date, startHour: hours[0] as number, durationHours: hours.length, hours: hours as number[], slotDates: slotDates as string[] | undefined }
  }
  if (!Number.isInteger(startHour) || !Number.isInteger(durationHours)) return null
  const start = startHour as number
  const duration = durationHours as number
  if (start < 0 || start > 23 || duration < 1 || duration > 5) return null
  return { name, phone, date, startHour: start, durationHours: duration }
}

function isValidDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value
}

function formatHour(hour: number): string {
  const normalized = hour % 24
  const suffix = normalized >= 12 ? 'PM' : 'AM'
  const twelveHour = normalized % 12 || 12
  return `${twelveHour}:00 ${suffix}`
}

function formatSlotRange(date: string, hours: number[], dates: string[]): string {
  const startDate = dates[0] ?? date
  const endDate = dates.at(-1) ?? date
  const endHour = ((hours.at(-1) ?? 0) + 1) % 24
  const start = `${startDate} ${formatHour(hours[0] ?? 0)}`
  const end = `${endDate} ${formatHour(endHour)}`
  return `${start} – ${end}`
}

function isValidMonth(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return false
  const date = new Date(`${value}-01T00:00:00.000Z`)
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 7) === value
}