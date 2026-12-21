// Asia/Ho_Chi_Minh is UTC+7 all year, without daylight saving time.
const OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The instant when the Vietnamese calendar day containing `now` began. Daily limits count from here. */
export function startOfVietnamDay(now: Date = new Date()): Date {
  const localMs = now.getTime() + OFFSET_MS;
  return new Date(Math.floor(localMs / DAY_MS) * DAY_MS - OFFSET_MS);
}
