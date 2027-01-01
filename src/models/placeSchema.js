const mongoose = require("mongoose");

const pointSchema = new mongoose.Schema({
    type: { type: String, enum: ["Point"], required: true },
    coordinates: {
        type: [Number],
        required: true,
        validate: {
            validator: ([lng, lat, ...rest]) =>
                rest.length === 0 &&
                Number.isFinite(lng) && Math.abs(lng) <= 180 &&
                Number.isFinite(lat) && Math.abs(lat) <= 90,
            message: "Coordinates must be [lng, lat]"
        }
    }
}, { _id: false });

const placeSchema = new mongoose.Schema({
    placeId: { type: String, required: true },
    label: { type: String, required: true, trim: true },
    coordinatesExpireAt: { type: Date, validate: date => !date || date.getTime() <= Date.now() + 30 * 86400000 },
    location: {
        type: pointSchema,
        required() {
            return !this.coordinatesExpireAt || this.coordinatesExpireAt > new Date();
        }
    }
}, { _id: false });

module.exports = placeSchema;
