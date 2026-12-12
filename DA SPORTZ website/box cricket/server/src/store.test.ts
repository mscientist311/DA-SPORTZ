import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, it } from 'node:test'
import Database from 'better-sqlite3'
import { BookingStore, SlotUnavailableError } from './store.js'

const secret = 'test-secret'
const input = { name: 'Asha Rao', phone: '+919876543210', date: '2026-11-06', startHour: 15, durationHours: 2 }
let now = Date.parse('2026-11-06T09:00:00.000Z')
let store: BookingStore | undefined
let temporaryDirectory: string | undefined

afterEach(() => {
  store?.close()
  store = undefined
  if (temporaryDirectory) rmSync(temporaryDirectory, { recursive: true, force: true })
  temporaryDirectory = undefined
})

describe('booking slot holds', () => {
  it('rejects a second overlapping request while the first hold is active', () => {
    store = new BookingStore(':memory:', () => now)
    store.createHold(input, '123456', secret)
    assert.throws(() => store!.createHold({ ...input, name: 'Person B' }, '654321', secret), SlotUnavailableError)
  })

  it('makes an expired hold available to another customer', () => {
    store = new BookingStore(':memory:', () => now)
    store.createHold(input, '123456', secret)
    now += 3 * 60 * 1000 + 1
    const second = store.createHold({ ...input, name: 'Person B' }, '654321', secret)
    assert.ok(second.id)
  })

  it('confirms only with the correct OTP while the hold is still owned and active', () => {
    store = new BookingStore(':memory:', () => now)
    const hold = store.createHold(input, '123456', secret)
    assert.equal(store.verifyOtp(hold.id, '000000', secret).ok, false)
    const result = store.verifyOtp(hold.id, '123456', secret)
    assert.equal(result.ok, true)
    assert.equal(result.booking?.status, 'CONFIRMED')
    assert.equal(result.booking?.totalAmount, 1600)
    assert.equal(result.booking?.confirmedAt, now)
    assert.deepEqual(store.getSlots(input.date).filter((slot) => slot.hour >= 15 && slot.hour < 17).map((slot) => slot.status), ['CONFIRMED', 'CONFIRMED'])
    assert.equal(store.listNotifications(now - 1)[0].totalAmount, 1600)
    const earnings = store.getEarnings(input.date, '2026-11')
    assert.deepEqual(earnings.daily, { totalAmount: 1600, bookingCount: 1, totalHours: 2 })
    assert.deepEqual(earnings.monthly, { totalAmount: 1600, bookingCount: 1, totalHours: 2 })
    assert.equal(earnings.monthlyDayAmount, 1600)
    assert.equal(earnings.monthlyNightAmount, 0)
  })

  it('prices explicit selected hours independently across day and night tiers', () => {
    store = new BookingStore(':memory:', () => now)
    const hold = store.createHold({ ...input, startHour: 16, durationHours: 2, hours: [16, 23] }, '123456', secret)
    const result = store.verifyOtp(hold.id, '123456', secret)
    assert.equal(result.booking?.totalAmount, 2000)
    assert.deepEqual(result.booking?.slotHours, [16, 23])
  })

  it('applies day rates from 6 AM to 6 PM and night rates for all other hours', () => {
    store = new BookingStore(':memory:', () => now)
    store.updatePricing({
      dayRate: 1000,
      nightRate: 2000,
      discountType: 'PERCENTAGE',
      discountValue: 0,
      showStrikethrough: false,
    })
    const hold = store.createHold({ ...input, startHour: 5, durationHours: 4, hours: [5, 6, 17, 18] }, '123456', secret)
    const result = store.verifyOtp(hold.id, '123456', secret)
    assert.equal(result.booking?.baseAmount, 6000)
    assert.deepEqual(result.booking?.slotPrices, [2000, 1000, 1000, 2000])
    assert.equal(result.booking?.totalAmount, 6000)
    const report = store.getEarnings(input.date, '2026-11')
    assert.equal(report.monthlyDayAmount, 2000)
    assert.equal(report.monthlyNightAmount, 4000)
  })

  it('includes and books the 11 PM to midnight operating slot', () => {
    store = new BookingStore(':memory:', () => now)
    const slots = store.getSlots(input.date)
    assert.equal(slots.length, 24)
    assert.deepEqual(slots.at(-1), { hour: 23, status: 'AVAILABLE' })
    const hold = store.createHold({ ...input, startHour: 23, durationHours: 1 }, '123456', secret)
    const result = store.verifyOtp(hold.id, '123456', secret)
    assert.equal(result.booking?.totalAmount, 1200)
    assert.deepEqual(result.booking?.slotHours, [23])
  })

  it('books consecutive hours across midnight and records the next calendar date', () => {
    store = new BookingStore(':memory:', () => now)
    const hold = store.createHold({ ...input, startHour: 23, durationHours: 3 }, '123456', secret)
    const result = store.verifyOtp(hold.id, '123456', secret)
    assert.equal(result.booking?.totalAmount, 3600)
    assert.deepEqual(result.booking?.slotHours, [23, 0, 1])
    assert.deepEqual(result.booking?.slotDates, [input.date, '2026-11-07', '2026-11-07'])
    assert.deepEqual(store.getSlots(input.date).at(-1), { hour: 23, status: 'CONFIRMED' })
    assert.deepEqual(store.getSlots('2026-11-07').slice(0, 2).map((slot) => slot.status), ['CONFIRMED', 'CONFIRMED'])
  })

  it('applies saved rates and percentage discounts to new bookings', () => {
    store = new BookingStore(':memory:', () => now)
    store.updatePricing({
      dayRate: 1000,
      nightRate: 2000,
      discountType: 'PERCENTAGE',
      discountValue: 10,
      showStrikethrough: true,
    })
    const hold = store.createHold({ ...input, startHour: 15, durationHours: 2 }, '123456', secret)
    const result = store.verifyOtp(hold.id, '123456', secret)
    assert.equal(result.booking?.baseAmount, 2000)
    assert.equal(result.booking?.discountAmount, 200)
    assert.equal(result.booking?.totalAmount, 1800)
    const report = store.getEarnings(input.date, '2026-11')
    assert.equal(report.monthly.totalAmount, 1800)
    assert.equal(report.monthlyDayAmount, 1800)
    assert.equal(report.monthlyNightAmount, 0)
    assert.deepEqual(store.getPricing(), {
      dayRate: 1000,
      nightRate: 2000,
      discountType: 'PERCENTAGE',
      discountValue: 10,
      showStrikethrough: true,
    })
  })

  it('reschedules confirmed bookings transactionally and rejects occupied hours', () => {
    store = new BookingStore(':memory:', () => now)
    const first = store.createHold(input, '123456', secret)
    store.verifyOtp(first.id, '123456', secret)
    const second = store.createHold({ ...input, startHour: 20, durationHours: 1 }, '654321', secret)
    store.verifyOtp(second.id, '654321', secret)
    assert.equal(store.rescheduleBooking(first.id, input.date, 20, 1), false)
    assert.equal(store.rescheduleBooking(first.id, '2026-11-07', 0, 2), true)
    const moved = store.listBookings().find((booking) => booking.id === first.id)
    assert.equal(moved?.date, '2026-11-07')
    assert.deepEqual(moved?.slotHours, [0, 1])
    assert.deepEqual(moved?.slotDates, ['2026-11-07', '2026-11-07'])
    assert.equal(moved?.totalAmount, 2400)
  })

  it('extends an upcoming booking into free consecutive hours and recalculates pricing', () => {
    store = new BookingStore(':memory:', () => now)
    const hold = store.createHold({ ...input, startHour: 23, durationHours: 1 }, '123456', secret)
    store.verifyOtp(hold.id, '123456', secret)
    store.updatePricing({
      dayRate: 900,
      nightRate: 1500,
      discountType: 'FIXED',
      discountValue: 100,
      showStrikethrough: true,
    })
    assert.equal(store.extendBooking(hold.id, 2), true)
    const extended = store.listBookings()[0]
    assert.equal(extended.durationHours, 3)
    assert.deepEqual(extended.slotHours, [23, 0, 1])
    assert.deepEqual(extended.slotDates, [input.date, '2026-11-07', '2026-11-07'])
    assert.equal(extended.baseAmount, 4500)
    assert.equal(extended.discountAmount, 100)
    assert.equal(extended.totalAmount, 4400)
  })

  it('migrates existing daytime slot constraints to 24-hour slot storage', () => {
    temporaryDirectory = mkdtempSync(join(tmpdir(), 'box-cricket-migration-'))
    const path = join(temporaryDirectory, 'legacy.sqlite')
    const legacy = new Database(path)
    legacy.exec(`
      CREATE TABLE bookings (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL, date TEXT NOT NULL,
        start_hour INTEGER NOT NULL, duration_hours INTEGER NOT NULL CHECK(duration_hours BETWEEN 1 AND 18),
        slot_hours TEXT NOT NULL DEFAULT '[]', total_amount INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL CHECK(status IN ('PENDING_OTP', 'CONFIRMED', 'CANCELLED', 'EXPIRED')),
        otp_hash TEXT NOT NULL, otp_attempts INTEGER NOT NULL DEFAULT 0, lock_expires_at INTEGER,
        created_at INTEGER NOT NULL, confirmed_at INTEGER
      );
      CREATE TABLE slots (
        id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, hour INTEGER NOT NULL CHECK(hour BETWEEN 6 AND 23),
        status TEXT NOT NULL CHECK(status IN ('AVAILABLE', 'PENDING_OTP', 'CONFIRMED', 'BLOCKED')),
        booking_id TEXT REFERENCES bookings(id), lock_expires_at INTEGER, UNIQUE(date, hour)
      );
    `)
    legacy.close()
    store = new BookingStore(path, () => now)
    assert.equal(store.getSlots(input.date).length, 24)
    assert.ok(store.createHold({ ...input, startHour: 0, durationHours: 1 }, '123456', secret).id)
  })

  it('does not confirm an expired OTP hold', () => {
    store = new BookingStore(':memory:', () => now)
    const hold = store.createHold(input, '123456', secret)
    now += 3 * 60 * 1000 + 1
    assert.equal(store.verifyOtp(hold.id, '123456', secret).ok, false)
    assert.deepEqual(store.getSlots(input.date).filter((slot) => slot.hour >= 15 && slot.hour < 17).map((slot) => slot.status), ['AVAILABLE', 'AVAILABLE'])
  })

  it('blocks and reopens available hours without disturbing active holds', () => {
    store = new BookingStore(':memory:', () => now)
    assert.equal(store.setBlocked(input.date, 15, true), true)
    assert.equal(store.getSlots(input.date).find((slot) => slot.hour === 15)?.status, 'BLOCKED')
    assert.throws(() => store!.createHold(input, '123456', secret), SlotUnavailableError)
    assert.equal(store.setBlocked(input.date, 15, false), true)
    const hold = store.createHold(input, '123456', secret)
    assert.equal(store.setBlocked(input.date, 15, true), false)
    assert.equal(store.verifyOtp(hold.id, '123456', secret).ok, true)
  })

  it('releases confirmed hours when an admin cancels a booking', () => {
    store = new BookingStore(':memory:', () => now)
    const hold = store.createHold(input, '123456', secret)
    store.verifyOtp(hold.id, '123456', secret)
    assert.equal(store.cancelBooking(hold.id), true)
    assert.deepEqual(store.getSlots(input.date).filter((slot) => slot.hour >= 15 && slot.hour < 17).map((slot) => slot.status), ['AVAILABLE', 'AVAILABLE'])
    assert.equal(store.listBookings()[0].status, 'CANCELLED')
    assert.deepEqual(store.getEarnings(input.date, '2026-11').daily, { totalAmount: 0, bookingCount: 0, totalHours: 0 })
    assert.ok(store.createHold({ ...input, name: 'Next Player' }, '654321', secret).id)
  })
})