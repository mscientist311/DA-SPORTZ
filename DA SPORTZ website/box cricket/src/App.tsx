import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  ArrowRight,
  Bell,
  CalendarDays,
  Check,
  ChevronDown,
  LockKeyhole,
  LogOut,
  MapPin,
  ShieldCheck,
  X,
} from "lucide-react";

type SlotStatus = "AVAILABLE" | "PENDING_OTP" | "CONFIRMED" | "BLOCKED";
type Booking = {
  id: string;
  name: string;
  phone: string;
  date: string;
  startHour: number;
  durationHours: number;
  endHour: number;
  slotHours: number[];
  slotDates: string[];
  slotPrices: number[];
  baseAmount: number;
  discountAmount: number;
  totalAmount: number;
  confirmedAt: number | null;
  status: "CONFIRMED" | "CANCELLED";
};
type Slot = { hour: number; status: SlotStatus };
type Hold = { bookingId: string; expiresAt: number; devOtp?: string };
type EarningsSummary = { totalAmount: number; bookingCount: number; totalHours: number };
type EarningsReport = {
  date: string;
  month: string;
  daily: EarningsSummary;
  monthly: EarningsSummary;
  monthlyDayAmount: number;
  monthlyNightAmount: number;
};
type PricingConfig = {
  dayRate: number;
  nightRate: number;
  discountType: "PERCENTAGE" | "FIXED";
  discountValue: number;
  showStrikethrough: boolean;
};
const DAY_RATE = 800;
const NIGHT_RATE = 1200;
const VENUE_NAME = "OVERTHROW BOX CRICKET (A UNIT OF DA SPORTZ)";
  const VENUE_ADDRESS = "Chanakyapuri Colony, Safilguda Railway Station, Malkajgiri, Hyderabad, Telangana 500047";
const VENUE_MAPS_URL =
  "https://www.google.com/maps/search/?api=1&query=DA+SPORTZ%2C+Chanakyapuri+Colony%2C+Safilguda+Railway+Station%2C+Malkajgiri%2C+Hyderabad%2C+Telangana+500047";
const PHONE_COUNTRIES = [
  { name: "India", dialCode: "+91", minDigits: 10, maxDigits: 10 },
  { name: "USA", dialCode: "+1", minDigits: 10, maxDigits: 10 },
  { name: "CAN", dialCode: "+1", minDigits: 10, maxDigits: 10 },
  { name: "AUS", dialCode: "+61", minDigits: 9, maxDigits: 10 },
  { name: "UK", dialCode: "+44", minDigits: 9, maxDigits: 10 },
] as const;

function rateForHour(hour: number, pricing: PricingConfig) {
  return hour >= 18 || hour < 6 ? pricing.nightRate : pricing.dayRate;
}

const localDate = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const localMonth = () => localDate().slice(0, 7);

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const payload = (await response.json()) as T & { error?: string };
  if (!response.ok)
    throw new Error(payload.error ?? "Something went wrong. Please try again.");
  return payload;
}

function hourLabel(hour: number) {
  const normalized = hour % 24;
  return `${normalized % 12 || 12}:00 ${normalized >= 12 ? "PM" : "AM"}`;
}

function addDays(date: string, days: number) {
  const value = new Date(`${date}T00:00:00`);
  value.setDate(value.getDate() + days);
  return localDateFrom(value);
}

function localDateFrom(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function bookingRangeLabel(date: string, startHour: number, durationHours: number) {
  const endHour = (startHour + durationHours) % 24;
  const endDate = addDays(date, Math.floor((startHour + durationHours) / 24));
  return `${dateLabel(date)} ${hourLabel(startHour)} – ${dateLabel(endDate)} ${hourLabel(endHour)}`;
}

function confirmedRangeLabel(booking: Booking) {
  const endDate = booking.slotDates.at(-1) ?? booking.date;
  const endHour = ((booking.slotHours.at(-1) ?? 0) + 1) % 24;
  return `${dateLabel(booking.date)} ${hourLabel(booking.startHour)} – ${dateLabel(endDate)} ${hourLabel(endHour)}`;
}

function bookingSlotDates(booking: Booking) {
  if (booking.slotDates.length) return booking.slotDates;
  return Array.from({ length: booking.durationHours }, (_, index) =>
    addDays(booking.date, Math.floor((booking.startHour + index) / 24)),
  );
}

function bookingTouchesDate(booking: Booking, targetDate: string) {
  return bookingSlotDates(booking).includes(targetDate);
}

function bookingSpansMidnight(booking: Booking) {
  return bookingSlotDates(booking).some((slotDate) => slotDate !== booking.date) ||
    booking.startHour + booking.durationHours >= 24;
}

function dateLabel(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString("en-IN", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

function formatPhoneNumber(phone: string) {
  const digits = phone.replace(/\D/g, "");
  const country = PHONE_COUNTRIES.find((option) =>
    digits.startsWith(option.dialCode.slice(1)),
  );
  if (!country) return phone.trim();
  const localNumber = digits.slice(country.dialCode.length - 1);
  return localNumber ? `${country.dialCode} ${localNumber}` : country.dialCode;
}

type PriceBreakdownProps = {
  baseAmount: number;
  discountAmount: number;
  totalAmount: number;
  discountLabel?: string;
  showStrikethrough?: boolean;
};

function PriceBreakdown({
  baseAmount,
  discountAmount,
  totalAmount,
  discountLabel = "Discount",
  showStrikethrough = false,
}: PriceBreakdownProps) {
  const formatPrice = (amount: number) => `₹${amount.toLocaleString("en-IN")}`;

  return (
    <div className="price-breakdown" aria-label="Price breakdown">
      <div className="price-breakdown-row">
        <span>Base price</span>
        <span>
          {showStrikethrough && discountAmount > 0
            ? <del className="original-price">{formatPrice(baseAmount)}</del>
            : formatPrice(baseAmount)}
        </span>
      </div>
      {discountAmount > 0 && (
        <div className="price-breakdown-row price-discount-row">
          <span>{discountLabel}</span>
          <span>− {formatPrice(discountAmount)}</span>
        </div>
      )}
      <div className="price-breakdown-row price-total-row">
        <strong>Final payable</strong>
        <strong>{formatPrice(totalAmount)}</strong>
      </div>
    </div>
  );
}

function App() {
  const isAdminRoute =
    window.location.pathname.replace(/\/+$/, "") === "/admin";
  const isCustomerRoute =
    window.location.pathname === "/" ||
    window.location.pathname === "/index.html";
  const [showSplash, setShowSplash] = useState(isCustomerRoute);
  const [hasEntered, setHasEntered] = useState(!showSplash);
  const [date, setDate] = useState(localDate);
  const [slotCache, setSlotCache] = useState<Record<string, Slot[]>>({});
  const [selectedStartHour, setSelectedStartHour] = useState<number | null>(null);
  const [durationHours, setDurationHours] = useState(1);
  const [pricing, setPricing] = useState<PricingConfig>({
    dayRate: DAY_RATE,
    nightRate: NIGHT_RATE,
    discountType: "PERCENTAGE",
    discountValue: 0,
    showStrikethrough: false,
  });
  const [currentTime, setCurrentTime] = useState(() => new Date());
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [phoneCountryName, setPhoneCountryName] = useState<string>("India");
  const [otp, setOtp] = useState("");
  const [hold, setHold] = useState<Hold | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [confirmed, setConfirmed] = useState<Booking | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [adminToken, setAdminToken] = useState(
    import.meta.env.DEV ? "local-admin-change-me" : "",
  );
  const [adminReady, setAdminReady] = useState(false);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [adminDate, setAdminDate] = useState(localDate);
  const [adminMonth, setAdminMonth] = useState(localMonth);
  const [earnings, setEarnings] = useState<EarningsReport | null>(null);
  const [notifications, setNotifications] = useState<Booking[]>([]);
  const [readNotificationIds, setReadNotificationIds] = useState<string[]>([]);
  const [notificationPanelOpen, setNotificationPanelOpen] = useState(false);
  const [newNotification, setNewNotification] = useState<Booking | null>(null);
  const lastNotificationPoll = useRef<number | null>(null);
  const knownNotificationIds = useRef(new Set<string>());
  const initialNotificationPoll = useRef(true);
  const adminAuthVersion = useRef(0);
  const [coinSide, setCoinSide] = useState<"H" | "T">("H");
  const [coinRotation, setCoinRotation] = useState(0);
  const [coinResult, setCoinResult] = useState<"H" | "T" | null>(null);
  const [coinTossing, setCoinTossing] = useState(false);
  const coinTimer = useRef<number | null>(null);

  const loadEarnings = useCallback(async () => {
    const result = await request<{ earnings: EarningsReport }>(
      `/api/admin/earnings?date=${adminDate}&month=${adminMonth}`,
      { headers: { "x-admin-token": adminToken } },
    );
    setEarnings(result.earnings);
  }, [adminDate, adminMonth, adminToken]);

  function flipCoin() {
    if (coinTossing) return;
    const randomByte = new Uint8Array(1);
    window.crypto.getRandomValues(randomByte);
    const result: "H" | "T" = randomByte[0] < 128 ? "H" : "T";
    setCoinResult(null);
    setCoinTossing(true);
    setCoinRotation((current) => current + 1800 + (result === coinSide ? 0 : 180));
    if (coinTimer.current !== null) window.clearTimeout(coinTimer.current);
    coinTimer.current = window.setTimeout(() => {
      setCoinSide(result);
      setCoinResult(result);
      setCoinTossing(false);
    }, 1250);
  }

  useEffect(() => () => {
    if (coinTimer.current !== null) window.clearTimeout(coinTimer.current);
  }, []);

  useEffect(() => {
    if (!adminReady || !isAdminRoute) return;
    const controller = new AbortController();
    request<{ earnings: EarningsReport }>(
      `/api/admin/earnings?date=${adminDate}&month=${adminMonth}`,
      { headers: { "x-admin-token": adminToken }, signal: controller.signal },
    )
      .then(({ earnings: report }) => {
        if (!controller.signal.aborted) setEarnings(report);
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) setNotice(error.message);
      });
    return () => controller.abort();
  }, [adminReady, isAdminRoute, adminDate, adminMonth, adminToken]);

  useEffect(() => {
    const timer = window.setInterval(() => setCurrentTime(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const loadPricing = async () => {
      try {
        const { pricing: nextPricing } = await request<{ pricing: PricingConfig }>(
          "/api/pricing",
          { signal: controller.signal },
        );
        if (!controller.signal.aborted) setPricing(nextPricing);
      } catch (error) {
        if (!controller.signal.aborted) setNotice((error as Error).message);
      }
    };
    void loadPricing();
    const timer = isAdminRoute ? null : window.setInterval(loadPricing, 5000);
    return () => {
      controller.abort();
      if (timer !== null) window.clearInterval(timer);
    };
  }, [isAdminRoute]);

  useEffect(() => {
    const selectedDate = isAdminRoute ? adminDate : date;
    const controller = new AbortController();
    if (!selectedDate) return;
    const datesToLoad = isAdminRoute
      ? [selectedDate]
      : [selectedDate, addDays(selectedDate, 1)];
    let isLoading = false;
    const loadSlots = async () => {
      if (isLoading) return;
      isLoading = true;
      try {
        const loaded = await Promise.all(datesToLoad.map(async (slotDate) => ({
          date: slotDate,
          result: await request<{ slots: Slot[] }>(`/api/slots?date=${slotDate}`, {
            signal: controller.signal,
          }),
        })));
        if (controller.signal.aborted) return;
        setSlotCache((current) => ({
          ...current,
          ...Object.fromEntries(loaded.map(({ date: slotDate, result }) => [slotDate, result.slots])),
        }));
      } catch (error) {
        if (!controller.signal.aborted) setNotice((error as Error).message);
      } finally {
        isLoading = false;
      }
    };
    void loadSlots();
    const timer = isAdminRoute ? null : window.setInterval(() => {
      void loadSlots();
    }, 5000);
    return () => {
      controller.abort();
      if (timer !== null) window.clearInterval(timer);
    };
  }, [date, adminDate, isAdminRoute]);

  useEffect(() => {
    if (!adminReady || !isAdminRoute) return;
    const controller = new AbortController();
    const poll = async () => {
      const requestStartedAt = Date.now();
      const since =
        lastNotificationPoll.current ?? requestStartedAt - 24 * 60 * 60 * 1000;
      lastNotificationPoll.current = requestStartedAt;
      try {
        const result = await request<{ notifications: Booking[] }>(
          `/api/admin/notifications?since=${since}`,
          {
            headers: { "x-admin-token": adminToken },
            signal: controller.signal,
          },
        );
        if (controller.signal.aborted) return;
        const fresh = result.notifications.filter(
          (booking) => !knownNotificationIds.current.has(booking.id),
        );
        for (const booking of result.notifications)
          knownNotificationIds.current.add(booking.id);
        setNotifications((current) => {
          const merged = new Map(
            current.map((booking) => [booking.id, booking]),
          );
          for (const booking of result.notifications)
            merged.set(booking.id, booking);
          return [...merged.values()].sort(
            (first, second) =>
              (second.confirmedAt ?? 0) - (first.confirmedAt ?? 0),
          );
        });
        if (fresh.length)
          setBookings((current) => {
            const merged = new Map(
              current.map((booking) => [booking.id, booking]),
            );
            for (const booking of fresh) merged.set(booking.id, booking);
            return [...merged.values()].sort(
              (first, second) =>
                second.date.localeCompare(first.date) ||
                first.startHour - second.startHour,
            );
          });
        if (!initialNotificationPoll.current && fresh.length)
          setNewNotification(fresh[0]);
        if (fresh.length) void loadEarnings();
        initialNotificationPoll.current = false;
      } catch (error) {
        if (!controller.signal.aborted) setNotice((error as Error).message);
      }
    };
    void poll();
    const interval = window.setInterval(poll, 10000);
    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, [adminReady, adminToken, isAdminRoute, loadEarnings]);

  useEffect(() => {
    if (!hold) return;
    const updateRemaining = () =>
      setRemaining(
        Math.max(0, Math.ceil((hold.expiresAt - Date.now()) / 1000)),
      );
    updateRemaining();
    const timer = window.setInterval(updateRemaining, 1000);
    return () => window.clearInterval(timer);
  }, [hold]);

  const visibleCustomerSlots = date ? slotCache[date] ?? [] : [];
  const chosenSlots = selectedStartHour === null
    ? []
    : Array.from({ length: durationHours }, (_, index) => {
      const absoluteHour = selectedStartHour + index;
      const slotDate = addDays(date, Math.floor(absoluteHour / 24));
      const hour = absoluteHour % 24;
      return { date: slotDate, hour };
    });
  const chosenHours = chosenSlots.map((slot) => slot.hour);
  const selectionAvailable = chosenSlots.length > 0 && chosenSlots.every(
    (slot) => slotCache[slot.date]?.find((entry) => entry.hour === slot.hour)?.status === "AVAILABLE",
  );
  const isInUserWindow = (slotDate: string, hour: number) => {
    const slotStart = new Date(`${slotDate}T00:00:00`);
    slotStart.setHours(hour, 0, 0, 0);
    return slotStart.getTime() >= currentTime.getTime() - 1.5 * 60 * 60 * 1000;
  };
  const canChooseStart = (hour: number) =>
    isInUserWindow(date, hour) &&
    Array.from({ length: durationHours }, (_, index) => {
      const absoluteHour = hour + index;
      const slotDate = addDays(date, Math.floor(absoluteHour / 24));
      const slotHour = absoluteHour % 24;
      return slotCache[slotDate]?.find((entry) => entry.hour === slotHour)?.status === "AVAILABLE";
    }).every(Boolean);
  const baseAmount = chosenHours.reduce((total, hour) => total + rateForHour(hour, pricing), 0);
  const discountAmount = pricing.discountType === "PERCENTAGE"
    ? Math.round(baseAmount * pricing.discountValue / 100)
    : Math.min(baseAmount, pricing.discountValue);
  const totalAmount = baseAmount - discountAmount;
  const discountLabel = pricing.discountType === "PERCENTAGE"
    ? `Discount (${pricing.discountValue}%)`
    : "Discount";
  const selectedPhoneCountry = PHONE_COUNTRIES.find(
    (country) => country.name === phoneCountryName,
  ) ?? PHONE_COUNTRIES[0];
  const validPhoneLength = phone.length >= selectedPhoneCountry.minDigits &&
    phone.length <= selectedPhoneCountry.maxDigits;
  const unreadCount = notifications.filter(
    (booking) => !readNotificationIds.includes(booking.id),
  ).length;
  const visibleBookings = bookings.filter((booking) => {
    const matchesText = `${booking.name} ${booking.phone} ${formatPhoneNumber(booking.phone)} ${booking.date}`
      .toLowerCase()
      .includes(search.toLowerCase());
    return (
      matchesText && (statusFilter === "ALL" || booking.status === statusFilter)
    );
  });

  async function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!date || selectedStartHour === null || !selectionAvailable)
      return setNotice("One or more selected hours are no longer available.");
    setBusy(true);
    setNotice("");
    try {
      const result = await request<{
        bookingId: string;
        expiresAt: number;
        devOtp?: string;
      }>("/api/book/request-otp", {
        method: "POST",
        body: JSON.stringify({
          name,
          phone: `${selectedPhoneCountry.dialCode}${phone}`,
          date,
          startHour: selectedStartHour,
          durationHours,
        }),
      });
      setHold({
        bookingId: result.bookingId,
        expiresAt: result.expiresAt,
        devOtp: result.devOtp,
      });
      setOtp("");
      setNotice(
        result.devOtp
          ? `Local mock code: ${result.devOtp}`
          : "Verification code sent to your WhatsApp.",
      );
      await refreshSlots(date);
    } catch (error) {
      setNotice((error as Error).message);
      await refreshSlots(date);
    } finally {
      setBusy(false);
    }
  }

  async function submitOtp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!hold) return;
    setBusy(true);
    setNotice("");
    try {
      const result = await request<{ booking: Booking; message: string }>(
        "/api/book/verify-otp",
        {
          method: "POST",
          body: JSON.stringify({ bookingId: hold.bookingId, otp }),
        },
      );
      setConfirmed(result.booking);
      setNotice(result.message);
      setHold(null);
      await refreshSlots(date);
    } catch (error) {
      setNotice((error as Error).message);
      if (remaining === 0) {
        setHold(null);
        await refreshSlots(date);
      }
    } finally {
      setBusy(false);
    }
  }

  async function refreshSlots(selectedDate: string) {
    try {
      const datesToRefresh = [selectedDate, addDays(selectedDate, 1)];
      const loaded = await Promise.all(datesToRefresh.map(async (slotDate) => ({
        date: slotDate,
        result: await request<{ slots: Slot[] }>(`/api/slots?date=${slotDate}`),
      })));
      setSlotCache((current) => ({
        ...current,
        ...Object.fromEntries(loaded.map(({ date: slotDate, result }) => [slotDate, result.slots])),
      }));
    } catch (error) {
      setNotice((error as Error).message);
    }
  }

  async function loadBookings(authVersion = adminAuthVersion.current) {
    const result = await request<{ bookings: Booking[] }>(
      "/api/admin/bookings",
      { headers: { "x-admin-token": adminToken } },
    );
    if (authVersion !== adminAuthVersion.current) return;
    setBookings(result.bookings);
    setAdminReady(true);
  }

  async function connectAdmin() {
    const authVersion = ++adminAuthVersion.current;
    setBusy(true);
    setNotice("");
    try {
      await loadBookings(authVersion);
    } catch (error) {
      if (authVersion === adminAuthVersion.current) {
        setAdminReady(false);
        setNotice((error as Error).message);
      }
    } finally {
      if (authVersion === adminAuthVersion.current) setBusy(false);
    }
  }

  function logoutAdmin() {
    adminAuthVersion.current += 1;
    setBusy(false);
    setAdminReady(false);
    setAdminToken("");
    setBookings([]);
    setEarnings(null);
    setNotifications([]);
    setReadNotificationIds([]);
    setNotificationPanelOpen(false);
    setNewNotification(null);
    setNotice("");
    lastNotificationPoll.current = null;
    knownNotificationIds.current.clear();
    initialNotificationPoll.current = true;
  }

  async function adminAction(path: string, body: unknown) {
    const authVersion = adminAuthVersion.current;
    setBusy(true);
    setNotice("");
    try {
      await request(path, {
        method: "POST",
        headers: { "x-admin-token": adminToken },
        body: JSON.stringify(body),
      });
      if (authVersion !== adminAuthVersion.current) return;
      await Promise.all([loadBookings(authVersion), refreshSlots(adminDate)]);
      if (authVersion !== adminAuthVersion.current) return;
      await loadEarnings();
      if (authVersion !== adminAuthVersion.current) return;
      setNotice("Changes saved.");
    } catch (error) {
      if (authVersion === adminAuthVersion.current) setNotice((error as Error).message);
    } finally {
      if (authVersion === adminAuthVersion.current) setBusy(false);
    }
  }

  async function savePricing() {
    setBusy(true);
    setNotice("");
    try {
      const result = await request<{ pricing: PricingConfig; message: string }>(
        "/api/admin/pricing",
        {
          method: "PUT",
          headers: { "x-admin-token": adminToken },
          body: JSON.stringify(pricing),
        },
      );
      setPricing(result.pricing);
      setNotice(result.message);
    } catch (error) {
      setNotice((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function chooseStart(hour: number) {
    setSelectedStartHour((current) => current === hour ? null : hour);
  }

  return (
    <>
      {showSplash && (
        <IntroSplash
          onComplete={() => {
            setShowSplash(false);
            setHasEntered(true);
          }}
        />
      )}
      <div
        className={`app-shell ${hasEntered ? "app-entered" : "app-pending"}`}
      >
        <header className={`topbar ${!isAdminRoute ? "customer-topbar" : ""}`}>
          <a
            className="brand"
            href="/"
            aria-label="Overthrow Box Cricket home"
          >
            <BrandLogo />
          </a>
          <img className="customer-header-mark" src="/da-sportz-header.png" alt="DA Sportz" />
          {!isAdminRoute && (
            <div className="customer-topbar-meta">
              <a
                className="location-pill"
                href={VENUE_MAPS_URL}
                target="_blank"
                rel="noreferrer"
                aria-label="Open turf location in Google Maps"
                title="Open turf location in Google Maps"
              >
                <MapPin size={16} aria-hidden="true" />
              </a>
              <div className="venue-chip">
                <span className="live-dot" />  24 / 7
              </div>
            </div>
          )}
          {isAdminRoute && adminReady && (
            <div className="topbar-admin-actions">
              <div className="venue-chip admin-venue-chip">
                <span className="live-dot" />  24 / 7
              </div>
              <button
                className="notification-bell"
                aria-label={`Notifications, ${unreadCount} unread`}
                onClick={() => {
                  setNotificationPanelOpen((open) => !open);
                  setReadNotificationIds(
                    notifications.map((booking) => booking.id),
                  );
                }}
              >
                <Bell size={20} />
                {unreadCount > 0 && (
                  <span>{unreadCount > 9 ? "9+" : unreadCount}</span>
                )}
              </button>
              <button className="button button-outline logout-button" onClick={logoutAdmin}>
                <LogOut size={15} /> Log out
              </button>
            </div>
          )}
        </header>
        <main id="home">
          {(!isAdminRoute || !adminReady) && <section className={`page-intro ${isAdminRoute ? "admin-login-intro" : ""}`}>
            <div>
              <p className="eyebrow">
                <span />{" "}
                {isAdminRoute ? "MATCH DAY OPERATIONS" : "PLAY YOUR GAME"}
              </p>
              <h1>
                {isAdminRoute ? (
                  <>
                    Turf control.
                    <br />
                    <span>At a glance.</span>
                  </>
                ) : (
                  <>
                    Your next innings
                    <br />
                    <span>starts here.</span>
                  </>
                )}
              </h1>
              <p className="intro-copy">
                {isAdminRoute
                  ? "Manage bookings and shape the day’s availability."
                  : "Pick your time, bring your team. The pitch is ready when you are."}
              </p>
            </div>
            {!isAdminRoute && <div className="coin-area">
              <button
                className={`coin-stage ${coinTossing ? "coin-stage-bounce" : ""}`}
                type="button"
                onClick={flipCoin}
                aria-label="Flip cricket coin"
                disabled={coinTossing}
              >
                <span
                  className="coin-rotor"
                  style={{ transform: `rotateY(${coinRotation}deg)` }}
                >
                  <span className="coin-face coin-heads">
                    <svg className="coin-rim-text" viewBox="0 0 160 160" aria-hidden="true">
                      <defs><path id="heads-rim" d="M 26,80 A 54,54 0 1,1 134,80 A 54,54 0 1,1 26,80" /></defs>
                      <text><textPath href="#heads-rim" textLength="300" lengthAdjust="spacingAndGlyphs">OVERTHROW BOX CRICKET • A UNIT OF DA SPORTZ •</textPath></text>
                    </svg>
                    <strong>H</strong><small>HEADS</small>
                  </span>
                  <span className="coin-face coin-tails">
                    <svg className="coin-rim-text" viewBox="0 0 160 160" aria-hidden="true">
                      <defs><path id="tails-rim" d="M 26,80 A 54,54 0 1,1 134,80 A 54,54 0 1,1 26,80" /></defs>
                      <text><textPath href="#tails-rim" textLength="300" lengthAdjust="spacingAndGlyphs">OVERTHROW BOX CRICKET • A UNIT OF DA SPORTZ •</textPath></text>
                    </svg>
                    <strong>T</strong><small>TAILS</small>
                  </span>
                </span>
              </button>
              <button className="coin-flip-command" type="button" onClick={flipCoin} disabled={coinTossing}>🪙 FLIP COIN</button>
              <p className="coin-result" aria-live="polite">{coinResult ? `RESULT: ${coinResult === "H" ? "HEADS (H)" : "TAILS (T)"}` : "TAP TO CALL THE TOSS"}</p>
            </div>}
            {isAdminRoute && !adminReady && (
              <section className="admin-access admin-login-card">
                <div className="admin-access-copy">
                  <LockKeyhole size={20} />
                  <div>
                    <strong>Admin access</strong>
                    <span>Enter the dashboard token to manage bookings.</span>
                  </div>
                </div>
                <form
                  className="admin-auth"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void connectAdmin();
                  }}
                >
                  <label className="sr-only" htmlFor="admin-token">Admin token</label>
                  <input
                    id="admin-token"
                    className="text-input"
                    type="password"
                    autoComplete="current-password"
                    placeholder="Admin token"
                    value={adminToken}
                    onChange={(event) => setAdminToken(event.target.value)}
                    required
                  />
                  <button
                    className="button button-dark"
                    type="submit"
                    disabled={!adminToken || busy}
                  >
                    {busy ? "Unlocking…" : "Unlock"} <ArrowRight size={16} />
                  </button>
                </form>
              </section>
            )}
          </section>}

          {!isAdminRoute ? (
            confirmed ? (
              <section className="confirmation-panel">
                <div className="success-icon">
                  <Check size={30} />
                </div>
                <p className="eyebrow">YOU’RE ON THE SCOREBOARD</p>
                <h2>Slot confirmed.</h2>
                <p className="confirm-subtitle">
                  A WhatsApp confirmation is on its way.
                </p>
                <div className="confirm-details">
                  <div>
                    <span>PLAYER</span>
                    <strong>{confirmed.name}</strong>
                  </div>
                  <div>
                    <span>DATE</span>
                    <strong>{dateLabel(confirmed.date)}</strong>
                  </div>
                  <div>
                    <span>TIME</span>
                    <strong>
                      {confirmedRangeLabel(confirmed)}
                    </strong>
                  </div>
                  <div>
                    <span>DURATION</span>
                    <strong>
                      {confirmed.durationHours} hour
                      {confirmed.durationHours === 1 ? "" : "s"}
                    </strong>
                  </div>
                </div>
                <PriceBreakdown
                  baseAmount={confirmed.baseAmount}
                  discountAmount={confirmed.discountAmount}
                  totalAmount={confirmed.totalAmount}
                  showStrikethrough={pricing.showStrikethrough}
                />
                <div className="confirmation-location">
                  <div>
                    <span>VENUE</span>
                    <strong>{VENUE_NAME}</strong>
                    <address>{VENUE_ADDRESS}</address>
                  </div>
                  <a href={VENUE_MAPS_URL} target="_blank" rel="noreferrer" className="maps-link">
                    <MapPin size={16} /> View on Google Maps <ArrowRight size={15} />
                  </a>
                </div>
                <button
                  className="button button-dark"
                  onClick={() => {
                    setConfirmed(null);
                    setName("");
                    setPhone("");
                    setSelectedStartHour(null);
                    setNotice("");
                  }}
                >
                  Book another slot <ArrowRight size={17} />
                </button>
              </section>
            ) : (
              <div className="booking-layout">
                <section className="booking-main">
                  <div className="section-heading">
                    <div className="step-number">01</div>
                    <div>
                      <h2>Choose your hours</h2>
                      <p>Every booking starts on the hour.</p>
                    </div>
                    <label className="date-control">
                      <CalendarDays size={17} />
                      <span className="sr-only">Booking date</span>
                      <input
                        type="date"
                        min={localDate()}
                        value={date}
                        onChange={(event) => {
                          setDate(event.target.value);
                          setSelectedStartHour(null);
                          setHold(null);
                        }}
                      />
                    </label>
                  </div>
                  <div className="day-caption">
                    <strong>{date ? dateLabel(date) : "Select a date"}</strong>
                  </div>
                  <div className="pricing-banner">
                    <span><b>☀</b> Day Hours (6:00 AM – 6:00 PM) <strong>₹{pricing.dayRate.toLocaleString("en-IN")} / Hour</strong></span>
                    <span><b>☾</b> Night Hours (6:00 PM – 6:00 AM) <strong>₹{pricing.nightRate.toLocaleString("en-IN")} / Hour</strong></span>
                  </div>
                  <div className="duration-row">
                    <div className="duration-label">
                      <div>
                        <strong>Booking duration</strong>
                        <small>Choose the number of consecutive hours.</small>
                      </div>
                    </div>
                    <label className="select-wrap duration-select-wrap">
                      <span className="sr-only">Booking duration in hours</span>
                      <select
                        value={durationHours}
                        onChange={(event) => setDurationHours(Number(event.target.value))}
                      >
                        {Array.from({ length: 5 }, (_, index) => index + 1).map((hours) => (
                          <option key={hours} value={hours}>{hours} hour{hours === 1 ? "" : "s"}</option>
                        ))}
                      </select>
                      <ChevronDown size={15} />
                    </label>
                  </div>
                  <div
                    className="slot-grid"
                    aria-label="Hourly turf availability"
                  >
                    {visibleCustomerSlots.map((slot) => {
                      const partOfSelection = chosenSlots.some((chosen) => chosen.date === date && chosen.hour === slot.hour);
                      const selected = selectedStartHour === slot.hour && selectionAvailable;
                      const inWindow = isInUserWindow(date, slot.hour);
                      const canBook = slot.status === "AVAILABLE" && canChooseStart(slot.hour);
                      return (
                        <button
                          key={slot.hour}
                          type="button"
                          className={`slot slot-${slot.status.toLowerCase()} ${!inWindow ? "slot-past" : ""} ${selected ? "slot-selected" : partOfSelection ? "slot-included" : ""}`}
                          disabled={
                            !canBook || Boolean(hold)
                          }
                          onClick={() => chooseStart(slot.hour)}
                          aria-pressed={selected}
                          title={`${hourLabel(slot.hour)} ${inWindow ? slot.status.toLowerCase() : "outside the 2-hour booking window"}`}
                        >
                          <span className="slot-hour">
                            {hourLabel(slot.hour)}
                          </span>
                          <span className="slot-price">₹{rateForHour(slot.hour, pricing).toLocaleString("en-IN")}</span>
                          <span className="slot-state">
                            {selected
                              ? "SELECTED"
                              : !inWindow
                                ? "PAST"
                              : slot.status === "AVAILABLE"
                                ? canBook ? "OPEN" : "UNAVAILABLE"
                                : slot.status === "PENDING_OTP"
                                  ? "HELD"
                                  : slot.status}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {selectedStartHour !== null &&
                    addDays(date, Math.floor((selectedStartHour + durationHours) / 24)) !== date && (
                      <p className="overnight-indicator">
                        Overnight booking continues into {dateLabel(addDays(date, Math.floor((selectedStartHour + durationHours) / 24)))}.
                      </p>
                    )}
                  {selectedStartHour !== null && (
                    <button className="clear-selection" type="button" onClick={() => setSelectedStartHour(null)}>Clear selection <X size={14} /></button>
                  )}
                  <div className="slot-legend">
                    <span>
                      <i className="legend-open" /> Available
                    </span>
                    <span>
                      <i className="legend-booked" /> Booked / held
                    </span>
                    <span>
                      <i className="legend-blocked" /> Admin blocked
                    </span>
                  </div>
                  <div className="selection-strip">
                    <span>YOUR SELECTION</span>
                    <strong>{selectedStartHour !== null ? bookingRangeLabel(date, selectedStartHour, durationHours) : "No time selected"}</strong>
                    <span>{durationHours} hour{durationHours === 1 ? "" : "s"}</span>
                    {selectedStartHour !== null && (
                      <PriceBreakdown
                        baseAmount={baseAmount}
                        discountAmount={discountAmount}
                        totalAmount={totalAmount}
                        discountLabel={discountLabel}
                        showStrikethrough={pricing.showStrikethrough}
                      />
                    )}
                  </div>
                </section>
                <aside className="booking-aside">
                  <div className="aside-title">
                    <div className="step-number">02</div>
                    <div>
                      <h2>{hold ? "Verify your number" : "Player details"}</h2>
                      <p>
                        {hold
                          ? "Enter the code sent on WhatsApp."
                          : "We’ll send a one-time code to confirm."}
                      </p>
                    </div>
                  </div>
                  {hold ? (
                    <form className="player-form" onSubmit={submitOtp}>
                      <div className="hold-clock">
                        <LockKeyhole size={17} />
                        <span>Slot held for</span>
                        <strong>
                          {String(Math.floor(remaining / 60)).padStart(2, "0")}:
                          {String(remaining % 60).padStart(2, "0")}
                        </strong>
                      </div>
                      <label className="field-label" htmlFor="otp">
                        6-digit WhatsApp code
                      </label>
                      <input
                        id="otp"
                        className="text-input otp-input"
                        autoComplete="one-time-code"
                        inputMode="numeric"
                        maxLength={6}
                        pattern="[0-9]{6}"
                        placeholder="000000"
                        value={otp}
                        onChange={(event) =>
                          setOtp(
                            event.target.value.replace(/\D/g, "").slice(0, 6),
                          )
                        }
                        required
                      />
                      {hold.devOtp && (
                        <p className="mock-hint">
                          <ShieldCheck size={15} /> Local mock code:{" "}
                          <b>{hold.devOtp}</b>
                        </p>
                      )}
                      <button
                        className="button button-dark button-wide"
                        disabled={busy || remaining === 0 || otp.length !== 6}
                      >
                        {busy ? "Checking…" : "Confirm booking"}{" "}
                        <ArrowRight size={17} />
                      </button>
                      <button
                        className="text-button"
                        type="button"
                        onClick={() => {
                          setHold(null);
                          setOtp("");
                          setNotice("");
                        }}
                      >
                        Change booking
                      </button>
                    </form>
                  ) : !date || selectedStartHour === null ? (
                    <div className="selection-required">
                      <p>👆 Please select a Date and at least one Time Slot above to enter your details and book.</p>
                    </div>
                  ) : (
                    <form className="player-form" onSubmit={submitRequest}>
                      <div className="booking-recap">
                        <strong>{bookingRangeLabel(date, selectedStartHour, durationHours)}</strong>
                        <span>{durationHours} hour{durationHours === 1 ? "" : "s"}</span>
                        <PriceBreakdown
                          baseAmount={baseAmount}
                          discountAmount={discountAmount}
                          totalAmount={totalAmount}
                          discountLabel={discountLabel}
                          showStrikethrough={pricing.showStrikethrough}
                        />
                      </div>
                      <label className="field-label" htmlFor="player-name">
                        Full name
                      </label>
                      <input
                        id="player-name"
                        className="text-input"
                        autoComplete="name"
                        placeholder="Player name/Team name"
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        minLength={2}
                        maxLength={80}
                        required
                      />
                      <label className="field-label" htmlFor="player-phone">
                        WhatsApp mobile
                      </label>
                      <div className="phone-field">
                        <select
                          className="phone-country-select"
                          aria-label="Country calling code"
                          autoComplete="tel-country-code"
                          value={phoneCountryName}
                          onChange={(event) => {
                            const countryName = event.target.value;
                            const country = PHONE_COUNTRIES.find(
                              (option) => option.name === countryName,
                            );
                            setPhoneCountryName(countryName);
                            if (country) setPhone((current) => current.slice(0, country.maxDigits));
                          }}
                        >
                          {PHONE_COUNTRIES.map((country) => (
                            <option key={country.name} value={country.name}>
                              {country.name} ({country.dialCode})
                            </option>
                          ))}
                        </select>
                        <input
                          id="player-phone"
                          className="text-input"
                          autoComplete="tel-national"
                          type="tel"
                          inputMode="numeric"
                          pattern={`[0-9]{${selectedPhoneCountry.minDigits},${selectedPhoneCountry.maxDigits}}`}
                          minLength={selectedPhoneCountry.minDigits}
                          maxLength={selectedPhoneCountry.maxDigits}
                          placeholder="9876543210"
                          value={phone}
                          onChange={(event) => setPhone(event.target.value.replace(/\D/g, "").slice(0, selectedPhoneCountry.maxDigits))}
                          required
                        />
                      </div>
                      <p className="field-note">
                        Enter {selectedPhoneCountry.minDigits === selectedPhoneCountry.maxDigits
                          ? `${selectedPhoneCountry.minDigits} digits`
                          : `${selectedPhoneCountry.minDigits}–${selectedPhoneCountry.maxDigits} digits`}.
                        {" "}We’ll use this for your booking.
                      </p>
                      <button
                        className="button button-dark button-wide"
                        disabled={busy || !selectionAvailable || Boolean(hold) || !validPhoneLength}
                      >
                        {busy ? "Reserving…" : "Proceed to verify"}{" "}
                        <ArrowRight size={17} />
                      </button>
                      {!selectionAvailable && (
                        <p className="inline-error">
                          Choose a starting hour with enough consecutive
                          availability.
                        </p>
                      )}
                      <div className="trust-line">
                        <ShieldCheck size={16} /> Your selected hours are held
                        for 3 minutes while you verify.
                      </div>
                    </form>
                  )}
                </aside>
              </div>
            )
          ) : adminReady ? (
            <AdminPanel
              date={adminDate}
              setDate={setAdminDate}
              slots={slotCache[adminDate] ?? []}
              bookings={visibleBookings}
              allBookings={bookings}
              search={search}
              setSearch={setSearch}
              statusFilter={statusFilter}
              setStatusFilter={setStatusFilter}
              ready={adminReady}
              busy={busy}
              pricing={pricing}
              setPricing={setPricing}
              onSavePricing={savePricing}
              earnings={earnings}
              month={adminMonth}
              setMonth={setAdminMonth}
              notifications={notifications}
              notificationPanelOpen={notificationPanelOpen}
              readNotificationIds={readNotificationIds}
              onToggleNotifications={() =>
                setNotificationPanelOpen((open) => !open)
              }
              onReadNotification={(id) =>
                setReadNotificationIds((current) => [
                  ...new Set([...current, id]),
                ])
              }
              onAction={adminAction}
            />
          ) : null}
          {notice && (
            <div
              className={`notice ${notice.startsWith("Local mock") ? "notice-mock" : ""}`}
              role="status"
            >
              <span>{notice}</span>
              <button
                aria-label="Dismiss message"
                onClick={() => setNotice("")}
              >
                <X size={16} />
              </button>
            </div>
          )}
        </main>
        {newNotification && isAdminRoute && (
          <div className="notification-toast" role="alert">
            <div>
              <strong>New booking confirmed</strong>
              <span>
                {newNotification.name} · ₹
                {newNotification.totalAmount.toLocaleString("en-IN")}
              </span>
            </div>
            <button
              aria-label="Dismiss new booking alert"
              onClick={() => setNewNotification(null)}
            >
              <X size={17} />
            </button>
          </div>
        )}
        <footer className={`footer ${isAdminRoute ? "footer-admin" : ""}`}>
          <span className="footer-brand">
            OVERTHROW BOX CRICKET <i /> A UNIT OF DA SPORTZ
          </span>
          {!isAdminRoute && (
            <section className="footer-location">
              <div>
                <small>LOCATION &amp; DIRECTIONS</small>
                <strong>{VENUE_NAME}</strong>
                <address>{VENUE_ADDRESS}</address>
              </div>
              <a href={VENUE_MAPS_URL} target="_blank" rel="noreferrer" className="maps-link">
                <MapPin size={16} /> View on Google Maps <ArrowRight size={15} />
              </a>
            </section>
          )}
          <span className="footer-hours">OPEN DAILY · 24 / 7</span>
        </footer>
      </div>
    </>
  );
}

function BrandLogo() {
  return (
    <svg
      className="brand-logo"
      viewBox="0 0 390 88"
      role="img"
      aria-label="Overthrow Box Cricket, a unit of Da Sportz"
    >
      <svg x="0" y="0" width="56" height="56" viewBox="0 0 64 64" aria-hidden="true">
        <circle cx="32" cy="34" r="19" fill="#DC2626" stroke="#991B1B" strokeWidth="1.5" />
        <path d="M20 20 C27 28, 27 40, 20 48" stroke="#FFFFFF" strokeWidth="1.5" strokeDasharray="2.5 2.5" strokeLinecap="round" opacity="0.85" />
        <path d="M44 20 C37 28, 37 40, 44 48" stroke="#FFFFFF" strokeWidth="1.5" strokeDasharray="2.5 2.5" strokeLinecap="round" opacity="0.85" />
        <g transform="rotate(28 32 34)">
          <rect x="29.75" y="4" width="4.5" height="17" rx="2" fill="#F8FAFC" stroke="#0F172A" strokeWidth="1" />
          <line x1="29.75" y1="7.5" x2="34.25" y2="7.5" stroke="#0F172A" strokeWidth="1.2" />
          <line x1="29.75" y1="11" x2="34.25" y2="11" stroke="#0F172A" strokeWidth="1.2" />
          <line x1="29.75" y1="14.5" x2="34.25" y2="14.5" stroke="#0F172A" strokeWidth="1.2" />
          <line x1="29.75" y1="18" x2="34.25" y2="18" stroke="#0F172A" strokeWidth="1.2" />
          <rect x="29.75" y="18.5" width="4.5" height="2" fill="#DC2626" />
          <path d="M 29.75 20.5 L 26.25 25.5 L 26.25 54.5 Q 26.25 57.5 29.25 57.5 L 34.75 57.5 Q 37.75 57.5 37.75 54.5 L 37.75 25.5 L 34.25 20.5 Z" fill="#FACC15" stroke="#0F172A" strokeWidth="1.2" strokeLinejoin="round" />
          <path d="M 32 21.5 L 34.25 20.5 L 37.75 25.5 L 37.75 54.5 Q 37.75 57.5 34.75 57.5 L 32 57.5 Z" fill="#EAB308" />
          <path d="M 32 22 L 32 55.5" stroke="#FEF08A" strokeWidth="1.2" strokeLinecap="round" />
          <path d="M 26.8 54.5 L 37.2 54.5" stroke="#0F172A" strokeWidth="1.5" opacity="0.7" />
        </g>
        <path d="M11 18l5-4m-7 11 5-2m39-8 4-4m-3 11 5-1" className="logo-impact" />
      </svg>
      <text x="53" y="39" className="logo-main">
        VERTHROW
      </text>
      <text x="10" y="66" className="logo-sub">
        BOX CRICKET
      </text>
      <path d="M155 51v24" className="logo-divider" />
      <text x="168" y="63" className="logo-tagline">
        A UNIT OF
      </text>
      <text x="168" y="77" className="logo-tagline logo-tagline-strong">
        DA SPORTZ
      </text>
    </svg>
  );
}

function IntroSplash({ onComplete }: { onComplete: () => void }) {
  const completeRef = useRef(onComplete);
  const animationTimer = useRef<number | null>(null);

  useEffect(() => {
    completeRef.current = onComplete;
  }, [onComplete]);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      completeRef.current();
      return;
    }
    const fallbackTimer = window.setTimeout(() => completeRef.current(), 8_000);
    return () => {
      window.clearTimeout(fallbackTimer);
      if (animationTimer.current !== null) window.clearTimeout(animationTimer.current);
    };
  }, []);

  return (
    <div className="intro-splash" aria-label="Overthrow Box Cricket intro">
      <img
        className="splash-animation"
        src="/DA_Sportz-transparent.webp"
        alt="DA Sportz"
        onLoad={() => {
          if (animationTimer.current !== null) window.clearTimeout(animationTimer.current);
          animationTimer.current = window.setTimeout(() => completeRef.current(), 5_300);
        }}
        onError={onComplete}
      />
      <div className="splash-controls">
        <button className="splash-control-button splash-skip" type="button" onClick={onComplete}>
          Skip intro
        </button>
      </div>
    </div>
  );
}

type AdminPanelProps = {
  date: string;
  setDate: (date: string) => void;
  slots: Slot[];
  bookings: Booking[];
  allBookings: Booking[];
  search: string;
  setSearch: (value: string) => void;
  statusFilter: string;
  setStatusFilter: (value: string) => void;
  ready: boolean;
  busy: boolean;
  pricing: PricingConfig;
  setPricing: (pricing: PricingConfig) => void;
  onSavePricing: () => void;
  earnings: EarningsReport | null;
  month: string;
  setMonth: (month: string) => void;
  notifications: Booking[];
  notificationPanelOpen: boolean;
  readNotificationIds: string[];
  onToggleNotifications: () => void;
  onReadNotification: (id: string) => void;
  onAction: (path: string, body: unknown) => void;
};

function AdminPanel(props: AdminPanelProps) {
  const {
    date,
    setDate,
    slots,
    bookings,
    allBookings,
    search,
    setSearch,
    statusFilter,
    setStatusFilter,
    ready,
    busy,
    pricing,
    setPricing,
    onSavePricing,
    earnings,
    month,
    setMonth,
    notifications,
    notificationPanelOpen,
    readNotificationIds,
    onToggleNotifications,
    onReadNotification,
    onAction,
  } = props;
  const confirmedCount = allBookings.filter(
    (booking) => booking.status === "CONFIRMED",
  ).length;
  const cancelledCount = allBookings.filter(
    (booking) => booking.status === "CANCELLED",
  ).length;
  const [rescheduleDrafts, setRescheduleDrafts] = useState<Record<string, {
    date: string;
    startHour: number;
    durationHours: number;
  }>>({});
  const [extensionHours, setExtensionHours] = useState<Record<string, number>>({});
  const [bookingDateMode, setBookingDateMode] = useState<"DATE" | "MONTH" | "ALL">("DATE");
  const [bookingSpecificDate, setBookingSpecificDate] = useState(localDate);
  const [bookingSpecificMonth, setBookingSpecificMonth] = useState(localMonth);
  const bookingFilterDate = bookingSpecificDate;
  const dateFilteredBookings = bookings
    .filter((booking) =>
      bookingDateMode === "ALL" ||
      (bookingDateMode === "MONTH"
        ? bookingSlotDates(booking).some((slotDate) => slotDate.startsWith(bookingSpecificMonth))
        : bookingTouchesDate(booking, bookingFilterDate)),
    )
    .sort((first, second) =>
      first.date.localeCompare(second.date) ||
      first.startHour - second.startHour ||
      (first.confirmedAt ?? 0) - (second.confirmedAt ?? 0),
    );
  const activeBookingDateLabel = bookingDateMode === "ALL"
    ? "All dates"
    : bookingDateMode === "MONTH"
      ? `${new Date(`${bookingSpecificMonth}-01T12:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" })} · overnight included`
      : `${dateLabel(bookingFilterDate)} · overnight included`;
  return (
    <div className="admin-workspace">
      {ready && earnings && (
        <section className="earnings-dashboard" aria-label="Booking earnings">
          <article className="earnings-card earnings-daily">
            <div className="earnings-card-heading">
              <span>DAILY EARNINGS</span>
              <label className="date-control">
                <CalendarDays size={15} />
                <span className="sr-only">Earnings date</span>
                <input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
              </label>
            </div>
            <strong className="earnings-amount">₹{earnings.daily.totalAmount.toLocaleString("en-IN")}</strong>
            <p>{earnings.daily.bookingCount} Bookings ({earnings.daily.totalHours} hrs)</p>
          </article>
          <article className="earnings-card earnings-monthly">
            <div className="earnings-card-heading">
              <span>MONTHLY EARNINGS</span>
              <label className="month-control">
                <CalendarDays size={15} />
                <span className="sr-only">Earnings month</span>
                <input type="month" value={month} onChange={(event) => setMonth(event.target.value)} />
              </label>
            </div>
            <strong className="earnings-amount">₹{earnings.monthly.totalAmount.toLocaleString("en-IN")}</strong>
            <p>{earnings.monthly.bookingCount} Bookings ({earnings.monthly.totalHours} hrs booked this month)</p>
          </article>
          <article className="earnings-card earnings-breakdown">
            <div className="earnings-card-heading"><span>DAY / NIGHT REVENUE</span><small>{new Date(`${month}-01T12:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" })}</small></div>
            <div className="revenue-split"><span><i className="revenue-day-dot" />Day <small>₹{pricing.dayRate.toLocaleString("en-IN")}/hr</small></span><strong>₹{earnings.monthlyDayAmount.toLocaleString("en-IN")}</strong></div>
            <div className="revenue-split"><span><i className="revenue-night-dot" />Night <small>₹{pricing.nightRate.toLocaleString("en-IN")}/hr</small></span><strong>₹{earnings.monthlyNightAmount.toLocaleString("en-IN")}</strong></div>
          </article>
        </section>
      )}
      <div className="admin-notice-head">
        <div>
          <p className="eyebrow">LIVE UPDATES</p>
          <h2>Booking notifications</h2>
        </div>
        <button
          className="button button-outline"
          onClick={onToggleNotifications}
        >
          <Bell size={16} />{" "}
          {notificationPanelOpen
            ? "Hide alerts"
            : `View alerts (${notifications.length})`}
        </button>
      </div>
      {notificationPanelOpen && (
        <section
          className="notification-center"
          aria-label="Booking notifications"
        >
          {notifications.length ? (
            notifications.map((booking) => (
              <article
                className={`notification-item ${readNotificationIds.includes(booking.id) ? "" : "notification-unread"}`}
                key={booking.id}
                onClick={() => onReadNotification(booking.id)}
              >
                <span className="notification-indicator" />
                <div>
                  <strong>{booking.name}</strong>
                  <p>
                    {formatPhoneNumber(booking.phone)} · {dateLabel(booking.date)}
                  </p>
                  <p>
                    {confirmedRangeLabel(booking)} · {booking.durationHours} hr ·
                    ₹{booking.totalAmount.toLocaleString("en-IN")}
                  </p>
                </div>
                <small>
                  {booking.confirmedAt
                    ? new Date(booking.confirmedAt).toLocaleTimeString(
                        "en-IN",
                        { hour: "numeric", minute: "2-digit" },
                      )
                    : ""}
                </small>
              </article>
            ))
          ) : (
            <p className="notification-empty">
              No confirmed bookings in the last 24 hours.
            </p>
          )}
        </section>
      )}
      {ready && (
        <>
          <div className="admin-stats">
            <div>
              <span>CONFIRMED</span>
              <strong>{confirmedCount}</strong>
            </div>
            <div>
              <span>CANCELLED</span>
              <strong>{cancelledCount}</strong>
            </div>
            <div>
              <span>OPEN HOURS</span>
              <strong>
                {slots.filter((slot) => slot.status === "AVAILABLE").length}
                <small> selected day</small>
              </strong>
            </div>
          </div>
          <section className="admin-section pricing-settings">
            <div className="admin-section-heading">
              <div>
                <p className="eyebrow">LIVE PRICING</p>
                <h2>Rates &amp; discounts</h2>
              </div>
              <button className="button button-dark" onClick={onSavePricing} disabled={busy}>
                Save pricing <Check size={15} />
              </button>
            </div>
            <div className="pricing-controls">
              <label>
                Day hourly rate (6:00 AM–6:00 PM)
                <input className="text-input" type="number" min="0" step="1" value={pricing.dayRate}
                  onChange={(event) => setPricing({ ...pricing, dayRate: Number(event.target.value) })} />
              </label>
              <label>
                Night hourly rate (6:00 PM–6:00 AM)
                <input className="text-input" type="number" min="0" step="1" value={pricing.nightRate}
                  onChange={(event) => setPricing({ ...pricing, nightRate: Number(event.target.value) })} />
              </label>
              <label>
                Discount type
                <select className="text-input" value={pricing.discountType}
                  onChange={(event) => setPricing({ ...pricing, discountType: event.target.value as PricingConfig["discountType"] })}>
                  <option value="PERCENTAGE">Percentage</option>
                  <option value="FIXED">Fixed amount</option>
                </select>
              </label>
              <label>
                Discount {pricing.discountType === "PERCENTAGE" ? "(0–100%)" : "(₹)"}
                <input className="text-input" type="number" min="0" max={pricing.discountType === "PERCENTAGE" ? "100" : undefined}
                  step="1" value={pricing.discountValue}
                  onChange={(event) => setPricing({ ...pricing, discountValue: Number(event.target.value) })} />
              </label>
              <label className="strikethrough-toggle">
                <input type="checkbox" checked={pricing.showStrikethrough}
                  onChange={(event) => setPricing({ ...pricing, showStrikethrough: event.target.checked })} />
                Show original price with strikethrough on the booking page
              </label>
            </div>
          </section>
          <section className="admin-section">
            <div className="admin-section-heading">
              <div>
                <p className="eyebrow">DAY CONTROL</p>
                <h2>Slot availability</h2>
              </div>
              <label className="date-control">
                <CalendarDays size={17} />
                <span className="sr-only">Admin date</span>
                <input
                  type="date"
                  value={date}
                  onChange={(event) => setDate(event.target.value)}
                />
              </label>
            </div>
            <div className="admin-slot-grid">
              {slots.map((slot) => (
                <button
                  key={slot.hour}
                  className={`admin-slot admin-${slot.status.toLowerCase()}`}
                  disabled={
                    busy ||
                    slot.status === "PENDING_OTP" ||
                    slot.status === "CONFIRMED"
                  }
                  onClick={() =>
                    onAction("/api/admin/block-slot", {
                      date,
                      hour: slot.hour,
                      action: slot.status === "BLOCKED" ? "unblock" : "block",
                    })
                  }
                  title={
                    slot.status === "CONFIRMED"
                      ? "Confirmed booking"
                      : slot.status === "PENDING_OTP"
                        ? "Customer is verifying"
                        : slot.status === "BLOCKED"
                          ? "Click to unblock"
                          : "Click to block"
                  }
                >
                  <span>{hourLabel(slot.hour)}</span>
                  <strong>
                    {slot.status === "AVAILABLE"
                      ? "OPEN"
                      : slot.status === "PENDING_OTP"
                        ? "HELD"
                        : slot.status}
                  </strong>
                </button>
              ))}
            </div>
            <p className="admin-help">
              Select an open hour to block it. Select a blocked hour to reopen
              it. Held and confirmed hours are protected.
            </p>
          </section>
          <section className="admin-section booking-table-section">
            <div className="admin-section-heading">
              <div>
                <p className="eyebrow">BOOKING REGISTER</p>
                <h2>
                  Customer bookings
                </h2>
              </div>
            </div>
            <div className="booking-filter-bar" aria-label="Filter customer bookings">
              <div className="booking-filter-controls">
                <div className="booking-filter-modes" role="group" aria-label="Booking date filter mode">
                  <button
                    type="button"
                    className={`booking-filter-mode ${bookingDateMode === "DATE" ? "booking-filter-mode-active" : ""}`}
                    aria-pressed={bookingDateMode === "DATE"}
                    onClick={() => setBookingDateMode("DATE")}
                  >
                    By Date
                  </button>
                  <button
                    type="button"
                    className={`booking-filter-mode ${bookingDateMode === "MONTH" ? "booking-filter-mode-active" : ""}`}
                    aria-pressed={bookingDateMode === "MONTH"}
                    onClick={() => setBookingDateMode("MONTH")}
                  >
                    By Month
                  </button>
                  <button
                    type="button"
                    className={`booking-filter-mode ${bookingDateMode === "ALL" ? "booking-filter-mode-active" : ""}`}
                    aria-pressed={bookingDateMode === "ALL"}
                    onClick={() => setBookingDateMode("ALL")}
                  >
                    All Bookings
                  </button>
                </div>
                {bookingDateMode !== "ALL" && (
                  <label className="date-control booking-date-picker">
                    <CalendarDays size={15} />
                    <span className="sr-only">
                      {bookingDateMode === "MONTH" ? "Filter bookings by month" : "Filter bookings by date"}
                    </span>
                    {bookingDateMode === "MONTH" ? (
                      <input
                        type="month"
                        value={bookingSpecificMonth}
                        onChange={(event) => {
                          if (event.target.value) setBookingSpecificMonth(event.target.value);
                        }}
                      />
                    ) : (
                      <input
                        type="date"
                        value={bookingSpecificDate}
                        onChange={(event) => {
                          if (event.target.value) setBookingSpecificDate(event.target.value);
                        }}
                      />
                    )}
                  </label>
                )}
                {bookingDateMode === "DATE" && (
                  <div className="booking-date-quick-filters" aria-label="Quick date filters">
                    <button
                      type="button"
                      className="booking-filter-button"
                      onClick={() => setBookingSpecificDate(addDays(localDate(), -1))}
                    >
                      Yesterday
                    </button>
                    <button
                      type="button"
                      className="booking-filter-button"
                      onClick={() => setBookingSpecificDate(localDate())}
                    >
                      Today
                    </button>
                    <button
                      type="button"
                      className="booking-filter-button"
                      onClick={() => setBookingSpecificDate(addDays(localDate(), 1))}
                    >
                      Tomorrow
                    </button>
                  </div>
                )}
                <div className="table-filters">
                  <label className="search-field">
                    <span className="sr-only">Search bookings</span>
                    <input
                      className="text-input"
                      placeholder="Search name or phone"
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                    />
                  </label>
                  <label className="select-wrap">
                    <span className="sr-only">Filter status</span>
                    <select
                      value={statusFilter}
                      onChange={(event) => setStatusFilter(event.target.value)}
                    >
                      <option value="ALL">All statuses</option>
                      <option value="CONFIRMED">Confirmed</option>
                      <option value="CANCELLED">Cancelled</option>
                    </select>
                    <ChevronDown size={15} />
                  </label>
                </div>
              </div>
              <div className="booking-filter-summary">
                <p className="booking-date-range" aria-live="polite">
                  {activeBookingDateLabel}
                </p>
                <span className="booking-match-count" aria-live="polite">
                  {dateFilteredBookings.length} {dateFilteredBookings.length === 1 ? "booking" : "bookings"} found
                </span>
              </div>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>PLAYER</th>
                    <th>WHATSAPP</th>
                    <th>DATE</th>
                    <th>TIME</th>
                    <th>HOURS</th>
                    <th>AMOUNT</th>
                    <th>STATUS</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {dateFilteredBookings.map((booking) => (
                    <tr key={booking.id}>
                      <td className="customer-cell" data-label="Player">{booking.name}</td>
                      <td data-label="WhatsApp">{formatPhoneNumber(booking.phone)}</td>
                      <td data-label="Date">
                        {new Date(
                          `${booking.date}T12:00:00`,
                        ).toLocaleDateString("en-IN", {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        })}
                      </td>
                      <td data-label="Time">
                        <span>{confirmedRangeLabel(booking)}</span>
                        {bookingSpansMidnight(booking) && (
                          <span className="overnight-booking-badge">Spans Across Midnight</span>
                        )}
                      </td>
                      <td data-label="Hours">{booking.durationHours}</td>
                      <td className="amount-cell" data-label="Amount">
                        ₹{booking.totalAmount.toLocaleString("en-IN")}
                      </td>
                      <td data-label="Status">
                        <span
                          className={`status-pill status-${booking.status.toLowerCase()}`}
                        >
                          {booking.status}
                        </span>
                      </td>
                      <td className="booking-action-cell" data-label="Manage booking">
                        {booking.status === "CONFIRMED" && (() => {
                          const draft = rescheduleDrafts[booking.id] ?? {
                            date: booking.date,
                            startHour: booking.startHour,
                            durationHours: booking.durationHours,
                          };
                          return (
                            <div className="booking-actions">
                              <label>
                                Reschedule date
                                <input type="date" value={draft.date}
                                  onChange={(event) => setRescheduleDrafts((current) => ({
                                    ...current,
                                    [booking.id]: { ...draft, date: event.target.value },
                                  }))} />
                              </label>
                              <label>
                                Start
                                <select value={draft.startHour}
                                  onChange={(event) => setRescheduleDrafts((current) => ({
                                    ...current,
                                    [booking.id]: { ...draft, startHour: Number(event.target.value) },
                                  }))}>
                                  {Array.from({ length: 24 }, (_, hour) => (
                                    <option key={hour} value={hour}>{hourLabel(hour)}</option>
                                  ))}
                                </select>
                              </label>
                              <label>
                                Hours
                                <select value={draft.durationHours}
                                  onChange={(event) => setRescheduleDrafts((current) => ({
                                    ...current,
                                    [booking.id]: { ...draft, durationHours: Number(event.target.value) },
                                  }))}>
                                  {Array.from({ length: 5 }, (_, index) => index + 1).map((hours) => (
                                    <option key={hours} value={hours}>{hours}</option>
                                  ))}
                                </select>
                              </label>
                              <button className="cancel-button" disabled={busy}
                                onClick={() => onAction(`/api/admin/bookings/${booking.id}/reschedule`, draft)}>
                                Reschedule
                              </button>
                              <label>
                                Extend
                                <select value={extensionHours[booking.id] ?? 1}
                                  onChange={(event) => setExtensionHours((current) => ({
                                    ...current,
                                    [booking.id]: Number(event.target.value),
                                  }))}>
                                  {Array.from({ length: 5 }, (_, index) => index + 1).map((hours) => (
                                    <option key={hours} value={hours}>+{hours}h</option>
                                  ))}
                                </select>
                              </label>
                              <button className="cancel-button" disabled={busy}
                                onClick={() => onAction(`/api/admin/bookings/${booking.id}/extend`, {
                                  additionalHours: extensionHours[booking.id] ?? 1,
                                })}>
                                Add time
                              </button>
                              <button
                                className="cancel-button"
                                disabled={busy}
                                onClick={() => onAction(`/api/admin/bookings/${booking.id}/cancel`, {})}>
                                Cancel
                              </button>
                            </div>
                          );
                        })()}
                      </td>
                    </tr>
                  ))}
                  {dateFilteredBookings.length === 0 && (
                    <tr>
                      <td className="empty-table" colSpan={8}>
                        {search.trim() || statusFilter !== "ALL"
                          ? `No bookings match ${bookingDateMode === "MONTH" ? "the selected month" : bookingDateMode === "DATE" ? "the selected date" : "the current filters"} and search/status filters.`
                          : bookingDateMode === "ALL"
                            ? "No bookings found."
                            : bookingDateMode === "MONTH"
                              ? "No bookings scheduled for this month."
                              : "No bookings scheduled for this date."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

export default App;
