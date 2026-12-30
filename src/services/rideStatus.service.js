const rideModel = require("../models/ride.model");
const bookingModel = require("../models/booking.model");
const mongoose = require("mongoose");

// Move expired active rides to completed. The status condition prevents
// cancelled rides from being overwritten as completed.
const completeExpiredRides = async () => {
    const now = new Date();
    const expiredRides = await rideModel
        .find({ status: "active", departureAt: { $lte: now } })
        .select("_id")
        .lean();

    if (expiredRides.length === 0) {
        return { modifiedCount: 0, bookingModifiedCount: 0 };
    }

    const session = await mongoose.startSession();
    let completedRideCount = 0;
    let completedBookingCount = 0;

    try {
        await session.withTransaction(async () => {
            // withTransaction can retry, so reset the counters each attempt
            completedRideCount = 0;
            completedBookingCount = 0;

            for (const { _id } of expiredRides) {
                // rechecking departureAt skips rides rescheduled meanwhile
                const completedRide = await rideModel.findOneAndUpdate(
                    { _id, status: "active", departureAt: { $lte: now } },
                    { $set: { status: "completed" } },
                    { new: true, session }
                );

                if (!completedRide) continue;

                const bookingUpdate = await bookingModel.updateMany(
                    { ride: _id, status: "confirmed" },
                    { $set: { status: "completed" } },
                    { session }
                );

                completedRideCount += 1;
                completedBookingCount += bookingUpdate.modifiedCount;
            }
        });
    } finally {
        await session.endSession();
    }

    if (completedRideCount > 0) {
        console.log(`${completedRideCount} ride(s) marked as completed`);
    }

    return {
        modifiedCount: completedRideCount,
        bookingModifiedCount: completedBookingCount
    };
};

// Start the periodic status check after the database connection is ready.
const startRideStatusService = async () => {
    await completeExpiredRides();

    // Run once per minute. The immediate run above also handles rides that
    // expired while the server was offline.
    const interval = setInterval(() => {
        completeExpiredRides().catch((error) => {
            console.error("Failed to complete expired rides:", error);
        });
    }, 60 * 1000);

    // The HTTP server keeps the process alive; this avoids the timer alone
    // preventing graceful process shutdown in scripts and tests.
    interval.unref?.();

    return interval;
};

module.exports = {
    completeExpiredRides,
    startRideStatusService
};
