# SignalForge

SignalForge is an offline anomaly detection tool for time-series telemetry. It generates synthetic signals or imports CSV files, fits a trend-plus-seasonal baseline, flags residuals using MAD (median absolute deviation), groups nearby anomalies into incidents with deviation, prior slope, duration, and recovery metrics, and exports JSON and CSV reports in the browser.

![SignalForge dashboard](assets/signalforge-dashboard.png)

## Features

- Synthetic telemetry generator with four operational presets (API latency, checkout revenue, GPU thermals, grid demand).
- CSV import for one- or two-column time-series data.
- Anomaly detection using exponential smoothing, seasonal medians, and MAD residual scoring.
- Incident grouping with severity, peak/mean MAD deviation, prior slope, duration, recovery rate, and cumulative residual impact.
- Interactive canvas chart with confidence band, forecast horizon, anomaly markers, and hover tooltip.
- Streaming replay simulator for stepping through a signal live.
- Local report export (JSON and CSV) and `localStorage` workspace persistence.
- No build step, no external dependencies, no backend required.

## Project Structure

```text
signalforge-ai/
  assets/
    signalforge-dashboard.png
  src/
    app.js
    stats.js
    styles.css
  tests/
    test-stats.js
  index.html
  LICENSE
  package.json
  README.md
```

## Run Locally

```bash
npm start
```

Open:

```text
http://localhost:5173
```

You can also open `index.html` directly in a browser.

## Tests

```bash
npm run check
npm test
```

## CSV Format

Paste or upload a CSV with either one numeric column or two columns:

```csv
timestamp,value
2026-05-20 09:00,120
2026-05-20 09:05,132
2026-05-20 09:10,175
```

If timestamps are omitted, SignalForge creates a sequential time axis. Rows without any valid number (such as headers) are skipped; rows starting with labels like `metric` or `date` that still carry a numeric value are kept.

## Analysis Model

SignalForge runs a univariate statistical pipeline locally in the browser:

1. Parse and validate numeric signal points.
2. Estimate trend with exponential smoothing.
3. Extract seasonal components per phase using medians across repeated windows.
4. Blend trend and damped seasonal baseline (`0.86`).
5. Score residuals with scaled MAD (`1.4826 * median(|r - median(r)|)`, with standard-deviation fallback when MAD collapses to zero).
6. Flag anomalies exceeding the sensitivity threshold (`5.35 - sensitivity * 0.034`).
7. Merge nearby anomalies (index gap `<= 3`) into incidents and compute prior slope, duration, and post-incident recovery.
8. Project the next horizon from recent trend slope and seasonality.

## Author

Alfredo Ramos Olivan
