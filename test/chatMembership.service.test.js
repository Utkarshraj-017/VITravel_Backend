const test = require("node:test");
const assert = require("node:assert/strict");
const Ride = require("../src/models/ride.model");
const User = require("../src/models/user.model");
const Booking = require("../src/models/booking.model");
const { getChatMembership } = require("../src/services/chatMembership.service");

test("chat uses stored departure for creators and confirmed passengers", async t => {
    const ride = { creator: "owner", status: "active", departureAt: new Date("2099-01-01") };
    t.mock.method(Ride, "findById", () => ({
        select(fields) {
            assert.ok(fields.split(" ").includes("departureAt"));
            return ride;
        }
    }));
    t.mock.method(User, "findById", () => ({ select: () => ({ isBlacklisted: false }) }));
    t.mock.method(Booking, "findOne", () => ({ select: () => ({ status: "confirmed" }) }));
    for (const time of ["2:30 PM", "9:00", "09:00"]) {
        ride.time = time;
        assert.equal((await getChatMembership("ride", "owner")).allowed, true);
        assert.equal((await getChatMembership("ride", "guest")).allowed, true);
    }
    for (const departure of [new Date(0), undefined, null, new Date(NaN)]) {
        ride.departureAt = departure;
        assert.equal((await getChatMembership("ride", "owner")).allowed, false);
        assert.equal((await getChatMembership("ride", "guest")).allowed, false);
    }
});
