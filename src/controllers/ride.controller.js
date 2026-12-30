const rideModel = require("../models/ride.model");
const bookingModel = require("../models/booking.model");
const mongoose = require("mongoose");

// Attach an HTTP status to errors raised inside the ride-cancellation
// transaction so the controller can return the correct API response.
const createHttpError = (statusCode, message) => {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
};

// Validating placeSchema (google maps location)
const isPlace = (p) =>
    Boolean(p?.placeId && p?.label && p?.location?.coordinates?.length === 2);

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const errorStatus = (error) =>
    ["ValidationError", "CastError"].includes(error.name) ? 400 : 500;

//----------------------------------------------------------------------

const createRideController = async (req, res) => {
    try {
        const {
            from,
            destination,
            date,
            time,
            availableSeats,
            price
        } = req.body;

        // validating the required fields
        const seats = Number(availableSeats);
        if (!Number.isInteger(seats) || seats < 1 || !(Number(price) > 0)) {
            return res.status(400).json({ message: "Invalid seats or price" });
        }
        if (!isPlace(from) || !isPlace(destination)) {
            return res.status(400).json({ message: "Select source and destination from the suggestions" });
        }
        if (from.placeId === destination.placeId) {
            return res.status(400).json({ message: "Source and destination cannot be the same" });
        }

        const newRide = new rideModel({
            from, destination, date, time,
            availableSeats: seats,
            price,
            creator: req.user._id
        });

        await newRide.validate(); // runs the hook that builds departureAt
        if (!newRide.departureAt || newRide.departureAt <= new Date()) {
            return res.status(400).json({ message: "Enter a valid future date and time" });
        }

        await newRide.save();
        return res.status(201).json(newRide);
    }
    catch (error) {
        return res.status(errorStatus(error)).json({ message: error.message });
    }
};

//--------------------------------------------------------------------

const getAllRidesController = async (req, res) => {
    try {

        // 1. Get optional filters from req.query
        // any parameters not provided will be undefined 
        const { from, destination, date, availableSeats, minPrice, maxPrice } = req.query;

        const filter = {
            status: "active",
            availableSeats: { $gt: 0 },
            departureAt: { $gt: new Date() }
        };

        if (from) filter["from.label"] = { $regex: escapeRegex(from), $options: "i" };
        if (destination) filter["destination.label"] = { $regex: escapeRegex(destination), $options: "i" };


        if (availableSeats !== undefined) {
            const minimumSeats = Number(availableSeats);

            if (!Number.isFinite(minimumSeats) || minimumSeats < 0) {
                return res.status(400).json({
                    message: "Available seats must be a non-negative number"
                });
            }

            filter.availableSeats = {
                // Active ride listings must always have at least one seat,
                // even when the requested minimum is zero.
                $gt: 0,
                $gte: minimumSeats
            };
        }

        if (minPrice || maxPrice) {
            filter.price = {};

            if (minPrice) {
                filter.price.$gte = Number(minPrice);
            }

            if (maxPrice) {
                filter.price.$lte = Number(maxPrice);
            }
        }

        // Date filter
        if (date) {
            const startDate = new Date(date);
            const endDate = new Date(date);

            endDate.setDate(endDate.getDate() + 1);

            filter.date = {
                $gte: startDate,
                $lt: endDate
            };
        }


        const rides = await rideModel
            .find(filter)
            .populate("creator", "name username")
            .sort({ departureAt: 1 });

        return res.status(200).json({ count: rides.length, rides });

    }
    catch (error) {
        return res.status(500).json({
            message: error.message
        });
    }
};

const getMyRidesController = async (req, res) => {
    try {
        // get only the rides created by the logged-in user
        // get the user id from the request object : It is set in the auth middleware after verifying the token
        const userId = req.user._id;

        // find all the rides created by the user 
        const rides = await rideModel.find({ creator: userId }).sort({ createdAt: -1 }); // sort rides by createdAt in descending order

        return res.status(200).json({
            count: rides.length,
            rides
        });
    } catch (error) {
        return res.status(500).json({
            message: error.message
        });
    }
};

const getRideByIdController = async (req, res) => {
    try {
        const { id } = req.params;

        // Check whether ID has a valid MongoDB ObjectId format
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({
                message: "Invalid ride ID"
            });
        }

        const ride = await rideModel
            .findById(id)
            .populate("creator", "name username")
            .populate("passengers", "name username");

        if (!ride) {
            return res.status(404).json({
                message: "Ride not found"
            });
        }

        return res.status(200).json(ride);

    } catch (error) {
        return res.status(error).json({
            message: error.message
        });
    }
};


const updateRideController = async (req, res) => {
    try {
        const { id } = req.params;

        const {
            from,
            destination,
            date,
            time,
            availableSeats,
            price
        } = req.body;

        // Validate MongoDB ObjectId
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({
                message: "Invalid ride ID"
            });
        }

        // Find the ride
        const ride = await rideModel.findById(id);

        if (!ride) {
            return res.status(404).json({
                message: "Ride not found"
            });
        }

        // Only the creator can update the ride
        if (ride.creator.toString() !== req.user._id.toString()) {
            return res.status(403).json({
                message: "You are not authorized to update this ride"
            });
        }

        // Only active rides can be updated
        if (ride.status !== "active") {
            return res.status(400).json({
                message: "Only active rides can be updated"
            });
        }

        // Validate available seats
        const requestedAvailableSeats = availableSeats !== undefined
            ? Number(availableSeats)
            : undefined;

        if (availableSeats !== undefined &&
            (availableSeats === null || availableSeats === "" ||
                !Number.isInteger(requestedAvailableSeats) || requestedAvailableSeats < 0)) {
            return res.status(400).json({
                message: "Available seats must be a non-negative whole number"
            });
        }


        // Validate price
        if (price !== undefined && (isNaN(Number(price)) || Number(price) <= 0)) {
            return res.status(400).json({
                message: "Price must be greater than 0"
            });
        }

        // validate places
        if ((from !== undefined && !isPlace(from)) ||
            (destination !== undefined && !isPlace(destination))) {
            return res.status(400).json({ message: "Invalid source or destination" });
        }
        if ((from ?? ride.from).placeId === (destination ?? ride.destination).placeId) {
            return res.status(400).json({ message: "Source and destination cannot be the same" });
        }


        // Update only fields that were actually provided
        if (from !== undefined) {
            ride.from = from;
        }

        if (destination !== undefined) {
            ride.destination = destination;
        }

        if (date !== undefined) {
            ride.date = date;
        }

        if (time !== undefined) {
            ride.time = time;
        }

        if (availableSeats !== undefined) {
            ride.availableSeats = requestedAvailableSeats;
        }

        if (price !== undefined) {
            ride.price = Number(price);
        }
        // prevent end moment updation 
        if (availableSeats !== undefined) {
            ride.$where = { passengers: { $size: ride.passengers.length } };
        }

        // Validate updated date and time
        await ride.validate();
        if ((date !== undefined || time !== undefined) &&
            (!ride.departureAt || ride.departureAt <= new Date())) {
            return res.status(400).json({ message: "Enter a valid future date and time" });
        }

        // Save updated ride
        await ride.save();

        return res.status(200).json({
            message: "Ride updated successfully",
            ride
        });

    }
    catch (error) {
        if (error.name === "DocumentNotFoundError") {
            return res.status(409).json({ message: "Bookings changed, please try again" });
        }
        return res.status(errorStatus(error)).json({
            message: error.message
        });
    }
}

const cancelRideController = async (req, res) => {
    const { id } = req.params;

    // Validate the identifier before opening a database session.
    if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({
            message: "Invalid ride ID"
        });
    }

    const session = await mongoose.startSession();

    try {
        let cancelledRide;
        let cancelledBookingCount = 0;

        // Ride cancellation and booking cancellation must succeed or fail
        // together, otherwise users can retain confirmed bookings for a ride
        // that no longer exists as an active option.
        await session.withTransaction(async () => {
            const ride = await rideModel
                .findById(id)
                .session(session);

            if (!ride) {
                throw createHttpError(404, "Ride not found");
            }

            if (ride.creator.toString() !== req.user._id.toString()) {
                throw createHttpError(403, "You are not authorized to cancel this ride");
            }

            if (ride.status !== "active") {
                throw createHttpError(400, "Only active rides can be canceled");
            }

            ride.status = "cancelled";
            await ride.save({ session });

            // Cancel all confirmed bookings without changing the ride's seat
            // count, because a cancelled ride cannot be booked again.
            const bookingUpdate = await bookingModel.updateMany(
                {
                    ride: ride._id,
                    status: "confirmed"
                },
                {
                    $set: { status: "cancelled" }
                },
                { session }
            );

            cancelledRide = ride;
            cancelledBookingCount = bookingUpdate.modifiedCount;
        });

        return res.status(200).json({
            message: "Ride canceled successfully",
            ride: cancelledRide,
            cancelledBookingCount
        });
    } catch (error) {
        return res.status(error.statusCode || 500).json({
            message: error.message
        });
    } finally {
        await session.endSession();
    }
};

//----------------------------------------------------------------------------

// Radius based searching of rides
const RADIUS_KM = Number(process.env.SEARCH_RADIUS_KM) || 40;
const EARTH_KM = 6378.1;

const distanceKm = ([lng1, lat1], [lng2, lat2]) => {
    const rad = (d) => (d * Math.PI) / 180;
    const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 +
        Math.cos(rad(lat1)) * Math.cos(rad(lat2)) *
        Math.sin(rad(lng2 - lng1) / 2) ** 2;
    return 2 * EARTH_KM * Math.asin(Math.sqrt(a));
};

const toPoint = (lng, lat) => {
    if (!lng || !lat) return null;
    const x = Number(lng), y = Number(lat);
    return Math.abs(x) <= 180 && Math.abs(y) <= 90 ? [x, y] : null;
};

const within = (point) => ({
    $geoWithin: { $centerSphere: [point, RADIUS_KM / EARTH_KM] }
});


const searchRidesController = async (req, res) => {
    try {
        const { fromLng, fromLat, toLng, toLat, date } = req.query;
        const start = toPoint(fromLng, fromLat);
        const end = toPoint(toLng, toLat);

        if (!start || !end) {
            return res.status(400).json({ message: "Select source and destination" });
        }

        const filter = {
            status: "active",
            availableSeats: { $gt: 0 },
            departureAt: { $gt: new Date() },
            "from.location": within(start),
            "destination.location": within(end)
        };

        if (date) {
            const dayStart = new Date(`${date}T00:00:00+05:30`);
            if (Number.isNaN(dayStart.getTime())) {
                return res.status(400).json({ message: "Invalid date" });
            }
            filter.departureAt.$gte = dayStart;
            filter.departureAt.$lt = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
        }

        const found = await rideModel
            .find(filter)
            .populate("creator", "name username")
            .lean();

        const rides = found
            .map((ride) => {
                const startKm = distanceKm(start, ride.from.location.coordinates);
                const endKm = distanceKm(end, ride.destination.location.coordinates);
                return { ...ride, startKm, endKm };
            })
            .sort((a, b) =>
                (a.startKm + a.endKm) - (b.startKm + b.endKm) ||
                a.departureAt - b.departureAt
            );

        return res.status(200).json({ count: rides.length, rides });
    } catch (error) {
        return res.status(errorStatus(error)).json({ message: error.message });
    }
};

module.exports = {
    createRideController,
    getAllRidesController,
    getMyRidesController,
    getRideByIdController,
    updateRideController,
    cancelRideController,
    searchRidesController
}
