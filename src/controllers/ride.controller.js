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
    Boolean(p?.placeId && p?.label && p?.location?.coordinates?.length === 2 &&
        (p.coordinatesExpireAt === undefined || new Date(p.coordinatesExpireAt) > new Date()));

// Check before Mongoose can normalize an impossible day into the next month.
const isCalendarDate = value => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

const isNumeric = value =>
    (typeof value === "number" || (typeof value === "string" && value.trim() !== "")) &&
    Number.isFinite(Number(value));

const isPrice = value => isNumeric(value) && Number(value) > 0;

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
        if (!Number.isInteger(seats) || seats < 1 || !isPrice(price)) {
            return res.status(400).json({ message: "Invalid seats or price" });
        }
        if (!isCalendarDate(date)) {
            return res.status(400).json({ message: "Invalid date" });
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

function applySeatAndPriceFilters(filter, { availableSeats, minPrice, maxPrice }) {
    if (availableSeats !== undefined) {
        const seats = Number(availableSeats);
        if (!isNumeric(availableSeats) || !Number.isSafeInteger(seats) || seats < 0) {
            return "Available seats must be a non-negative whole number";
        }
        filter.availableSeats.$gte = seats;
    }
    if (minPrice !== undefined || maxPrice !== undefined) {
        const invalid = value => value !== undefined && (!isNumeric(value) || Number(value) < 0);
        if (invalid(minPrice) || invalid(maxPrice) || Number(minPrice) > Number(maxPrice)) {
            return "Invalid price range";
        }
        filter.price = {};
        if (minPrice !== undefined) filter.price.$gte = Number(minPrice);
        if (maxPrice !== undefined) filter.price.$lte = Number(maxPrice);
    }
}

const getAllRidesController = async (req, res) => {
    try {

        // 1. Get optional filters from req.query
        // any parameters not provided will be undefined 
        const { from, destination, date } = req.query;

        const filter = {
            status: "active",
            availableSeats: { $gt: 0 },
            departureAt: { $gt: new Date() }
        };

        if (from) filter["from.label"] = { $regex: escapeRegex(from), $options: "i" };
        if (destination) filter["destination.label"] = { $regex: escapeRegex(destination), $options: "i" };


        const error = applySeatAndPriceFilters(filter, req.query);
        if (error) return res.status(400).json({ message: error });

        if (date !== undefined) {
            if (!isCalendarDate(date)) {
                return res.status(400).json({ message: "Invalid date" });
            }
            const startDate = new Date(date);
            filter.date = {
                $gte: startDate,
                $lt: new Date(startDate.getTime() + 86400000)
            };
        }

        const rides = await rideModel
            .find(filter)
            .populate("creator", "name username")
            .sort({ departureAt: 1 });

        return res.status(200).json({ count: rides.length, rides });

    }
    catch (error) {
        return res.status(errorStatus(error)).json({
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

        // Check the original departure before applying any reschedule.
        if (ride.status !== "active" || !ride.departureAt || ride.departureAt <= new Date()) {
            return res.status(400).json({
                message: "Only upcoming active rides can be updated"
            });
        }

        const { expectedAvailableSeats } = req.body;
        const requestedAvailableSeats = Number(availableSeats);
        if (availableSeats !== undefined) {
            if (!isNumeric(availableSeats) || !Number.isSafeInteger(requestedAvailableSeats) ||
                requestedAvailableSeats < 0 || !Number.isSafeInteger(expectedAvailableSeats) ||
                expectedAvailableSeats < 0) {
                return res.status(400).json({
                    message: "Provide both availableSeats and expectedAvailableSeats as non-negative whole numbers"
                });
            }
            if (ride.availableSeats !== expectedAvailableSeats) {
                return res.status(409).json({ message: "Seat availability changed. Refresh the ride and try again." });
            }
        }

        // Validate price
        if (price !== undefined && !isPrice(price)) {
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
            if (!isCalendarDate(date)) {
                return res.status(400).json({ message: "Invalid date" });
            }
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

        // Validate updated date and time
        await ride.validate();
        if ((date !== undefined || time !== undefined) &&
            (!ride.departureAt || ride.departureAt <= new Date())) {
            return res.status(400).json({ message: "Enter a valid future date and time" });
        }

        // Recheck the stored ride at write time, including during rescheduling.
        ride.$where = {
            status: "active",
            $expr: { $gt: ["$departureAt", "$$NOW"] }
        };
        if (availableSeats !== undefined) {
            ride.$where.availableSeats = expectedAvailableSeats;
            ride.$where.passengers = { $size: ride.passengers.length };
        }

        await ride.save();

        return res.status(200).json({
            message: "Ride updated successfully",
            ride
        });

    }
    catch (error) {
        if (error.name === "DocumentNotFoundError") {
            return res.status(409).json({ message: "Ride or bookings changed. Refresh the ride and try again." });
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

            if (ride.status !== "active" || !ride.departureAt || ride.departureAt <= new Date()) {
                throw createHttpError(400, "Only upcoming active rides can be canceled");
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
    if (!isNumeric(lng) || !isNumeric(lat)) return null;
    const x = Number(lng), y = Number(lat);
    return Math.abs(x) <= 180 && Math.abs(y) <= 90 ? [x, y] : null;
};

const within = (point, radiusKm) => ({
    $geoWithin: { $centerSphere: [point, radiusKm / EARTH_KM] }
});


const searchRidesController = async (req, res) => {
    try {
        const { fromLng, fromLat, toLng, toLat, date, radiusKm = RADIUS_KM } = req.query;
        if (!isNumeric(radiusKm) || Number(radiusKm) <= 0 || Number(radiusKm) > Math.max(40, RADIUS_KM)) {
            return res.status(400).json({ message: "Invalid search radius" });
        }
        const start = toPoint(fromLng, fromLat);
        const end = toPoint(toLng, toLat);

        if ((!start && !end) || (!start && (fromLng !== undefined || fromLat !== undefined)) ||
            (!end && (toLng !== undefined || toLat !== undefined))) {
            return res.status(400).json({ message: "Provide valid coordinates for each selected location" });
        }

        const filter = {
            status: "active",
            availableSeats: { $gt: 0 },
            departureAt: { $gt: new Date() }
        };
        if (start) filter["from.location"] = within(start, Number(radiusKm));
        if (end) filter["destination.location"] = within(end, Number(radiusKm));

        const error = applySeatAndPriceFilters(filter, req.query);
        if (error) return res.status(400).json({ message: error });

        if (date !== undefined) {
            if (!isCalendarDate(date)) {
                return res.status(400).json({ message: "Invalid date" });
            }
            const dayStart = new Date(`${date}T00:00:00+05:30`);
            filter.departureAt.$gte = dayStart;
            filter.departureAt.$lt = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
        }

        const found = await rideModel
            .find(filter)
            .populate("creator", "name username")
            .lean();

        const rides = found
            .map((ride) => {
                const startKm = start ? distanceKm(start, ride.from.location.coordinates) : undefined;
                const endKm = end ? distanceKm(end, ride.destination.location.coordinates) : undefined;
                return { ...ride, startKm, endKm };
            })
            .sort((a, b) =>
                ((a.startKm ?? 0) + (a.endKm ?? 0)) - ((b.startKm ?? 0) + (b.endKm ?? 0)) ||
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
