(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.SignalStats = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function round(value, digits = 1) {
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
  }

  function median(values) {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function mean(values) {
    if (!values.length) return 0;
    return values.reduce((sum, value) => sum + value, 0) / values.length;
  }

  function deviation(values) {
    if (!values.length) return 1;
    const center = median(values);
    const absolute = values.map(value => Math.abs(value - center));
    // 1.4826 scales MAD so it lines up with standard deviation on normal residuals.
    const spread = median(absolute) * 1.4826;
    if (spread > 0.000001) return spread;
    // Fallback to standard deviation when >50% of values tie and collapse MAD to 0.
    const avg = mean(values);
    const variance = mean(values.map(value => (value - avg) ** 2));
    return Math.sqrt(variance) || 1;
  }

  function timestampAt(index) {
    const start = new Date("2026-05-20T00:00:00");
    start.setMinutes(start.getMinutes() + index * 5);
    return start.toISOString().slice(0, 16).replace("T", " ");
  }

  function parseCsv(text) {
    const rows = String(text || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const data = [];

    rows.forEach(row => {
      const parts = row
        .split(/,|;|\t/)
        .map(part => part.trim().replace(/^"(.*)"$/, "$1").trim())
        .filter(part => part.length);
      if (!parts.length) return;
      // Only rows without any finite number (such as header rows) get skipped.
      const numericIndex = [...parts].reverse().findIndex(part => Number.isFinite(Number(part)));
      if (numericIndex === -1) return;
      const actualIndex = parts.length - 1 - numericIndex;
      const value = Number(parts[actualIndex]);
      if (!Number.isFinite(value)) return;
      const timestamp = actualIndex > 0 ? parts.slice(0, actualIndex).join(" ") : timestampAt(data.length);
      data.push({
        index: data.length,
        timestamp,
        value
      });
    });

    return data;
  }

  function exponentialBaseline(values, smooth) {
    const alpha = clamp((100 - smooth) / 105, 0.04, 0.82);
    const baseline = [];
    values.forEach((value, index) => {
      baseline[index] = index === 0 ? value : alpha * value + (1 - alpha) * baseline[index - 1];
    });
    return baseline;
  }

  function seasonalComponents(values, trend, period) {
    const buckets = Array.from({ length: period }, () => []);
    values.forEach((value, index) => {
      buckets[index % period].push(value - trend[index]);
    });
    return buckets.map(bucket => median(bucket));
  }

  function buildForecast(values, trend, seasonal, period, horizon) {
    const last = values.length - 1;
    const lookback = Math.min(period, last);
    const slope = lookback > 0 ? (trend[last] - trend[last - lookback]) / lookback : 0;
    return Array.from({ length: horizon }, (_, step) => {
      const index = values.length + step;
      const value = trend[last] + slope * (step + 1) + seasonal[index % period];
      return {
        index,
        timestamp: timestampAt(index),
        value: Math.max(0, round(value, 3))
      };
    });
  }

  function linearSlope(values) {
    if (values.length < 2) return 0;
    const xMean = (values.length - 1) / 2;
    const yMean = mean(values);
    let num = 0;
    let den = 0;
    for (let i = 0; i < values.length; i += 1) {
      const dx = i - xMean;
      num += dx * (values[i] - yMean);
      den += dx * dx;
    }
    return den > 0 ? num / den : 0;
  }

  function groupIncidents(anomalies, threshold, context = {}) {
    const { values = null, baseline = null } = context;
    let { residuals = null } = context;
    if (!residuals && Array.isArray(values) && Array.isArray(baseline) && values.length === baseline.length) {
      residuals = values.map((value, index) => value - baseline[index]);
    }

    const sorted = [...anomalies].sort((a, b) => a.index - b.index);
    const groups = [];
    let current = null;

    sorted.forEach(item => {
      if (!current || item.index - current.end > 3) {
        current = { start: item.index, end: item.index, items: [item] };
        groups.push(current);
        return;
      }
      current.end = item.index;
      current.items.push(item);
    });

    return groups.map((group, order) => {
      const peak = group.items.reduce((best, item) => item.score > best.score ? item : best, group.items[0]);
      const directionScore = mean(group.items.map(item => item.residual));
      const direction = directionScore >= 0 ? "up" : "down";
      const peakScore = peak.score;
      const meanScore = mean(group.items.map(item => item.score));
      const severity = peakScore >= threshold * 1.78 ? "high" : peakScore >= threshold * 1.26 ? "medium" : "low";
      const impact = group.items.reduce((sum, item) => sum + Math.abs(item.residual), 0);

      let priorSlope = null;
      if (Array.isArray(values) && group.start >= 2 && group.start <= values.length) {
        const preStart = Math.max(0, group.start - 6);
        priorSlope = round(linearSlope(values.slice(preStart, group.start)), 3);
      }

      let recoveryPct = null;
      let recoverySteps = null;
      let recoveryStatus = "unknown";
      if (Array.isArray(residuals) && residuals.length) {
        if (group.end >= residuals.length - 1) {
          recoveryStatus = "ongoing";
        } else {
          const nextIncidentStart = groups[order + 1] ? groups[order + 1].start : residuals.length;
          const postEnd = Math.min(residuals.length, nextIncidentStart, group.end + 7);
          const postAbs = residuals.slice(group.end + 1, postEnd).map(value => Math.abs(value));
          const peakAbs = Math.abs(peak.residual);
          if (postAbs.length && peakAbs > 0) {
            recoveryPct = round(clamp((1 - mean(postAbs) / peakAbs) * 100, 0, 100), 1);
            recoverySteps = group.end + 1 - peak.index;
            recoveryStatus = recoveryPct >= 75 ? "recovered" : "partial";
          } else {
            recoveryPct = 100;
            recoverySteps = group.end + 1 - peak.index;
            recoveryStatus = "recovered";
          }
        }
      }

      return {
        id: `INC-${String(order + 1).padStart(3, "0")}`,
        start: group.start,
        end: group.end,
        duration: group.end - group.start + 1,
        affectedPoints: group.items.length,
        peak,
        peakMadScore: round(peakScore, 2),
        meanMadScore: round(meanScore, 2),
        priorSlope,
        recoveryPct,
        recoverySteps,
        recoveryStatus,
        severity,
        direction,
        impact: round(impact, 2)
      };
    }).sort((a, b) => b.peak.score - a.peak.score);
  }

  return {
    clamp,
    round,
    median,
    mean,
    deviation,
    timestampAt,
    parseCsv,
    exponentialBaseline,
    seasonalComponents,
    buildForecast,
    groupIncidents
  };
});
