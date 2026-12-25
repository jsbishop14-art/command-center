// Run the unit suite as if it were another day: CC_TEST_NOW=2027-03-15 npm run test:unit
// (CC13 spec section 1 item 4). Only the wall clock moves. Time still passes at its normal rate, and
// timers are untouched, so nothing hangs. Dates built from an explicit value are never changed.
// Without CC_TEST_NOW this file does nothing.
const target = process.env.CC_TEST_NOW;

if (target) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(target) ? `${target}T10:00:00-05:00` : target;
  const start = new Date(day).getTime();
  if (Number.isNaN(start)) throw new Error(`CC_TEST_NOW is not a date: ${target}`);
  const RealDate = Date;
  const offset = start - RealDate.now();
  process.env.CC_TEST_OFFSET_MS = String(offset); // for a stand-in program that writes the time (fake_osascript.py)

  class ShiftedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(RealDate.now() + offset);
      else super(...(args as [number]));
    }
    static now(): number {
      return RealDate.now() + offset;
    }
  }
  globalThis.Date = ShiftedDate as unknown as DateConstructor;
}
