const mongoose = require ("mongoose");
const placeSchema = require("./placeSchema");

const rideSchema = new mongoose.Schema({
    creator:{
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required:true
    },
    from:{
        type: placeSchema,
        required:true,
    },
    destination:{
        type: placeSchema,
        required:true,
    },
    date:{
        type: Date,
        required:true
    },
    time:{
        type: String,
        required:true   
    },
    // for google maps 
    departureAt: {
        type: Date,
        index: true
    },

    availableSeats:{
        type: Number,
        required:true,
        min:0            // It should be verified that min 1 while ride creation, but when all seats are booked it will be 0.
    },
    status:{
        type: String,
        enum:["active","completed","cancelled"],
        default:"active"
    },
    price:{
        type: Number,
        required:true,
        min:0
    },
    passengers:[{
        type: mongoose.Schema.Types.ObjectId,
        ref: "User"
    }]
},
{
    timestamps:true
});

// build departureAt using receive Date & Time
function buildDepartureAt(date, time) {
  const match = /^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i.exec((time || "").trim());
  if (!date || !match) return undefined;

  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const period = match[3]?.toUpperCase();

  if (period) {
    if (hours < 1 || hours > 12) return undefined;
    hours = (hours % 12) + (period === "PM" ? 12 : 0);
  }
  if (hours > 23 || minutes > 59) return undefined;

  const day = date.toISOString().slice(0, 10);
  const hh = String(hours).padStart(2, "0");
  const mm = String(minutes).padStart(2, "0");
  return new Date(`${day}T${hh}:${mm}:00+05:30`);
}

rideSchema.pre("validate", function () {
  this.departureAt = buildDepartureAt(this.date, this.time);
});


rideSchema.index({ "from.location": "2dsphere" });
rideSchema.index({ "destination.location": "2dsphere" });


module.exports = mongoose.model("Ride", rideSchema);