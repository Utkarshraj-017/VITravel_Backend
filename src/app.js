const express = require("express");

const cors = require("cors");

const cookieParser = require("cookie-parser");

const app = express();

// Render places one reverse proxy in front of the application and forwards
// the original client IP in X-Forwarded-For. Trust exactly that one hop so
// express-rate-limit can identify clients without trusting an arbitrary proxy chain.
app.set("trust proxy", 1);

const frontendOrigin = process.env.FRONTEND_URL || "http://localhost:5173";

app.use(cors({
    origin: frontendOrigin,
    credentials: true,
}));

app.use(express.json());

app.use(cookieParser());

app.get("/", (req,res)=>{

    res.send("VITravels Backend Running");

});

app.use("/api/auth", require("./routes/auth.routes"));

app.use("/api/rides", require("./routes/ride.routes"));
app.use("/api/places", require("./routes/places.routes"));

app.use("/api/user", require("./routes/user.routes"));

app.use("/api/bookings", require("./routes/booking.routes"));

app.use("/api/chat", require("./routes/chat.routes"));


module.exports = app;
