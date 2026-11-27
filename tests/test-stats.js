const test = require("node:test");
const assert = require("node:assert/strict");
const {
  parseCsv,
  deviation,
  seasonalComponents,
  groupIncidents
} = require("../src/stats.js");

test("parseCsv skips non-numeric header row and parses timestamped values", () => {
  const csv = [
    "timestamp,value",
    "2026-05-20 09:00,120",
    "2026-05-20 09:05,132.5",
    "2026-05-20 09:10,175"
  ].join("\n");

  const rows = parseCsv(csv);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], { index: 0, timestamp: "2026-05-20 09:00", value: 120 });
  assert.deepEqual(rows[1], { index: 1, timestamp: "2026-05-20 09:05", value: 132.5 });
  assert.deepEqual(rows[2], { index: 2, timestamp: "2026-05-20 09:10", value: 175 });
});

test("parseCsv keeps first row without header even when label contains metric or date", () => {
  const csv = [
    "metric_latency,140",
    "date_bucket_2,155",
    "180"
  ].join("\n");

  const rows = parseCsv(csv);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].timestamp, "metric_latency");
  assert.equal(rows[0].value, 140);
  assert.equal(rows[1].timestamp, "date_bucket_2");
  assert.equal(rows[1].value, 155);
  assert.equal(rows[2].value, 180);
  assert.match(rows[2].timestamp, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
});

test("parseCsv ignores blank lines and text-only rows", () => {
  const csv = "\ndate;metric\n  \n2026-05-20;42\nnot,a,number\n2026-05-21;48\n";
  const rows = parseCsv(csv);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].value, 42);
  assert.equal(rows[1].value, 48);
});

test("deviation uses scaled MAD when spread is non-zero", () => {
  const spread = deviation([1, 2, 3, 4, 5]);
  assert.ok(Math.abs(spread - 1.4826) < 1e-6);
});

test("deviation falls back to standard deviation when MAD collapses to zero, and 1 for constant series", () => {
  const tied = [10, 10, 10, 10, 10, 22];
  const expectedStd = Math.sqrt(((10 - 12) ** 2 * 5 + (22 - 12) ** 2) / 6);
  assert.ok(Math.abs(deviation(tied) - expectedStd) < 1e-6);
  assert.equal(deviation([7, 7, 7, 7]), 1);
});

test("seasonalComponents extracts per-phase medians across repeated periods", () => {
  const period = 4;
  const basePattern = [2, -1, 3, -4];
  const trend = Array.from({ length: 12 }, (_, i) => 100 + i);
  const values = trend.map((t, i) => t + basePattern[i % period]);
  values[1] = trend[1] + 99; // outlier in one cycle should not shift phase median

  const seasonal = seasonalComponents(values, trend, period);
  assert.deepEqual(seasonal, basePattern);
});

test("groupIncidents groups gaps <= 3, removes cause, and computes real metrics", () => {
  const values = [10, 12, 14, 16, 18, 20, 60, 55, 21, 20, 21, 20, 5, 20, 20];
  const baseline = [10, 12, 14, 16, 18, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20];
  const residuals = values.map((v, i) => v - baseline[i]);
  const spread = 5;

  const anomalies = [
    { index: 6, score: 8.0, residual: residuals[6], value: values[6], direction: "up" },
    { index: 7, score: 7.0, residual: residuals[7], value: values[7], direction: "up" },
    { index: 12, score: 3.0, residual: residuals[12], value: values[12], direction: "down" }
  ];

  const incidents = groupIncidents(anomalies, 2.5, { values, baseline, residuals });
  assert.equal(incidents.length, 2);

  const first = incidents[0];
  assert.equal("cause" in first, false);
  assert.equal(first.id, "INC-001");
  assert.equal(first.start, 6);
  assert.equal(first.end, 7);
  assert.equal(first.duration, 2);
  assert.equal(first.affectedPoints, 2);
  assert.equal(first.peakMadScore, 8);
  assert.equal(first.meanMadScore, 7.5);
  assert.equal(first.severity, "high");
  assert.equal(first.direction, "up");
  assert.equal(first.priorSlope, 2);
  assert.equal(first.recoverySteps, 2);
  assert.equal(first.recoveryStatus, "recovered");
  assert.ok(first.recoveryPct > 90);
  assert.equal(first.impact, 75);

  const second = incidents[1];
  assert.equal("cause" in second, false);
  assert.equal(second.id, "INC-002");
  assert.equal(second.direction, "down");
  assert.equal(second.severity, "low");
  assert.equal(second.recoveryPct, 100);
  assert.equal(second.recoveryStatus, "recovered");
});

test("groupIncidents marks incident at end of series as ongoing", () => {
  const values = [10, 10, 10, 10, 50];
  const baseline = [10, 10, 10, 10, 10];
  const anomalies = [{ index: 4, score: 6.0, residual: 40, value: 50, direction: "up" }];

  const [inc] = groupIncidents(anomalies, 2.5, { values, baseline });
  assert.equal("cause" in inc, false);
  assert.equal(inc.priorSlope, 0);
  assert.equal(inc.recoveryPct, null);
  assert.equal(inc.recoverySteps, null);
  assert.equal(inc.recoveryStatus, "ongoing");
});
