const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { lookup } = require("../src/services/places.service");

function fixture(t) {
    const old = mongoose.connection.db;
    const vars = ["GOOGLE_PLACES_API_KEY", "PLACES_AUTOCOMPLETE_LIMIT", "PLACES_DETAILS_LIMIT"];
    const saved = vars.map(name => process.env[name]);
    t.after(() => {
        mongoose.connection.db = old;
        vars.forEach((name, i) => {
            if (saved[i] === undefined) delete process.env[name];
            else process.env[name] = saved[i];
        });
    });
    process.env.GOOGLE_PLACES_API_KEY = "mock";
    process.env.PLACES_AUTOCOMPLETE_LIMIT = "2";
    process.env.PLACES_DETAILS_LIMIT = "1";
    const counts = { autocomplete: {}, details: {} };
    const usage = {
        async updateOne(filter, update, opts) {
            assert.equal(opts.writeConcern.w, "majority");
            if (opts.upsert) return;
            const [sum, cap] = filter.$expr.$lt;
            const doc = counts[filter._id];
            const used = sum.$sum.reduce((n, field) => n + (doc[field.slice(1)] ?? 0), 0);
            if (used >= cap) return { modifiedCount: 0 };
            const [field] = Object.keys(update.$inc);
            doc[field] = (doc[field] ?? 0) + update.$inc[field];
            return { modifiedCount: 1 };
        }
    };
    mongoose.connection.db = { collection: () => usage };
    const fetch = t.mock.method(global, "fetch", async url => Response.json(
        url.includes("autocomplete") ? { suggestions: [{ placePrediction: { placeId: "abc", text: { text: "Station" } } }] } :
            { id: "abc", location: { longitude: 77, latitude: 23 } }
    ));
    return { counts, fetch, usage };
}

test("concurrent attempts stop at the cap and details have an independent budget", async t => {
    const { fetch } = fixture(t);
    const results = await Promise.all(Array.from({ length: 20 }, () => lookup("autocomplete", "Sta", "session")));
    assert.equal(results.filter(r => r.status === 429).length, 18);
    assert.equal(fetch.mock.callCount(), 2);
    const place = await lookup("details", "abc", "session");
    assert.deepEqual(place.location.coordinates, [77, 23]);
    assert.equal((await lookup("details", "abc", "session")).status, 429);
    assert.equal(fetch.mock.callCount(), 3);
    const [url, options] = fetch.mock.calls[2].arguments;
    assert.equal(options.headers["X-Goog-FieldMask"], "id,location");
    assert.equal(new URL(url).searchParams.get("sessionToken"), "session");
    assert.equal(JSON.parse(fetch.mock.calls[0].arguments[1].body).sessionToken, "session");
});

test("caps cannot exceed 9000, include prior days and expire after 33 UTC days", async t => {
    const { counts, fetch } = fixture(t);
    const day = Math.floor(Date.now() / 86400000);
    process.env.PLACES_AUTOCOMPLETE_LIMIT = "99999";
    counts.autocomplete["d" + (day - 32)] = 9000;
    assert.equal((await lookup("autocomplete", "Sta", "token")).status, 429);
    assert.equal(fetch.mock.callCount(), 0);
    delete counts.autocomplete["d" + (day - 32)];
    counts.autocomplete["d" + (day - 33)] = 9000;
    assert.equal((await lookup("autocomplete", "Sta", "token")).suggestions[0].label, "Station");
});

test("no outbound requests without quota, configuration or database", async t => {
    const { usage, fetch } = fixture(t);
    for (const cap of ["0", "-1", "invalid"]) {
        process.env.PLACES_DETAILS_LIMIT = cap;
        assert.equal((await lookup("details", "abc", "token")).status, 429);
    }
    usage.updateOne = async () => { throw new Error("offline"); };
    await assert.rejects(lookup("autocomplete", "Sta", "token"), /offline/);
    delete process.env.GOOGLE_PLACES_API_KEY;
    assert.equal((await lookup("autocomplete", "Sta", "token")).status, 503);
    assert.equal(fetch.mock.callCount(), 0);
});

test("failed upstream attempts consume quota without retrying", async t => {
    const { fetch } = fixture(t);
    fetch.mock.mockImplementation(async () => { throw new Error("timeout"); });
    await assert.rejects(lookup("details", "abc", "token"), /timeout/);
    assert.equal((await lookup("details", "abc", "token")).status, 429);
    assert.equal(fetch.mock.callCount(), 1);
});
