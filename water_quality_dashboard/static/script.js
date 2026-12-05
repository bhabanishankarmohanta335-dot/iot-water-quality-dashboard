/**
 * IoT-Based Low-Cost Water Quality Monitoring System
 * Frontend Application Controller
 * Real-Time Telemetry Polling, Chart.js Visualization & Dashboard State
 */

document.addEventListener("DOMContentLoaded", () => {
    // -------------------------------------------------------------------------
    // Global State & Configuration
    // -------------------------------------------------------------------------
    const POLLING_INTERVAL_MS = 4000; // Fallback poll interval (SSE pushes instantaneously)
    const OFFLINE_TIMEOUT_SECONDS = 25;
    const MAX_CHART_POINTS = 50;      // Keep latest 50 readings in graph

    let isMonitoringActive = true;
    let pollingTimer = null;
    let eventSource = null;
    let lastRenderedReadingId = null;
    let lastServerPacketReceivedAt = 0;
    let isFetchingLatest = false;
    let consecutivePollErrors = 0;
    let isPreviewMode = false;

    let minMaxTracker = {
        ph: { min: null, max: null },
        turb: { min: null, max: null },
        temp: { min: null, max: null }
    };

    // Chart instances
    let phChartInstance = null;
    let turbidityChartInstance = null;
    let tempChartInstance = null;

    // DOM Elements - Header & Status
    const esp32StatusPill = document.getElementById("esp32StatusPill");
    const statusDot = document.getElementById("statusDot");
    const esp32StatusText = document.getElementById("esp32StatusText");
    const streamIcon = document.getElementById("streamIcon");
    const streamText = document.getElementById("streamText");
    const previewBanner = document.getElementById("previewBanner");
    const offlineAlertBanner = document.getElementById("offlineAlertBanner");
    const lastDataReceivedTime = document.getElementById("lastDataReceivedTime");
    const lastDataReceivedAgo = document.getElementById("lastDataReceivedAgo");

    // DOM Elements - Buttons
    const toggleMonitoringBtn = document.getElementById("toggleMonitoringBtn");
    const toggleMonitoringIcon = document.getElementById("toggleMonitoringIcon");
    const toggleMonitoringText = document.getElementById("toggleMonitoringText");
    const togglePreviewBtn = document.getElementById("togglePreviewBtn");
    const togglePreviewText = document.getElementById("togglePreviewText");
    const bannerDisablePreviewBtn = document.getElementById("bannerDisablePreviewBtn");
    const resetHistoryBtn = document.getElementById("resetHistoryBtn");
    const refreshTableBtn = document.getElementById("refreshTableBtn");

    // DOM Elements - Metrics Cards
    const phValue = document.getElementById("phValue");
    const phStatusChip = document.getElementById("phStatusChip");
    const phInterpretation = document.getElementById("phInterpretation");
    const phMarker = document.getElementById("phMarker");
    const phMin = document.getElementById("phMin");
    const phMax = document.getElementById("phMax");

    const turbidityValue = document.getElementById("turbidityValue");
    const turbidityStatusChip = document.getElementById("turbidityStatusChip");
    const turbidityInterpretation = document.getElementById("turbidityInterpretation");
    const turbMarker = document.getElementById("turbMarker");
    const turbMin = document.getElementById("turbMin");
    const turbMax = document.getElementById("turbMax");

    const tempValue = document.getElementById("tempValue");
    const tempFahrenheit = document.getElementById("tempFahrenheit");
    const tempStatusChip = document.getElementById("tempStatusChip");
    const tempInterpretation = document.getElementById("tempInterpretation");
    const tempMarker = document.getElementById("tempMarker");
    const tempMin = document.getElementById("tempMin");
    const tempMax = document.getElementById("tempMax");

    // DOM Elements - Composite & Table
    const overallStatusBadge = document.getElementById("overallStatusBadge");
    const overallStatusText = document.getElementById("overallStatusText");
    const compositeDetails = document.getElementById("compositeDetails");
    const telemetryTableBody = document.getElementById("telemetryTableBody");
    const recordsCountText = document.getElementById("recordsCountText");

    // DOM Elements - Modals
    const setupModal = document.getElementById("setupModal");
    const thresholdsModal = document.getElementById("thresholdsModal");
    const resetModal = document.getElementById("resetModal");
    const openSetupGuideBtn = document.getElementById("openSetupGuideBtn");
    const openSetupGuideBtn2 = document.getElementById("openSetupGuideBtn2");
    const openThresholdsBtn = document.getElementById("openThresholdsBtn");
    const closeSetupModalBtn = document.getElementById("closeSetupModalBtn");
    const closeSetupModalFooterBtn = document.getElementById("closeSetupModalFooterBtn");
    const closeThresholdsModalBtn = document.getElementById("closeThresholdsModalBtn");
    const closeThresholdsModalFooterBtn = document.getElementById("closeThresholdsModalFooterBtn");
    const closeResetModalBtn = document.getElementById("closeResetModalBtn");
    const cancelResetBtn = document.getElementById("cancelResetBtn");
    const confirmResetBtn = document.getElementById("confirmResetBtn");
    const serverEndpointDisplay = document.getElementById("serverEndpointDisplay");
    const copyEndpointBtn = document.getElementById("copyEndpointBtn");

    // -------------------------------------------------------------------------
    // Chart.js Initialization
    // -------------------------------------------------------------------------
    function createChartConfig(label, colorHex, unit, minY, maxY, suggestedSafeMin, suggestedSafeMax) {
        return {
            type: "line",
            data: {
                labels: [],
                datasets: [{
                    label: label,
                    data: [],
                    borderColor: colorHex,
                    backgroundColor: (context) => {
                        const chart = context.chart;
                        const { ctx, chartArea } = chart;
                        if (!chartArea) return null;
                        const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
                        gradient.addColorStop(0, colorHex + "33"); // 20% opacity
                        gradient.addColorStop(1, colorHex + "02"); // near transparent
                        return gradient;
                    },
                    borderWidth: 2.5,
                    pointRadius: 3,
                    pointHoverRadius: 6,
                    pointBackgroundColor: colorHex,
                    pointBorderColor: "#ffffff",
                    pointBorderWidth: 1.5,
                    tension: 0.25,
                    fill: true
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                animation: { duration: 120 },
                interaction: {
                    intersect: false,
                    mode: "index"
                },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        backgroundColor: "#0f172a",
                        titleFont: { family: "Inter", size: 12, weight: "bold" },
                        bodyFont: { family: "JetBrains Mono", size: 12 },
                        padding: 10,
                        cornerRadius: 6,
                        callbacks: {
                            label: (context) => ` ${label}: ${context.parsed.y} ${unit}`
                        }
                    }
                },
                scales: {
                    x: {
                        grid: { display: false },
                        ticks: {
                            font: { family: "JetBrains Mono", size: 10 },
                            color: "#94a3b8",
                            maxRotation: 0,
                            autoSkip: true,
                            maxTicksLimit: 7
                        }
                    },
                    y: {
                        min: minY,
                        suggestedMax: maxY,
                        grid: { color: "#f1f5f9" },
                        ticks: {
                            font: { family: "JetBrains Mono", size: 10 },
                            color: "#64748b",
                            callback: (val) => `${val} ${unit}`
                        }
                    }
                }
            }
        };
    }

    function initCharts() {
        const phCanvas = document.getElementById("phChart");
        const turbCanvas = document.getElementById("turbidityChart");
        const tempCanvas = document.getElementById("tempChart");

        if (phCanvas) {
            phChartInstance = new Chart(phCanvas, createChartConfig("pH", "#8b5cf6", "pH", 0, 14, 6.5, 8.5));
            phChartInstance.options.scales.y.max = 14; // pH is strictly bounded 0-14
        }
        if (turbCanvas) {
            turbidityChartInstance = new Chart(turbCanvas, createChartConfig("Turbidity", "#0284c7", "NTU", 0, 100, 0, 5.0));
        }
        if (tempCanvas) {
            tempChartInstance = new Chart(tempCanvas, createChartConfig("Temperature", "#f97316", "°C", 0, 50, 20.0, 30.0));
        }
    }

    // -------------------------------------------------------------------------
    // Telemetry Rendering & UI Updating
    // -------------------------------------------------------------------------
    function clearToOfflineState() {
        if (statusDot) statusDot.className = "status-indicator-dot offline";
        if (esp32StatusText && (esp32StatusText.textContent === "Online" || esp32StatusText.textContent === "Connecting...")) {
            esp32StatusText.textContent = "Offline";
        }
        if (streamText && streamText.textContent !== "SERVER UNREACHABLE") {
            streamText.textContent = "AWAITING ESP32";
        }

        phValue.textContent = "--.--";
        turbidityValue.textContent = "--.--";
        tempValue.textContent = "--.-";
        tempFahrenheit.textContent = "(--.- °F)";

        updateChip(phStatusChip, "Offline");
        phInterpretation.textContent = "ESP32 is offline. Waiting for live telemetry packet...";
        phMarker.style.left = "50%";

        updateChip(turbidityStatusChip, "Offline");
        turbidityInterpretation.textContent = "ESP32 is offline. Waiting for live telemetry packet...";
        turbMarker.style.left = "0%";

        updateChip(tempStatusChip, "Offline");
        tempInterpretation.textContent = "ESP32 is offline. Waiting for live telemetry packet...";
        tempMarker.style.left = "50%";

        overallStatusBadge.className = "overall-badge";
        overallStatusText.textContent = "ESP32 Offline (Awaiting Telemetry)";
        compositeDetails.textContent = "No sensor telemetry currently streaming. Connect your ESP32 to Wi-Fi to start streaming live sensor data.";
        updateLcdMirror(null, false);
    }

    let lcdScreenState = false;
    let lastLcdSwitchTime = 0;
    let currentLcdReading = null;
    let currentLcdOnline = false;

    function updateLcdMirror(reading, isOnline) {
        currentLcdReading = reading;
        currentLcdOnline = isOnline;
        renderLcdScreen();
    }

    function renderLcdScreen() {
        const lcdLine1 = document.getElementById("lcdLine1");
        const lcdLine2 = document.getElementById("lcdLine2");
        if (!lcdLine1 || !lcdLine2) return;

        const reading = currentLcdReading;
        const isOnline = currentLcdOnline;

        const phConnected = reading && reading.ph !== null && !isNaN(reading.ph);
        const turbConnected = reading && reading.turbidity !== null && !isNaN(reading.turbidity);
        const tempConnected = reading && reading.temperature !== null && !isNaN(reading.temperature) && reading.temperature > -40;

        if (!lcdScreenState) {
            // Screen 1: pH and Turbidity (Matches ESP32 updateLCD Screen 1)
            const phText = phConnected ? parseFloat(reading.ph).toFixed(2) : "--";
            const turbText = turbConnected ? `${parseFloat(reading.turbidity).toFixed(1)} NTU` : "DISCONNECTED";
            lcdLine1.textContent = `pH:${phText}`;
            lcdLine2.textContent = `Tu:${turbText}`;
        } else {
            // Screen 2: Temperature and Dashboard Web status (Matches ESP32 updateLCD Screen 2)
            const tempText = tempConnected ? `${parseFloat(reading.temperature).toFixed(1)}°C` : "--";
            const webText = isOnline ? "Web: Connected" : "Web: Error";
            lcdLine1.textContent = `Temp:${tempText}`;
            lcdLine2.textContent = webText;
        }
    }

    // Toggle LCD screen mirror every 3 seconds (exact match with ESP32 millis() timer)
    setInterval(() => {
        lcdScreenState = !lcdScreenState;
        renderLcdScreen();
    }, 3000);

    function updateMetricsCards(reading) {
        if (!reading) {
            clearToOfflineState();
            return;
        }

        // 1. pH Sensor Card
        if (reading.ph === null || reading.ph_status === 'Disconnected' || isNaN(reading.ph)) {
            phValue.textContent = "--.--";
            updateChip(phStatusChip, "Disconnected");
            phInterpretation.textContent = reading.ph_note || "pH sensor probe not connected to GPIO 34 (0.000V).";
            phMarker.style.left = "50%";
        } else {
            const ph = parseFloat(reading.ph);
            phValue.textContent = ph.toFixed(2);
            updateChip(phStatusChip, reading.ph_status);
            phInterpretation.textContent = reading.ph_note || "Operational telemetry verified.";
            const phPct = Math.min(100, Math.max(0, (ph / 14) * 100));
            phMarker.style.left = `${phPct}%`;

            if (minMaxTracker.ph.min === null || ph < minMaxTracker.ph.min) minMaxTracker.ph.min = ph;
            if (minMaxTracker.ph.max === null || ph > minMaxTracker.ph.max) minMaxTracker.ph.max = ph;
            phMin.textContent = minMaxTracker.ph.min.toFixed(2);
            phMax.textContent = minMaxTracker.ph.max.toFixed(2);
        }

        // 2. Turbidity Sensor Card
        if (reading.turbidity === null || reading.turbidity_status === 'Disconnected' || isNaN(reading.turbidity)) {
            turbidityValue.textContent = "--.--";
            updateChip(turbidityStatusChip, "Disconnected");
            turbidityInterpretation.textContent = reading.turbidity_note || "Turbidity sensor module not connected to GPIO 35 (0.000V).";
            turbMarker.style.left = "0%";
        } else {
            const turb = parseFloat(reading.turbidity);
            turbidityValue.textContent = turb.toFixed(2);
            updateChip(turbidityStatusChip, reading.turbidity_status);
            turbidityInterpretation.textContent = reading.turbidity_note || "Operational telemetry verified.";
            const turbPct = Math.min(100, Math.max(0, (turb / 10) * 100));
            turbMarker.style.left = `${turbPct}%`;

            if (minMaxTracker.turb.min === null || turb < minMaxTracker.turb.min) minMaxTracker.turb.min = turb;
            if (minMaxTracker.turb.max === null || turb > minMaxTracker.turb.max) minMaxTracker.turb.max = turb;
            turbMin.textContent = minMaxTracker.turb.min.toFixed(2);
            turbMax.textContent = minMaxTracker.turb.max.toFixed(2);
        }

        // 3. Water Temperature Card
        if (reading.temperature === null || reading.temperature_status === 'Disconnected' || isNaN(reading.temperature) || reading.temperature <= -100) {
            tempValue.textContent = "--.-";
            tempFahrenheit.textContent = "(--.- °F)";
            updateChip(tempStatusChip, "Disconnected");
            tempInterpretation.textContent = reading.temperature_note || "DS18B20 temp probe not detected (-127°C / check pin 4 & 4.7kΩ).";
            tempMarker.style.left = "50%";
        } else {
            const temp = parseFloat(reading.temperature);
            tempValue.textContent = temp.toFixed(1);
            const tempF = (temp * 9 / 5 + 32).toFixed(1);
            tempFahrenheit.textContent = `(${tempF} °F)`;
            updateChip(tempStatusChip, reading.temperature_status);
            tempInterpretation.textContent = reading.temperature_note || "Operational telemetry verified.";
            const tempPct = Math.min(100, Math.max(0, (temp / 50) * 100));
            tempMarker.style.left = `${tempPct}%`;

            if (minMaxTracker.temp.min === null || temp < minMaxTracker.temp.min) minMaxTracker.temp.min = temp;
            if (minMaxTracker.temp.max === null || temp > minMaxTracker.temp.max) minMaxTracker.temp.max = temp;
            tempMin.textContent = minMaxTracker.temp.min.toFixed(1);
            tempMax.textContent = minMaxTracker.temp.max.toFixed(1);
        }

        // Update Composite Assessment Panel
        updateCompositeBadge(reading.overall_status, reading.sensor_errors);
    }

    function updateChip(chipEl, status) {
        if (!chipEl) return;
        chipEl.textContent = status;
        chipEl.className = "status-chip";

        const lower = (status || "").toLowerCase();
        if (lower.includes("optimal") || lower.includes("clear") || lower.includes("normal")) {
            chipEl.classList.add("chip-optimal");
        } else if (lower.includes("acceptable")) {
            chipEl.classList.add("chip-optimal");
        } else if (lower.includes("warning") || lower.includes("elevated") || lower.includes("acidic") || lower.includes("alkaline")) {
            chipEl.classList.add("chip-warning");
        } else if (lower.includes("critical") || lower.includes("high") || lower.includes("extreme")) {
            chipEl.classList.add("chip-critical");
        } else {
            chipEl.classList.add("chip-error");
        }
    }

    function updateMinMax(ph, turb, temp) {
        if (ph !== null && !isNaN(ph)) {
            if (minMaxTracker.ph.min === null || ph < minMaxTracker.ph.min) minMaxTracker.ph.min = ph;
            if (minMaxTracker.ph.max === null || ph > minMaxTracker.ph.max) minMaxTracker.ph.max = ph;
            phMin.textContent = minMaxTracker.ph.min.toFixed(2);
            phMax.textContent = minMaxTracker.ph.max.toFixed(2);
        }

        if (turb !== null && !isNaN(turb)) {
            if (minMaxTracker.turb.min === null || turb < minMaxTracker.turb.min) minMaxTracker.turb.min = turb;
            if (minMaxTracker.turb.max === null || turb > minMaxTracker.turb.max) minMaxTracker.turb.max = turb;
            turbMin.textContent = minMaxTracker.turb.min.toFixed(2);
            turbMax.textContent = minMaxTracker.turb.max.toFixed(2);
        }

        if (temp !== null && !isNaN(temp) && temp > -100) {
            if (minMaxTracker.temp.min === null || temp < minMaxTracker.temp.min) minMaxTracker.temp.min = temp;
            if (minMaxTracker.temp.max === null || temp > minMaxTracker.temp.max) minMaxTracker.temp.max = temp;
            tempMin.textContent = minMaxTracker.temp.min.toFixed(1);
            tempMax.textContent = minMaxTracker.temp.max.toFixed(1);
        }
    }

    function updateCompositeBadge(overallStatus, sensorErrors) {
        overallStatusBadge.className = "overall-badge";
        overallStatusText.textContent = overallStatus || "Standard Evaluation";

        const lower = (overallStatus || "").toLowerCase();
        if (lower.includes("optimal") || lower.includes("within")) {
            overallStatusBadge.classList.add("optimal");
            compositeDetails.textContent = "Monitored water parameters currently comply with designated baseline drinking water screening limits.";
        } else if (lower.includes("acceptable")) {
            overallStatusBadge.classList.add("optimal");
            compositeDetails.textContent = "Parameters comply with permissible limits in the absence of alternative clean sources.";
        } else if (lower.includes("attention") || lower.includes("warning")) {
            overallStatusBadge.classList.add("warning");
            compositeDetails.textContent = "One or more parameters deviate from recommended baseline ranges. Investigation recommended.";
        } else if (lower.includes("tolerance") || lower.includes("critical")) {
            overallStatusBadge.classList.add("critical");
            compositeDetails.textContent = "Critical threshold violation observed. Water condition is outside standard acceptable tolerance.";
        } else if (lower.includes("disconnected") || lower.includes("fault")) {
            overallStatusBadge.classList.add("critical");
            compositeDetails.textContent = `Hardware Alert: ${sensorErrors || "Sensor error or disconnected probe detected."}`;
        } else {
            overallStatusBadge.classList.add("optimal");
            compositeDetails.textContent = "Telemetry parameters received and analyzed.";
        }
    }

    // -------------------------------------------------------------------------
    // Real-Time Chart Updating
    // -------------------------------------------------------------------------
    function appendDataToChart(chart, timeLabel, value) {
        if (!chart) return;
        const labels = chart.data.labels;
        const data = chart.data.datasets[0].data;

        labels.push(timeLabel);
        data.push(value);

        if (labels.length > MAX_CHART_POINTS) {
            labels.shift();
            data.shift();
        }
        chart.update("none"); // Update smoothly without re-animating entire axis
    }

    function renderFullChartHistory(history) {
        if (!history || history.length === 0) return;

        const timeLabels = [];
        const phData = [];
        const turbData = [];
        const tempData = [];

        history.forEach((row) => {
            const timeOnly = formatTimeOnly(row.timestamp);
            const phVal = row.ph !== null ? parseFloat(row.ph) : null;
            const turbVal = row.turbidity !== null ? parseFloat(row.turbidity) : null;
            const tempVal = (row.temperature !== null && row.temperature > -100) ? parseFloat(row.temperature) : null;

            timeLabels.push(timeOnly);
            phData.push(phVal);
            turbData.push(turbVal);
            tempData.push(tempVal);
            updateMinMax(phVal, turbVal, tempVal);
            if (row.id) lastRenderedReadingId = row.id;
        });

        if (phChartInstance) {
            phChartInstance.data.labels = timeLabels.slice(-MAX_CHART_POINTS);
            phChartInstance.data.datasets[0].data = phData.slice(-MAX_CHART_POINTS);
            phChartInstance.update();
            const lastPh = phData[phData.length - 1];
            document.getElementById("phChartLatest").textContent = `Latest: ${lastPh ? lastPh.toFixed(2) : "--"}`;
        }

        if (turbidityChartInstance) {
            turbidityChartInstance.data.labels = timeLabels.slice(-MAX_CHART_POINTS);
            turbidityChartInstance.data.datasets[0].data = turbData.slice(-MAX_CHART_POINTS);
            turbidityChartInstance.update();
            const lastTurb = turbData[turbData.length - 1];
            document.getElementById("turbidityChartLatest").textContent = `Latest: ${lastTurb ? lastTurb.toFixed(2) + " NTU" : "--"}`;
        }

        if (tempChartInstance) {
            tempChartInstance.data.labels = timeLabels.slice(-MAX_CHART_POINTS);
            tempChartInstance.data.datasets[0].data = tempData.slice(-MAX_CHART_POINTS);
            tempChartInstance.update();
            const lastTemp = tempData[tempData.length - 1];
            document.getElementById("tempChartLatest").textContent = `Latest: ${lastTemp ? lastTemp.toFixed(1) + " °C" : "--"}`;
        }
    }

    function formatTimeOnly(timestampStr) {
        if (!timestampStr) return "";
        const parts = timestampStr.split(" ");
        return parts.length > 1 ? parts[1] : timestampStr;
    }

    // -------------------------------------------------------------------------
    // Historical Telemetry Table
    // -------------------------------------------------------------------------
    function buildTableRowHtml(row) {
        const isPrev = Boolean(row.is_preview);
        const sourceBadge = isPrev
            ? '<span class="source-badge source-preview">SAMPLE PREVIEW</span>'
            : '<span class="source-badge source-esp32">ESP32 NODE</span>';

        const phDisplay = row.ph !== null && !isNaN(row.ph) ? parseFloat(row.ph).toFixed(2) : '<span style="color:#ef4444; font-weight:600;">Disconnected</span>';
        const turbDisplay = row.turbidity !== null && !isNaN(row.turbidity) ? `${parseFloat(row.turbidity).toFixed(2)} NTU` : '<span style="color:#ef4444; font-weight:600;">Disconnected</span>';
        const tempDisplay = row.temperature !== null && !isNaN(row.temperature) && row.temperature > -100 ? `${parseFloat(row.temperature).toFixed(1)} °C` : '<span style="color:#ef4444; font-weight:600;">Disconnected</span>';

        return `
            <tr>
                <td class="table-mono">#${row.id}</td>
                <td>${row.timestamp}</td>
                <td class="table-mono">${phDisplay}</td>
                <td class="table-mono">${turbDisplay}</td>
                <td class="table-mono">${tempDisplay}</td>
                <td><span class="status-chip chip-optimal">${row.overall_status || 'Normal'}</span></td>
                <td>${sourceBadge}</td>
            </tr>
        `;
    }

    function prependTableRow(row) {
        if (!telemetryTableBody || !row) return;
        const emptyRow = telemetryTableBody.querySelector(".empty-row");
        if (emptyRow) telemetryTableBody.innerHTML = "";

        telemetryTableBody.insertAdjacentHTML("afterbegin", buildTableRowHtml(row));
        while (telemetryTableBody.rows.length > MAX_CHART_POINTS) {
            telemetryTableBody.deleteRow(telemetryTableBody.rows.length - 1);
        }
    }

    function renderTableRows(history) {
        if (!history || history.length === 0) {
            telemetryTableBody.innerHTML = `
                <tr class="empty-row">
                    <td colspan="7">
                        <div class="empty-state">
                            <span class="empty-icon">⏳</span>
                            <p>No sensor readings received yet.</p>
                            <small>Send data from your ESP32 or activate Preview Mode to view sample logs.</small>
                        </div>
                    </td>
                </tr>
            `;
            recordsCountText.textContent = "0 records logged";
            return;
        }

        // Show newest records first in the table
        const reversedHistory = [...history].reverse();
        recordsCountText.textContent = `${history.length} records logged`;

        let html = "";
        reversedHistory.forEach((row) => {
            html += buildTableRowHtml(row);
        });

        telemetryTableBody.innerHTML = html;
    }

    // -------------------------------------------------------------------------
    // API Polling Engine (Every 2 Seconds)
    // -------------------------------------------------------------------------
    async function fetchLatestData() {
        if (!isMonitoringActive || isFetchingLatest) return;
        isFetchingLatest = true;

        try {
            const response = await fetch("/api/latest", { cache: "no-store" });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            const data = await response.json();
            consecutivePollErrors = 0;
            handleLatestApiResponse(data);
        } catch (err) {
            consecutivePollErrors++;
            console.warn("Polling error:", err);
            const sseHealthy = eventSource && eventSource.readyState === EventSource.OPEN;
            if (!sseHealthy && consecutivePollErrors >= 3) {
                handleConnectionError();
            }
        } finally {
            isFetchingLatest = false;
        }
    }

    function handleLatestApiResponse(data) {
        consecutivePollErrors = 0;
        // 1. Connection Status & Badges
        const isOnline = data.is_online;
        isPreviewMode = data.preview_mode;

        if (statusDot) {
            statusDot.className = "status-indicator-dot " + (isOnline ? "online" : "offline");
        }
        if (esp32StatusText) {
            esp32StatusText.textContent = data.esp32_status;
        }

        if (streamText) {
            if (isOnline) {
                streamText.textContent = isPreviewMode ? "PREVIEW STREAM" : "LIVE STREAM (SSE)";
            } else {
                streamText.textContent = "AWAITING ESP32";
            }
        }

        // Preview Banner
        if (previewBanner) {
            previewBanner.style.display = isPreviewMode ? "block" : "none";
        }
        if (togglePreviewText) {
            togglePreviewText.textContent = isPreviewMode ? "Exit Preview Mode" : "Preview Sample Data";
        }

        // Offline Alert Banner (Show only if offline and not in preview mode)
        if (offlineAlertBanner) {
            const shouldShowOffline = !isOnline && !isPreviewMode;
            offlineAlertBanner.style.display = shouldShowOffline ? "block" : "none";
        }

        // Last Received Timestamp & Ticker
        if (data.last_received_time) {
            lastDataReceivedTime.textContent = data.last_received_time;
            const secondsAgo = data.seconds_ago !== null ? Math.max(0, Math.round(data.seconds_ago)) : 0;
            lastDataReceivedAgo.textContent = `(${secondsAgo}s ago)`;
            lastServerPacketReceivedAt = Date.now() - (secondsAgo * 1000);
        } else {
            lastDataReceivedTime.textContent = "Awaiting first transmission...";
            lastDataReceivedAgo.textContent = "";
        }

        // 2. Metrics Cards
        if (!isOnline && !isPreviewMode) {
            clearToOfflineState();
        } else if (data.latest) {
            updateMetricsCards(data.latest);
            updateLcdMirror(data.latest, isOnline);

            const isNewReading = data.latest.id && data.latest.id !== lastRenderedReadingId;
            if (isNewReading) {
                lastRenderedReadingId = data.latest.id;

                const timeLabel = formatTimeOnly(data.latest.timestamp);
                const ph = data.latest.ph !== null ? parseFloat(data.latest.ph) : null;
                const turb = data.latest.turbidity !== null ? parseFloat(data.latest.turbidity) : null;
                const temp = (data.latest.temperature !== null && data.latest.temperature > -100) ? parseFloat(data.latest.temperature) : null;

                if (ph !== null && !isNaN(ph)) {
                    appendDataToChart(phChartInstance, timeLabel, ph);
                    document.getElementById("phChartLatest").textContent = `Latest: ${ph.toFixed(2)}`;
                }
                if (turb !== null && !isNaN(turb)) {
                    appendDataToChart(turbidityChartInstance, timeLabel, turb);
                    document.getElementById("turbidityChartLatest").textContent = `Latest: ${turb.toFixed(2)} NTU`;
                }
                if (temp !== null && !isNaN(temp)) {
                    appendDataToChart(tempChartInstance, timeLabel, temp);
                    document.getElementById("tempChartLatest").textContent = `Latest: ${temp.toFixed(1)} °C`;
                }

                prependTableRow(data.latest);
                if (recordsCountText && data.total_records !== undefined) {
                    recordsCountText.textContent = `${data.total_records} records logged`;
                }
            }
        }
    }

    function handleConnectionError() {
        if (statusDot) statusDot.className = "status-indicator-dot offline";
        if (esp32StatusText) esp32StatusText.textContent = "Server Offline / Reconnecting";
        if (streamText) streamText.textContent = "SERVER UNREACHABLE";
        if (offlineAlertBanner) offlineAlertBanner.style.display = "block";
        clearToOfflineState();
    }

    async function loadFullHistory() {
        try {
            const res = await fetch("/api/history?limit=50", { cache: "no-store" });
            if (!res.ok) throw new Error("History fetch failed");
            const data = await res.json();
            if (data.history) {
                renderFullChartHistory(data.history);
                renderTableRows(data.history);
            }
        } catch (e) {
            console.error("Failed to load history:", e);
        }
    }

    // -------------------------------------------------------------------------
    // Monitoring Controls (Start / Stop) & Instantaneous SSE Stream
    // -------------------------------------------------------------------------
    function connectSseStream() {
        if (eventSource) {
            eventSource.close();
            eventSource = null;
        }
        if (typeof EventSource === "undefined" || !isMonitoringActive) return;

        eventSource = new EventSource("/api/stream");
        eventSource.onmessage = (event) => {
            if (!isMonitoringActive) return;
            try {
                const payload = JSON.parse(event.data);
                handleLatestApiResponse(payload);
            } catch (err) {
                console.warn("SSE parse error:", err);
            }
        };
        eventSource.onerror = () => {
            // EventSource automatically reconnects; fallback poll continues seamlessly
        };
    }

    function startMonitoring() {
        isMonitoringActive = true;
        toggleMonitoringIcon.textContent = "⏸";
        toggleMonitoringText.textContent = "Pause Monitoring";
        toggleMonitoringBtn.classList.remove("btn-secondary");
        toggleMonitoringBtn.classList.add("btn-primary");
        streamText.textContent = "LIVE STREAM (SSE)";
        streamIcon.textContent = "📡";

        connectSseStream();

        if (pollingTimer) clearInterval(pollingTimer);
        pollingTimer = setInterval(fetchLatestData, POLLING_INTERVAL_MS);
        fetchLatestData(); // Immediate fetch
    }

    function stopMonitoring() {
        isMonitoringActive = false;
        toggleMonitoringIcon.textContent = "▶";
        toggleMonitoringText.textContent = "Resume Monitoring";
        toggleMonitoringBtn.classList.remove("btn-primary");
        toggleMonitoringBtn.classList.add("btn-secondary");
        streamText.textContent = "MONITORING PAUSED";
        streamIcon.textContent = "⏸";

        if (eventSource) {
            eventSource.close();
            eventSource = null;
        }
        if (pollingTimer) {
            clearInterval(pollingTimer);
            pollingTimer = null;
        }
    }

    toggleMonitoringBtn.addEventListener("click", () => {
        if (isMonitoringActive) {
            stopMonitoring();
        } else {
            startMonitoring();
        }
    });

    // -------------------------------------------------------------------------
    // Preview Mode Toggle
    // -------------------------------------------------------------------------
    async function togglePreviewMode(enableState = null) {
        try {
            const payload = enableState !== null ? { enable: enableState } : {};
            const res = await fetch("/api/preview/toggle", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            });
            const data = await res.json();
            isPreviewMode = data.preview_mode;
            await loadFullHistory();
            await fetchLatestData();
        } catch (err) {
            alert("Error toggling preview mode: " + err.message);
        }
    }

    togglePreviewBtn.addEventListener("click", () => togglePreviewMode());
    if (bannerDisablePreviewBtn) {
        bannerDisablePreviewBtn.addEventListener("click", () => togglePreviewMode(false));
    }

    // -------------------------------------------------------------------------
    // Reset History Modal & Action
    // -------------------------------------------------------------------------
    resetHistoryBtn.addEventListener("click", () => {
        resetModal.style.display = "flex";
    });

    closeResetModalBtn.addEventListener("click", () => {
        resetModal.style.display = "none";
    });

    cancelResetBtn.addEventListener("click", () => {
        resetModal.style.display = "none";
    });

    confirmResetBtn.addEventListener("click", async () => {
        try {
            const res = await fetch("/api/reset-history", { method: "POST" });
            const data = await res.json();
            resetModal.style.display = "none";

            // Clear Min/Max & stream state
            lastRenderedReadingId = null;
            lastServerPacketReceivedAt = 0;
            minMaxTracker = {
                ph: { min: null, max: null },
                turb: { min: null, max: null },
                temp: { min: null, max: null }
            };

            // Clear Charts
            [phChartInstance, turbidityChartInstance, tempChartInstance].forEach(chart => {
                if (chart) {
                    chart.data.labels = [];
                    chart.data.datasets[0].data = [];
                    chart.update();
                }
            });

            // Reset Metrics Displays
            phValue.textContent = "--.--";
            turbidityValue.textContent = "--.--";
            tempValue.textContent = "--.-";
            phMin.textContent = "--";
            phMax.textContent = "--";
            turbMin.textContent = "--";
            turbMax.textContent = "--";
            tempMin.textContent = "--";
            tempMax.textContent = "--";

            await loadFullHistory();
            await fetchLatestData();
        } catch (err) {
            alert("Failed to reset history: " + err.message);
        }
    });

    refreshTableBtn.addEventListener("click", () => {
        loadFullHistory();
    });

    // -------------------------------------------------------------------------
    // Modals: ESP32 Setup & Standards
    // -------------------------------------------------------------------------
    function openModal(modalEl) {
        if (modalEl) modalEl.style.display = "flex";
    }
    function closeModal(modalEl) {
        if (modalEl) modalEl.style.display = "none";
    }

    openSetupGuideBtn.addEventListener("click", () => openModal(setupModal));
    if (openSetupGuideBtn2) openSetupGuideBtn2.addEventListener("click", () => openModal(setupModal));
    closeSetupModalBtn.addEventListener("click", () => closeModal(setupModal));
    closeSetupModalFooterBtn.addEventListener("click", () => closeModal(setupModal));

    openThresholdsBtn.addEventListener("click", () => openModal(thresholdsModal));
    closeThresholdsModalBtn.addEventListener("click", () => closeModal(thresholdsModal));
    closeThresholdsModalFooterBtn.addEventListener("click", () => closeModal(thresholdsModal));

    // Close on overlay backdrop click
    window.addEventListener("click", (e) => {
        if (e.target === setupModal) closeModal(setupModal);
        if (e.target === thresholdsModal) closeModal(thresholdsModal);
        if (e.target === resetModal) closeModal(resetModal);
    });

    // Fetch Server Network Info for Setup Modal
    async function loadServerInfo() {
        try {
            const res = await fetch("/api/server-info");
            if (res.ok) {
                const info = await res.json();
                if (serverEndpointDisplay) {
                    serverEndpointDisplay.textContent = info.endpoint;
                }
            }
        } catch (e) {
            // fallback stays 127.0.0.1
        }
    }

    copyEndpointBtn.addEventListener("click", () => {
        const text = serverEndpointDisplay.textContent;
        navigator.clipboard.writeText(text).then(() => {
            copyEndpointBtn.textContent = "Copied!";
            setTimeout(() => { copyEndpointBtn.textContent = "Copy URL"; }, 2000);
        }).catch(() => {
            alert("Endpoint URL: " + text);
        });
    });

    // -------------------------------------------------------------------------
    // Startup Sequence
    // -------------------------------------------------------------------------
    initCharts();
    clearToOfflineState();
    loadServerInfo();
    loadFullHistory();
    startMonitoring();

    // Secondary timer to update the "X seconds ago" ticker every 1 second
    setInterval(() => {
        if (!lastServerPacketReceivedAt) return;
        const sec = Math.max(0, Math.floor((Date.now() - lastServerPacketReceivedAt) / 1000));
        if (lastDataReceivedAgo.textContent) {
            lastDataReceivedAgo.textContent = `(${sec}s ago)`;
        }
        // If offline threshold passed (> 8s) and not in preview mode, immediately switch to offline
        if (sec > OFFLINE_TIMEOUT_SECONDS && !isPreviewMode) {
            clearToOfflineState();
            if (offlineAlertBanner) offlineAlertBanner.style.display = "block";
        }
    }, 1000);
});
