const assert = require("node:assert/strict");
const test = require("node:test");
const { Types } = require("mongoose");
const Ride = require("../src/models/ride.model");
const { updateRideController } = require("../src/controllers/ride.controller");

async function update(t, date, body, matchedCount = 1) {
    const creator = new Types.ObjectId();
    const place = placeId => ({
        placeId, label: placeId, location: { type: "Point", coordinates: [77, 12] }
    });
    const ride = Ride.hydrate({
        _id: new Types.ObjectId(), creator, status: "active",
        from: place("A"), destination: place("B"), availableSeats: 2,
        price: 100, passengers: [new Types.ObjectId()], date, time: "12:00"
    });
    await ride.validate();
    t.mock.method(Ride, "findById", async () => ride);
    const write = t.mock.method(Ride.collection, "updateOne", async () => ({ matchedCount }));
    const res = {
        status(code) { this.code = code; return this; },
        json(value) { this.body = value; }
    };
    await updateRideController({ params: { id: ride.id }, user: { _id: creator }, body }, res);
    return { res, write };
}

test("an expired active ride cannot be rescheduled", async t => {
    const { res, write } = await update(t, "2000-01-01", { date: "2099-02-01" });
    assert.equal(res.code, 400);
    assert.equal(write.mock.callCount(), 0);
});

test("price edits require an upcoming active ride at write time", async t => {
    const { res, write } = await update(t, "2099-01-01", { price: 120 }, 0);
    const [filter] = write.mock.calls[0].arguments;
    assert.equal(filter.status, "active");
    assert.deepEqual(filter.$expr, { $gt: ["$departureAt", "$$NOW"] });
    assert.equal(res.code, 409);
});

test("upcoming rides can be rescheduled while preserving seat update guards", async t => {
    const { res, write } = await update(t, "2099-01-01", { date: "2099-02-01", availableSeats: 3, expectedAvailableSeats: 2 });
    const [filter] = write.mock.calls[0].arguments;
    assert.equal(filter.availableSeats, 2);
    assert.deepEqual(filter.passengers, { $size: 1 });
    assert.equal(filter.status, "active");
    assert.equal(res.code, 200);
    assert.equal(res.body.ride.departureAt.toISOString(), "2099-02-01T06:30:00.000Z");
});

const { createRideController, getAllRidesController, searchRidesController } =
    require("../src/controllers/ride.controller");

async function request(controller, input) {
    const res = {
        status(code) { this.code = code; return this; },
        json(value) { this.body = value; }
    };
    await controller({ user: { _id: new Types.ObjectId() }, ...input }, res);
    return res;
}

for (const invalid of [{ date: "2099-02-29" }, { price: "Infinity" }]) {
    test("rejects invalid ride fields on create and edit " + JSON.stringify(invalid), async t => {
        const place = placeId => ({
            placeId, label: placeId, location: { type: "Point", coordinates: [77, 12] }
        });
        const body = {
            from: place("A"), destination: place("B"), availableSeats: 1,
            date: "2099-01-01", time: "12:00", price: "120", ...invalid
        };
        const save = t.mock.method(Ride.prototype, "save", async () => {});
        assert.equal((await request(createRideController, { body })).code, 400);
        assert.equal(save.mock.callCount(), 0);
        save.mock.restore();
        const { res, write } = await update(t, "2099-01-01", invalid);
        assert.equal(res.code, 400);
        assert.equal(write.mock.callCount(), 0);
    });
}

test("invalid filters return 400 before querying MongoDB", async t => {
    const find = t.mock.method(Ride, "find", () => {});
    for (const query of [
        { date: "bad" }, { date: "2030-02-30" }, { minPrice: "bad" },
        { maxPrice: "Infinity" }, { minPrice: "30", maxPrice: "20" }, { availableSeats: "1.5" }
    ]) {
        assert.equal((await request(getAllRidesController, { query })).code, 400);
    }
    const query = { fromLng: "77", fromLat: "12", toLng: "78", toLat: "13", date: "2030-02-30" };
    assert.equal((await request(searchRidesController, { query })).code, 400);
    assert.equal(find.mock.callCount(), 0);
});

test("valid leap days and zero minimum prices are accepted", async t => {
    const find = t.mock.method(Ride, "find", () => ({
        populate() { return this; }, async sort() { return []; }
    }));
    const query = { date: "2032-02-29", minPrice: "0", maxPrice: "20" };
    assert.equal((await request(getAllRidesController, { query })).code, 200);
    const [filter] = find.mock.calls[0].arguments;
    assert.deepEqual(filter.price, { $gte: 0, $lte: 20 });
    assert.deepEqual(filter.date.$lt, new Date("2032-03-01"));
});

test("expired rides cannot be cancelled while completion is pending", async t => {
    const { cancelRideController } = require("../src/controllers/ride.controller");
    const creator = new Types.ObjectId();
    const ride = { creator, status: "active", departureAt: new Date(0) };
    t.mock.method(require("mongoose"), "startSession", async () => ({
        withTransaction: fn => fn(), endSession() {}
    }));
    t.mock.method(Ride, "findById", () => ({ session: async () => ride }));
    const res = await request(cancelRideController, {
        params: { id: new Types.ObjectId().toString() }, user: { _id: creator }
    });
    assert.equal(res.code, 400);
    assert.equal(ride.status, "active");
});

test("a stale form cannot restore a booked seat", async t => {
    const { res, write } = await update(t, "2099-01-01", {
        price: 120, availableSeats: 3, expectedAvailableSeats: 3
    });
    assert.equal(res.code, 409);
    assert.equal(write.mock.callCount(), 0);
});

test("seat edits require the original seat count", async t => {
    const { res, write } = await update(t, "2099-01-01", { availableSeats: 3 });
    assert.equal(res.code, 400);
    assert.equal(write.mock.callCount(), 0);
});

test("price-only edits leave the current seats untouched", async t => {
    const { res, write } = await update(t, "2099-01-01", { price: 120 });
    assert.equal(res.code, 200);
    assert.equal(write.mock.calls[0].arguments[1].$set.availableSeats, undefined);
});

test("a concurrent seat change rejects the entire write", async t => {
    const { res, write } = await update(t, "2099-01-01", {
        availableSeats: 0, expectedAvailableSeats: 2
    }, 0);
    assert.equal(write.mock.calls[0].arguments[0].availableSeats, 2);
    assert.equal(res.code, 409);
});

const coordinates = { fromLng: "77", fromLat: "23", toLng: "78", toLat: "24" };

test("nearby search combines both endpoints, price, seats and IST day, sorting by proximity", async t => {
    const place = lng => ({ location: { coordinates: [lng, lng < 78 ? 23 : 24] } });
    const find = t.mock.method(Ride, "find", () => ({
        populate() { return this; },
        async lean() {
            return [77.01, 77].map(lng => ({ from: place(lng), destination: place(78) }));
        }
    }));
    const query = { ...coordinates, radiusKm: "5", minPrice: "0", maxPrice: "250", availableSeats: "2", date: "2099-01-01" };
    const res = await request(searchRidesController, { query });
    assert.equal(res.code, 200);
    const [filter] = find.mock.calls[0].arguments;
    assert.deepEqual(filter.availableSeats, { $gt: 0, $gte: 2 });
    assert.deepEqual(filter.price, { $gte: 0, $lte: 250 });
    assert.equal(filter.departureAt.$gte.toISOString(), "2098-12-31T18:30:00.000Z");
    assert.deepEqual(filter["from.location"].$geoWithin.$centerSphere[0], [77, 23]);
    assert.deepEqual(filter["destination.location"].$geoWithin.$centerSphere[0], [78, 24]);
    for (const field of ["from.location", "destination.location"]) {
        assert.equal(filter[field].$geoWithin.$centerSphere[1], 5 / 6378.1);
    }
    assert.equal(res.body.rides[0].startKm, 0);
    assert.ok(res.body.rides[1].startKm > 1);
    assert.equal(res.body.rides[1].endKm, 0);
});

test("nearby search rejects invalid filters without querying rides", async t => {
    const find = t.mock.method(Ride, "find", () => {});
    for (const invalid of [{ minPrice: "100", maxPrice: "99" }, { availableSeats: "0.5" }, { fromLat: "91" }, { radiusKm: "0" }, { radiusKm: "Infinity" }]) {
        const res = await request(searchRidesController, { query: { ...coordinates, ...invalid } });
        assert.equal(res.code, 400);
    }
    assert.equal(find.mock.callCount(), 0);
});

test("pickup-only searches don't filter on the destination or report its distance", async t => {
    const find = t.mock.method(Ride, "find", () => ({
        populate() { return this; },
        async lean() { return [{ from: { location: { coordinates: [77, 23] } } }]; }
    }));
    const res = await request(searchRidesController, { query: { fromLng: "77", fromLat: "23" } });
    assert.equal(res.code, 200);
    assert.equal(find.mock.calls[0].arguments[0]["destination.location"], undefined);
    assert.equal(res.body.rides[0].startKm, 0);
    assert.equal(res.body.rides[0].endKm, undefined);
});
