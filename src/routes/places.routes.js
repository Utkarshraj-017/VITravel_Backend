const express = require("express");
const rateLimit = require("express-rate-limit");
const auth = require("../middlewares/auth.middleware");
const { lookup } = require("../services/places.service");

const router = express.Router();
router.use(auth, rateLimit({
    windowMs: 60000, limit: 30, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.user._id.toString(),
    message: { message: "Too many location requests. Try again in a minute." }
}));

for (const kind of ["autocomplete", "details"]) {
    router.post("/" + kind, async (req, res) => {
        res.set("Cache-Control", "no-store");
        const { input, sessionToken } = req.body ?? {};
        if (typeof sessionToken !== "string" || !/^[\w-]{16,36}$/.test(sessionToken) ||
            typeof input !== "string" || (kind === "autocomplete" ?
                input.trim().length < 3 || input.length > 200 : !/^[\w-]{1,512}$/.test(input))) {
            return res.status(400).json({ message: "Invalid location request." });
        }
        try {
            const result = await lookup(kind, input.trim(), sessionToken);
            return res.status(result.status ?? 200).json(result);
        } catch {
            return res.status(503).json({ message: "Location search is temporarily unavailable." });
        }
    });
}

module.exports = router;
