const mongoose = require("mongoose");

const placeSchema = new mongoose.Schema({
  placeId: { type: String, required: true },
  label: { type: String, required: true, trim: true },
  location: {
    type: { type: String, enum: ["Point"], required: true },
    coordinates: {
      type: [Number], // [lng, lat]
      required: true,
      validate: {
        validator: ([lng, lat, ...rest]) =>
          rest.length === 0 &&
          Number.isFinite(lng) && Math.abs(lng) <= 180 &&
          Number.isFinite(lat) && Math.abs(lat) <= 90,
        message: "Coordinates must be [lng, lat]"
      }
    }
  }
}, { _id: false });

module.exports = placeSchema;