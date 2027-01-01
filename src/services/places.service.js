const mongoose = require("mongoose");

const MAX_REQUESTS = 9000;
const DAY_MS = 86400000;
const limits = {
    autocomplete: "PLACES_AUTOCOMPLETE_LIMIT",
    details: "PLACES_DETAILS_LIMIT"
};

// One atomic reservation per outbound attempt, shared by all app instances.
// 33 UTC days cover a full billing month across time zones. Keep the daily
// counters after expiration so an app restart or clock boundary cannot reset them.
async function reserveRequest(kind) {
    const configured = Number(process.env[limits[kind]] ?? MAX_REQUESTS);
    if (!Number.isSafeInteger(configured) || configured <= 0) return false;
    const cap = Math.min(configured, MAX_REQUESTS);
    const today = Math.floor(Date.now() / DAY_MS);
    const days = Array.from({ length: 33 }, (_, i) => "$d" + (today - i));
    const usage = mongoose.connection.db.collection("places_usage");
    const writeConcern = { w: "majority" };
    await usage.updateOne({ _id: kind }, { $setOnInsert: { createdAt: new Date() } },
        { upsert: true, writeConcern });
    const result = await usage.updateOne(
        { _id: kind, $expr: { $lt: [{ $sum: days }, cap] } },
        { $inc: { ["d" + today]: 1 } },
        { writeConcern }
    );
    return result.modifiedCount === 1;
}

async function lookup(kind, input, sessionToken) {
    const key = process.env.GOOGLE_PLACES_API_KEY;
    if (!key) return { status: 503, message: "Place suggestions are not configured." };
    const autocomplete = kind === "autocomplete";
    const endpoint = autocomplete ? "places:autocomplete" :
        "places/" + encodeURIComponent(input) + "?sessionToken=" + encodeURIComponent(sessionToken);
    const fields = autocomplete ?
        "suggestions.placePrediction.placeId,suggestions.placePrediction.text.text" : "id,location";
    if (!await reserveRequest(kind)) {
        return { status: 429, message: "Location search has reached its usage limit. Please try again later." };
    }
    const response = await fetch("https://places.googleapis.com/v1/" + endpoint, {
        method: autocomplete ? "POST" : "GET",
        headers: { "X-Goog-Api-Key": key, "X-Goog-FieldMask": fields, "Content-Type": "application/json" },
        body: autocomplete ? JSON.stringify({ input, sessionToken, regionCode: "in" }) : undefined,
        signal: AbortSignal.timeout(7000),
        redirect: "error"
    });
    if (!response.ok) throw new Error("Place provider unavailable");
    const data = await response.json();
    if (autocomplete) {
        const suggestions = (data.suggestions ?? []).flatMap(({ placePrediction: prediction }) =>
            prediction?.placeId && prediction.text?.text ?
                [{ placeId: prediction.placeId, label: prediction.text.text }] : []);
        return { suggestions };
    }
    const { longitude, latitude } = data.location ?? {};
    if (!data.id || !Number.isFinite(longitude) || !Number.isFinite(latitude)) {
        throw new Error("Missing place coordinates");
    }
    // Leave a day of margin for cleanup when the worker is offline.
    return {
        placeId: data.id,
        coordinatesExpireAt: new Date(Date.now() + 29 * DAY_MS),
        location: { type: "Point", coordinates: [longitude, latitude] }
    };
}

module.exports = { lookup, reserveRequest };
