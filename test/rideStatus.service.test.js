const assert = require("node:assert/strict");
const test = require("node:test");
const mongoose = require("mongoose");
const Ride = require("../src/models/ride.model");
const Booking = require("../src/models/booking.model");
const { completeExpiredRides } = require("../src/services/rideStatus.service");

test("completes a backlog in separate transactions with matching bookings", async t => {
    const pending = Array.from({ length: 205 }, (_, _id) => ({ _id }));
    const session = {
        withTransaction: t.mock.fn(fn => fn()),
        endSession: t.mock.fn()
    };
    t.mock.method(mongoose, "startSession", async () => session);
    t.mock.method(Ride, "find", filter => {
        assert.equal(filter.status, "active");
        assert.ok(filter.departureAt.$lte instanceof Date);
        return {
            select() { return this; },
            limit(n) { this.size = n; return this; },
            session(s) { assert.equal(s, session); return this; },
            async lean() { return pending.splice(0, this.size); }
        };
    });
    let ids;
    t.mock.method(Ride, "updateMany", async (filter, update, options) => {
        assert.equal(options.session, session);
        assert.equal(update.$set.status, "completed");
        ids = filter._id.$in;
        return { modifiedCount: ids.length };
    });
    t.mock.method(Booking, "updateMany", async (filter, update, options) => {
        assert.equal(options.session, session);
        assert.equal(filter.status, "confirmed");
        assert.deepEqual(filter.ride.$in, ids);
        assert.equal(update.$set.status, "completed");
        return { modifiedCount: ids.length * 2 };
    });
    assert.deepEqual(await completeExpiredRides(), { modifiedCount: 205, bookingModifiedCount: 410 });
    assert.equal(session.withTransaction.mock.callCount(), 3);
    assert.equal(session.endSession.mock.callCount(), 1);
});

test("coordinate expiry removes only the due endpoint and preserves the ride", async t => {
    const { clearExpiredCoordinates } = require("../src/services/rideStatus.service");
    const writes = t.mock.method(Ride, "updateMany", async () => ({}));
    await clearExpiredCoordinates();
    assert.equal(writes.mock.callCount(), 2);
    for (const [i, field] of ["from", "destination"].entries()) {
        const [filter, update] = writes.mock.calls[i].arguments;
        assert.ok(filter[field + ".coordinatesExpireAt"].$lte instanceof Date);
        assert.deepEqual(update, { $unset: { [field + ".location"]: 1 } });
    }
    const ride = Ride.hydrate({
        creator: new mongoose.Types.ObjectId(), price: 100, availableSeats: 2,
        date: "2099-02-01", time: "12:00",
        from: { label: "Origin", placeId: "a", coordinatesExpireAt: new Date(0) },
        destination: { label: "End", placeId: "b", location: { type: "Point", coordinates: [77, 23] } }
    });
    await ride.validate();
    assert.equal(ride.from.location, undefined);
    assert.equal(ride.from.placeId, "a");
    ride.from.coordinatesExpireAt = new Date(Date.now() + 60000);
    await assert.rejects(ride.validate(), /location/);
});
