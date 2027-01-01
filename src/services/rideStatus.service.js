const rideModel = require("../models/ride.model");
const bookingModel = require("../models/booking.model");
const mongoose = require("mongoose");

const BATCH_SIZE = 100;

const completeExpiredRides = async () => {
    const expired = { status: "active", departureAt: { $lte: new Date() } };
    const session = await mongoose.startSession();
    const totals = { modifiedCount: 0, bookingModifiedCount: 0 };

    try {
        while (true) {
            // Read and update in one snapshot. A conflicting write retries the batch.
            const batch = await session.withTransaction(async () => {
                const rides = await rideModel.find(expired).select("_id")
                    .limit(BATCH_SIZE).session(session).lean();
                if (!rides.length) return null;

                const ids = { $in: rides.map(ride => ride._id) };
                const update = { $set: { status: "completed" } };
                const result = await rideModel.updateMany(
                    { ...expired, _id: ids }, update, { session }
                );
                const bookings = await bookingModel.updateMany(
                    { ride: ids, status: "confirmed" }, update, { session }
                );
                return {
                    modifiedCount: result.modifiedCount,
                    bookingModifiedCount: bookings.modifiedCount
                };
            });

            if (!batch) break;
            totals.modifiedCount += batch.modifiedCount;
            totals.bookingModifiedCount += batch.bookingModifiedCount;
            if (batch.modifiedCount < BATCH_SIZE) break;
        }
        return totals;
    } finally {
        await session.endSession();
    }
};

// Only remove temporary Google points. A TTL index would delete the entire ride.
async function clearExpiredCoordinates() {
    const now = new Date();
    for (const field of ["from", "destination"]) {
        await rideModel.updateMany(
            { [field + ".coordinatesExpireAt"]: { $lte: now }, [field + ".location"]: { $exists: true } },
            { $unset: { [field + ".location"]: 1 } },
            { timestamps: false }
        );
    }
}

// Run immediately in the background so a backlog cannot delay HTTP startup.
const startRideStatusService = () => {
    let running = false;
    const run = async () => {
        if (running) return;
        running = true;
        try {
            await clearExpiredCoordinates().catch(error => {
                console.error("Failed to clear expired coordinates:", error);
            });
            await completeExpiredRides();
        } catch (error) {
            console.error("Failed to complete expired rides:", error);
        } finally {
            running = false;
        }
    };

    void run();
    const interval = setInterval(run, 60 * 1000);
    // The HTTP server keeps the process alive; this avoids the timer alone
    // preventing graceful process shutdown in scripts and tests.
    interval.unref?.();

    return interval;
};

module.exports = {
    completeExpiredRides,
    startRideStatusService,
    clearExpiredCoordinates
};
