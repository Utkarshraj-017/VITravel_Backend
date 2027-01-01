const test = require("node:test");
const assert = require("node:assert/strict");
const { membershipChange } = require("../src/services/chatEvents.service");

function update(coll, fields, fullDocument) {
    return membershipChange({
        operationType: "update", ns: { coll }, documentKey: { _id: "id" },
        updateDescription: { updatedFields: fields }, fullDocument
    });
}

test("membership notifications scope committed changes without exposing user records", () => {
    assert.deepEqual(update("bookings", { status: "cancelled" }, { ride: "ride", user: "user" }),
        { rideId: "ride", userId: "user" });
    assert.deepEqual(update("users", { isBlacklisted: true }), { userId: "id" });
    for (const status of ["cancelled", "completed"]) {
        assert.deepEqual(update("rides", { status }), { rideId: "id" });
    }
    assert.equal(update("rides", { price: 100 }), null);
    assert.equal(update("users", { name: "New name" }), null);
});
