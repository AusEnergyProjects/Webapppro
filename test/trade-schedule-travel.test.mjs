import test from "node:test";
import assert from "node:assert/strict";
import { applyScheduleChangeDrafts } from "../src/lib/trade-schedule.ts";
import { previewTravelLegs, scheduleTravelLegs } from "../src/lib/trade-schedule-travel.ts";

const time = (value) => `2026-12-22T${value}`;
const visit = (id, starts, ends, fields) => ({
  id, workOrderId: id, workNumber: id, startsAt: time(starts), endsAt: time(ends),
  appointmentType: "site_visit", status: "scheduled", assigneeMemberId: "worker-a",
  assigneeLabel: "Worker A", addressPostcode: "3000", ...fields,
});
const first = visit("first", "09:00", "10:00");
const next = visit("next", "10:15", "11:15", { addressPostcode: "3175", appointmentType: "work" });

test("pair each worker's consecutive site visits by local day and round allowances to booking slots", () => {
  const input = [
    next, visit("other", "10:00", "11:00", { assigneeMemberId: "worker-b" }),
    visit("unassigned", "10:00", "11:00", { assigneeMemberId: "" }),
    visit("cancelled", "09:30", "11:00", { status: "cancelled" }), first,
    { ...next, id: "tomorrow", startsAt: "2026-12-23T09:30", endsAt: "2026-12-23T10:30", workOrderId: "later" },
  ];
  assert.deepEqual(scheduleTravelLegs(input, []), [{
    from: first, to: next, gapMinutes: 15, freeMinutes: 15, allowanceMinutes: 60, shortfallMinutes: 45,
  }]);
  assert.equal(input[0], next);
});

test("matching jobs, site IDs and normalised street addresses avoid trips but shared postcodes do not", () => {
  const origin = { ...first, serviceSiteId: "site", addressLine1: "1 Main St", addressSuburb: "Melbourne" };
  const adjacent = visit("different", "10:00", "10:30", { appointmentType: "installation" });
  for (const fields of [{ workOrderId: first.id }, { serviceSiteId: "site" }, { addressLine1: " 1 MAIN  ST ", addressSuburb: "melbourne" }]) {
    assert.deepEqual(scheduleTravelLegs([origin, { ...adjacent, ...fields }], []), []);
  }
  const [leg] = scheduleTravelLegs([origin, adjacent], []);
  assert.equal(leg.allowanceMinutes, 15);
  assert.equal(leg.shortfallMinutes, 15);
});

test("protected and unmapped stops need a manual check and cannot be skipped to infer another trip", () => {
  for (const fields of [{ protectedJob: true }, { addressPostcode: "" }, { addressPostcode: "9999" }, { addressPostcode: "800" }]) {
    const middle = visit("middle", "10:00", "10:15", fields);
    const legs = scheduleTravelLegs([first, middle, next], []);
    assert.equal(legs.length, 2);
    for (const leg of legs) {
      assert.equal(leg.allowanceMinutes, null);
      assert.equal(leg.shortfallMinutes, null);
    }
  }
});

test("calls, office tasks, reviews and unavailability use time without adding stops or double counting overlaps", () => {
  const last = visit("last", "11:30", "12:30", { appointmentType: "service", addressPostcode: "3175" });
  const legs = scheduleTravelLegs([
    first, last, visit("call", "10:00", "10:30", { appointmentType: "phone_call" }),
    visit("task", "10:15", "10:45", { appointmentType: "admin" }),
    visit("review", "10:30", "10:45", { appointmentType: "quote_review" }),
  ], [
    { teamMemberId: "worker-a", startsAt: time("11:00"), endsAt: time("11:15") },
    { teamMemberId: "worker-b", startsAt: time("10:00"), endsAt: time("11:30") },
  ]);
  assert.deepEqual(legs, [{ from: first, to: last, gapMinutes: 90, freeMinutes: 30, allowanceMinutes: 60, shortfallMinutes: 30 }]);
});

test("a proposed or edited visit previews both adjacent trips and includes overlaps in the shortfall", () => {
  const moved = visit("moving", "09:45", "10:15", { addressPostcode: "3175" });
  const original = [first, { ...moved, startsAt: time("12:00"), endsAt: time("12:30") }, { ...next, addressPostcode: "3000" }];
  const legs = previewTravelLegs(original, [], moved);
  assert.deepEqual(legs.map(({ gapMinutes, shortfallMinutes }) => [gapMinutes, shortfallMinutes]), [[-15, 75], [0, 60]]);
  assert.deepEqual(previewTravelLegs(original, [], { ...moved, assigneeMemberId: "worker-b" }), []);
  const drafts = applyScheduleChangeDrafts(original, [{ appointmentId: moved.id, startsAt: moved.startsAt, memberId: "worker-a", durationMinutes: 30 }]);
  assert.deepEqual(scheduleTravelLegs(drafts, []).map((leg) => leg.shortfallMinutes), [75, 60]);
  assert.equal(original[1].startsAt, time("12:00"));
});
