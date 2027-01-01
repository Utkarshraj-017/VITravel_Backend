const mongoose = require("mongoose");
const Ride = require("../models/ride.model");
const User = require("../models/user.model");
const Booking = require("../models/booking.model");

// Stream only invalidation hints after MongoDB commits. OueChat always consults
// the current membership before revoking, including after a rapid rebooking.
function membershipChange(change) {
    const { ns, documentKey, operationType, updateDescription, fullDocument } = change;
    const fields = updateDescription?.updatedFields ?? {};
    const replaced = operationType === "replace" || operationType === "delete";
    if (ns.coll === Ride.collection.name && (replaced || "status" in fields || "departureAt" in fields)) {
        return { rideId: String(documentKey._id) };
    }
    if (ns.coll === User.collection.name && (replaced || "isBlacklisted" in fields)) {
        return { userId: String(documentKey._id) };
    }
    if (ns.coll === Booking.collection.name && (replaced || "status" in fields)) {
        if (!fullDocument) return {};
        return { rideId: String(fullDocument.ride), userId: String(fullDocument.user) };
    }
    return null;
}

function streamChatEvents(req, res) {
    const stream = mongoose.connection.db.watch([{
        $match: {
            "ns.coll": { $in: [Ride.collection.name, Booking.collection.name, User.collection.name] },
            operationType: { $in: ["update", "replace", "delete"] }
        }
    }], { fullDocument: "updateLookup" });
    res.set({
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no"
    });
    res.flushHeaders();
    const heartbeat = setInterval(() => res.write(": heartbeat\n\n"), 15000);
    res.once("close", () => {
        clearInterval(heartbeat);
        void stream.close().catch(() => {});
    });
    stream.on("change", change => {
        const event = membershipChange(change);
        if (event && !res.write("data: " + JSON.stringify(event) + "\n\n")) res.end();
    });
    stream.on("error", error => {
        console.error("Chat membership stream failed:", error.message);
        res.end();
    });
    stream.on("close", () => res.end());
}

module.exports = { membershipChange, streamChatEvents };
