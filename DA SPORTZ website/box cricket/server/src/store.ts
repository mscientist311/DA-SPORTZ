import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import Database from 'better-sqlite3'

export type SlotStatus = 'AVAILABLE' | 'PENDING_OTP' | 'CONFIRMED' | 'BLOCKED'
export type BookingStatus = 'PENDING_OTP' | 'CONFIRMED' | 'CANCELLED' | 'EXPIRED'
export const DAY_RATE = 800
export const NIGHT_RATE = 1200

export function rateForHour(hour: number): number {
  return hour >= 18 || hour < 6 ? NIGHT_RATE : DAY_RATE
}

export interface BookingInput {
  name: string
  phone: string
  date: string
  startHour: number
  durationHours: number
  hours?: number[]
  slotDates?: string[]
}

export interface BookingRecord extends BookingInput {
  id: string
  status: BookingStatus
  totalAmount: number
  slotHours: number[]
  slotDates: string[]
  slotPrices: number[]
  baseAmount: number
  discountAmount: number
  createdAt: number
  confirmedAt: number | null
  lockExpiresAt: number | null
}

export interface PricingConfig {
  dayRate: number
  nightRate: number
  discountType: 'PERCENTAGE' | 'FIXED'
  discountValue: number
  showStrikethrough: boolean
}

export interface SlotRecord {
  hour: number
  status: SlotStatus
}

export interface EarningsSummary {
  totalAmount: number
  bookingCount: number
  totalHours: number
}

export interface EarningsReport {
  date: string
  month: string
  daily: EarningsSummary
  monthly: EarningsSummary
  monthlyDayAmount: number
  monthlyNightAmount: number
}

export class SlotUnavailableError extends Error {
  constructor() {
    super('This slot is currently being booked by another user or is already taken.')
  }
}

export class BookingStore {
  readonly db: Database.Database

  constructor(path = 'data/cricket.sqlite', private readonly now = () => Date.now()) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
    this.db = new Database(path)
    this.db.pragma('journal_mode = WAL')
    this.db.pragma('foreign_keys = ON')
    this.db.pragma('busy_timeout = 5000')
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS bookings (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        phone TEXT NOT NULL,
        date TEXT NOT NULL,
        start_hour INTEGER NOT NULL,
        duration_hours INTEGER NOT NULL CHECK(duration_hours BETWEEN 1 AND 5),
        slot_hours TEXT NOT NULL DEFAULT '[]',
        slot_dates TEXT NOT NULL DEFAULT '[]',
        slot_prices TEXT NOT NULL DEFAULT '[]',
        total_amount INTEGER NOT NULL DEFAULT 0,
        base_amount INTEGER NOT NULL DEFAULT 0,
        discount_amount INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL CHECK(status IN ('PENDING_OTP', 'CONFIRMED', 'CANCELLED', 'EXPIRED')),
        otp_hash TEXT NOT NULL,
        otp_attempts INTEGER NOT NULL DEFAULT 0,
        lock_expires_at INTEGER,
        created_at INTEGER NOT NULL,
        confirmed_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS slots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        date TEXT NOT NULL,
        hour INTEGER NOT NULL CHECK(hour BETWEEN 0 AND 23),
        status TEXT NOT NULL CHECK(status IN ('AVAILABLE', 'PENDING_OTP', 'CONFIRMED', 'BLOCKED')),
        booking_id TEXT REFERENCES bookings(id),
        lock_expires_at INTEGER,
        UNIQUE(date, hour)
      );
    `)
    const bookingColumns = this.db.pragma('table_info(bookings)') as { name: string }[]
    if (!bookingColumns.some((column) => column.name === 'total_amount')) {
      this.db.exec('ALTER TABLE bookings ADD COLUMN total_amount INTEGER NOT NULL DEFAULT 0')
    }
    if (!bookingColumns.some((column) => column.name === 'confirmed_at')) {
      this.db.exec('ALTER TABLE bookings ADD COLUMN confirmed_at INTEGER')
    }
    if (!bookingColumns.some((column) => column.name === 'slot_hours')) {
      this.db.exec("ALTER TABLE bookings ADD COLUMN slot_hours TEXT NOT NULL DEFAULT '[]'")
    }
    if (!bookingColumns.some((column) => column.name === 'slot_dates')) {
      this.db.exec("ALTER TABLE bookings ADD COLUMN slot_dates TEXT NOT NULL DEFAULT '[]'")
    }
    if (!bookingColumns.some((column) => column.name === 'slot_prices')) {
      this.db.exec("ALTER TABLE bookings ADD COLUMN slot_prices TEXT NOT NULL DEFAULT '[]'")
    }
    if (!bookingColumns.some((column) => column.name === 'base_amount')) {
      this.db.exec('ALTER TABLE bookings ADD COLUMN base_amount INTEGER NOT NULL DEFAULT 0')
    }
    if (!bookingColumns.some((column) => column.name === 'discount_amount')) {
      this.db.exec('ALTER TABLE bookings ADD COLUMN discount_amount INTEGER NOT NULL DEFAULT 0')
    }
    this.migrateBookingConstraints()
    this.migrateSlotConstraints()
    this.backfillBookingPricing()
    this.db.exec(`CREATE TABLE IF NOT EXISTS pricing_config (
        id INTEGER PRIMARY KEY CHECK(id = 1),
        day_rate INTEGER NOT NULL,
        night_rate INTEGER NOT NULL,
        discount_type TEXT NOT NULL CHECK(discount_type IN ('PERCENTAGE', 'FIXED')),
        discount_value INTEGER NOT NULL,
        show_strikethrough INTEGER NOT NULL CHECK(show_strikethrough IN (0, 1))
      );
      INSERT OR IGNORE INTO pricing_config (id, day_rate, night_rate, discount_type, discount_value, show_strikethrough)
        VALUES (1, ${DAY_RATE}, ${NIGHT_RATE}, 'PERCENTAGE', 0, 0);
      CREATE INDEX IF NOT EXISTS idx_bookings_date_status ON bookings(date, status);
      CREATE INDEX IF NOT EXISTS idx_slots_booking_id ON slots(booking_id);`)
  }

  private migrateBookingConstraints(): void {
    const schema = this.db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'bookings'").get() as { sql: string } | undefined
    if (schema?.sql.includes('BETWEEN 1 AND 5')) return
    this.db.pragma('foreign_keys = OFF')
    try {
      this.db.exec(`BEGIN IMMEDIATE;
        CREATE TABLE bookings_new (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL, date TEXT NOT NULL,
          start_hour INTEGER NOT NULL,
          duration_hours INTEGER NOT NULL CHECK(duration_hours BETWEEN 1 AND 5),
          slot_hours TEXT NOT NULL DEFAULT '[]', slot_dates TEXT NOT NULL DEFAULT '[]',
          slot_prices TEXT NOT NULL DEFAULT '[]',
          total_amount INTEGER NOT NULL DEFAULT 0, base_amount INTEGER NOT NULL DEFAULT 0,
          discount_amount INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL CHECK(status IN ('PENDING_OTP', 'CONFIRMED', 'CANCELLED', 'EXPIRED')),
          otp_hash TEXT NOT NULL, otp_attempts INTEGER NOT NULL DEFAULT 0, lock_expires_at INTEGER,
          created_at INTEGER NOT NULL, confirmed_at INTEGER
        );
        INSERT INTO bookings_new (id, name, phone, date, start_hour, duration_hours, slot_hours, slot_dates, slot_prices,
          total_amount, base_amount, discount_amount, status,
          otp_hash, otp_attempts, lock_expires_at, created_at, confirmed_at)
        SELECT id, name, phone, date, start_hour, duration_hours, slot_hours, slot_dates, slot_prices,
          total_amount, base_amount, discount_amount, status,
          otp_hash, otp_attempts, lock_expires_at, created_at, confirmed_at FROM bookings;
        DROP TABLE bookings;
        ALTER TABLE bookings_new RENAME TO bookings;
        COMMIT;`)
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    } finally {
      this.db.pragma('foreign_keys = ON')
    }
  }

  private migrateSlotConstraints(): void {
    const schema = this.db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'slots'").get() as { sql: string } | undefined
    if (schema?.sql.includes('BETWEEN 0 AND 23')) return
    this.db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE slots_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL,
        hour INTEGER NOT NULL CHECK(hour BETWEEN 0 AND 23),
        status TEXT NOT NULL CHECK(status IN ('AVAILABLE', 'PENDING_OTP', 'CONFIRMED', 'BLOCKED')),
        booking_id TEXT REFERENCES bookings(id), lock_expires_at INTEGER,
        UNIQUE(date, hour)
      );
      INSERT INTO slots_new (id, date, hour, status, booking_id, lock_expires_at)
        SELECT id, date, hour, status, booking_id, lock_expires_at FROM slots;
      DROP TABLE slots;
      ALTER TABLE slots_new RENAME TO slots;
      COMMIT;`)
  }

  private backfillBookingPricing(): void {
    const rows = this.db.prepare("SELECT id, date, start_hour, duration_hours, slot_hours, slot_dates FROM bookings WHERE slot_dates = '[]' OR slot_hours = '[]' OR slot_prices = '[]'").all() as { id: string; date: string; start_hour: number; duration_hours: number; slot_hours: string; slot_dates: string }[]
    const update = this.db.prepare('UPDATE bookings SET slot_hours = ?, slot_dates = ?, slot_prices = ?, total_amount = ?, base_amount = ? WHERE id = ?')
    for (const row of rows) {
      let hours: number[] = []
      try {
        const parsed: unknown = JSON.parse(row.slot_hours)
        if (Array.isArray(parsed) && parsed.every((hour) => Number.isInteger(hour) && hour >= 0 && hour <= 23)) hours = parsed
      } catch { /* Older records are reconstructed from their original continuous range. */ }
      const slots = hours.length
        ? hours.map((hour, index) => ({ hour, date: row.date, index }))
        : Array.from({ length: row.duration_hours }, (_, index) => {
          const date = addDays(row.date, Math.floor((row.start_hour + index) / 24))
          return { hour: (row.start_hour + index) % 24, date, index }
        })
      const slotDates = slots.map((slot) => slot.date)
      const baseAmount = hours.reduce((total, hour) => total + rateForHour(hour), 0)
      const slotHours = hours.length ? hours : slots.map((slot) => slot.hour)
      const slotPrices = slotHours.map((hour) => rateForHour(hour))
      update.run(JSON.stringify(slotHours), JSON.stringify(slotDates), JSON.stringify(slotPrices),
        row.duration_hours === hours.length ? baseAmount : slots.reduce((total, slot) => total + rateForHour(slot.hour), 0),
        slots.reduce((total, slot) => total + rateForHour(slot.hour), 0), row.id)
    }
  }

  private immediate<T>(operation: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = operation()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  private releaseExpiredHolds(): void {
    const now = this.now()
    this.db.prepare(`UPDATE slots SET status = 'AVAILABLE', booking_id = NULL, lock_expires_at = NULL
      WHERE status = 'PENDING_OTP' AND lock_expires_at <= ?`).run(now)
    this.db.prepare(`UPDATE bookings SET status = 'EXPIRED'
      WHERE status = 'PENDING_OTP' AND lock_expires_at <= ?`).run(now)
  }

  createHold(input: BookingInput, otp: string, otpSecret: string): { id: string; lockExpiresAt: number } {
    return this.immediate(() => {
      this.releaseExpiredHolds()
      const slots = input.hours
        ? input.hours.map((hour, index) => ({ date: input.slotDates?.[index] ?? input.date, hour }))
        : Array.from({ length: input.durationHours }, (_, index) => ({
          date: addDays(input.date, Math.floor((input.startHour + index) / 24)),
          hour: (input.startHour + index) % 24,
        }))
      const keys = new Set(slots.map(({ date, hour }) => `${date}:${hour}`))
      if (!slots.length || slots.length > 5 || keys.size !== slots.length ||
        slots.some(({ date, hour }) => !isDateString(date) || !Number.isInteger(hour) || hour < 0 || hour > 23)) {
        throw new Error('Choose one or more valid operating hours.')
      }
      if (input.slotDates && input.slotDates.length !== slots.length) {
        throw new Error('Choose valid dates for every requested hour.')
      }
      for (const slot of slots) {
        const occupied = this.db.prepare(`SELECT 1 FROM slots WHERE date = ? AND hour = ? AND status != 'AVAILABLE'`)
          .get(slot.date, slot.hour)
        if (occupied) throw new SlotUnavailableError()
      }

      const id = randomUUID()
      const lockExpiresAt = this.now() + 3 * 60 * 1000
      const otpHash = hashOtp(id, otp, otpSecret)
      const pricing = this.getPricing()
      const slotPrices = slots.map((slot) => priceForHour(slot.hour, pricing))
      const baseAmount = slotPrices.reduce((total, price) => total + price, 0)
      const discountAmount = discountFor(baseAmount, pricing)
      const hours = slots.map((slot) => slot.hour)
      const slotDates = slots.map((slot) => slot.date)
      this.db.prepare(`INSERT INTO bookings
        (id, name, phone, date, start_hour, duration_hours, slot_hours, slot_dates, slot_prices, total_amount, base_amount,
         discount_amount, status, otp_hash, lock_expires_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_OTP', ?, ?, ?)`)
        .run(id, input.name, input.phone, slots[0].date, slots[0].hour, slots.length, JSON.stringify(hours),
          JSON.stringify(slotDates), JSON.stringify(slotPrices), baseAmount - discountAmount, baseAmount, discountAmount, otpHash,
          lockExpiresAt, this.now())

      const insertSlot = this.db.prepare(`INSERT INTO slots (date, hour, status, booking_id, lock_expires_at)
        VALUES (?, ?, 'PENDING_OTP', ?, ?) ON CONFLICT(date, hour) DO UPDATE SET
        status = 'PENDING_OTP', booking_id = excluded.booking_id, lock_expires_at = excluded.lock_expires_at
        WHERE slots.status = 'AVAILABLE'`)
      for (const slot of slots) {
        const result = insertSlot.run(slot.date, slot.hour, id, lockExpiresAt)
        if (result.changes !== 1) throw new SlotUnavailableError()
      }
      return { id, lockExpiresAt }
    })
  }

  verifyOtp(id: string, otp: string, otpSecret: string): { ok: boolean; message: string; booking?: BookingRecord } {
    return this.immediate(() => {
      const row = this.db.prepare('SELECT * FROM bookings WHERE id = ?').get(id) as BookingRow | undefined
      if (!row || row.status !== 'PENDING_OTP') {
        return { ok: false, message: 'This verification request is no longer active.' }
      }
      if (!row.lock_expires_at || row.lock_expires_at <= this.now()) {
        this.releaseExpiredHolds()
        return { ok: false, message: 'The 3-minute hold expired. Please select the slot again.' }
      }
      const expected = Buffer.from(row.otp_hash, 'hex')
      const actual = Buffer.from(hashOtp(id, otp, otpSecret), 'hex')
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
        const attempts = row.otp_attempts + 1
        this.db.prepare('UPDATE bookings SET otp_attempts = ?, status = ? WHERE id = ?')
          .run(attempts, attempts >= 5 ? 'EXPIRED' : 'PENDING_OTP', id)
        if (attempts >= 5) {
          this.db.prepare(`UPDATE slots SET status = 'AVAILABLE', booking_id = NULL, lock_expires_at = NULL
            WHERE booking_id = ? AND status = 'PENDING_OTP'`).run(id)
        }
        return { ok: false, message: attempts >= 5 ? 'Too many incorrect codes. Start a new booking.' : 'That code is not correct.' }
      }

      const ownedSlots = this.db.prepare(`SELECT COUNT(*) AS count FROM slots
        WHERE booking_id = ? AND status = 'PENDING_OTP' AND lock_expires_at > ?`).get(id, this.now()) as { count: number }
      if (ownedSlots.count !== row.duration_hours) {
        return { ok: false, message: 'The selected slot hold is no longer valid.' }
      }
      this.db.prepare(`UPDATE slots SET status = 'CONFIRMED', lock_expires_at = NULL
        WHERE booking_id = ? AND status = 'PENDING_OTP'`).run(id)
      const confirmedAt = this.now()
      this.db.prepare(`UPDATE bookings SET status = 'CONFIRMED', lock_expires_at = NULL, confirmed_at = ? WHERE id = ?`).run(confirmedAt, id)
      return { ok: true, message: 'Booking confirmed.', booking: toBookingRecord({ ...row, confirmed_at: confirmedAt }, 'CONFIRMED', null) }
    })
  }

  getSlots(date: string): SlotRecord[] {
    this.immediate(() => this.releaseExpiredHolds())
    const rows = this.db.prepare('SELECT hour, status FROM slots WHERE date = ?').all(date) as { hour: number; status: SlotStatus }[]
    const byHour = new Map(rows.map((row) => [row.hour, row.status]))
    return Array.from({ length: 24 }, (_, hour) => {
      return { hour, status: byHour.get(hour) ?? 'AVAILABLE' }
    })
  }

  listBookings(): (BookingRecord & { endHour: number })[] {
    const rows = this.db.prepare(`SELECT * FROM bookings WHERE status IN ('CONFIRMED', 'CANCELLED')
      ORDER BY date DESC, start_hour ASC`).all() as BookingRow[]
    return rows.map((row) => {
      const booking = toBookingRecord(row, row.status, row.lock_expires_at)
      return { ...booking, endHour: (booking.slotHours.at(-1)! + 1) % 24 }
    })
  }

  listNotifications(since: number): (BookingRecord & { endHour: number })[] {
    const rows = this.db.prepare(`SELECT * FROM bookings WHERE confirmed_at >= ? AND status IN ('CONFIRMED', 'CANCELLED')
      ORDER BY confirmed_at ASC`).all(since) as BookingRow[]
    return rows.map((row) => {
      const booking = toBookingRecord(row, row.status, row.lock_expires_at)
      return { ...booking, endHour: (booking.slotHours.at(-1)! + 1) % 24 }
    })
  }

  getEarnings(date: string, month: string): EarningsReport {
    const monthStart = `${month}-01`
    const monthEnd = new Date(`${monthStart}T00:00:00.000Z`)
    monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1)
    const rows = this.db.prepare(`SELECT date, start_hour, duration_hours, slot_hours, slot_dates, slot_prices,
      total_amount, discount_amount
      FROM bookings WHERE status = 'CONFIRMED' AND (
        (date >= ? AND date < ?) OR date IN (?, ?)
      )`)
      .all(addDays(monthStart, -1), monthEnd.toISOString().slice(0, 10), addDays(date, -1), date) as {
        date: string
        start_hour: number
        duration_hours: number
        slot_hours: string
        slot_dates: string
        slot_prices: string
        total_amount: number
        discount_amount: number
      }[]
    const daily = emptyEarningsSummary()
    const monthly = emptyEarningsSummary()
    let monthlyDayAmount = 0
    let monthlyNightAmount = 0
    for (const row of rows) {
      let hours: number[]
      let dates: string[]
      let prices: number[]
      try {
        const saved: unknown = JSON.parse(row.slot_hours)
        hours = Array.isArray(saved) && saved.every((hour) => Number.isInteger(hour) && hour >= 0 && hour <= 23)
          ? saved
          : Array.from({ length: row.duration_hours }, (_, index) => (row.start_hour + index) % 24)
        const savedDates: unknown = JSON.parse(row.slot_dates)
        dates = Array.isArray(savedDates) && savedDates.length === hours.length && savedDates.every(isDateString)
          ? savedDates
          : hours.map((_, index) => addDays(row.date, Math.floor((row.start_hour + index) / 24)))
        const savedPrices: unknown = JSON.parse(row.slot_prices)
        prices = Array.isArray(savedPrices) && savedPrices.length === hours.length &&
          savedPrices.every((price) => Number.isSafeInteger(price) && price >= 0)
          ? savedPrices
          : hours.map((hour) => rateForHour(hour))
      } catch {
        hours = Array.from({ length: row.duration_hours }, (_, index) => (row.start_hour + index) % 24)
        dates = hours.map((_, index) => addDays(row.date, Math.floor((row.start_hour + index) / 24)))
        prices = hours.map((hour) => rateForHour(hour))
      }
      const baseAmount = prices.reduce((total, price) => total + price, 0)
      let discountRemaining = Math.min(row.discount_amount, baseAmount)
      let dailyBookingHours = 0
      let monthlyBookingHours = 0
      for (let index = 0; index < hours.length; index += 1) {
        const price = prices[index]
        const discount = index === hours.length - 1
          ? discountRemaining
          : Math.min(discountRemaining, price, baseAmount === 0 ? 0 : Math.round(row.discount_amount * price / baseAmount))
        discountRemaining -= discount
        const amount = price - discount
        if (dates[index] === date) {
          daily.totalAmount += amount
          daily.totalHours += 1
          dailyBookingHours += 1
        }
        if (dates[index].slice(0, 7) === month) {
          monthly.totalAmount += amount
          monthly.totalHours += 1
          monthlyBookingHours += 1
          if (hours[index] >= 6 && hours[index] < 18) monthlyDayAmount += amount
          else monthlyNightAmount += amount
        }
      }
      if (dailyBookingHours) daily.bookingCount += 1
      if (monthlyBookingHours) monthly.bookingCount += 1
    }
    return { date, month, daily, monthly, monthlyDayAmount, monthlyNightAmount }
  }

  getPricing(): PricingConfig {
    const row = this.db.prepare('SELECT day_rate, night_rate, discount_type, discount_value, show_strikethrough FROM pricing_config WHERE id = 1')
      .get() as { day_rate: number; night_rate: number; discount_type: PricingConfig['discountType']; discount_value: number; show_strikethrough: number }
    return {
      dayRate: row.day_rate,
      nightRate: row.night_rate,
      discountType: row.discount_type,
      discountValue: row.discount_value,
      showStrikethrough: row.show_strikethrough === 1,
    }
  }

  updatePricing(pricing: PricingConfig): void {
    this.db.prepare(`UPDATE pricing_config SET day_rate = ?, night_rate = ?, discount_type = ?, discount_value = ?,
      show_strikethrough = ? WHERE id = 1`)
      .run(pricing.dayRate, pricing.nightRate, pricing.discountType, pricing.discountValue, Number(pricing.showStrikethrough))
  }

  rescheduleBooking(id: string, date: string, startHour: number, durationHours: number): boolean {
    return this.immediate(() => {
      if (!isDateString(date) || !Number.isInteger(startHour) || startHour < 0 || startHour > 23 ||
        !Number.isInteger(durationHours) || durationHours < 1 || durationHours > 5) return false
      const row = this.db.prepare(`SELECT * FROM bookings WHERE id = ? AND status = 'CONFIRMED'`).get(id) as BookingRow | undefined
      if (!row) return false
      const slots = makeContinuousSlots(date, startHour, durationHours)
      if (!this.slotsAvailable(slots, id)) return false
      this.db.prepare('DELETE FROM slots WHERE booking_id = ? AND status = ?').run(id, 'CONFIRMED')
      this.saveConfirmedSlots(id, slots)
      const pricing = this.getPricing()
      const slotPrices = slots.map((slot) => priceForHour(slot.hour, pricing))
      const baseAmount = slotPrices.reduce((total, price) => total + price, 0)
      const discountAmount = discountFor(baseAmount, pricing)
      this.db.prepare(`UPDATE bookings SET date = ?, start_hour = ?, duration_hours = ?, slot_hours = ?, slot_dates = ?,
        slot_prices = ?, base_amount = ?, discount_amount = ?, total_amount = ? WHERE id = ? AND status = 'CONFIRMED'`)
        .run(date, startHour, durationHours, JSON.stringify(slots.map((slot) => slot.hour)),
          JSON.stringify(slots.map((slot) => slot.date)), JSON.stringify(slotPrices),
          baseAmount, discountAmount, baseAmount - discountAmount, id)
      return true
    })
  }

  extendBooking(id: string, additionalHours: number): boolean {
    return this.immediate(() => {
      if (!Number.isInteger(additionalHours) || additionalHours < 1 || additionalHours > 5) return false
      const row = this.db.prepare(`SELECT * FROM bookings WHERE id = ? AND status = 'CONFIRMED'`).get(id) as BookingRow | undefined
      if (!row) return false
      const booking = toBookingRecord(row, 'CONFIRMED', row.lock_expires_at)
      if (booking.durationHours + additionalHours > 5) return false
      const dates = booking.slotDates
      const hours = booking.slotHours
      const lastDate = dates.at(-1) ?? booking.date
      const lastHour = hours.at(-1) ?? booking.startHour
      const endDate = addDays(lastDate, Math.floor((lastHour + 1) / 24))
      const endHour = (lastHour + 1) % 24
      const endAt = new Date(`${endDate}T${String(endHour).padStart(2, '0')}:00:00+05:30`).getTime()
      if (endAt <= this.now()) return false
      const slots = [
        ...hours.map((hour, index) => ({ date: dates[index] ?? booking.date, hour })),
        ...makeContinuousSlots(addDays(lastDate, Math.floor((lastHour + 1) / 24)), (lastHour + 1) % 24, additionalHours),
      ]
      const appended = slots.slice(booking.durationHours)
      if (!this.slotsAvailable(appended, id)) return false
      this.saveConfirmedSlots(id, appended)
      const pricing = this.getPricing()
      const slotPrices = slots.map((slot) => priceForHour(slot.hour, pricing))
      const baseAmount = slotPrices.reduce((total, price) => total + price, 0)
      const discountAmount = discountFor(baseAmount, pricing)
      this.db.prepare(`UPDATE bookings SET duration_hours = ?, slot_hours = ?, slot_dates = ?, slot_prices = ?,
        base_amount = ?, discount_amount = ?, total_amount = ? WHERE id = ? AND status = 'CONFIRMED'`)
        .run(slots.length, JSON.stringify(slots.map((slot) => slot.hour)), JSON.stringify(slots.map((slot) => slot.date)),
          JSON.stringify(slotPrices), baseAmount, discountAmount, baseAmount - discountAmount, id)
      return true
    })
  }

  private slotsAvailable(slots: { date: string; hour: number }[], bookingId: string): boolean {
    const occupied = this.db.prepare(`SELECT 1 FROM slots WHERE date = ? AND hour = ?
      AND status != 'AVAILABLE' AND (booking_id IS NULL OR booking_id != ?)`)
    return slots.every((slot) => !occupied.get(slot.date, slot.hour, bookingId))
  }

  private saveConfirmedSlots(bookingId: string, slots: { date: string; hour: number }[]): void {
    const insert = this.db.prepare(`INSERT INTO slots (date, hour, status, booking_id)
      VALUES (?, ?, 'CONFIRMED', ?) ON CONFLICT(date, hour) DO UPDATE SET
      status = 'CONFIRMED', booking_id = excluded.booking_id WHERE slots.status = 'AVAILABLE'`)
    for (const slot of slots) {
      const result = insert.run(slot.date, slot.hour, bookingId)
      if (result.changes !== 1) throw new SlotUnavailableError()
    }
  }

  cancelBooking(id: string): boolean {
    return this.immediate(() => {
      const result = this.db.prepare(`UPDATE bookings SET status = 'CANCELLED'
        WHERE id = ? AND status = 'CONFIRMED'`).run(id)
      if (result.changes !== 1) return false
      this.db.prepare(`UPDATE slots SET status = 'AVAILABLE', booking_id = NULL, lock_expires_at = NULL
        WHERE booking_id = ? AND status = 'CONFIRMED'`).run(id)
      return true
    })
  }

  releaseHold(id: string): void {
    this.immediate(() => {
      this.db.prepare(`UPDATE slots SET status = 'AVAILABLE', booking_id = NULL, lock_expires_at = NULL
        WHERE booking_id = ? AND status = 'PENDING_OTP'`).run(id)
      this.db.prepare(`UPDATE bookings SET status = 'EXPIRED' WHERE id = ? AND status = 'PENDING_OTP'`).run(id)
    })
  }

  setBlocked(date: string, hour: number, blocked: boolean): boolean {
    return this.immediate(() => {
      if (!isDateString(date) || !Number.isInteger(hour) || hour < 0 || hour > 23) return false
      const existing = this.db.prepare('SELECT status FROM slots WHERE date = ? AND hour = ?').get(date, hour) as { status: SlotStatus } | undefined
      if (blocked) {
        if (existing && existing.status !== 'AVAILABLE') return false
        this.db.prepare(`INSERT INTO slots (date, hour, status) VALUES (?, ?, 'BLOCKED')
          ON CONFLICT(date, hour) DO UPDATE SET status = 'BLOCKED' WHERE slots.status = 'AVAILABLE'`).run(date, hour)
        return true
      }
      if (!existing || existing.status !== 'BLOCKED') return false
      this.db.prepare(`UPDATE slots SET status = 'AVAILABLE' WHERE date = ? AND hour = ? AND status = 'BLOCKED'`).run(date, hour)
      return true
    })
  }

  close(): void {
    this.db.close()
  }
}

export function hashOtp(id: string, otp: string, secret: string): string {
  return createHash('sha256').update(`${secret}:${id}:${otp}`).digest('hex')
}

interface BookingRow {
  id: string
  name: string
  phone: string
  date: string
  start_hour: number
  duration_hours: number
  slot_hours: string
  slot_dates: string
  slot_prices: string
  total_amount: number
  base_amount: number
  discount_amount: number
  status: BookingStatus
  lock_expires_at: number | null
  created_at: number
  confirmed_at: number | null
  otp_attempts: number
  otp_hash: string
}

function toBookingRecord(row: BookingRow, status: BookingStatus, lockExpiresAt: number | null): BookingRecord {
  const slotHours = JSON.parse(row.slot_hours) as number[]
  let slotPrices: number[]
  try {
    const saved: unknown = JSON.parse(row.slot_prices)
    slotPrices = Array.isArray(saved) && saved.length === slotHours.length &&
      saved.every((price) => Number.isSafeInteger(price) && price >= 0)
      ? saved
      : slotHours.map((hour) => rateForHour(hour))
  } catch {
    slotPrices = slotHours.map((hour) => rateForHour(hour))
  }
  let slotDates: string[]
  try {
    const saved: unknown = JSON.parse(row.slot_dates)
    slotDates = Array.isArray(saved) && saved.length === slotHours.length && saved.every(isDateString)
      ? saved
      : slotHours.map((_, index) => addDays(row.date, Math.floor((row.start_hour + index) / 24)))
  } catch {
    slotDates = slotHours.map((_, index) => addDays(row.date, Math.floor((row.start_hour + index) / 24)))
  }
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    date: row.date,
    startHour: row.start_hour,
    durationHours: row.duration_hours,
    status,
    totalAmount: row.total_amount,
    baseAmount: row.base_amount,
    discountAmount: row.discount_amount,
    slotHours,
    slotDates,
    slotPrices,
    createdAt: row.created_at,
    confirmedAt: row.confirmed_at,
    lockExpiresAt,
  }
}

function priceForHour(hour: number, pricing: PricingConfig): number {
  return hour >= 18 || hour < 6 ? pricing.nightRate : pricing.dayRate
}

function discountFor(baseAmount: number, pricing: PricingConfig): number {
  const discount = pricing.discountType === 'PERCENTAGE'
    ? Math.round(baseAmount * pricing.discountValue / 100)
    : pricing.discountValue
  return Math.min(baseAmount, discount)
}

function makeContinuousSlots(date: string, startHour: number, durationHours: number): { date: string; hour: number }[] {
  return Array.from({ length: durationHours }, (_, index) => {
    const absoluteHour = startHour + index
    return { date: addDays(date, Math.floor(absoluteHour / 24)), hour: absoluteHour % 24 }
  })
}

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

function isDateString(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value
}

function emptyEarningsSummary(): EarningsSummary {
  return { totalAmount: 0, bookingCount: 0, totalHours: 0 }
}